import dns from 'node:dns/promises';
import net from 'node:net';

export interface DnsLookupAddress {
  address: string;
  family: number;
}

export type DnsLookupFn = (hostname: string) => Promise<DnsLookupAddress[]>;

export class SsrfGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfGuardError';
  }
}

export const ALLOWED_TIKTOK_HOSTS: ReadonlySet<string> = new Set([
  'tiktok.com',
  'www.tiktok.com',
  'vm.tiktok.com',
  'vt.tiktok.com',
]);

export const defaultDnsLookup: DnsLookupFn = async (hostname) => {
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => ({
    address: record.address,
    family: record.family,
  }));
};

function parseIpv4ToUint32(ip: string): number | null {
  if (!net.isIPv4(ip)) {
    return null;
  }
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return null;
  }
  let value = 0;
  for (const part of parts) {
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) {
      return null;
    }
    value = ((value << 8) | octet) >>> 0;
  }
  return value;
}

function isPrivateOrReservedIpv4Num(num: number): boolean {
  const firstOctet = num >>> 24;
  const top16 = num >>> 16;
  const top4 = num >>> 28;

  if (firstOctet === 0) return true; // 0.0.0.0/8 (unspecified / "this" network)
  if (firstOctet === 10) return true; // 10.0.0.0/8 (RFC 1918)
  if (((num & 0xffc00000) >>> 0) === 0x64400000) return true; // 100.64.0.0/10 (CGNAT RFC 6598)
  if (firstOctet === 127) return true; // 127.0.0.0/8 (loopback)
  if (top16 === 0xa9fe) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (((num & 0xfff00000) >>> 0) === 0xac100000) return true; // 172.16.0.0/12 (RFC 1918)
  if (top16 === 0xc0a8) return true; // 192.168.0.0/16 (RFC 1918)
  if (top4 === 14) return true; // 224.0.0.0/4 (multicast)
  if (top4 === 15) return true; // 240.0.0.0/4 (reserved / limited broadcast)

  return false;
}

function parseIpv6Half(
  part: string,
  allowTrailingIpv4: boolean,
): number[] | null {
  if (part === '') {
    return [];
  }
  const segments = part.split(':');
  const words: number[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (allowTrailingIpv4 && i === segments.length - 1 && seg.includes('.')) {
      const ipv4 = parseIpv4ToUint32(seg);
      if (ipv4 === null) {
        return null;
      }
      words.push((ipv4 >>> 16) & 0xffff, ipv4 & 0xffff);
      continue;
    }
    if (!/^[0-9a-fA-F]{1,4}$/.test(seg)) {
      return null;
    }
    words.push(Number.parseInt(seg, 16));
  }
  return words;
}

function parseIpv6ToHextets(ip: string): number[] | null {
  if (ip.includes('%') || !net.isIPv6(ip)) {
    return null;
  }

  const compressionParts = ip.split('::');
  if (compressionParts.length > 2) {
    return null;
  }

  if (compressionParts.length === 1) {
    const words = parseIpv6Half(compressionParts[0], true);
    return words && words.length === 8 ? words : null;
  }

  const left = parseIpv6Half(compressionParts[0], false);
  const right = parseIpv6Half(compressionParts[1], true);
  if (!left || !right) {
    return null;
  }

  const missing = 8 - (left.length + right.length);
  if (missing < 1) {
    return null;
  }

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isPrivateOrReservedIpv6Hextets(hextets: number[]): boolean {
  const isAllZeroPrefix96 =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0;

  // Unspecified (::), loopback (::1), and deprecated IPv4-compatible (::/96)
  if (isAllZeroPrefix96) {
    return true;
  }

  // IPv4-mapped IPv6 (::ffff:0:0/96)
  if (
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0xffff
  ) {
    return true;
  }

  // NAT64 well-known prefix (64:ff9b::/96) carrying private IPv4
  if (
    hextets[0] === 0x0064 &&
    hextets[1] === 0xff9b &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0
  ) {
    const embeddedIpv4 = ((hextets[6] << 16) | hextets[7]) >>> 0;
    if (isPrivateOrReservedIpv4Num(embeddedIpv4)) {
      return true;
    }
  }

  // 6to4 prefix (2002::/16) carrying private/reserved IPv4
  if (hextets[0] === 0x2002) {
    const embeddedIpv4 = ((hextets[1] << 16) | hextets[2]) >>> 0;
    if (isPrivateOrReservedIpv4Num(embeddedIpv4)) {
      return true;
    }
  }

  const first = hextets[0];
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)

  return false;
}

/**
 * Returns true if `ip` belongs to any private, loopback, link-local, unspecified,
 * CGNAT, multicast, reserved, or IPv4-mapped IPv6 range (fail-closed on invalid IPs).
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const cleanIp = ip.trim();
  if (!cleanIp || cleanIp.includes('%')) {
    return true;
  }

  const ipVersion = net.isIP(cleanIp);
  if (ipVersion === 4) {
    const num = parseIpv4ToUint32(cleanIp);
    return num === null ? true : isPrivateOrReservedIpv4Num(num);
  }
  if (ipVersion === 6) {
    const hextets = parseIpv6ToHextets(cleanIp);
    return hextets === null ? true : isPrivateOrReservedIpv6Hextets(hextets);
  }
  return true;
}

/**
 * Validates a TikTok reference URL against HTTPS, credential, port, exact hostname allowlist,
 * and full DNS resolution anti-SSRF rules.
 */
export async function validateTikTokReferenceUrl(
  rawUrl: string,
  lookupFn: DnsLookupFn = defaultDnsLookup,
): Promise<URL> {
  if (
    typeof rawUrl !== 'string' ||
    !rawUrl.trim() ||
    /[\u0000-\u001f\u007f]/.test(rawUrl)
  ) {
    throw new SsrfGuardError('Invalid TikTok reference URL');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SsrfGuardError('Invalid TikTok reference URL');
  }

  if (parsed.protocol !== 'https:') {
    throw new SsrfGuardError(
      'Only https protocol is allowed for TikTok reference URLs',
    );
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new SsrfGuardError('URL credentials are not allowed');
  }

  if (parsed.port !== '' && parsed.port !== '443') {
    throw new SsrfGuardError('Only default HTTPS port 443 is allowed');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!ALLOWED_TIKTOK_HOSTS.has(hostname)) {
    throw new SsrfGuardError(
      `Hostname "${hostname}" is not in the TikTok allowlist`,
    );
  }

  const records = await lookupFn(hostname);
  if (!Array.isArray(records) || records.length === 0) {
    throw new SsrfGuardError(`DNS lookup returned no records for "${hostname}"`);
  }

  for (const record of records) {
    if (!record?.address || isPrivateOrReservedIp(record.address)) {
      throw new SsrfGuardError(
        `Resolved IP address "${record?.address ?? ''}" is private or reserved`,
      );
    }
  }

  return parsed;
}

import { describe, it, expect } from 'vitest';
import {
  validateTikTokReferenceUrl,
  isPrivateOrReservedIp,
  type DnsLookupFn,
} from '@/lib/security/ssrf-guard';

const PUBLIC_IPV4_DNS: DnsLookupFn = async () => [
  { address: '23.54.12.10', family: 4 },
];

describe('ssrf-guard', () => {
  it('allows https URLs on the exact TikTok allowlist resolving to public IPv4 or IPv6', async () => {
    for (const rawUrl of [
      'https://tiktok.com/@creator/video/1',
      'https://www.tiktok.com/@user/video/123',
      'https://vm.tiktok.com/ZM12345/',
      'https://vt.tiktok.com/ZSF9876/',
      'https://www.tiktok.com:443/@user/video/123',
    ]) {
      const parsed = await validateTikTokReferenceUrl(rawUrl, PUBLIC_IPV4_DNS);
      expect(parsed.protocol).toBe('https:');
    }

    const publicIpv6Dns: DnsLookupFn = async () => [
      { address: '2606:4700:4700::1111', family: 6 },
    ];
    const okV6 = await validateTikTokReferenceUrl(
      'https://www.tiktok.com/@user/video/456',
      publicIpv6Dns,
    );
    expect(okV6.hostname).toBe('www.tiktok.com');
  });

  it('rejects non-https protocols, credentials, non-443 ports, and non-allowlisted hosts', async () => {
    await expect(
      validateTikTokReferenceUrl('http://www.tiktok.com/@u/video/1', PUBLIC_IPV4_DNS),
    ).rejects.toThrow(/https/i);
    await expect(
      validateTikTokReferenceUrl('file:///etc/passwd', PUBLIC_IPV4_DNS),
    ).rejects.toThrow(/https/i);
    await expect(
      validateTikTokReferenceUrl('https://user:pass@www.tiktok.com/@u/video/1', PUBLIC_IPV4_DNS),
    ).rejects.toThrow(/credential/i);
    await expect(
      validateTikTokReferenceUrl('https://www.tiktok.com:8443/@u/video/1', PUBLIC_IPV4_DNS),
    ).rejects.toThrow(/port/i);
    await expect(
      validateTikTokReferenceUrl('https://169.254.169.254/latest/meta-data', PUBLIC_IPV4_DNS),
    ).rejects.toThrow(/allowlist/i);
    await expect(
      validateTikTokReferenceUrl('https://evil.example.com/x', PUBLIC_IPV4_DNS),
    ).rejects.toThrow(/allowlist/i);
    await expect(
      validateTikTokReferenceUrl('https://evil.tiktok.com/x', PUBLIC_IPV4_DNS),
    ).rejects.toThrow(/allowlist/i);
    await expect(
      validateTikTokReferenceUrl('https://www.tiktok.com.evil.com/x', PUBLIC_IPV4_DNS),
    ).rejects.toThrow(/allowlist/i);
    await expect(
      validateTikTokReferenceUrl('https://www.tiktok.com./@u/video/1', PUBLIC_IPV4_DNS),
    ).rejects.toThrow(/allowlist/i);
    await expect(
      validateTikTokReferenceUrl('https://[::1]/x', PUBLIC_IPV4_DNS),
    ).rejects.toThrow(/allowlist/i);
  });

  it('rejects empty DNS responses and mixed public+private DNS results', async () => {
    await expect(
      validateTikTokReferenceUrl('https://www.tiktok.com/@u/video/1', async () => []),
    ).rejects.toThrow(/dns|record/i);

    const mixedDns: DnsLookupFn = async () => [
      { address: '23.54.12.10', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ];
    await expect(
      validateTikTokReferenceUrl('https://vt.tiktok.com/abc', mixedDns),
    ).rejects.toThrow(/private|reserved/i);
  });

  it('blocks all IPv4 loopback, private, CGNAT, link-local, unspecified, multicast, and reserved ranges', async () => {
    const blockedIpv4 = [
      '0.0.0.0',
      '0.10.20.30',
      '10.0.0.1',
      '10.255.255.254',
      '100.64.0.1',
      '100.127.255.254',
      '127.0.0.1',
      '127.255.255.254',
      '169.254.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.0.1',
      '192.168.255.254',
      '224.0.0.1',
      '239.255.255.255',
      '240.0.0.1',
      '255.255.255.255',
    ];

    for (const ip of blockedIpv4) {
      expect(isPrivateOrReservedIp(ip)).toBe(true);
      await expect(
        validateTikTokReferenceUrl('https://vt.tiktok.com/abc', async () => [
          { address: ip, family: 4 },
        ]),
      ).rejects.toThrow(/private|reserved/i);
    }

    // Boundary checks just outside private/CGNAT ranges must remain allowed
    for (const publicIp of ['23.54.12.10', '100.63.255.254', '100.128.0.1', '172.15.255.254', '172.32.0.1']) {
      expect(isPrivateOrReservedIp(publicIp)).toBe(false);
    }
  });

  it('blocks IPv6 unspecified, loopback, ULA, link-local, multicast, and ::ffff: IPv4-mapped addresses', async () => {
    const blockedIpv6 = [
      '::',
      '0:0:0:0:0:0:0:0',
      '::1',
      'fc00::1',
      'fd12:3456:789a::1',
      'fe80::1',
      'febf::ffff',
      'fe80::1%eth0',
      'ff00::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:7f00:1',
      '::ffff:23.54.12.10',
      '64:ff9b::127.0.0.1',
      '2002:7f00:1::',
    ];

    for (const ip of blockedIpv6) {
      expect(isPrivateOrReservedIp(ip)).toBe(true);
      await expect(
        validateTikTokReferenceUrl('https://vt.tiktok.com/abc', async () => [
          { address: ip, family: 6 },
        ]),
      ).rejects.toThrow(/private|reserved/i);
    }
  });
});

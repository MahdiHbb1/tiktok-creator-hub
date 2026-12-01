import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

const MASTER_KEY_HEX_RE = /^[0-9a-fA-F]{64}$/;
const IV_HEX_RE = /^[0-9a-fA-F]{24}$/;
const TAG_HEX_RE = /^[0-9a-fA-F]{32}$/;
const EVEN_HEX_RE = /^(?:[0-9a-fA-F]{2})*$/;
const HEX_RE = /^[0-9a-fA-F]+$/;

function parseMasterKey(masterKeyHex: string): Buffer {
  if (!MASTER_KEY_HEX_RE.test(masterKeyHex)) {
    throw new Error('masterKeyHex must be a 64-character hex string (256-bit)');
  }
  return Buffer.from(masterKeyHex, 'hex');
}

/**
 * Encrypts a UTF-8 plaintext secret with AES-256-GCM.
 * Envelope format: `v1:<ivHex>:<tagHex>:<ctHex>`.
 */
export function encryptSecret(plaintext: string, masterKeyHex: string): string {
  const key = parseMasterKey(masterKeyHex);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${ciphertext.toString('hex')}`;
}

/**
 * Decrypts a `v1:<ivHex>:<tagHex>:<ctHex>` AES-256-GCM secret envelope.
 */
export function decryptSecret(encoded: string, masterKeyHex: string): string {
  const key = parseMasterKey(masterKeyHex);
  const parts = encoded.split(':');
  if (parts.length !== 4) {
    throw new Error('Invalid encrypted secret envelope');
  }
  const [version, ivHex, tagHex, ctHex] = parts;
  if (
    version !== 'v1' ||
    !IV_HEX_RE.test(ivHex) ||
    !TAG_HEX_RE.test(tagHex) ||
    !EVEN_HEX_RE.test(ctHex)
  ) {
    throw new Error('Malformed encrypted secret payload');
  }

  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivHex, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ctHex, 'hex')),
    decipher.final(),
  ]);
  return plaintext.toString('utf8');
}

/**
 * Computes a hex-encoded HMAC-SHA256 signature for `payload`.
 */
export function signHmac(payload: string, secret: string): string {
  if (!secret) {
    throw new Error('HMAC secret must not be empty');
  }
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

/**
 * Verifies a hex HMAC-SHA256 signature using constant-time comparison.
 */
export function verifyHmac(
  payload: string,
  signatureHex: string,
  secret: string,
): boolean {
  const expectedHex = signHmac(payload, secret);
  if (
    signatureHex.length !== expectedHex.length ||
    !HEX_RE.test(signatureHex)
  ) {
    return false;
  }
  const actual = Buffer.from(signatureHex, 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}

/**
 * Derives a deterministic keyed SHA-256 hex digest for lookup codes (invites, pairing codes).
 */
export function hashLookupCode(raw: string, pepper: string): string {
  if (!pepper) {
    throw new Error('Lookup code pepper must not be empty');
  }
  return createHmac('sha256', pepper).update(raw, 'utf8').digest('hex');
}

import { describe, it, expect } from 'vitest';
import {
  encryptSecret,
  decryptSecret,
  signHmac,
  verifyHmac,
  hashLookupCode,
} from '@/lib/security/crypto';

const KEY = '0123456789abcdef'.repeat(4);
const OTHER_KEY = 'fedcba9876543210'.repeat(4);

describe('crypto', () => {
  it('round-trips AES-256-GCM with v1 prefix and unique IVs', () => {
    const c1 = encryptSecret('buf_live_secret', KEY);
    const c2 = encryptSecret('buf_live_secret', KEY);
    expect(c1.startsWith('v1:')).toBe(true);
    expect(c1).not.toBe(c2);
    expect(decryptSecret(c1, KEY)).toBe('buf_live_secret');
  });

  it('throws on tampered ciphertext or auth tag', () => {
    const parts = encryptSecret('token', KEY).split(':');
    parts[3] = (parts[3].startsWith('ff') ? '00' : 'ff') + parts[3].slice(2);
    expect(() => decryptSecret(parts.join(':'), KEY)).toThrow();

    const tagTampered = encryptSecret('token', KEY).split(':');
    tagTampered[2] = (tagTampered[2].startsWith('ff') ? '00' : 'ff') + tagTampered[2].slice(2);
    expect(() => decryptSecret(tagTampered.join(':'), KEY)).toThrow();
  });

  it('throws on wrong master key or malformed envelope', () => {
    const encrypted = encryptSecret('secret', KEY);
    expect(() => decryptSecret(encrypted, OTHER_KEY)).toThrow();
    expect(() => decryptSecret('v2:00:00:00', KEY)).toThrow();
    expect(() => decryptSecret('not-an-envelope', KEY)).toThrow();
    expect(() => encryptSecret('secret', 'too-short')).toThrow();
  });

  it('verifies HMAC-SHA256 and rejects wrong or malformed signatures', () => {
    const sig = signHmac('job-123', 'secret-key-32-chars-minimum-00000');
    expect(verifyHmac('job-123', sig, 'secret-key-32-chars-minimum-00000')).toBe(true);
    expect(verifyHmac('job-124', sig, 'secret-key-32-chars-minimum-00000')).toBe(false);
    expect(verifyHmac('job-123', 'short', 'secret-key-32-chars-minimum-00000')).toBe(false);
    expect(verifyHmac('job-123', 'z'.repeat(sig.length), 'secret-key-32-chars-minimum-00000')).toBe(false);
  });

  it('hashes lookup codes deterministically with pepper', () => {
    const h1 = hashLookupCode('INVITE-1234', 'pepper-secret');
    const h2 = hashLookupCode('INVITE-1234', 'pepper-secret');
    const h3 = hashLookupCode('INVITE-1234', 'other-pepper');
    const h4 = hashLookupCode('INVITE-5678', 'pepper-secret');
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).not.toBe(h4);
    expect(() => hashLookupCode('INVITE-1234', '')).toThrow();
  });
});

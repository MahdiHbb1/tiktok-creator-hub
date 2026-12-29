import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { decryptSecret, encryptSecret } from '@/lib/security/crypto';
import {
  SocialPlatformSchema,
  type SocialPlatform,
} from '@/lib/social/platforms';

export const OAUTH_STATE_COOKIE_NAME = 'tch_oauth_state';
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

const OAuthStatePayloadSchema = z.object({
  creatorId: z.string().min(1),
  platform: SocialPlatformSchema,
  nonce: z.string().min(16).max(128),
  codeVerifier: z.string().min(43).max(128),
  exp: z.number().int().positive(),
});

export type OAuthStatePayload = z.infer<typeof OAuthStatePayloadSchema>;

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
}

/**
 * Generates an RFC 7636 PKCE S256 verifier and challenge pair.
 */
export function generatePkcePair(): PkcePair {
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256')
    .update(codeVerifier, 'ascii')
    .digest('base64url');
  return { codeVerifier, codeChallenge };
}

/**
 * Creates a CSRF nonce and an AES-256-GCM encrypted cookie payload binding
 * creator, platform, PKCE verifier, and short expiration timestamp.
 */
export function createSignedOAuthState(
  input: {
    creatorId: string;
    platform: SocialPlatform;
    codeVerifier: string;
    nowMs?: number;
  },
  masterKeyHex: string,
): { nonce: string; cookieValue: string } {
  const nonce = randomBytes(24).toString('base64url');
  const payload: OAuthStatePayload = {
    creatorId: input.creatorId,
    platform: input.platform,
    nonce,
    codeVerifier: input.codeVerifier,
    exp: (input.nowMs ?? Date.now()) + OAUTH_STATE_TTL_MS,
  };
  const cookieValue = encryptSecret(JSON.stringify(payload), masterKeyHex);
  return { nonce, cookieValue };
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/**
 * Decrypts and strictly validates the OAuth callback state cookie against
 * returned state nonce, expected platform, expected creator ID, and TTL.
 */
export function verifySignedOAuthState(
  cookieValue: string | undefined | null,
  returnedStateNonce: string | undefined | null,
  expectedPlatform: SocialPlatform,
  expectedCreatorId: string,
  masterKeyHex: string,
  nowMs: number = Date.now(),
): OAuthStatePayload | null {
  if (!cookieValue || !returnedStateNonce) {
    return null;
  }

  let parsedRaw: unknown;
  try {
    const plaintext = decryptSecret(cookieValue, masterKeyHex);
    parsedRaw = JSON.parse(plaintext);
  } catch {
    return null;
  }

  const parsed = OAuthStatePayloadSchema.safeParse(parsedRaw);
  if (!parsed.success) {
    return null;
  }

  const payload = parsed.data;
  if (payload.exp <= nowMs) {
    return null;
  }
  if (payload.platform !== expectedPlatform) {
    return null;
  }
  if (!safeEqualString(payload.creatorId, expectedCreatorId)) {
    return null;
  }
  if (!safeEqualString(payload.nonce, returnedStateNonce)) {
    return null;
  }

  return payload;
}

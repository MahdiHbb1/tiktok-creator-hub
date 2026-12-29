import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Verifies Meta `signed_request` (HMAC-SHA256) and returns the decoded JSON payload.
 */
export function parseAndVerifyMetaSignedRequest(
  signedRequest: string,
  appSecret: string,
): { user_id?: string; algorithm?: string } | null {
  if (!signedRequest || !appSecret) return null;
  const parts = signedRequest.split('.');
  if (parts.length !== 2) return null;
  const [encodedSig, encodedPayload] = parts;
  if (!encodedSig || !encodedPayload) return null;

  try {
    const actualSig = Buffer.from(encodedSig, 'base64url');
    const expectedSig = createHmac('sha256', appSecret)
      .update(encodedPayload, 'utf8')
      .digest();

    if (actualSig.length !== expectedSig.length) {
      return null;
    }
    if (!timingSafeEqual(actualSig, expectedSig)) {
      return null;
    }

    const decoded = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    ) as { user_id?: unknown; algorithm?: unknown };

    if (
      typeof decoded.algorithm === 'string' &&
      decoded.algorithm.toUpperCase() !== 'HMAC-SHA256'
    ) {
      return null;
    }
    return {
      user_id: typeof decoded.user_id === 'string' ? decoded.user_id : undefined,
      algorithm:
        typeof decoded.algorithm === 'string' ? decoded.algorithm : undefined,
    };
  } catch {
    return null;
  }
}

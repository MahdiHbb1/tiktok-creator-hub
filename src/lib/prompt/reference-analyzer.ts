import { z } from 'zod';
import {
  validateTikTokReferenceUrl,
  type DnsLookupFn,
} from '@/lib/security/ssrf-guard';

const TIKTOK_OEMBED_ENDPOINT = 'https://www.tiktok.com/oembed';
const MAX_REDIRECT_HOPS = 2;
const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_BYTES = 256 * 1024;

export type ExtractTikTokReferenceResult =
  | { status: 'ok'; title: string; author?: string; caption?: string }
  | { status: 'blocked_fallback_required'; reason: string };

export interface ReferenceAnalyzerDeps {
  fetchFn?: typeof fetch;
  lookupFn?: DnsLookupFn;
  timeoutMs?: number;
  maxBytes?: number;
}

const TikTokOEmbedSchema = z.object({
  title: z.string().optional(),
  author_name: z.string().optional(),
});

function isRedirectStatus(status: number): boolean {
  return status >= 300 && status < 400;
}

async function cancelBodySafely(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Ignore cancellation failures on already-closed streams.
  }
}

async function readResponseTextWithLimit(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; reason: string }> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const parsedLength = Number(contentLengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      await cancelBodySafely(response);
      return {
        ok: false,
        reason: 'TikTok oEmbed response exceeded maximum allowed size',
      };
    }
  }

  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      return {
        ok: false,
        reason: 'TikTok oEmbed response exceeded maximum allowed size',
      };
    }
    return { ok: true, text: new TextDecoder().decode(buffer) };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Best-effort stream cancel.
        }
        return {
          ok: false,
          reason: 'TikTok oEmbed response exceeded maximum allowed size',
        };
      }
      chunks.push(value);
    }
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, text: new TextDecoder().decode(combined) };
}

/**
 * Safely fetches public TikTok oEmbed metadata after enforcing strict anti-SSRF validation
 * on the input URL, oEmbed endpoint, and up to 2 manual redirect hops, falling back cleanly
 * when blocked, rate-limited, or unreachable.
 */
export async function extractTikTokReference(
  rawUrl: string,
  deps: ReferenceAnalyzerDeps = {},
): Promise<ExtractTikTokReferenceResult> {
  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = deps.maxBytes ?? DEFAULT_MAX_BYTES;

  let validatedInputUrl: URL;
  try {
    validatedInputUrl = await validateTikTokReferenceUrl(rawUrl, deps.lookupFn);
  } catch (err) {
    return {
      status: 'blocked_fallback_required',
      reason:
        err instanceof Error ? err.message : 'Invalid TikTok reference URL',
    };
  }

  const oembedUrl = new URL(TIKTOK_OEMBED_ENDPOINT);
  oembedUrl.searchParams.set('url', validatedInputUrl.toString());

  let currentUrl: string;
  try {
    const validatedOembedUrl = await validateTikTokReferenceUrl(
      oembedUrl.toString(),
      deps.lookupFn,
    );
    currentUrl = validatedOembedUrl.toString();
  } catch (err) {
    return {
      status: 'blocked_fallback_required',
      reason:
        err instanceof Error ? err.message : 'Blocked TikTok oEmbed target',
    };
  }

  try {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      const response = await fetchFn(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Accept: 'application/json',
          'User-Agent': 'TikTokCreatorHub/1.0',
        },
      });

      if (isRedirectStatus(response.status)) {
        await cancelBodySafely(response);
        if (hop === MAX_REDIRECT_HOPS) {
          return {
            status: 'blocked_fallback_required',
            reason: 'TikTok oEmbed exceeded maximum redirect hops',
          };
        }

        const location = response.headers.get('location');
        if (!location) {
          return {
            status: 'blocked_fallback_required',
            reason: 'TikTok oEmbed redirect missing location header',
          };
        }

        let resolvedTarget: string;
        try {
          resolvedTarget = new URL(location, currentUrl).toString();
        } catch {
          return {
            status: 'blocked_fallback_required',
            reason: 'Invalid redirect URL from TikTok oEmbed',
          };
        }

        try {
          const validatedRedirect = await validateTikTokReferenceUrl(
            resolvedTarget,
            deps.lookupFn,
          );
          currentUrl = validatedRedirect.toString();
        } catch (err) {
          return {
            status: 'blocked_fallback_required',
            reason:
              err instanceof Error
                ? `Blocked unsafe redirect: ${err.message}`
                : 'Blocked unsafe redirect target',
          };
        }
        continue;
      }

      // Handles 403, 429, 404, 5xx uniformly by falling back instead of throwing
      if (!response.ok) {
        await cancelBodySafely(response);
        return {
          status: 'blocked_fallback_required',
          reason: `TikTok oEmbed returned HTTP ${response.status}`,
        };
      }

      const bodyResult = await readResponseTextWithLimit(response, maxBytes);
      if (!bodyResult.ok) {
        return {
          status: 'blocked_fallback_required',
          reason: bodyResult.reason,
        };
      }

      let rawJson: unknown;
      try {
        rawJson = JSON.parse(bodyResult.text);
      } catch {
        return {
          status: 'blocked_fallback_required',
          reason: 'TikTok oEmbed returned malformed JSON',
        };
      }

      const parsed = TikTokOEmbedSchema.safeParse(rawJson);
      if (!parsed.success) {
        return {
          status: 'blocked_fallback_required',
          reason: 'TikTok oEmbed returned unexpected payload shape',
        };
      }

      const cleanTitle = parsed.data.title?.trim() ?? '';
      const cleanAuthor = parsed.data.author_name?.trim() ?? '';

      if (!cleanTitle && !cleanAuthor) {
        return {
          status: 'blocked_fallback_required',
          reason: 'TikTok oEmbed returned empty metadata',
        };
      }

      return {
        status: 'ok',
        title: cleanTitle || cleanAuthor,
        ...(cleanAuthor ? { author: cleanAuthor } : {}),
        ...(cleanTitle ? { caption: cleanTitle } : {}),
      };
    }

    return {
      status: 'blocked_fallback_required',
      reason: 'TikTok oEmbed exceeded maximum redirect hops',
    };
  } catch (err) {
    return {
      status: 'blocked_fallback_required',
      reason:
        err instanceof Error
          ? `TikTok oEmbed fetch failed: ${err.message}`
          : 'TikTok oEmbed fetch failed',
    };
  }
}

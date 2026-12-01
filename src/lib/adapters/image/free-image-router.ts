import { assertCostGate } from '@/lib/env';
import type {
  GeneratedKeyframe,
  ImageMime,
  ImageRouterDeps,
} from './types';

const DEFAULT_TIMEOUT_MS = 20_000;
const FREE_PROVIDERS = new Set(['free', 'pollinations', 'cloudflare_flux']);

function detectImageMime(bytes: Uint8Array): ImageMime | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  return null;
}

async function tryPollinations(
  prompt: string,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<GeneratedKeyframe | null> {
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=768&height=1344&model=flux&nologo=true`;
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return null;
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    const mime = detectImageMime(bytes);
    if (!mime) {
      return null;
    }
    return {
      bytes,
      mime,
      provider: 'pollinations',
      layoutMode: 'native_9_16',
    };
  } catch {
    return null;
  }
}

async function extractCloudflareImageBytes(res: Response): Promise<Uint8Array | null> {
  const contentType = res.headers.get('content-type')?.toLowerCase() ?? '';
  if (contentType.includes('application/json')) {
    const payload = (await res.json()) as {
      result?: { image?: unknown };
    };
    const b64 = payload?.result?.image;
    if (typeof b64 !== 'string' || !b64.trim()) {
      return null;
    }
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  return new Uint8Array(await res.arrayBuffer());
}

async function tryCloudflareFlux(
  prompt: string,
  fetchFn: typeof fetch,
  accountId: string,
  apiToken: string,
  timeoutMs: number,
): Promise<GeneratedKeyframe | null> {
  const safeAccountId = accountId.trim();
  if (!safeAccountId || /[^a-zA-Z0-9_-]/.test(safeAccountId)) {
    return null;
  }

  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(safeAccountId)}/ai/run/@cf/black-forest-labs/flux-1-schnell`;
  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return null;
    }
    const bytes = await extractCloudflareImageBytes(res);
    if (!bytes) {
      return null;
    }
    const mime = detectImageMime(bytes);
    if (!mime) {
      return null;
    }
    return {
      bytes,
      mime,
      provider: 'cloudflare_flux',
      layoutMode: 'blur_backdrop',
    };
  } catch {
    return null;
  }
}

/**
 * Generates a free Rp0 keyframe image, preferring native 9:16 Pollinations.ai
 * and falling back to Cloudflare Workers AI FLUX-1-schnell (`blur_backdrop`).
 */
export async function generateFreeKeyframe(
  prompt: string,
  deps?: ImageRouterDeps,
): Promise<GeneratedKeyframe> {
  if (
    deps?.requestedProvider &&
    !FREE_PROVIDERS.has(deps.requestedProvider.trim().toLowerCase())
  ) {
    assertCostGate(deps.requestedProvider, deps.env);
  }

  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) {
    throw new Error('Image prompt must not be empty');
  }

  const fetchFn = deps?.fetchFn ?? fetch;
  const rawTimeout = deps?.timeoutMs;
  const timeoutMs =
    typeof rawTimeout === 'number' && Number.isFinite(rawTimeout) && rawTimeout > 0
      ? Math.max(100, Math.round(rawTimeout))
      : DEFAULT_TIMEOUT_MS;

  const primary = await tryPollinations(cleanPrompt, fetchFn, timeoutMs);
  if (primary) {
    return primary;
  }

  const cfAccountId =
    deps?.cfAccountId?.trim() || process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || '';
  const cfApiToken =
    deps?.cfApiToken?.trim() || process.env.CLOUDFLARE_API_TOKEN?.trim() || '';

  if (cfAccountId && cfApiToken) {
    const fallback = await tryCloudflareFlux(
      cleanPrompt,
      fetchFn,
      cfAccountId,
      cfApiToken,
      timeoutMs,
    );
    if (fallback) {
      return fallback;
    }
  }

  throw new Error('All free image generation providers failed');
}

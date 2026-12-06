import { assertCostGate } from '@/lib/env';
import type {
  GeneratedKeyframe,
  ImageMime,
  ImageRouterDeps,
} from './types';

const DEFAULT_TIMEOUT_MS = 20_000;
const FREE_PROVIDERS = new Set(['free', 'pollinations', 'cloudflare_flux']);
const SAFE_MODEL_SLUG_RE = /^[A-Za-z0-9._:/-]{3,100}$/;
const ALLOWED_FAL_OUTPUT_HOST_RE = /(?:^|\.)(?:fal\.media|fal\.run|fal-cdn\.net|storage\.googleapis\.com)$/i;
const ALLOWED_REPLICATE_OUTPUT_HOST_RE = /(?:^|\.)(?:replicate\.delivery|replicate\.com|pbxt\.replicate\.delivery)$/i;

function assertAllowedHttpsDownloadUrl(
  rawUrl: string,
  hostPattern: RegExp,
): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') {
      return null;
    }
    if (!hostPattern.test(parsed.hostname)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

async function tryFalFlux(
  prompt: string,
  fetchFn: typeof fetch,
  apiKey: string,
  model: string | null | undefined,
  timeoutMs: number,
): Promise<GeneratedKeyframe | null> {
  const safeModel =
    model && SAFE_MODEL_SLUG_RE.test(model.trim())
      ? model.trim()
      : 'fal-ai/flux/schnell';
  const endpoint = `https://fal.run/${safeModel.replace(/^\/+/, '')}`;
  try {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Key ${apiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt,
        image_size: { width: 768, height: 1344 },
        num_images: 1,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return null;
    }
    const payload = (await res.json()) as {
      images?: Array<{ url?: unknown }>;
    };
    const rawUrl = payload?.images?.[0]?.url;
    if (typeof rawUrl !== 'string') {
      return null;
    }
    const safeUrl = assertAllowedHttpsDownloadUrl(
      rawUrl,
      ALLOWED_FAL_OUTPUT_HOST_RE,
    );
    if (!safeUrl) {
      return null;
    }
    const imgRes = await fetchFn(safeUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!imgRes.ok) {
      return null;
    }
    const bytes = new Uint8Array(await imgRes.arrayBuffer());
    const mime = detectImageMime(bytes);
    if (!mime) {
      return null;
    }
    return {
      bytes,
      mime,
      provider: 'fal_flux',
      layoutMode: 'native_9_16',
    };
  } catch {
    return null;
  }
}

async function tryReplicateFlux(
  prompt: string,
  fetchFn: typeof fetch,
  apiKey: string,
  model: string | null | undefined,
  timeoutMs: number,
): Promise<GeneratedKeyframe | null> {
  const safeModel =
    model && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(model.trim())
      ? model.trim()
      : 'black-forest-labs/flux-schnell';
  const endpoint = `https://api.replicate.com/v1/models/${safeModel}/predictions`;
  try {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        'Content-Type': 'application/json',
        Prefer: 'wait=30',
      },
      body: JSON.stringify({
        input: {
          prompt,
          aspect_ratio: '9:16',
          output_format: 'jpg',
        },
      }),
      signal: AbortSignal.timeout(Math.max(timeoutMs, 25_000)),
    });
    if (!res.ok) {
      return null;
    }
    const payload = (await res.json()) as {
      output?: unknown;
    };
    const rawOutputUrl = Array.isArray(payload.output)
      ? payload.output[0]
      : payload.output;
    if (typeof rawOutputUrl !== 'string') {
      return null;
    }
    const safeUrl = assertAllowedHttpsDownloadUrl(
      rawOutputUrl,
      ALLOWED_REPLICATE_OUTPUT_HOST_RE,
    );
    if (!safeUrl) {
      return null;
    }
    const imgRes = await fetchFn(safeUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!imgRes.ok) {
      return null;
    }
    const bytes = new Uint8Array(await imgRes.arrayBuffer());
    const mime = detectImageMime(bytes);
    if (!mime) {
      return null;
    }
    return {
      bytes,
      mime,
      provider: 'replicate_flux',
      layoutMode: 'native_9_16',
    };
  } catch {
    return null;
  }
}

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

  if (deps?.byokFalKey?.trim()) {
    const falImg = await tryFalFlux(
      cleanPrompt,
      fetchFn,
      deps.byokFalKey,
      deps.byokFalModel,
      timeoutMs,
    );
    if (falImg) {
      return falImg;
    }
  }

  if (deps?.byokReplicateKey?.trim()) {
    const replicateImg = await tryReplicateFlux(
      cleanPrompt,
      fetchFn,
      deps.byokReplicateKey,
      deps.byokReplicateModel,
      timeoutMs,
    );
    if (replicateImg) {
      return replicateImg;
    }
  }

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

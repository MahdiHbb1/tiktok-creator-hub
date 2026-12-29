export type StockVideoProvider = 'pexels' | 'pixabay';

export interface StockVerticalVideoResult {
  downloadUrl: string;
  provider: StockVideoProvider;
  width: number;
  height: number;
  durationSec: number;
}

export interface StockVideoRouterDeps {
  pexelsApiKey?: string;
  pixabayApiKey?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024;
const ALLOWED_STOCK_VIDEO_HOSTS_RE =
  /(?:^|\.)(?:videos\.pexels\.com|player\.vimeo\.com|cdn\.pixabay\.com|pixabay\.com|vimeo\.com)$/i;

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'of',
  'in',
  'on',
  'at',
  'for',
  'to',
  'with',
  'by',
  'from',
  'vertical',
  'portrait',
  '9:16',
  'cinematic',
  'ultra',
  'detailed',
  'photo',
  'image',
  'style',
  'shot',
  'lighting',
  'yang',
  'dan',
  'atau',
  'dengan',
  'untuk',
  'dari',
  'pada',
  'video',
  'klip',
]);

/**
 * Extracts a concise 2–5 keyword search query for vertical stock footage APIs.
 */
export function buildStockSearchKeywords(rawPrompt: string): string {
  const words = rawPrompt
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  const unique = Array.from(new Set(words)).slice(0, 5);
  return unique.join(' ').trim();
}

export function isAllowedStockVideoUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') {
      return false;
    }
    return ALLOWED_STOCK_VIDEO_HOSTS_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

interface PexelsVideoFile {
  link?: unknown;
  file_type?: unknown;
  width?: unknown;
  height?: unknown;
}

interface PexelsVideoItem {
  duration?: unknown;
  video_files?: PexelsVideoFile[];
}

async function tryPexelsVerticalVideo(
  query: string,
  apiKey: string,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<StockVerticalVideoResult | null> {
  const endpoint = `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=portrait&per_page=5&size=medium`;
  try {
    const res = await fetchFn(endpoint, {
      method: 'GET',
      headers: { Authorization: apiKey.trim() },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return null;
    }
    const payload = (await res.json()) as { videos?: PexelsVideoItem[] };
    const videos = Array.isArray(payload.videos) ? payload.videos : [];

    for (const video of videos) {
      const files = Array.isArray(video.video_files) ? video.video_files : [];
      const candidates = files
        .filter((f) => {
          const w = Number(f.width);
          const h = Number(f.height);
          return (
            f.file_type === 'video/mp4' &&
            typeof f.link === 'string' &&
            isAllowedStockVideoUrl(f.link) &&
            Number.isFinite(w) &&
            Number.isFinite(h) &&
            h >= w &&
            w >= 540 &&
            w <= 1440
          );
        })
        .sort((a, b) => {
          const distA = Math.abs(Number(a.width) - 1080);
          const distB = Math.abs(Number(b.width) - 1080);
          return distA - distB;
        });

      const best = candidates[0];
      if (best && typeof best.link === 'string') {
        return {
          downloadUrl: best.link,
          provider: 'pexels',
          width: Number(best.width),
          height: Number(best.height),
          durationSec: Math.max(1, Number(video.duration) || 5),
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

interface PixabayVideoRendition {
  url?: unknown;
  width?: unknown;
  height?: unknown;
}

interface PixabayVideoHit {
  duration?: unknown;
  videos?: {
    large?: PixabayVideoRendition;
    medium?: PixabayVideoRendition;
    small?: PixabayVideoRendition;
  };
}

async function tryPixabayVerticalVideo(
  query: string,
  apiKey: string,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<StockVerticalVideoResult | null> {
  const endpoint = `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey.trim())}&q=${encodeURIComponent(query)}&per_page=5`;
  try {
    const res = await fetchFn(endpoint, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return null;
    }
    const payload = (await res.json()) as { hits?: PixabayVideoHit[] };
    const hits = Array.isArray(payload.hits) ? payload.hits : [];

    // Prefer portrait hits first, then fall back to clean HD landscape clips (cropped/framed in worker).
    const sortedHits = [...hits].sort((a, b) => {
      const aPortrait =
        Number(a.videos?.medium?.height ?? 0) >=
        Number(a.videos?.medium?.width ?? 1);
      const bPortrait =
        Number(b.videos?.medium?.height ?? 0) >=
        Number(b.videos?.medium?.width ?? 1);
      return Number(bPortrait) - Number(aPortrait);
    });

    for (const hit of sortedHits) {
      for (const size of ['medium', 'large', 'small'] as const) {
        const rendition = hit.videos?.[size];
        const rawUrl = rendition?.url;
        if (typeof rawUrl === 'string' && isAllowedStockVideoUrl(rawUrl)) {
          return {
            downloadUrl: rawUrl,
            provider: 'pixabay',
            width: Number(rendition?.width) || 720,
            height: Number(rendition?.height) || 1280,
            durationSec: Math.max(1, Number(hit.duration) || 5),
          };
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Searches free vertical HD stock B-roll video (Pexels -> Pixabay) using SSRF-safe host allowlists.
 */
export async function searchFreeVerticalStockVideo(
  rawPrompt: string,
  deps?: StockVideoRouterDeps,
): Promise<StockVerticalVideoResult | null> {
  const query = buildStockSearchKeywords(rawPrompt);
  if (!query) {
    return null;
  }

  const fetchFn = deps?.fetchFn ?? fetch;
  const timeoutMs = deps?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pexelsKey =
    deps?.pexelsApiKey?.trim() || process.env.PEXELS_API_KEY?.trim() || '';
  const pixabayKey =
    deps?.pixabayApiKey?.trim() || process.env.PIXABAY_API_KEY?.trim() || '';

  if (pexelsKey) {
    const pexelsHit = await tryPexelsVerticalVideo(
      query,
      pexelsKey,
      fetchFn,
      timeoutMs,
    );
    if (pexelsHit) {
      return pexelsHit;
    }
  }

  if (pixabayKey) {
    const pixabayHit = await tryPixabayVerticalVideo(
      query,
      pixabayKey,
      fetchFn,
      timeoutMs,
    );
    if (pixabayHit) {
      return pixabayHit;
    }
  }

  return null;
}

/**
 * Safely downloads an allowlisted stock MP4 clip capped at 15 MB for ephemeral job storage.
 */
export async function downloadStockVideoBytes(
  rawUrl: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 20_000,
): Promise<Uint8Array | null> {
  if (!isAllowedStockVideoUrl(rawUrl)) {
    return null;
  }
  try {
    const res = await fetchFn(rawUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return null;
    }
    const contentLength = Number(res.headers.get('content-length') ?? 0);
    if (contentLength > MAX_DOWNLOAD_BYTES) {
      return null;
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength < 1024 || bytes.byteLength > MAX_DOWNLOAD_BYTES) {
      return null;
    }
    return bytes;
  } catch {
    return null;
  }
}

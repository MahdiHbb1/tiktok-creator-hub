import type { AppEnv } from '@/lib/env';

export type ImageProvider = 'pollinations' | 'cloudflare_flux';
export type ImageLayoutMode = 'native_9_16' | 'blur_backdrop';
export type ImageMime = 'image/jpeg' | 'image/png';

export interface GeneratedKeyframe {
  bytes: Uint8Array;
  mime: ImageMime;
  provider: ImageProvider;
  layoutMode: ImageLayoutMode;
}

export interface ImageRouterDeps {
  fetchFn?: typeof fetch;
  cfAccountId?: string;
  cfApiToken?: string;
  timeoutMs?: number;
  requestedProvider?: string;
  env?: Pick<AppEnv, 'ENABLE_PAID_PROVIDERS'>;
}

import { z } from 'zod';

const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const optionalNonEmptyString = z.preprocess(
  emptyToUndefined,
  z.string().min(1).optional(),
);

const envSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  GEMINI_API_KEY: z.string().min(1),
  GEMINI_MODEL: optionalNonEmptyString,
  APP_SIGNING_SECRET: z.string().min(32),
  TOKEN_ENCRYPTION_KEY: z
    .string()
    .regex(
      /^[0-9a-fA-F]{64}$/,
      'TOKEN_ENCRYPTION_KEY must be 64 hex chars (256-bit)',
    ),
  RENDER_CALLBACK_SECRET: z.string().min(32),
  TELEGRAM_BOT_TOKEN: z.string().min(1),
  TELEGRAM_BOT_USERNAME: optionalNonEmptyString,
  TELEGRAM_WEBHOOK_SECRET: z.string().min(1),
  CRON_SECRET: z.string().min(1),
  NEXT_PUBLIC_APP_URL: z.string().url(),
  ENABLE_PAID_PROVIDERS: z.preprocess(
    emptyToUndefined,
    z
      .enum(['true', 'false'])
      .default('false')
      .transform((val) => val === 'true'),
  ),
  CLOUDFLARE_ACCOUNT_ID: optionalNonEmptyString,
  CLOUDFLARE_API_TOKEN: optionalNonEmptyString,
  GITHUB_TOKEN: optionalNonEmptyString,
  GITHUB_REPO: optionalNonEmptyString,
  // Free HD Stock B-Roll Video & Expressive Gemini TTS
  GEMINI_TTS_MODEL: optionalNonEmptyString,
  PEXELS_API_KEY: optionalNonEmptyString,
  PIXABAY_API_KEY: optionalNonEmptyString,
  // Fase 2: Midtrans Billing, QRIS Pribadi & Optional Paid AI Providers
  MIDTRANS_SERVER_KEY: optionalNonEmptyString,
  MIDTRANS_CLIENT_KEY: optionalNonEmptyString,
  MIDTRANS_IS_PRODUCTION: z.preprocess(
    emptyToUndefined,
    z
      .enum(['true', 'false'])
      .transform((val) => val === 'true')
      .optional(),
  ),
  QRIS_STATIC_PAYLOAD: optionalNonEmptyString,
  QRIS_MERCHANT_NAME: optionalNonEmptyString,
  QRIS_IMAGE_URL: optionalNonEmptyString,
  ADMIN_TELEGRAM_CHAT_ID: optionalNonEmptyString,
  ELEVENLABS_API_KEY: optionalNonEmptyString,
  FISH_AUDIO_API_KEY: optionalNonEmptyString,
  OPENAI_API_KEY: optionalNonEmptyString,
  FAL_API_KEY: optionalNonEmptyString,
  REPLICATE_API_TOKEN: optionalNonEmptyString,
  // Fase B: 1-Click Social OAuth (TikTok, Instagram, Facebook, Threads, X)
  TIKTOK_CLIENT_KEY: optionalNonEmptyString,
  TIKTOK_CLIENT_SECRET: optionalNonEmptyString,
  META_APP_ID: optionalNonEmptyString,
  META_APP_SECRET: optionalNonEmptyString,
  THREADS_APP_ID: optionalNonEmptyString,
  THREADS_APP_SECRET: optionalNonEmptyString,
  X_CLIENT_ID: optionalNonEmptyString,
  X_CLIENT_SECRET: optionalNonEmptyString,
});

export type AppEnv = z.infer<typeof envSchema>;

/**
 * Validates and returns typed runtime environment configuration.
 */
export function getEnv(
  raw: Record<string, string | undefined> = process.env,
): AppEnv {
  return envSchema.parse(raw);
}

/**
 * Hard Cost Gate: blocks paid external adapters before network I/O unless explicitly enabled.
 */
export function assertCostGate(
  providerName: string,
  env?: Pick<AppEnv, 'ENABLE_PAID_PROVIDERS'>,
): void {
  const paidEnabled = env
    ? env.ENABLE_PAID_PROVIDERS
    : process.env.ENABLE_PAID_PROVIDERS === 'true';

  if (!paidEnabled) {
    throw new Error(
      `Cost Gate: paid provider "${providerName}" blocked while ENABLE_PAID_PROVIDERS=false`,
    );
  }
}

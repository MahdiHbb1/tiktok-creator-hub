import { describe, it, expect } from 'vitest';
import { getEnv, assertCostGate } from '@/lib/env';

const VALID_BASE_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://demo.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  GEMINI_API_KEY: 'gem',
  APP_SIGNING_SECRET: 'a'.repeat(32),
  TOKEN_ENCRYPTION_KEY: 'b'.repeat(64),
  RENDER_CALLBACK_SECRET: 'c'.repeat(32),
  TELEGRAM_BOT_TOKEN: 'bot',
  TELEGRAM_WEBHOOK_SECRET: 'whsec',
  CRON_SECRET: 'cronsec',
  NEXT_PUBLIC_APP_URL: 'https://example.vercel.app',
};

describe('env & Cost Gate', () => {
  it('defaults ENABLE_PAID_PROVIDERS to false and blocks paid providers', () => {
    const env = getEnv(VALID_BASE_ENV);
    expect(env.ENABLE_PAID_PROVIDERS).toBe(false);
    expect(() => assertCostGate('veo-paid', env)).toThrow(/Cost Gate/i);
    expect(() => assertCostGate('veo-paid', env)).toThrow(
      'Cost Gate: paid provider "veo-paid" blocked while ENABLE_PAID_PROVIDERS=false',
    );
  });

  it('allows paid providers only when ENABLE_PAID_PROVIDERS is true', () => {
    const env = getEnv({
      ...VALID_BASE_ENV,
      ENABLE_PAID_PROVIDERS: 'true',
      CLOUDFLARE_ACCOUNT_ID: 'cf-acc',
      CLOUDFLARE_API_TOKEN: 'cf-tok',
      GITHUB_TOKEN: 'gh-tok',
      GITHUB_REPO: 'owner/repo',
    });
    expect(env.ENABLE_PAID_PROVIDERS).toBe(true);
    expect(env.CLOUDFLARE_ACCOUNT_ID).toBe('cf-acc');
    expect(env.GITHUB_REPO).toBe('owner/repo');
    expect(() => assertCostGate('veo-paid', env)).not.toThrow();
  });

  it('rejects TOKEN_ENCRYPTION_KEY shorter than 64 hex chars (256-bit)', () => {
    expect(() =>
      getEnv({ ...VALID_BASE_ENV, TOKEN_ENCRYPTION_KEY: 'short' }),
    ).toThrow();
  });

  it('rejects non-hex TOKEN_ENCRYPTION_KEY even when 64 chars', () => {
    expect(() =>
      getEnv({ ...VALID_BASE_ENV, TOKEN_ENCRYPTION_KEY: 'z'.repeat(64) }),
    ).toThrow();
  });

  it('rejects APP_SIGNING_SECRET and RENDER_CALLBACK_SECRET shorter than 32 chars', () => {
    expect(() =>
      getEnv({ ...VALID_BASE_ENV, APP_SIGNING_SECRET: 'too-short' }),
    ).toThrow();
    expect(() =>
      getEnv({ ...VALID_BASE_ENV, RENDER_CALLBACK_SECRET: 'too-short' }),
    ).toThrow();
  });
});

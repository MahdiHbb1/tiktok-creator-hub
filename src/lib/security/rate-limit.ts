import type { SupabaseClient } from '@supabase/supabase-js';

const DEFAULT_MAX_ATTEMPTS = 10;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000;

export interface RateLimitRecord {
  key: string;
  attempts: number;
  windowStart: Date;
  lockedUntil: Date | null;
}

export interface ConsumeAtomicParams {
  key: string;
  maxAttempts: number;
  windowMs: number;
  now: Date;
}

export interface RateLimitStore {
  get(key: string): Promise<RateLimitRecord | null>;
  set(record: RateLimitRecord): Promise<void>;
  consumeAtomic?(params: ConsumeAtomicParams): Promise<RateLimitDecision>;
}

export interface RateLimitOptions {
  maxAttempts?: number;
  windowMs?: number;
  now?: Date;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSec?: number;
}

interface AuthRateLimitRow {
  key: string;
  attempts: number;
  window_start: string;
  locked_until: string | null;
}

interface ConsumeRateLimitRpcRow {
  allowed: boolean;
  remaining: number;
  retry_after_sec: number | null;
}

export interface SupabaseRateLimitClient {
  rpc(
    fn: 'consume_auth_rate_limit',
    params: {
      p_key: string;
      p_max_attempts: number;
      p_window_ms: number;
      p_now: string;
    },
  ): PromiseLike<{
    data: ConsumeRateLimitRpcRow[] | ConsumeRateLimitRpcRow | null;
    error: unknown;
  }>;
  from(table: 'auth_rate_limits'): {
    select(columns: string): {
      eq(
        column: string,
        value: string,
      ): {
        maybeSingle(): PromiseLike<{
          data: AuthRateLimitRow | null;
          error: unknown;
        }>;
      };
    };
    upsert(
      row: AuthRateLimitRow,
      options?: { onConflict?: string },
    ): PromiseLike<{ error: unknown }>;
  };
}

/**
 * In-memory RateLimitStore for unit tests and local isolation.
 */
export function createInMemoryRateLimitStore(): RateLimitStore {
  const records = new Map<string, RateLimitRecord>();
  return {
    async get(key: string): Promise<RateLimitRecord | null> {
      const rec = records.get(key);
      if (!rec) return null;
      return {
        key: rec.key,
        attempts: rec.attempts,
        windowStart: new Date(rec.windowStart.getTime()),
        lockedUntil: rec.lockedUntil
          ? new Date(rec.lockedUntil.getTime())
          : null,
      };
    },
    async set(record: RateLimitRecord): Promise<void> {
      records.set(record.key, {
        key: record.key,
        attempts: record.attempts,
        windowStart: new Date(record.windowStart.getTime()),
        lockedUntil: record.lockedUntil
          ? new Date(record.lockedUntil.getTime())
          : null,
      });
    },
  };
}

/**
 * Postgres-backed RateLimitStore targeting `public.auth_rate_limits` via Supabase service client.
 */
export function createPostgresRateLimitStore(
  supabase: SupabaseClient | SupabaseRateLimitClient,
): RateLimitStore {
  const client = supabase as SupabaseRateLimitClient;
  return {
    async get(key: string): Promise<RateLimitRecord | null> {
      const { data, error } = await client
        .from('auth_rate_limits')
        .select('key, attempts, window_start, locked_until')
        .eq('key', key)
        .maybeSingle();

      if (error) {
        throw error;
      }
      if (!data) {
        return null;
      }

      return {
        key: data.key,
        attempts: data.attempts,
        windowStart: new Date(data.window_start),
        lockedUntil: data.locked_until ? new Date(data.locked_until) : null,
      };
    },
    async set(record: RateLimitRecord): Promise<void> {
      const { error } = await client.from('auth_rate_limits').upsert(
        {
          key: record.key,
          attempts: record.attempts,
          window_start: record.windowStart.toISOString(),
          locked_until: record.lockedUntil
            ? record.lockedUntil.toISOString()
            : null,
        },
        { onConflict: 'key' },
      );

      if (error) {
        throw error;
      }
    },
    async consumeAtomic({
      key,
      maxAttempts,
      windowMs,
      now,
    }: ConsumeAtomicParams): Promise<RateLimitDecision> {
      const { data, error } = await client.rpc('consume_auth_rate_limit', {
        p_key: key,
        p_max_attempts: maxAttempts,
        p_window_ms: windowMs,
        p_now: now.toISOString(),
      });

      if (error) {
        throw error;
      }

      const row = Array.isArray(data) ? data[0] : data;
      if (!row) {
        throw new Error('consume_auth_rate_limit returned no row');
      }

      return row.retry_after_sec !== null && row.retry_after_sec !== undefined
        ? {
            allowed: row.allowed,
            remaining: row.remaining,
            retryAfterSec: row.retry_after_sec,
          }
        : {
            allowed: row.allowed,
            remaining: row.remaining,
          };
    },
  };
}

/**
 * Evaluates and updates a sliding/fixed-window rate limit counter with lockout enforcement.
 */
export async function checkRateLimit(
  store: RateLimitStore,
  key: string,
  opts?: RateLimitOptions,
): Promise<RateLimitDecision> {
  if (!key) {
    throw new Error('Rate limit key must not be empty');
  }
  const maxAttempts = opts?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const windowMs = opts?.windowMs ?? DEFAULT_WINDOW_MS;
  const now = opts?.now ?? new Date();

  if (maxAttempts <= 0 || windowMs <= 0) {
    throw new Error('maxAttempts and windowMs must be positive numbers');
  }

  if (store.consumeAtomic) {
    return store.consumeAtomic({ key, maxAttempts, windowMs, now });
  }

  const nowMs = now.getTime();
  const existing = await store.get(key);

  if (existing?.lockedUntil && nowMs < existing.lockedUntil.getTime()) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((existing.lockedUntil.getTime() - nowMs) / 1000),
    );
    return { allowed: false, remaining: 0, retryAfterSec };
  }

  const windowExpired =
    !existing ||
    nowMs - existing.windowStart.getTime() >= windowMs ||
    (existing.lockedUntil !== null &&
      nowMs >= existing.lockedUntil.getTime());

  if (windowExpired) {
    await store.set({
      key,
      attempts: 1,
      windowStart: now,
      lockedUntil: null,
    });
    return { allowed: true, remaining: maxAttempts - 1 };
  }

  if (existing.attempts >= maxAttempts) {
    const lockedUntil = new Date(existing.windowStart.getTime() + windowMs);
    await store.set({
      key,
      attempts: existing.attempts,
      windowStart: existing.windowStart,
      lockedUntil,
    });
    const retryAfterSec = Math.max(
      1,
      Math.ceil((lockedUntil.getTime() - nowMs) / 1000),
    );
    return { allowed: false, remaining: 0, retryAfterSec };
  }

  const nextAttempts = existing.attempts + 1;
  await store.set({
    key,
    attempts: nextAttempts,
    windowStart: existing.windowStart,
    lockedUntil: null,
  });

  return {
    allowed: true,
    remaining: Math.max(0, maxAttempts - nextAttempts),
  };
}

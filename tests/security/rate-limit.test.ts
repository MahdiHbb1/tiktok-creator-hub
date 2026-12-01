import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  checkRateLimit,
  createInMemoryRateLimitStore,
  createPostgresRateLimitStore,
} from '@/lib/security/rate-limit';

// Compile-time check that a real SupabaseClient is assignable to createPostgresRateLimitStore
const _acceptsRealSupabaseClient = (client: SupabaseClient) =>
  createPostgresRateLimitStore(client);
void _acceptsRealSupabaseClient;

describe('rate-limit', () => {
  it('blocks after 10 attempts within 15 minutes and resets after window', async () => {
    const store = createInMemoryRateLimitStore();
    const t0 = new Date('2026-11-27T00:00:00Z');
    for (let i = 0; i < 10; i++) {
      const res = await checkRateLimit(store, 'login:ip1', { now: t0 });
      expect(res.allowed).toBe(true);
      expect(res.remaining).toBe(9 - i);
    }
    const blocked = await checkRateLimit(store, 'login:ip1', { now: t0 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSec).toBe(15 * 60);

    const tLater = new Date(t0.getTime() + 16 * 60 * 1000);
    const afterReset = await checkRateLimit(store, 'login:ip1', { now: tLater });
    expect(afterReset.allowed).toBe(true);
    expect(afterReset.remaining).toBe(9);
  });

  it('uses atomic Postgres RPC consume_auth_rate_limit without separate read/write round-trips', async () => {
    const rows = new Map<
      string,
      {
        key: string;
        attempts: number;
        windowStartMs: number;
        lockedUntilMs: number | null;
      }
    >();
    const rpcCalls: Array<{
      fn: string;
      params: {
        p_key: string;
        p_max_attempts: number;
        p_window_ms: number;
        p_now: string;
      };
    }> = [];
    let fromCalls = 0;

    const fakeSupabase = {
      async rpc(
        fn: 'consume_auth_rate_limit',
        params: {
          p_key: string;
          p_max_attempts: number;
          p_window_ms: number;
          p_now: string;
        },
      ) {
        rpcCalls.push({ fn, params });
        const nowMs = new Date(params.p_now).getTime();
        const existing = rows.get(params.p_key);

        if (existing?.lockedUntilMs !== null && existing && nowMs < existing.lockedUntilMs) {
          return {
            data: [
              {
                allowed: false,
                remaining: 0,
                retry_after_sec: Math.max(
                  1,
                  Math.ceil((existing.lockedUntilMs - nowMs) / 1000),
                ),
              },
            ],
            error: null,
          };
        }

        const expired =
          !existing ||
          nowMs - existing.windowStartMs >= params.p_window_ms ||
          (existing.lockedUntilMs !== null && nowMs >= existing.lockedUntilMs);

        if (expired) {
          rows.set(params.p_key, {
            key: params.p_key,
            attempts: 1,
            windowStartMs: nowMs,
            lockedUntilMs: null,
          });
          return {
            data: [
              {
                allowed: true,
                remaining: params.p_max_attempts - 1,
                retry_after_sec: null,
              },
            ],
            error: null,
          };
        }

        if (existing.attempts >= params.p_max_attempts) {
          const lockedUntilMs = existing.windowStartMs + params.p_window_ms;
          rows.set(params.p_key, {
            ...existing,
            lockedUntilMs,
          });
          return {
            data: [
              {
                allowed: false,
                remaining: 0,
                retry_after_sec: Math.max(
                  1,
                  Math.ceil((lockedUntilMs - nowMs) / 1000),
                ),
              },
            ],
            error: null,
          };
        }

        const nextAttempts = existing.attempts + 1;
        rows.set(params.p_key, {
          ...existing,
          attempts: nextAttempts,
          lockedUntilMs: null,
        });
        return {
          data: [
            {
              allowed: true,
              remaining: params.p_max_attempts - nextAttempts,
              retry_after_sec: null,
            },
          ],
          error: null,
        };
      },
      from() {
        fromCalls++;
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return { data: null, error: null };
                  },
                };
              },
            };
          },
          async upsert() {
            return { error: null };
          },
        };
      },
    };

    const store = createPostgresRateLimitStore(fakeSupabase);
    const t0 = new Date('2026-11-27T01:00:00Z');

    expect((await checkRateLimit(store, 'otp:user1', { maxAttempts: 2, now: t0 })).allowed).toBe(
      true,
    );
    expect((await checkRateLimit(store, 'otp:user1', { maxAttempts: 2, now: t0 })).allowed).toBe(
      true,
    );
    const blocked = await checkRateLimit(store, 'otp:user1', { maxAttempts: 2, now: t0 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(15 * 60);
    expect(rows.get('otp:user1')?.lockedUntilMs).not.toBeNull();
    expect(rpcCalls).toHaveLength(3);
    expect(rpcCalls[0]?.fn).toBe('consume_auth_rate_limit');
    expect(fromCalls).toBe(0);
  });

  it('fails closed when Postgres RPC returns an error or empty result', async () => {
    const failingSupabase = {
      async rpc() {
        return { data: null, error: new Error('db unavailable') };
      },
      from() {
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return { data: null, error: null };
                  },
                };
              },
            };
          },
          async upsert() {
            return { error: null };
          },
        };
      },
    };

    const store = createPostgresRateLimitStore(failingSupabase);
    await expect(checkRateLimit(store, 'login:ip2')).rejects.toThrow('db unavailable');

    const emptySupabase = {
      ...failingSupabase,
      async rpc() {
        return { data: [], error: null };
      },
    };
    const emptyStore = createPostgresRateLimitStore(emptySupabase);
    await expect(checkRateLimit(emptyStore, 'login:ip3')).rejects.toThrow();
  });
});

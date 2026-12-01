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

  it('persists and enforces rate limits via Postgres store adapter', async () => {
    const rows = new Map<
      string,
      {
        key: string;
        attempts: number;
        window_start: string;
        locked_until: string | null;
      }
    >();

    const fakeSupabase = {
      from(table: string) {
        expect(table).toBe('auth_rate_limits');
        return {
          select() {
            return {
              eq(_col: string, key: string) {
                return {
                  async maybeSingle() {
                    return { data: rows.get(key) ?? null, error: null };
                  },
                };
              },
            };
          },
          async upsert(row: {
            key: string;
            attempts: number;
            window_start: string;
            locked_until: string | null;
          }) {
            rows.set(row.key, row);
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
    expect(rows.get('otp:user1')?.locked_until).not.toBeNull();
  });

  it('fails closed when Postgres store returns an error', async () => {
    const failingSupabase = {
      from() {
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return { data: null, error: new Error('db unavailable') };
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
  });
});

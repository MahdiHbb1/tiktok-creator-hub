import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  issueMagicLinkToken,
  redeemMagicLinkToken,
  createInMemoryNonceStore,
  createPostgresNonceStore,
  signSessionCookie,
  getSessionFromCookieHeader,
  resolveAuthContextWithDeps,
  UnauthorizedError,
  SESSION_COOKIE_NAME,
  ADMIN_ASSIST_COOKIE_NAME,
  signAssistCookie,
} from '@/lib/auth/session';

const SECRET = 'x'.repeat(32);

// Compile-time check that a real SupabaseClient is assignable to createPostgresNonceStore
const _acceptsRealSupabaseClient = (client: SupabaseClient) =>
  createPostgresNonceStore(client);
void _acceptsRealSupabaseClient;

describe('single-use magic links', () => {
  it('redeems once within 15 minutes and rejects replay or expiry with 401', async () => {
    const store = createInMemoryNonceStore();
    const t0 = new Date('2026-11-27T07:00:00Z');
    const tok = issueMagicLinkToken(
      { creatorId: 'c1', jobId: 'j1', jti: 'n1', now: t0 },
      SECRET,
    );
    await store.recordIssued(
      'n1',
      'c1',
      new Date(t0.getTime() + 15 * 60 * 1000),
    );

    const first = await redeemMagicLinkToken(
      tok,
      store,
      SECRET,
      new Date(t0.getTime() + 60_000),
    );
    expect(first).toEqual({ creatorId: 'c1', jobId: 'j1' });

    await expect(
      redeemMagicLinkToken(
        tok,
        store,
        SECRET,
        new Date(t0.getTime() + 120_000),
      ),
    ).rejects.toThrow(/used|replay/i);

    const tok2 = issueMagicLinkToken(
      { creatorId: 'c1', jobId: 'j1', jti: 'n2', now: t0 },
      SECRET,
    );
    await store.recordIssued(
      'n2',
      'c1',
      new Date(t0.getTime() + 15 * 60 * 1000),
    );
    await expect(
      redeemMagicLinkToken(
        tok2,
        store,
        SECRET,
        new Date(t0.getTime() + 16 * 60 * 1000),
      ),
    ).rejects.toThrow(/expired/i);
  });

  it('rejects tampered signature, wrong secret, and concurrent replay races', async () => {
    const store = createInMemoryNonceStore();
    const t0 = new Date('2026-11-27T07:00:00Z');
    const tok = issueMagicLinkToken(
      { creatorId: 'c1', jobId: 'j1', jti: 'n-race', now: t0 },
      SECRET,
    );
    await store.recordIssued(
      'n-race',
      'c1',
      new Date(t0.getTime() + 15 * 60 * 1000),
    );

    const tampered = tok.slice(0, -2) + (tok.endsWith('aa') ? 'bb' : 'aa');
    await expect(
      redeemMagicLinkToken(tampered, store, SECRET, t0),
    ).rejects.toBeInstanceOf(UnauthorizedError);

    await expect(
      redeemMagicLinkToken(tok, store, 'y'.repeat(32), t0),
    ).rejects.toBeInstanceOf(UnauthorizedError);

    const results = await Promise.allSettled([
      redeemMagicLinkToken(tok, store, SECRET, new Date(t0.getTime() + 1000)),
      redeemMagicLinkToken(tok, store, SECRET, new Date(t0.getTime() + 1000)),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });

  it('uses atomic conditional update in createPostgresNonceStore', async () => {
    const t0 = new Date('2026-11-27T07:00:00Z');
    const row = {
      jti: 'n-pg',
      creator_id: 'c1',
      expires_at: new Date(t0.getTime() + 15 * 60 * 1000).toISOString(),
      used_at: null as string | null,
    };

    const fakeSupabase = {
      from(table: string) {
        expect(table).toBe('magic_link_nonces');
        return {
          insert: async () => ({ error: null }),
          update(patch: { used_at: string }) {
            let filterJti = '';
            let filterCreator = '';
            let checkNull = false;
            let filterExpiresGt = '';
            const chain = {
              eq(col: string, val: string) {
                if (col === 'jti') filterJti = val;
                if (col === 'creator_id') filterCreator = val;
                return chain;
              },
              is(col: string, val: null) {
                if (col === 'used_at' && val === null) checkNull = true;
                return chain;
              },
              gt(col: string, val: string) {
                if (col === 'expires_at') filterExpiresGt = val;
                return chain;
              },
              select() {
                return {
                  async maybeSingle() {
                    if (
                      row.jti === filterJti &&
                      row.creator_id === filterCreator &&
                      (!checkNull || row.used_at === null) &&
                      new Date(row.expires_at).getTime() >
                        new Date(filterExpiresGt).getTime()
                    ) {
                      row.used_at = patch.used_at;
                      return { data: { ...row }, error: null };
                    }
                    return { data: null, error: null };
                  },
                };
              },
            };
            return chain;
          },
          select() {
            return {
              eq(_col: string, val: string) {
                return {
                  async maybeSingle() {
                    return {
                      data: row.jti === val ? { ...row } : null,
                      error: null,
                    };
                  },
                };
              },
            };
          },
        };
      },
    };

    const store = createPostgresNonceStore(fakeSupabase as never);
    const tok = issueMagicLinkToken(
      { creatorId: 'c1', jobId: 'j1', jti: 'n-pg', now: t0 },
      SECRET,
    );

    const ok = await redeemMagicLinkToken(
      tok,
      store,
      SECRET,
      new Date(t0.getTime() + 1000),
    );
    expect(ok).toEqual({ creatorId: 'c1', jobId: 'j1' });

    await expect(
      redeemMagicLinkToken(
        tok,
        store,
        SECRET,
        new Date(t0.getTime() + 2000),
      ),
    ).rejects.toThrow(/used|replay/i);
  });
});

describe('session cookie & resolveAuthContext', () => {
  it('signs and verifies 7-day session cookies and ignores spoofed creator_id headers/query', async () => {
    const t0 = new Date('2026-11-27T07:00:00Z');
    const cookieVal = signSessionCookie(
      { creatorId: 'c1', role: 'creator', now: t0 },
      SECRET,
    );

    const parsed = getSessionFromCookieHeader(
      `foo=bar; ${SESSION_COOKIE_NAME}=${cookieVal}`,
      SECRET,
      new Date(t0.getTime() + 6 * 24 * 60 * 60 * 1000),
    );
    expect(parsed?.creatorId).toBe('c1');

    const expired = getSessionFromCookieHeader(
      `${SESSION_COOKIE_NAME}=${cookieVal}`,
      SECRET,
      new Date(t0.getTime() + 7 * 24 * 60 * 60 * 1000 + 1000),
    );
    expect(expired).toBeNull();

    const req = new Request('https://app.test/api/jobs?creator_id=attacker', {
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${cookieVal}`,
        'x-creator-id': 'attacker',
      },
    });
    const ctx = await resolveAuthContextWithDeps(req, {
      secret: SECRET,
      now: new Date(t0.getTime() + 1000),
      getCreatorById: async (id) =>
        id === 'c1' ? { id: 'c1', role: 'creator', allow_admin_assist: false } : null,
      getActiveAssistSession: async () => null,
    });

    expect(ctx).toEqual({
      actorId: 'c1',
      effectiveCreatorId: 'c1',
      role: 'creator',
      isAdminAssist: false,
    });
  });

  it('rejects unauthenticated requests and tampered cookies with UnauthorizedError', async () => {
    const req = new Request('https://app.test/api/jobs');
    await expect(
      resolveAuthContextWithDeps(req, {
        secret: SECRET,
        now: new Date(),
        getCreatorById: async () => null,
        getActiveAssistSession: async () => null,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedError);

    const badAssistReq = new Request('https://app.test/api/jobs', {
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=invalid.sig; ${ADMIN_ASSIST_COOKIE_NAME}=${signAssistCookie({ assistSessionId: 's1', adminId: 'a1', targetCreatorId: 'c1' }, SECRET)}`,
      },
    });
    await expect(
      resolveAuthContextWithDeps(badAssistReq, {
        secret: SECRET,
        now: new Date(),
        getCreatorById: async () => null,
        getActiveAssistSession: async () => null,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });
});

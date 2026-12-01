import { describe, it, expect, vi, beforeEach } from 'vitest';
import { hashLookupCode } from '@/lib/security/crypto';
import {
  issueMagicLinkToken,
  signSessionCookie,
  SESSION_COOKIE_NAME,
  ADMIN_ASSIST_COOKIE_NAME,
} from '@/lib/auth/session';

const TEST_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://demo.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  GEMINI_API_KEY: 'gem-key',
  APP_SIGNING_SECRET: 's'.repeat(32),
  TOKEN_ENCRYPTION_KEY: 'a'.repeat(64),
  RENDER_CALLBACK_SECRET: 'r'.repeat(32),
  TELEGRAM_BOT_TOKEN: 'bot-token',
  TELEGRAM_WEBHOOK_SECRET: 'wh-secret',
  CRON_SECRET: 'cron-secret',
  NEXT_PUBLIC_APP_URL: 'https://app.example.test',
  ENABLE_PAID_PROVIDERS: false,
};

interface FakeState {
  rateLimits: Map<string, { attempts: number; windowStartMs: number; lockedUntilMs: number | null }>;
  inviteCodes: Map<string, { code_hash: string; max_uses: number; uses_count: number; expires_at: string }>;
  creators: Map<string, { id: string; display_name: string; role: 'creator' | 'admin'; allow_admin_assist: boolean; onboarding_completed: boolean }>;
  authUsers: Map<string, { id: string; email: string; password: string }>;
  nonces: Map<string, { jti: string; creator_id: string; expires_at: string; used_at: string | null }>;
  assistSessions: Map<string, { id: string; admin_id: string; target_creator_id: string; expires_at: string; revoked_at: string | null }>;
  auditLogs: Array<Record<string, unknown>>;
}

let state: FakeState;

function resetFakeState() {
  state = {
    rateLimits: new Map(),
    inviteCodes: new Map(),
    creators: new Map(),
    authUsers: new Map(),
    nonces: new Map(),
    assistSessions: new Map(),
    auditLogs: [],
  };
}

function createFakeAdminClient() {
  return {
    auth: {
      admin: {
        async createUser({ email, password }: { email: string; password: string }) {
          for (const u of state.authUsers.values()) {
            if (u.email === email) {
              return { data: { user: null }, error: { message: 'User already registered' } };
            }
          }
          const id = `00000000-0000-4000-8000-${String(state.authUsers.size + 1).padStart(12, '0')}`;
          const user = { id, email, password };
          state.authUsers.set(id, user);
          return { data: { user }, error: null };
        },
        async deleteUser(id: string) {
          state.authUsers.delete(id);
          return { data: null, error: null };
        },
      },
    },
    async rpc(fn: string, params: Record<string, unknown>) {
      if (fn === 'consume_auth_rate_limit') {
        const key = String(params.p_key);
        const max = Number(params.p_max_attempts);
        const win = Number(params.p_window_ms);
        const nowMs = new Date(String(params.p_now)).getTime();
        const ex = state.rateLimits.get(key);
        if (ex?.lockedUntilMs && nowMs < ex.lockedUntilMs) {
          return {
            data: [{ allowed: false, remaining: 0, retry_after_sec: Math.ceil((ex.lockedUntilMs - nowMs) / 1000) }],
            error: null,
          };
        }
        if (!ex || nowMs - ex.windowStartMs >= win || (ex.lockedUntilMs !== null && nowMs >= ex.lockedUntilMs)) {
          state.rateLimits.set(key, { attempts: 1, windowStartMs: nowMs, lockedUntilMs: null });
          return { data: [{ allowed: true, remaining: max - 1, retry_after_sec: null }], error: null };
        }
        if (ex.attempts >= max) {
          ex.lockedUntilMs = ex.windowStartMs + win;
          return { data: [{ allowed: false, remaining: 0, retry_after_sec: Math.ceil((ex.lockedUntilMs - nowMs) / 1000) }], error: null };
        }
        ex.attempts += 1;
        return { data: [{ allowed: true, remaining: max - ex.attempts, retry_after_sec: null }], error: null };
      }

      if (fn === 'redeem_invite_code') {
        const hash = String(params.p_code_hash);
        const nowMs = new Date(String(params.p_now)).getTime();
        const row = state.inviteCodes.get(hash);
        if (!row || row.uses_count >= row.max_uses || new Date(row.expires_at).getTime() <= nowMs) {
          return { data: [], error: null };
        }
        row.uses_count += 1;
        return { data: [{ ...row }], error: null };
      }

      if (fn === 'release_invite_code') {
        const hash = String(params.p_code_hash);
        const row = state.inviteCodes.get(hash);
        if (row && row.uses_count > 0) {
          row.uses_count -= 1;
        }
        return { data: null, error: null };
      }

      throw new Error(`Unexpected RPC: ${fn}`);
    },
    from(table: string) {
      if (table === 'creators') {
        return {
          async insert(payload: { id: string; display_name: string; role: 'creator' | 'admin'; allow_admin_assist: boolean }) {
            state.creators.set(payload.id, {
              ...payload,
              onboarding_completed: false,
            });
            return { error: null };
          },
          select() {
            return {
              eq(_col: string, val: string) {
                return {
                  async maybeSingle() {
                    return { data: state.creators.get(val) ?? null, error: null };
                  },
                };
              },
            };
          },
        };
      }

      if (table === 'magic_link_nonces') {
        return {
          update(patch: { used_at: string }) {
            let jti = '';
            let creatorId = '';
            let checkNull = false;
            let expiresGt = '';
            const chain = {
              eq(col: string, val: string) {
                if (col === 'jti') jti = val;
                if (col === 'creator_id') creatorId = val;
                return chain;
              },
              is(col: string, val: null) {
                if (col === 'used_at' && val === null) checkNull = true;
                return chain;
              },
              gt(col: string, val: string) {
                if (col === 'expires_at') expiresGt = val;
                return chain;
              },
              select() {
                return {
                  async maybeSingle() {
                    const row = state.nonces.get(jti);
                    if (
                      row &&
                      row.creator_id === creatorId &&
                      (!checkNull || row.used_at === null) &&
                      new Date(row.expires_at).getTime() > new Date(expiresGt).getTime()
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
                    return { data: state.nonces.get(val) ?? null, error: null };
                  },
                };
              },
            };
          },
        };
      }

      if (table === 'admin_assist_sessions') {
        return {
          insert(payload: { admin_id: string; target_creator_id: string; expires_at: string }) {
            const id = `99999999-0000-4000-8000-${String(state.assistSessions.size + 1).padStart(12, '0')}`;
            const row = { id, ...payload, revoked_at: null };
            state.assistSessions.set(id, row);
            return {
              select() {
                return {
                  async single() {
                    return { data: row, error: null };
                  },
                };
              },
            };
          },
          update(patch: { revoked_at: string }) {
            let sid = '';
            let adminId = '';
            const chain = {
              eq(col: string, val: string) {
                if (col === 'id') sid = val;
                if (col === 'admin_id') adminId = val;
                return chain;
              },
              is() {
                return chain;
              },
              then(resolve: (val: { error: null }) => void) {
                const row = state.assistSessions.get(sid);
                if (row && row.admin_id === adminId && row.revoked_at === null) {
                  row.revoked_at = patch.revoked_at;
                }
                resolve({ error: null });
              },
            };
            return chain;
          },
          select() {
            let sid = '';
            let adminId = '';
            const chain = {
              eq(col: string, val: string) {
                if (col === 'id') sid = val;
                if (col === 'admin_id') adminId = val;
                return chain;
              },
              is() {
                return chain;
              },
              gt() {
                return chain;
              },
              async maybeSingle() {
                const row = state.assistSessions.get(sid);
                if (row && row.admin_id === adminId && row.revoked_at === null && new Date(row.expires_at).getTime() > Date.now()) {
                  return { data: row, error: null };
                }
                return { data: null, error: null };
              },
            };
            return chain;
          },
        };
      }

      if (table === 'audit_logs') {
        return {
          async insert(payload: Record<string, unknown>) {
            state.auditLogs.push(payload);
            return { error: null };
          },
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

function createFakeAnonClient() {
  return {
    auth: {
      async signInWithPassword({ email, password }: { email: string; password: string }) {
        for (const u of state.authUsers.values()) {
          if (u.email === email && u.password === password) {
            return { data: { user: { id: u.id, email: u.email } }, error: null };
          }
        }
        return { data: { user: null }, error: { message: 'Invalid login credentials' } };
      },
    },
  };
}

vi.mock('@/lib/env', () => ({
  getEnv: () => TEST_ENV,
}));

vi.mock('@/lib/db/supabase-server', () => ({
  createSupabaseAdminClient: () => createFakeAdminClient(),
  createSupabaseAnonClient: () => createFakeAnonClient(),
}));

import { POST as signupPost } from '@/app/api/auth/signup/route';
import { POST as loginPost } from '@/app/api/auth/login/route';
import { POST as logoutPost } from '@/app/api/auth/logout/route';
import { GET as magicGet } from '@/app/api/auth/magic/route';
import { POST as assistPost, DELETE as assistDelete } from '@/app/api/admin/assist/route';

describe('auth & admin assist API routes', () => {
  beforeEach(() => {
    resetFakeState();
  });

  it('enforces invite-only signup with atomic invite code redemption and HttpOnly Secure SameSite=Lax cookie', async () => {
    const codeHash = hashLookupCode('INVITE-1', TEST_ENV.APP_SIGNING_SECRET);
    state.inviteCodes.set(codeHash, {
      code_hash: codeHash,
      max_uses: 1,
      uses_count: 0,
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    });

    const badReq = new Request('https://app.example.test/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
      body: JSON.stringify({
        email: 'a@example.com',
        password: 'Password123!',
        displayName: 'Kreator A',
        inviteCode: 'WRONG',
      }),
    });
    const badRes = await signupPost(badReq);
    expect(badRes.status).toBe(403);
    expect(badRes.headers.get('set-cookie')).toBeNull();

    // Concurrent signup race on max_uses=1 invite code: only 1 succeeds
    const mkSignupReq = (email: string, ip: string) =>
      new Request('https://app.example.test/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
        body: JSON.stringify({
          email,
          password: 'Password123!',
          displayName: 'Kreator Race',
          inviteCode: 'INVITE-1',
        }),
      });

    const [r1, r2] = await Promise.all([
      signupPost(mkSignupReq('first@example.com', '1.2.3.5')),
      signupPost(mkSignupReq('second@example.com', '1.2.3.6')),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 403]);
    const winner = r1.status === 201 ? r1 : r2;
    const setCookie = winner.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie.toLowerCase()).toContain('samesite=lax');
  });

  it('logs in with generic Indonesian error on failure, rate limits after 10 attempts, and clears cookies on logout', async () => {
    const uid = '11111111-1111-4111-8111-111111111111';
    state.authUsers.set(uid, { id: uid, email: 'k@example.com', password: 'Password123!' });
    state.creators.set(uid, {
      id: uid,
      display_name: 'Kreator K',
      role: 'creator',
      allow_admin_assist: false,
      onboarding_completed: true,
    });

    const badLogin = await loginPost(
      new Request('https://app.example.test/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '5.5.5.5' },
        body: JSON.stringify({ email: 'notfound@example.com', password: 'wrong' }),
      }),
    );
    expect(badLogin.status).toBe(401);
    const badJson = await badLogin.json();
    expect(badJson.error).toMatch(/salah/i);
    expect(badJson.error).not.toMatch(/notfound|exists|Invalid login credentials/i);

    const okLogin = await loginPost(
      new Request('https://app.example.test/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '5.5.5.6' },
        body: JSON.stringify({ email: 'k@example.com', password: 'Password123!' }),
      }),
    );
    expect(okLogin.status).toBe(200);
    expect(okLogin.headers.get('set-cookie')).toContain(`${SESSION_COOKIE_NAME}=`);

    // Rate limit 10 attempts per IP on 11th request
    for (let i = 0; i < 10; i++) {
      await loginPost(
        new Request('https://app.example.test/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '9.9.9.9' },
          body: JSON.stringify({ email: `u${i}@example.com`, password: 'wrong' }),
        }),
      );
    }
    const throttled = await loginPost(
      new Request('https://app.example.test/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '9.9.9.9' },
        body: JSON.stringify({ email: 'u10@example.com', password: 'wrong' }),
      }),
    );
    expect(throttled.status).toBe(429);

    const logoutRes = await logoutPost(
      new Request('https://app.example.test/api/auth/logout', {
        method: 'POST',
        headers: { 'x-forwarded-for': '5.5.5.6' },
      }),
    );
    expect(logoutRes.status).toBe(200);
    const logoutCookies = logoutRes.headers.get('set-cookie') ?? '';
    expect(logoutCookies).toContain(`${SESSION_COOKIE_NAME}=;`);
    expect(logoutCookies).toContain(`${ADMIN_ASSIST_COOKIE_NAME}=;`);
  });

  it('redeems single-use magic link once, sets cookie, redirects to /jobs/{jobId}, and returns 401 with no cookie on replay', async () => {
    const cid = '22222222-2222-4222-8222-222222222222';
    const jti = '33333333-3333-4333-8333-333333333333';
    const jobId = '44444444-4444-4444-8444-444444444444';
    state.creators.set(cid, {
      id: cid,
      display_name: 'Kreator M',
      role: 'creator',
      allow_admin_assist: false,
      onboarding_completed: true,
    });
    state.nonces.set(jti, {
      jti,
      creator_id: cid,
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      used_at: null,
    });

    const tok = issueMagicLinkToken(
      { creatorId: cid, jobId, jti },
      TEST_ENV.APP_SIGNING_SECRET,
    );

    const first = await magicGet(
      new Request(`https://app.example.test/api/auth/magic?token=${encodeURIComponent(tok)}`, {
        headers: { 'x-forwarded-for': '7.7.7.7' },
      }),
    );
    expect(first.status).toBe(302);
    expect(first.headers.get('location')).toBe(`https://app.example.test/jobs/${jobId}`);
    expect(first.headers.get('set-cookie')).toContain(`${SESSION_COOKIE_NAME}=`);

    const replay = await magicGet(
      new Request(`https://app.example.test/api/auth/magic?token=${encodeURIComponent(tok)}`, {
        headers: { 'x-forwarded-for': '7.7.7.7' },
      }),
    );
    expect(replay.status).toBe(401);
    expect(replay.headers.get('set-cookie')).toBeNull();

    // Oversized Telegram video fallback with jobId='new' cleanly lands on /jobs/new
    const newJobJti = '66666666-6666-4666-8666-666666666666';
    state.nonces.set(newJobJti, {
      jti: newJobJti,
      creator_id: cid,
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      used_at: null,
    });
    const newJobTok = issueMagicLinkToken(
      { creatorId: cid, jobId: 'new', jti: newJobJti },
      TEST_ENV.APP_SIGNING_SECRET,
    );
    const newJobRes = await magicGet(
      new Request(`https://app.example.test/api/auth/magic?token=${encodeURIComponent(newJobTok)}`, {
        headers: { 'x-forwarded-for': '7.7.7.9' },
      }),
    );
    expect(newJobRes.status).toBe(302);
    expect(newJobRes.headers.get('location')).toBe('https://app.example.test/jobs/new');
    expect(newJobRes.headers.get('set-cookie')).toContain(`${SESSION_COOKIE_NAME}=`);

    // Expired magic link (> 15 min) returns 401 with no cookie
    const expiredJti = '55555555-5555-4555-8555-555555555555';
    const past = new Date(Date.now() - 16 * 60 * 1000);
    state.nonces.set(expiredJti, {
      jti: expiredJti,
      creator_id: cid,
      expires_at: new Date(past.getTime() + 15 * 60 * 1000).toISOString(),
      used_at: null,
    });
    const expiredTok = issueMagicLinkToken(
      { creatorId: cid, jobId, jti: expiredJti, now: past },
      TEST_ENV.APP_SIGNING_SECRET,
    );
    const expiredRes = await magicGet(
      new Request(`https://app.example.test/api/auth/magic?token=${encodeURIComponent(expiredTok)}`, {
        headers: { 'x-forwarded-for': '7.7.7.8' },
      }),
    );
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.headers.get('set-cookie')).toBeNull();
  });

  it('releases invite code if auth user creation fails (e.g. duplicate email)', async () => {
    const codeHash = hashLookupCode('INVITE-RETRY', TEST_ENV.APP_SIGNING_SECRET);
    state.inviteCodes.set(codeHash, {
      code_hash: codeHash,
      max_uses: 1,
      uses_count: 0,
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    });
    state.authUsers.set('existing-1', {
      id: 'existing-1',
      email: 'taken@example.com',
      password: 'Password123!',
    });

    const dupRes = await signupPost(
      new Request('https://app.example.test/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '8.8.8.8' },
        body: JSON.stringify({
          email: 'taken@example.com',
          password: 'Password123!',
          displayName: 'Dup',
          inviteCode: 'INVITE-RETRY',
        }),
      }),
    );
    expect(dupRes.status).toBe(400);
    expect(state.inviteCodes.get(codeHash)?.uses_count).toBe(0);
  });

  it('rejects non-admin POST /api/admin/assist with 403 and unauthenticated with 401', async () => {
    const creatorId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const targetId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    state.creators.set(creatorId, {
      id: creatorId,
      display_name: 'Creator',
      role: 'creator',
      allow_admin_assist: false,
      onboarding_completed: true,
    });
    state.creators.set(targetId, {
      id: targetId,
      display_name: 'Target',
      role: 'creator',
      allow_admin_assist: true,
      onboarding_completed: true,
    });

    const unauth = await assistPost(
      new Request('https://app.example.test/api/admin/assist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetCreatorId: targetId }),
      }),
    );
    expect(unauth.status).toBe(401);

    const creatorCookie = signSessionCookie(
      { creatorId, role: 'creator' },
      TEST_ENV.APP_SIGNING_SECRET,
    );
    const forbidden = await assistPost(
      new Request('https://app.example.test/api/admin/assist', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `${SESSION_COOKIE_NAME}=${creatorCookie}`,
        },
        body: JSON.stringify({ targetCreatorId: targetId }),
      }),
    );
    expect(forbidden.status).toBe(403);
    expect(forbidden.headers.get('set-cookie')).toBeNull();
  });

  it('starts and revokes admin assist sessions via POST and DELETE /api/admin/assist', async () => {
    const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const targetId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    state.creators.set(adminId, {
      id: adminId,
      display_name: 'Admin',
      role: 'admin',
      allow_admin_assist: false,
      onboarding_completed: true,
    });
    state.creators.set(targetId, {
      id: targetId,
      display_name: 'Kreator B',
      role: 'creator',
      allow_admin_assist: true,
      onboarding_completed: true,
    });

    const adminCookie = signSessionCookie(
      { creatorId: adminId, role: 'admin' },
      TEST_ENV.APP_SIGNING_SECRET,
    );

    const startRes = await assistPost(
      new Request('https://app.example.test/api/admin/assist', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `${SESSION_COOKIE_NAME}=${adminCookie}`,
        },
        body: JSON.stringify({ targetCreatorId: targetId }),
      }),
    );
    expect(startRes.status).toBe(201);
    const startBody = await startRes.json();
    expect(startBody.targetCreatorId).toBe(targetId);
    expect(state.auditLogs).toHaveLength(1);
    const setCookieHeader = startRes.headers.get('set-cookie') ?? '';
    expect(setCookieHeader).toContain(`${ADMIN_ASSIST_COOKIE_NAME}=`);

    // Extract signed assist cookie value to verify DELETE revokes DB session and clears cookie
    const assistCookieValue = setCookieHeader
      .split(`${ADMIN_ASSIST_COOKIE_NAME}=`)[1]
      .split(';')[0];

    const stopRes = await assistDelete(
      new Request('https://app.example.test/api/admin/assist', {
        method: 'DELETE',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${adminCookie}; ${ADMIN_ASSIST_COOKIE_NAME}=${assistCookieValue}`,
        },
      }),
    );
    expect(stopRes.status).toBe(200);
    expect(stopRes.headers.get('set-cookie')).toContain(`${ADMIN_ASSIST_COOKIE_NAME}=;`);
    const storedSession = state.assistSessions.get(startBody.assistSessionId);
    expect(storedSession?.revoked_at).not.toBeNull();
  });
});

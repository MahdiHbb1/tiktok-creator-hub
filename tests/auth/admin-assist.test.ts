import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  startAdminAssistSession,
  assertCanPublish,
  createInMemoryAdminAssistStore,
  createPostgresAdminAssistStore,
  resolveAuthContextWithDeps,
  signSessionCookie,
  signAssistCookie,
  SESSION_COOKIE_NAME,
  ADMIN_ASSIST_COOKIE_NAME,
  ForbiddenError,
} from '@/lib/auth/session';

const SECRET = 'a'.repeat(32);

// Compile-time check that a real SupabaseClient is assignable to createPostgresAdminAssistStore
const _acceptsRealSupabaseClient = (client: SupabaseClient) =>
  createPostgresAdminAssistStore(client);
void _acceptsRealSupabaseClient;

describe('opt-in admin assist', () => {
  it('blocks non-admin and blocks targets with allow_admin_assist=false', async () => {
    const store = createInMemoryAdminAssistStore([
      { id: 'c-opt-out', allow_admin_assist: false },
      { id: 'c-opt-in', allow_admin_assist: true },
    ]);
    await expect(
      startAdminAssistSession(
        { actorId: 'u1', actorRole: 'creator', targetCreatorId: 'c-opt-in' },
        store,
      ),
    ).rejects.toThrow(/forbidden/i);
    await expect(
      startAdminAssistSession(
        { actorId: 'adm', actorRole: 'admin', targetCreatorId: 'c-opt-out' },
        store,
      ),
    ).rejects.toThrow(/not enabled/i);

    const session = await startAdminAssistSession(
      { actorId: 'adm', actorRole: 'admin', targetCreatorId: 'c-opt-in' },
      store,
    );
    expect(session.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(
      30 * 60 * 1000 + 1000,
    );
    expect(store.auditLogs).toHaveLength(1);
    expect(store.auditLogs[0]).toMatchObject({
      actor_id: 'adm',
      target_creator_id: 'c-opt-in',
      action: 'admin_assist.start',
      resource_type: 'admin_assist_session',
      resource_id: session.assistSessionId,
    });
  });

  it('always blocks publish while isAdminAssist is true', () => {
    expect(() =>
      assertCanPublish({
        actorId: 'adm',
        effectiveCreatorId: 'c-opt-in',
        role: 'admin',
        isAdminAssist: true,
        assistSessionId: 's1',
      }),
    ).toThrow(/publish.*locked|forbidden/i);
    expect(() =>
      assertCanPublish({
        actorId: 'c-opt-in',
        effectiveCreatorId: 'c-opt-in',
        role: 'creator',
        isAdminAssist: false,
      }),
    ).not.toThrow();
  });

  it('immediately terminates active assist session when target disables allow_admin_assist, session expires, or is revoked', async () => {
    const t0 = new Date('2026-11-27T07:00:00Z');
    const store = createInMemoryAdminAssistStore([
      { id: 'adm', allow_admin_assist: false },
      { id: 'c-opt-in', allow_admin_assist: true },
    ]);

    const { assistSessionId } = await startAdminAssistSession(
      { actorId: 'adm', actorRole: 'admin', targetCreatorId: 'c-opt-in' },
      store,
      t0,
    );

    const sessionCookie = signSessionCookie(
      { creatorId: 'adm', role: 'admin', now: t0 },
      SECRET,
    );
    const assistCookie = signAssistCookie(
      {
        assistSessionId,
        adminId: 'adm',
        targetCreatorId: 'c-opt-in',
        now: t0,
      },
      SECRET,
    );

    const makeReq = () =>
      new Request('https://app.test/api/creator/profile', {
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}; ${ADMIN_ASSIST_COOKIE_NAME}=${assistCookie}`,
        },
      });

    const getCreatorById = async (id: string) => {
      if (id === 'adm') {
        return { id: 'adm', role: 'admin' as const, allow_admin_assist: false };
      }
      const c = await store.getCreatorById(id);
      return c
        ? { id: c.id, role: 'creator' as const, allow_admin_assist: c.allow_admin_assist }
        : null;
    };

    const getActiveAssistSession = async (
      sid: string,
      adminId: string,
      now: Date,
    ) => store.getActiveAssistSession(sid, adminId, now);

    // Active within 30 minutes and opt-in enabled
    const activeCtx = await resolveAuthContextWithDeps(makeReq(), {
      secret: SECRET,
      now: new Date(t0.getTime() + 10 * 60 * 1000),
      getCreatorById,
      getActiveAssistSession,
    });
    expect(activeCtx).toEqual({
      actorId: 'adm',
      effectiveCreatorId: 'c-opt-in',
      role: 'admin',
      isAdminAssist: true,
      assistSessionId,
    });

    // Target turns off allow_admin_assist -> immediately terminated with ForbiddenError
    store.setAllowAdminAssist('c-opt-in', false);
    await expect(
      resolveAuthContextWithDeps(makeReq(), {
        secret: SECRET,
        now: new Date(t0.getTime() + 11 * 60 * 1000),
        getCreatorById,
        getActiveAssistSession,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Re-enable opt-in, test 30-min expiry
    store.setAllowAdminAssist('c-opt-in', true);
    await expect(
      resolveAuthContextWithDeps(makeReq(), {
        secret: SECRET,
        now: new Date(t0.getTime() + 31 * 60 * 1000),
        getCreatorById,
        getActiveAssistSession,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Revoke session inside window -> immediately terminated
    await store.revokeAssistSession(
      assistSessionId,
      'adm',
      new Date(t0.getTime() + 12 * 60 * 1000),
    );
    await expect(
      resolveAuthContextWithDeps(makeReq(), {
        secret: SECRET,
        now: new Date(t0.getTime() + 13 * 60 * 1000),
        getCreatorById,
        getActiveAssistSession,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

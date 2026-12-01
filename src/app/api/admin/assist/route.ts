import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import {
  ADMIN_ASSIST_COOKIE_NAME,
  clearAdminAssistCookie,
  createPostgresAdminAssistStore,
  enforceAuthRateLimit,
  ForbiddenError,
  getAssistCookieFromHeader,
  jsonError,
  parseCookieHeader,
  resolveActorFromRequest,
  setAdminAssistCookie,
  signAssistCookie,
  startAdminAssistSession,
  UnauthorizedError,
  type AdminAssistStore,
} from '@/lib/auth/session';

const StartAssistBodySchema = z
  .object({
    targetCreatorId: z.string().uuid().optional(),
    target_creator_id: z.string().uuid().optional(),
  })
  .transform((val, ctx) => {
    const targetCreatorId = val.targetCreatorId ?? val.target_creator_id;
    if (!targetCreatorId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'ID kreator target wajib diisi.',
      });
      return z.NEVER;
    }
    return { targetCreatorId };
  });

async function resolveActor(
  req: Request,
  assistStore: AdminAssistStore,
  secret: string,
) {
  return resolveActorFromRequest(req, {
    secret,
    async getCreatorById(creatorId) {
      const creator = await assistStore.getCreatorById(creatorId);
      if (!creator) {
        return null;
      }
      return {
        id: creator.id,
        role: creator.role === 'admin' ? 'admin' : 'creator',
        allow_admin_assist: Boolean(creator.allow_admin_assist),
      };
    },
  });
}

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const assistStore = createPostgresAdminAssistStore(admin);
    const { actorId, role, cookieHeader } = await resolveActor(
      req,
      assistStore,
      env.APP_SIGNING_SECRET,
    );
    const now = new Date();
    const jar = parseCookieHeader(cookieHeader);

    let isAdminAssist = false;
    let effectiveCreatorId = actorId;
    let assistSessionId: string | null = null;
    let targetName: string | null = null;
    let expiresAtIso: string | null = null;
    let shouldClearAssistCookie = false;

    if (jar[ADMIN_ASSIST_COOKIE_NAME]) {
      const assistCookie = getAssistCookieFromHeader(
        cookieHeader,
        env.APP_SIGNING_SECRET,
        now,
      );
      const activeSession =
        assistCookie && role === 'admin' && assistCookie.adminId === actorId
          ? await assistStore.getActiveAssistSession(
              assistCookie.assistSessionId,
              actorId,
              now,
            )
          : null;

      if (
        assistCookie &&
        activeSession &&
        activeSession.target_creator_id === assistCookie.targetCreatorId
      ) {
        const { data: targetRow } = await admin
          .from('creators')
          .select('id, display_name, allow_admin_assist')
          .eq('id', activeSession.target_creator_id)
          .maybeSingle();

        if (targetRow && targetRow.allow_admin_assist) {
          isAdminAssist = true;
          effectiveCreatorId = targetRow.id;
          assistSessionId = activeSession.id;
          targetName = targetRow.display_name || 'Kreator';
          expiresAtIso = activeSession.expires_at.toISOString();
        } else {
          shouldClearAssistCookie = true;
        }
      } else {
        shouldClearAssistCookie = true;
      }
    }

    let optInCreators: Array<{
      id: string;
      display_name: string;
      default_mode: string;
      onboarding_completed: boolean;
    }> = [];

    if (role === 'admin') {
      const { data: creatorsData } = await admin
        .from('creators')
        .select('id, display_name, default_mode, onboarding_completed')
        .eq('allow_admin_assist', true)
        .neq('id', actorId)
        .order('display_name', { ascending: true });
      optInCreators = (creatorsData ?? []) as typeof optInCreators;
    }

    const res = NextResponse.json(
      {
        isAdminAssist,
        actorId,
        effectiveCreatorId,
        role,
        assistSessionId,
        targetName,
        expiresAtIso,
        optInCreators,
        clearedStaleSession: shouldClearAssistCookie,
      },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
    if (shouldClearAssistCookie) {
      clearAdminAssistCookie(res);
    }
    return res;
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return jsonError('Sesi login tidak valid atau telah kedaluwarsa.', 401);
    }
    return jsonError(
      'Terjadi kesalahan pada server. Silakan coba lagi.',
      500,
    );
  }
}

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const assistStore = createPostgresAdminAssistStore(admin);
    const { actorId, role } = await resolveActor(
      req,
      assistStore,
      env.APP_SIGNING_SECRET,
    );

    const rateLimited = await enforceAuthRateLimit(
      admin,
      `assist:actor:${actorId}`,
      { maxAttempts: 20, windowMs: 15 * 60 * 1000 },
    );
    if (rateLimited) {
      return rateLimited;
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return jsonError('Format permintaan tidak valid.', 400);
    }

    const parsed = StartAssistBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError('ID kreator target tidak valid.', 400);
    }

    const { targetCreatorId } = parsed.data;
    const now = new Date();

    const { assistSessionId, expiresAt } = await startAdminAssistSession(
      { actorId, actorRole: role, targetCreatorId },
      assistStore,
      now,
    );

    const { data: targetRow } = await admin
      .from('creators')
      .select('display_name')
      .eq('id', targetCreatorId)
      .maybeSingle();

    const assistToken = signAssistCookie(
      {
        assistSessionId,
        adminId: actorId,
        targetCreatorId,
        now,
      },
      env.APP_SIGNING_SECRET,
    );

    const res = NextResponse.json(
      {
        assistSessionId,
        targetCreatorId,
        targetDisplayName: targetRow?.display_name ?? '',
        expiresAt: expiresAt.toISOString(),
      },
      {
        status: 201,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
    setAdminAssistCookie(res, assistToken);
    return res;
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return jsonError('Sesi login tidak valid atau telah kedaluwarsa.', 401);
    }
    if (err instanceof ForbiddenError) {
      return jsonError(
        'Akses ditolak. Pastikan Anda admin dan kreator target telah mengaktifkan izin Bantuan Admin.',
        403,
      );
    }
    return jsonError(
      'Terjadi kesalahan pada server. Silakan coba lagi.',
      500,
    );
  }
}

export async function DELETE(req: Request): Promise<NextResponse> {
  try {
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const assistStore = createPostgresAdminAssistStore(admin);
    const { actorId, cookieHeader } = await resolveActor(
      req,
      assistStore,
      env.APP_SIGNING_SECRET,
    );
    const now = new Date();

    const assistCookie = getAssistCookieFromHeader(
      cookieHeader,
      env.APP_SIGNING_SECRET,
      now,
    );

    if (assistCookie && assistCookie.adminId === actorId) {
      await assistStore.revokeAssistSession(
        assistCookie.assistSessionId,
        actorId,
        now,
      );
      await assistStore.writeAuditLog({
        actor_id: actorId,
        target_creator_id: assistCookie.targetCreatorId,
        action: 'admin_assist.stop',
        resource_type: 'admin_assist_session',
        resource_id: assistCookie.assistSessionId,
        metadata: {},
      });
    }

    const res = NextResponse.json(
      { ok: true },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
    clearAdminAssistCookie(res);
    return res;
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return jsonError('Sesi login tidak valid atau telah kedaluwarsa.', 401);
    }
    return jsonError(
      'Terjadi kesalahan pada server. Silakan coba lagi.',
      500,
    );
  }
}

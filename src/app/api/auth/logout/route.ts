import { NextResponse } from 'next/server';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import {
  clearAdminAssistCookie,
  clearAuthSessionCookie,
  createPostgresAdminAssistStore,
  enforceAuthRateLimit,
  extractClientIp,
  getAssistCookieFromHeader,
  getSessionFromCookieHeader,
  jsonError,
} from '@/lib/auth/session';

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const ip = extractClientIp(req);

    const rateLimited = await enforceAuthRateLimit(admin, `logout:ip:${ip}`, {
      maxAttempts: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (rateLimited) {
      return rateLimited;
    }

    const cookieHeader = req.headers.get('cookie');
    const now = new Date();
    const session = getSessionFromCookieHeader(
      cookieHeader,
      env.APP_SIGNING_SECRET,
      now,
    );
    const assist = getAssistCookieFromHeader(
      cookieHeader,
      env.APP_SIGNING_SECRET,
      now,
    );

    if (session && assist && assist.adminId === session.creatorId) {
      try {
        const assistStore = createPostgresAdminAssistStore(admin);
        await assistStore.revokeAssistSession(
          assist.assistSessionId,
          session.creatorId,
          now,
        );
      } catch {
        // Best-effort revocation; cookies are still cleared below.
      }
    }

    const res = NextResponse.json(
      { ok: true },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
    clearAuthSessionCookie(res);
    clearAdminAssistCookie(res);
    return res;
  } catch {
    return jsonError(
      'Terjadi kesalahan pada server. Silakan coba lagi.',
      500,
    );
  }
}

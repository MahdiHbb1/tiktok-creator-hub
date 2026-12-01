import { NextResponse } from 'next/server';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import {
  clearAdminAssistCookie,
  createPostgresNonceStore,
  enforceAuthRateLimit,
  extractClientIp,
  jsonError,
  redeemMagicLinkToken,
  setAuthSessionCookie,
  signSessionCookie,
  UnauthorizedError,
  type CreatorRole,
} from '@/lib/auth/session';

const SAFE_JOB_ID_RE = /^[a-zA-Z0-9_-]+$/;

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const ip = extractClientIp(req);

    const rateLimited = await enforceAuthRateLimit(admin, `magic:ip:${ip}`, {
      maxAttempts: 20,
      windowMs: 15 * 60 * 1000,
    });
    if (rateLimited) {
      return rateLimited;
    }

    const url = new URL(req.url);
    const token = url.searchParams.get('token');
    if (!token) {
      return jsonError(
        'Tautan masuk tidak valid atau sudah kedaluwarsa.',
        401,
      );
    }

    const nonceStore = createPostgresNonceStore(admin);
    const { creatorId, jobId } = await redeemMagicLinkToken(
      token,
      nonceStore,
      env.APP_SIGNING_SECRET,
    );

    if (!SAFE_JOB_ID_RE.test(jobId)) {
      return jsonError('Tautan masuk tidak valid.', 401);
    }

    const { data: creator, error: creatorError } = await admin
      .from('creators')
      .select('id, role')
      .eq('id', creatorId)
      .maybeSingle();

    if (creatorError || !creator) {
      return jsonError(
        'Tautan masuk tidak valid atau akun tidak ditemukan.',
        401,
      );
    }

    const role = (creator.role === 'admin' ? 'admin' : 'creator') as CreatorRole;
    const sessionCookie = signSessionCookie(
      { creatorId: creator.id, role },
      env.APP_SIGNING_SECRET,
    );

    const redirectUrl = new URL(
      `/jobs/${encodeURIComponent(jobId)}`,
      env.NEXT_PUBLIC_APP_URL,
    );
    const res = NextResponse.redirect(redirectUrl, {
      status: 302,
      headers: { 'Cache-Control': 'no-store' },
    });
    setAuthSessionCookie(res, sessionCookie);
    clearAdminAssistCookie(res);
    return res;
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return jsonError(
        'Tautan masuk tidak valid atau sudah digunakan/kedaluwarsa.',
        401,
      );
    }
    return jsonError(
      'Terjadi kesalahan pada server. Silakan coba lagi.',
      500,
    );
  }
}

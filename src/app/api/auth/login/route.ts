import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import {
  createSupabaseAdminClient,
  createSupabaseAnonClient,
} from '@/lib/db/supabase-server';
import { hashLookupCode } from '@/lib/security/crypto';
import {
  clearAdminAssistCookie,
  enforceAuthRateLimit,
  extractClientIp,
  jsonError,
  setAuthSessionCookie,
  signSessionCookie,
  type CreatorRole,
} from '@/lib/auth/session';

const LoginBodySchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const ip = extractClientIp(req);

    const ipRateLimited = await enforceAuthRateLimit(admin, `login:ip:${ip}`, {
      maxAttempts: 10,
      windowMs: 15 * 60 * 1000,
      message:
        'Terlalu banyak percobaan login. Silakan coba lagi beberapa menit lagi.',
    });
    if (ipRateLimited) {
      return ipRateLimited;
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return jsonError('Format permintaan tidak valid.', 400);
    }

    const parsed = LoginBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError('Email dan kata sandi wajib diisi.', 400);
    }

    const email = parsed.data.email.toLowerCase();
    const acctKey = `login:acct:${hashLookupCode(email, env.APP_SIGNING_SECRET)}`;
    const acctRateLimited = await enforceAuthRateLimit(admin, acctKey, {
      maxAttempts: 10,
      windowMs: 15 * 60 * 1000,
      message:
        'Terlalu banyak percobaan login. Silakan coba lagi beberapa menit lagi.',
    });
    if (acctRateLimited) {
      return acctRateLimited;
    }

    const anon = createSupabaseAnonClient(env);
    const { data: authData, error: authError } =
      await anon.auth.signInWithPassword({
        email,
        password: parsed.data.password,
      });

    if (authError || !authData.user) {
      return jsonError('Email atau kata sandi salah.', 401);
    }

    const { data: creator, error: creatorError } = await admin
      .from('creators')
      .select('id, role, display_name, onboarding_completed')
      .eq('id', authData.user.id)
      .maybeSingle();

    if (creatorError || !creator) {
      return jsonError('Email atau kata sandi salah.', 401);
    }

    const role = (creator.role === 'admin' ? 'admin' : 'creator') as CreatorRole;
    const sessionCookie = signSessionCookie(
      { creatorId: creator.id, role },
      env.APP_SIGNING_SECRET,
    );

    const res = NextResponse.json(
      {
        user: {
          id: creator.id,
          displayName: creator.display_name,
          role,
          onboardingCompleted: Boolean(creator.onboarding_completed),
        },
      },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
    setAuthSessionCookie(res, sessionCookie);
    clearAdminAssistCookie(res);
    return res;
  } catch {
    return jsonError(
      'Terjadi kesalahan pada server. Silakan coba lagi.',
      500,
    );
  }
}

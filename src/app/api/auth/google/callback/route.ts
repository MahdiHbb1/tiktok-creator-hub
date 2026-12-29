import { NextResponse } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { ensureCreatorForOAuthUser } from '@/lib/auth/google-oauth';
import {
  clearAdminAssistCookie,
  parseCookieHeader,
  setAuthSessionCookie,
  signSessionCookie,
} from '@/lib/auth/session';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { getEnv } from '@/lib/env';

function redirectLoginError(appUrl: string, message: string): NextResponse {
  const target = new URL('/login', appUrl);
  target.searchParams.set('auth_error', message);
  return NextResponse.redirect(target, 302);
}

export async function GET(req: Request): Promise<NextResponse> {
  const env = getEnv();
  try {
    const url = new URL(req.url);
    const providerError = url.searchParams.get('error');
    if (providerError) {
      return redirectLoginError(
        env.NEXT_PUBLIC_APP_URL,
        url.searchParams.get('error_description') ||
          'Login Google dibatalkan.',
      );
    }

    const code = url.searchParams.get('code')?.trim();
    if (!code) {
      return redirectLoginError(
        env.NEXT_PUBLIC_APP_URL,
        'Kode verifikasi login Google tidak ditemukan.',
      );
    }

    const reqCookies = parseCookieHeader(req.headers.get('cookie'));
    const pendingCookies: Array<{
      name: string;
      value: string;
      options: CookieOptions;
    }> = [];

    const supabase = createServerClient(
      env.NEXT_PUBLIC_SUPABASE_URL,
      env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      {
        cookies: {
          getAll() {
            return Object.entries(reqCookies).map(([name, value]) => ({
              name,
              value,
            }));
          },
          setAll(
            cookiesToSet: Array<{
              name: string;
              value: string;
              options: CookieOptions;
            }>,
          ) {
            pendingCookies.push(...cookiesToSet);
          },
        },
      },
    );

    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error || !data?.user) {
      return redirectLoginError(
        env.NEXT_PUBLIC_APP_URL,
        'Gagal memverifikasi akun Google. Silakan coba lagi.',
      );
    }

    const admin = createSupabaseAdminClient(env);
    const creator = await ensureCreatorForOAuthUser(admin, data.user);
    const sessionCookie = signSessionCookie(
      { creatorId: creator.id, role: creator.role },
      env.APP_SIGNING_SECRET,
    );

    const destPath = creator.onboardingCompleted ? '/' : '/onboarding';
    const res = NextResponse.redirect(
      new URL(destPath, env.NEXT_PUBLIC_APP_URL),
      302,
    );
    for (const c of pendingCookies) {
      res.cookies.set(c.name, c.value, c.options);
    }
    setAuthSessionCookie(res, sessionCookie);
    clearAdminAssistCookie(res);
    return res;
  } catch {
    return redirectLoginError(
      env.NEXT_PUBLIC_APP_URL,
      'Terjadi kendala saat menyelesaikan login Google.',
    );
  }
}

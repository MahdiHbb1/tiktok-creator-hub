import { NextResponse } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { parseCookieHeader } from '@/lib/auth/session';
import { getEnv } from '@/lib/env';

function redirectLoginError(appUrl: string, message: string): NextResponse {
  const target = new URL('/login', appUrl);
  target.searchParams.set('auth_error', message);
  return NextResponse.redirect(target, 302);
}

export async function GET(req: Request): Promise<NextResponse> {
  const env = getEnv();
  try {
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

    const origin = new URL(env.NEXT_PUBLIC_APP_URL).origin;
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${origin}/api/auth/google/callback`,
        skipBrowserRedirect: true,
        queryParams: {
          prompt: 'select_account',
        },
      },
    });

    if (error || !data?.url) {
      return redirectLoginError(
        env.NEXT_PUBLIC_APP_URL,
        'Login Google belum aktif di Supabase. Aktifkan provider Google di Dashboard Supabase → Authentication → Providers.',
      );
    }

    const res = NextResponse.redirect(data.url, 302);
    for (const c of pendingCookies) {
      res.cookies.set(c.name, c.value, c.options);
    }
    return res;
  } catch {
    return redirectLoginError(
      env.NEXT_PUBLIC_APP_URL,
      'Gagal memulai login Google. Silakan coba lagi.',
    );
  }
}

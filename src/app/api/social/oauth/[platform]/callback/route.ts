import { NextResponse } from 'next/server';
import { assertCanPublish, resolveAuthContext } from '@/lib/auth/session';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { getEnv } from '@/lib/env';
import {
  exchangeCodeForSocialProfile,
  upsertSocialConnection,
} from '@/lib/social/oauth-service';
import {
  OAUTH_STATE_COOKIE_NAME,
  verifySignedOAuthState,
} from '@/lib/social/oauth-state';
import {
  SocialPlatformSchema,
  buildOAuthCallbackUrl,
  getSocialPlatformMeta,
  resolvePlatformOAuthCredentials,
} from '@/lib/social/platforms';

function readCookie(req: Request, name: string): string | null {
  const cookieHeader = req.headers.get('cookie');
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(eqIdx + 1).trim());
    }
  }
  return null;
}

function redirectAndClearCookie(
  appUrl: string,
  params: { connected?: string; error?: string },
): NextResponse {
  const target = new URL('/settings', appUrl);
  if (params.connected) target.searchParams.set('social_connected', params.connected);
  if (params.error) target.searchParams.set('social_error', params.error);
  target.hash = 'social';
  const res = NextResponse.redirect(target, 302);
  res.cookies.set(OAUTH_STATE_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return res;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ platform: string }> },
): Promise<NextResponse> {
  const env = getEnv();
  try {
    const { platform: rawPlatform } = await context.params;
    const parsed = SocialPlatformSchema.safeParse(rawPlatform);
    if (!parsed.success) {
      return redirectAndClearCookie(env.NEXT_PUBLIC_APP_URL, {
        error: 'Platform OAuth tidak dikenali.',
      });
    }
    const platform = parsed.data;
    const meta = getSocialPlatformMeta(platform);

    const url = new URL(req.url);
    const providerError = url.searchParams.get('error');
    if (providerError) {
      const rawDesc = url.searchParams.get('error_description') || '';
      const combined = `${providerError} ${rawDesc}`;
      const desc = /non_sandbox_target/i.test(combined)
        ? 'Akun TikTok ini belum didaftarkan di Target Users pada TikTok Developer Sandbox. Tambahkan akun Anda di portal TikTok Sandbox terlebih dahulu.'
        : rawDesc || `Otorisasi ${meta.label} dibatalkan atau ditolak.`;
      return redirectAndClearCookie(env.NEXT_PUBLIC_APP_URL, { error: desc });
    }

    const code = url.searchParams.get('code')?.trim();
    const returnedState = url.searchParams.get('state')?.trim();
    if (!code || !returnedState) {
      return redirectAndClearCookie(env.NEXT_PUBLIC_APP_URL, {
        error: `Kode otorisasi ${meta.label} tidak ditemukan.`,
      });
    }

    const ctx = await resolveAuthContext(req);
    assertCanPublish(ctx);

    const stateCookie = readCookie(req, OAUTH_STATE_COOKIE_NAME);
    const statePayload = verifySignedOAuthState(
      stateCookie,
      returnedState,
      platform,
      ctx.effectiveCreatorId,
      env.TOKEN_ENCRYPTION_KEY,
    );
    if (!statePayload) {
      return redirectAndClearCookie(env.NEXT_PUBLIC_APP_URL, {
        error: 'Sesi otorisasi tidak valid atau kedaluwarsa. Silakan ulangi.',
      });
    }

    const creds = resolvePlatformOAuthCredentials(platform, env);
    if (!creds) {
      return redirectAndClearCookie(env.NEXT_PUBLIC_APP_URL, {
        error: `Kredensial OAuth ${meta.label} belum diatur di server.`,
      });
    }

    const redirectUri = buildOAuthCallbackUrl(
      platform,
      env.NEXT_PUBLIC_APP_URL,
    );
    const profile = await exchangeCodeForSocialProfile(platform, {
      code,
      redirectUri,
      codeVerifier: statePayload.codeVerifier,
      creds,
    });

    const admin = createSupabaseAdminClient(env);
    await upsertSocialConnection(
      admin,
      ctx.effectiveCreatorId,
      profile,
      env.TOKEN_ENCRYPTION_KEY,
    );

    return redirectAndClearCookie(env.NEXT_PUBLIC_APP_URL, {
      connected: platform,
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Gagal menyelesaikan koneksi akun sosial.';
    return redirectAndClearCookie(env.NEXT_PUBLIC_APP_URL, { error: message });
  }
}

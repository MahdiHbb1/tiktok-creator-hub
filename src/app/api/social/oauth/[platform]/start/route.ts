import { NextResponse } from 'next/server';
import { assertCanPublish, resolveAuthContext } from '@/lib/auth/session';
import { getEnv } from '@/lib/env';
import { buildAuthorizationUrl } from '@/lib/social/oauth-service';
import {
  OAUTH_STATE_COOKIE_NAME,
  OAUTH_STATE_TTL_MS,
  createSignedOAuthState,
  generatePkcePair,
} from '@/lib/social/oauth-state';
import {
  SocialPlatformSchema,
  buildOAuthCallbackUrl,
  getSocialPlatformMeta,
  resolvePlatformOAuthCredentials,
} from '@/lib/social/platforms';

function redirectToSettingsError(appUrl: string, message: string): NextResponse {
  const target = new URL('/settings', appUrl);
  target.searchParams.set('social_error', message);
  target.hash = 'social';
  return NextResponse.redirect(target, 302);
}

export async function GET(
  req: Request,
  context: { params: Promise<{ platform: string }> },
): Promise<NextResponse> {
  const env = getEnv();
  try {
    const ctx = await resolveAuthContext(req);
    assertCanPublish(ctx);

    const { platform: rawPlatform } = await context.params;
    const parsed = SocialPlatformSchema.safeParse(rawPlatform);
    if (!parsed.success) {
      return redirectToSettingsError(
        env.NEXT_PUBLIC_APP_URL,
        'Platform sosial tidak didukung.',
      );
    }

    const platform = parsed.data;
    const meta = getSocialPlatformMeta(platform);
    const creds = resolvePlatformOAuthCredentials(platform, env);
    if (!creds) {
      return redirectToSettingsError(
        env.NEXT_PUBLIC_APP_URL,
        `Integrasi ${meta.label} belum aktif di server. Tambahkan ${meta.envHint}.`,
      );
    }

    const { codeVerifier, codeChallenge } = generatePkcePair();
    const { nonce, cookieValue } = createSignedOAuthState(
      {
        creatorId: ctx.effectiveCreatorId,
        platform,
        codeVerifier,
      },
      env.TOKEN_ENCRYPTION_KEY,
    );

    const redirectUri = buildOAuthCallbackUrl(
      platform,
      env.NEXT_PUBLIC_APP_URL,
    );
    const authorizeUrl = buildAuthorizationUrl(platform, {
      clientId: creds.clientId,
      redirectUri,
      state: nonce,
      codeChallenge: meta.usesPkce ? codeChallenge : undefined,
    });

    const response = NextResponse.redirect(authorizeUrl, 302);
    const isHttps = env.NEXT_PUBLIC_APP_URL.startsWith('https://');
    response.cookies.set(OAUTH_STATE_COOKIE_NAME, cookieValue, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
      path: '/',
      maxAge: Math.floor(OAUTH_STATE_TTL_MS / 1000),
    });
    return response;
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Silakan masuk terlebih dahulu sebelum menghubungkan akun.';
    return redirectToSettingsError(env.NEXT_PUBLIC_APP_URL, message);
  }
}

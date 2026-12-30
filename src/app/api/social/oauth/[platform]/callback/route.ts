import { createHash } from 'node:crypto';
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

const inflightOAuthExchanges = new Map<string, Promise<void>>();
const RECENT_CONNECTION_RECOVERY_MS = 90_000;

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
  // Ignore browser/in-app-webview link prefetch probes so one-time OAuth codes are never burned early.
  const purpose = (req.headers.get('purpose') || '').toLowerCase();
  const secPurpose = (req.headers.get('sec-purpose') || '').toLowerCase();
  if (purpose === 'prefetch' || secPurpose.includes('prefetch')) {
    return new NextResponse(null, { status: 204 });
  }

  const env = getEnv();
  let resolvedPlatform: string | null = null;
  let resolvedCreatorId: string | null = null;
  try {
    const { platform: rawPlatform } = await context.params;
    const parsed = SocialPlatformSchema.safeParse(rawPlatform);
    if (!parsed.success) {
      return redirectAndClearCookie(env.NEXT_PUBLIC_APP_URL, {
        error: 'Platform OAuth tidak dikenali.',
      });
    }
    const platform = parsed.data;
    resolvedPlatform = platform;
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
    resolvedCreatorId = ctx.effectiveCreatorId;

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

    const lockKey = createHash('sha256')
      .update(`${platform}:${code}`, 'utf8')
      .digest('hex');

    let exchangePromise = inflightOAuthExchanges.get(lockKey);
    if (!exchangePromise) {
      exchangePromise = (async () => {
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
      })();
      inflightOAuthExchanges.set(lockKey, exchangePromise);
      setTimeout(() => {
        if (inflightOAuthExchanges.get(lockKey) === exchangePromise) {
          inflightOAuthExchanges.delete(lockKey);
        }
      }, 30_000).unref?.();
    }

    await exchangePromise;

    return redirectAndClearCookie(env.NEXT_PUBLIC_APP_URL, {
      connected: platform,
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Gagal menyelesaikan koneksi akun sosial.';

    // Cross-instance serverless recovery: if Meta fired duplicate mobile callbacks and the sibling
    // instance already saved an active connection within the last 90 seconds, treat as success.
    if (
      resolvedPlatform &&
      resolvedCreatorId &&
      /authorization code has been used|code.*used/i.test(message)
    ) {
      try {
        const admin = createSupabaseAdminClient(env);
        const { data } = await admin
          .from('social_connections')
          .select('is_active, updated_at')
          .eq('creator_id', resolvedCreatorId)
          .eq('platform', resolvedPlatform)
          .eq('is_active', true)
          .maybeSingle();

        const updatedMs =
          typeof data?.updated_at === 'string'
            ? Date.parse(data.updated_at)
            : NaN;
        if (
          data?.is_active &&
          Number.isFinite(updatedMs) &&
          Date.now() - updatedMs < RECENT_CONNECTION_RECOVERY_MS
        ) {
          return redirectAndClearCookie(env.NEXT_PUBLIC_APP_URL, {
            connected: resolvedPlatform,
          });
        }
      } catch {
        // Fall through to normal error redirect
      }
    }

    return redirectAndClearCookie(env.NEXT_PUBLIC_APP_URL, { error: message });
  }
}

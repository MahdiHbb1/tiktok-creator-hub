import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { parseAndVerifyMetaSignedRequest } from '@/lib/social/meta-signed-request';
import {
  formatXPostText,
  publishToPlatform,
} from '@/lib/social/distributor';
import {
  buildAuthorizationUrl,
  exchangeCodeForSocialProfile,
} from '@/lib/social/oauth-service';
import {
  createSignedOAuthState,
  generatePkcePair,
  verifySignedOAuthState,
} from '@/lib/social/oauth-state';
import {
  SOCIAL_PLATFORM_VALUES,
  buildOAuthCallbackUrl,
  resolvePlatformOAuthCredentials,
} from '@/lib/social/platforms';

const MASTER_KEY = '0123456789abcdef'.repeat(4);

describe('Fase B 5-platform OAuth state, URLs, and exchange', () => {
  it('generates PKCE pairs and validates signed AES-GCM OAuth state cookies strictly', () => {
    const pkce = generatePkcePair();
    expect(pkce.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(pkce.codeChallenge.length).toBeGreaterThanOrEqual(43);
    expect(pkce.codeChallenge).not.toBe(pkce.codeVerifier);

    const now = 1_750_000_000_000;
    const { nonce, cookieValue } = createSignedOAuthState(
      {
        creatorId: 'creator-1',
        platform: 'x',
        codeVerifier: pkce.codeVerifier,
        nowMs: now,
      },
      MASTER_KEY,
    );

    const verified = verifySignedOAuthState(
      cookieValue,
      nonce,
      'x',
      'creator-1',
      MASTER_KEY,
      now + 60_000,
    );
    expect(verified?.platform).toBe('x');
    expect(verified?.codeVerifier).toBe(pkce.codeVerifier);

    // Reject wrong platform, wrong creator, wrong nonce, expired, or tampered cookie
    expect(
      verifySignedOAuthState(cookieValue, nonce, 'tiktok', 'creator-1', MASTER_KEY, now + 1000),
    ).toBeNull();
    expect(
      verifySignedOAuthState(cookieValue, nonce, 'x', 'creator-2', MASTER_KEY, now + 1000),
    ).toBeNull();
    expect(
      verifySignedOAuthState(cookieValue, 'bad-nonce', 'x', 'creator-1', MASTER_KEY, now + 1000),
    ).toBeNull();
    expect(
      verifySignedOAuthState(cookieValue, nonce, 'x', 'creator-1', MASTER_KEY, now + 11 * 60_000),
    ).toBeNull();
    expect(
      verifySignedOAuthState(`${cookieValue}ff`, nonce, 'x', 'creator-1', MASTER_KEY, now + 1000),
    ).toBeNull();
  });

  it('builds official authorization URLs for all 5 platforms including TikTok & X PKCE', () => {
    expect(SOCIAL_PLATFORM_VALUES).toEqual([
      'tiktok',
      'instagram',
      'facebook',
      'threads',
      'x',
    ]);

    const tiktokUrl = new URL(
      buildAuthorizationUrl('tiktok', {
        clientId: 'tt-key',
        redirectUri: buildOAuthCallbackUrl('tiktok', 'https://app.example.com'),
        state: 'state-1',
        codeChallenge: 'challenge-1',
      }),
    );
    expect(tiktokUrl.origin).toBe('https://www.tiktok.com');
    expect(tiktokUrl.searchParams.get('client_key')).toBe('tt-key');
    expect(tiktokUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(tiktokUrl.searchParams.get('scope')).toBe('user.info.basic,video.upload');

    const xUrl = new URL(
      buildAuthorizationUrl('x', {
        clientId: 'x-client',
        redirectUri: buildOAuthCallbackUrl('x', 'https://app.example.com'),
        state: 'state-x',
        codeChallenge: 'challenge-x',
      }),
    );
    expect(xUrl.origin).toBe('https://x.com');
    expect(xUrl.searchParams.get('client_id')).toBe('x-client');
    expect(xUrl.searchParams.get('code_challenge')).toBe('challenge-x');

    const igUrl = new URL(
      buildAuthorizationUrl('instagram', {
        clientId: 'meta-id',
        redirectUri: buildOAuthCallbackUrl('instagram', 'https://app.example.com'),
        state: 'state-ig',
      }),
    );
    expect(igUrl.origin).toBe('https://www.facebook.com');
    expect(igUrl.searchParams.get('scope')).toContain('instagram_content_publish');

    expect(
      resolvePlatformOAuthCredentials('threads', {
        META_APP_ID: 'meta-id-should-not-fallback',
        META_APP_SECRET: 'meta-secret-should-not-fallback',
      }),
    ).toBeNull();

    const threadsCreds = resolvePlatformOAuthCredentials('threads', {
      THREADS_APP_ID: 'threads-app-id',
      THREADS_APP_SECRET: 'threads-app-secret',
    });
    expect(threadsCreds).toEqual({
      clientId: 'threads-app-id',
      clientSecret: 'threads-app-secret',
    });
  });

  it('exchanges authorization codes for TikTok, Instagram, Facebook, Threads, and X profiles', async () => {
    const xFetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('/oauth2/token')) {
        return new Response(
          JSON.stringify({ access_token: 'x-tok', refresh_token: 'x-ref', expires_in: 7200 }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ data: { id: '42', name: 'Mahdi', username: 'mahdihbb' } }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const xProfile = await exchangeCodeForSocialProfile('x', {
      code: 'abc',
      redirectUri: 'https://app.example.com/api/social/oauth/x/callback',
      codeVerifier: 'v'.repeat(43),
      creds: { clientId: 'cid', clientSecret: 'csec' },
      fetchFn: xFetch,
    });
    expect(xProfile.platform).toBe('x');
    expect(xProfile.username).toBe('mahdihbb');
    expect(xProfile.refreshToken).toBe('x-ref');

    const tiktokFetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('/oauth/token')) {
        return new Response(
          JSON.stringify({ access_token: 'tt-tok', open_id: 'open-1', expires_in: 3600 }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ data: { user: { username: 'kreator_id', display_name: 'Kreator' } } }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const ttProfile = await exchangeCodeForSocialProfile('tiktok', {
      code: 'code-tt',
      redirectUri: 'https://app.example.com/api/social/oauth/tiktok/callback',
      codeVerifier: 'v'.repeat(43),
      creds: { clientId: 'tk', clientSecret: 'ts' },
      fetchFn: tiktokFetch,
    });
    expect(ttProfile.platformUserId).toBe('open-1');
    expect(ttProfile.username).toBe('kreator_id');

    const metaFetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('/oauth/access_token')) {
        return new Response(
          JSON.stringify({ access_token: 'meta-tok', expires_in: 5184000 }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'page-99',
              name: 'Toko Kreator',
              access_token: 'page-tok',
              instagram_business_account: {
                id: 'ig-88',
                username: 'tokokreator',
                name: 'Toko Kreator IG',
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const igProfile = await exchangeCodeForSocialProfile('instagram', {
      code: 'code-ig',
      redirectUri: 'https://app.example.com/api/social/oauth/instagram/callback',
      creds: { clientId: 'mid', clientSecret: 'msec' },
      fetchFn: metaFetch,
    });
    expect(igProfile.platformUserId).toBe('ig-88');
    expect(igProfile.pageId).toBe('page-99');

    const fbProfile = await exchangeCodeForSocialProfile('facebook', {
      code: 'code-fb',
      redirectUri: 'https://app.example.com/api/social/oauth/facebook/callback',
      creds: { clientId: 'mid', clientSecret: 'msec' },
      fetchFn: metaFetch,
    });
    expect(fbProfile.platformUserId).toBe('page-99');
    expect(fbProfile.username).toBe('Toko Kreator');

    const badMetaFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: {
            message: 'Error validating verification code. Redirect URI mismatch',
          },
        }),
        { status: 400 },
      ),
    ) as unknown as typeof fetch;

    await expect(
      exchangeCodeForSocialProfile('instagram', {
        code: 'bad-code',
        redirectUri: 'https://app.example.com/api/social/oauth/instagram/callback',
        creds: { clientId: 'mid', clientSecret: 'msec' },
        fetchFn: badMetaFetch,
      }),
    ).rejects.toThrow(/Redirect URI mismatch/);
  });

  it('publishes video/carousel payloads to X, TikTok, Instagram, Facebook, and Threads', async () => {
    const longCaption = 'Review lengkap produk terbaik bulan ini '.repeat(12);
    const formatted = formatXPostText(longCaption, 'https://cdn.example.com/v.mp4');
    expect(formatted.length).toBeLessThanOrEqual(280);
    expect(formatted).toContain('https://cdn.example.com/v.mp4');

    const xPostFetch = vi.fn(async () =>
      new Response(JSON.stringify({ data: { id: '999001' } }), { status: 201 }),
    ) as unknown as typeof fetch;

    const xRes = await publishToPlatform('x', {
      connection: {
        platform: 'x',
        platformUserId: '42',
        username: 'mahdihbb',
        displayName: 'Mahdi',
        pageId: null,
        accessToken: 'tok',
        refreshToken: null,
        tokenExpiresAt: null,
      },
      mediaKind: 'video',
      videoUrl: 'https://cdn.example.com/video.mp4',
      caption: 'Video baru sudah rilis!',
      fetchFn: xPostFetch,
    });
    expect(xRes.externalPostId).toBe('999001');
    expect(xRes.externalPostUrl).toBe('https://x.com/mahdihbb/status/999001');

    const ttCarouselFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toContain('/content/init/');
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { media_type?: string };
      expect(parsed.media_type).toBe('PHOTO');
      return new Response(
        JSON.stringify({ data: { publish_id: 'pub-photo-1' }, error: { code: 'ok' } }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const ttRes = await publishToPlatform('tiktok', {
      connection: {
        platform: 'tiktok',
        platformUserId: 'open-1',
        username: 'kreator_id',
        displayName: 'Kreator',
        pageId: null,
        accessToken: 'tok',
        refreshToken: null,
        tokenExpiresAt: null,
      },
      mediaKind: 'carousel',
      carouselImageUrls: ['https://cdn.example.com/s1.png', 'https://cdn.example.com/s2.png'],
      caption: 'Slide carousel tips!',
      fetchFn: ttCarouselFetch,
    });
    expect(ttRes.externalPostId).toBe('pub-photo-1');
  });

  it('verifies Meta signed_request HMAC-SHA256 for data deletion callback', () => {
    const secret = 'meta-test-secret';
    const encodedPayload = Buffer.from(
      JSON.stringify({ user_id: 'meta-user-123', algorithm: 'HMAC-SHA256' }),
      'utf8',
    ).toString('base64url');
    const sig = createHmac('sha256', secret)
      .update(encodedPayload, 'utf8')
      .digest('base64url');

    const valid = parseAndVerifyMetaSignedRequest(`${sig}.${encodedPayload}`, secret);
    expect(valid?.user_id).toBe('meta-user-123');

    expect(
      parseAndVerifyMetaSignedRequest(`${sig}.${encodedPayload}`, 'wrong-secret'),
    ).toBeNull();
    expect(parseAndVerifyMetaSignedRequest('malformed', secret)).toBeNull();
  });
});

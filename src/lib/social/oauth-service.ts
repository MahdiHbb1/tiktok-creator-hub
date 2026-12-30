import type { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import type { AppEnv } from '@/lib/env';
import { decryptSecret, encryptSecret } from '@/lib/security/crypto';
import {
  SOCIAL_PLATFORM_CATALOG,
  getSocialPlatformMeta,
  resolvePlatformOAuthCredentials,
  type PlatformOAuthCredentials,
  type SocialPlatform,
} from '@/lib/social/platforms';

export interface SafeSocialConnectionItem {
  platform: SocialPlatform;
  label: string;
  shortLabel: string;
  description: string;
  connected: boolean;
  configured: boolean;
  username: string | null;
  displayName: string | null;
  pageId: string | null;
  tokenExpiresAt: string | null;
  supportsVideo: boolean;
  supportsCarousel: boolean;
  envHint: string;
  updatedAt: string | null;
}

export interface ExchangedSocialProfile {
  platform: SocialPlatform;
  platformUserId: string;
  username: string | null;
  displayName: string | null;
  pageId: string | null;
  scopes: string[];
  accessToken: string;
  refreshToken: string | null;
  tokenExpiresAt: string | null;
}

export interface DecryptedSocialConnection {
  platform: SocialPlatform;
  platformUserId: string;
  username: string | null;
  displayName: string | null;
  pageId: string | null;
  accessToken: string;
  refreshToken: string | null;
  tokenExpiresAt: string | null;
}

interface RawSocialConnectionRow {
  platform: SocialPlatform;
  platform_user_id: string;
  platform_username: string | null;
  platform_display_name: string | null;
  page_id: string | null;
  access_token_enc?: string;
  refresh_token_enc?: string | null;
  token_expires_at: string | null;
  is_active: boolean;
  updated_at: string;
}

export class SocialOAuthError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 400,
  ) {
    super(message);
    this.name = 'SocialOAuthError';
  }
}

/**
 * Builds the official OAuth authorization URL for any of the 5 supported platforms.
 */
export function buildAuthorizationUrl(
  platform: SocialPlatform,
  opts: {
    clientId: string;
    redirectUri: string;
    state: string;
    codeChallenge?: string;
  },
): string {
  const meta = getSocialPlatformMeta(platform);
  const url = new URL(meta.authorizeUrl);

  if (platform === 'tiktok') {
    url.searchParams.set('client_key', opts.clientId);
    url.searchParams.set('scope', meta.scopes.join(','));
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('redirect_uri', opts.redirectUri);
    url.searchParams.set('state', opts.state);
    if (opts.codeChallenge) {
      url.searchParams.set('code_challenge', opts.codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
    }
    return url.toString();
  }

  if (platform === 'x') {
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', opts.clientId);
    url.searchParams.set('redirect_uri', opts.redirectUri);
    url.searchParams.set('scope', meta.scopes.join(' '));
    url.searchParams.set('state', opts.state);
    if (opts.codeChallenge) {
      url.searchParams.set('code_challenge', opts.codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
    }
    return url.toString();
  }

  // Instagram, Facebook, Threads
  url.searchParams.set('client_id', opts.clientId);
  url.searchParams.set('redirect_uri', opts.redirectUri);
  url.searchParams.set('scope', meta.scopes.join(','));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', opts.state);
  return url.toString();
}

function toExpiresAtIso(expiresInSec: unknown): string | null {
  if (typeof expiresInSec !== 'number' || !Number.isFinite(expiresInSec) || expiresInSec <= 0) {
    return null;
  }
  return new Date(Date.now() + expiresInSec * 1000).toISOString();
}

function readJsonRecord(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  return raw as Record<string, unknown>;
}

function extractSafeProviderError(json: Record<string, unknown>): string | null {
  const errObj = readJsonRecord(json.error);
  const candidates = [
    errObj.message,
    json.error_description,
    json.error_message,
    json.message,
  ];
  for (const raw of candidates) {
    if (typeof raw === 'string' && raw.trim().length > 0) {
      const cleaned = raw
        .replace(/https?:\/\/\S+/gi, '')
        .replace(/[\r\n]+/g, ' ')
        .trim()
        .slice(0, 140);
      if (cleaned) return cleaned;
    }
  }
  return null;
}

/**
 * Exchanges an OAuth authorization code for encrypted-ready platform tokens
 * and profile metadata across TikTok, Instagram, Facebook, Threads, and X.
 */
export async function exchangeCodeForSocialProfile(
  platform: SocialPlatform,
  opts: {
    code: string;
    redirectUri: string;
    codeVerifier?: string;
    creds: PlatformOAuthCredentials;
    fetchFn?: typeof fetch;
  },
): Promise<ExchangedSocialProfile> {
  const fetchFn = opts.fetchFn ?? fetch;
  const meta = getSocialPlatformMeta(platform);

  if (platform === 'tiktok') {
    const body = new URLSearchParams({
      client_key: opts.creds.clientId,
      client_secret: opts.creds.clientSecret,
      code: opts.code,
      grant_type: 'authorization_code',
      redirect_uri: opts.redirectUri,
      ...(opts.codeVerifier ? { code_verifier: opts.codeVerifier } : {}),
    });

    const tokenRes = await fetchFn(meta.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const tokenJson = readJsonRecord(await tokenRes.json().catch(() => ({})));
    const accessToken =
      typeof tokenJson.access_token === 'string' ? tokenJson.access_token : '';
    const openId = typeof tokenJson.open_id === 'string' ? tokenJson.open_id : '';
    if (!tokenRes.ok || !accessToken || !openId) {
      const reason = extractSafeProviderError(tokenJson);
      throw new SocialOAuthError(
        reason
          ? `Gagal menukar kode OAuth TikTok (${reason}).`
          : 'Gagal menukar kode OAuth TikTok. Silakan coba lagi.',
        502,
      );
    }

    let username: string | null = null;
    let displayName: string | null = null;
    try {
      const profileRes = await fetchFn(
        'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username',
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (profileRes.ok) {
        const profileJson = readJsonRecord(await profileRes.json().catch(() => ({})));
        const userObj = readJsonRecord(readJsonRecord(profileJson.data).user);
        username = typeof userObj.username === 'string' ? userObj.username : null;
        displayName =
          typeof userObj.display_name === 'string' ? userObj.display_name : null;
      }
    } catch {
      // Non-fatal: keep openId fallback
    }

    return {
      platform,
      platformUserId: openId,
      username,
      displayName,
      pageId: null,
      scopes: [...meta.scopes],
      accessToken,
      refreshToken:
        typeof tokenJson.refresh_token === 'string' ? tokenJson.refresh_token : null,
      tokenExpiresAt: toExpiresAtIso(tokenJson.expires_in),
    };
  }

  if (platform === 'x') {
    const body = new URLSearchParams({
      code: opts.code,
      grant_type: 'authorization_code',
      client_id: opts.creds.clientId,
      redirect_uri: opts.redirectUri,
      ...(opts.codeVerifier ? { code_verifier: opts.codeVerifier } : {}),
    });
    const basicAuth = Buffer.from(
      `${opts.creds.clientId}:${opts.creds.clientSecret}`,
      'utf8',
    ).toString('base64');

    const tokenRes = await fetchFn(meta.tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${basicAuth}`,
      },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const tokenJson = readJsonRecord(await tokenRes.json().catch(() => ({})));
    const accessToken =
      typeof tokenJson.access_token === 'string' ? tokenJson.access_token : '';
    if (!tokenRes.ok || !accessToken) {
      const reason = extractSafeProviderError(tokenJson);
      throw new SocialOAuthError(
        reason
          ? `Gagal menukar kode OAuth X (${reason}).`
          : 'Gagal menukar kode OAuth X (Twitter). Silakan coba lagi.',
        502,
      );
    }

    const meRes = await fetchFn(
      'https://api.x.com/2/users/me?user.fields=id,name,username',
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    const meJson = readJsonRecord(await meRes.json().catch(() => ({})));
    const userData = readJsonRecord(meJson.data);
    const userId = typeof userData.id === 'string' ? userData.id : '';
    if (!meRes.ok || !userId) {
      throw new SocialOAuthError('Gagal mengambil profil akun X (Twitter).', 502);
    }

    return {
      platform,
      platformUserId: userId,
      username: typeof userData.username === 'string' ? userData.username : null,
      displayName: typeof userData.name === 'string' ? userData.name : null,
      pageId: null,
      scopes: [...meta.scopes],
      accessToken,
      refreshToken:
        typeof tokenJson.refresh_token === 'string' ? tokenJson.refresh_token : null,
      tokenExpiresAt: toExpiresAtIso(tokenJson.expires_in),
    };
  }

  if (platform === 'threads') {
    const body = new URLSearchParams({
      client_id: opts.creds.clientId,
      client_secret: opts.creds.clientSecret,
      grant_type: 'authorization_code',
      redirect_uri: opts.redirectUri,
      code: opts.code,
    });
    const tokenRes = await fetchFn(meta.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const tokenJson = readJsonRecord(await tokenRes.json().catch(() => ({})));
    let accessToken =
      typeof tokenJson.access_token === 'string' ? tokenJson.access_token : '';
    const rawUserId =
      typeof tokenJson.user_id === 'string' || typeof tokenJson.user_id === 'number'
        ? String(tokenJson.user_id)
        : '';
    if (!tokenRes.ok || !accessToken) {
      const reason = extractSafeProviderError(tokenJson);
      throw new SocialOAuthError(
        reason
          ? `Gagal menukar kode OAuth Threads (${reason}).`
          : 'Gagal menukar kode OAuth Threads. Silakan coba lagi.',
        502,
      );
    }

    let expiresIn: unknown = tokenJson.expires_in;
    try {
      const longUrl = new URL('https://graph.threads.net/access_token');
      longUrl.searchParams.set('grant_type', 'th_exchange_token');
      longUrl.searchParams.set('client_secret', opts.creds.clientSecret);
      longUrl.searchParams.set('access_token', accessToken);
      const longRes = await fetchFn(longUrl.toString(), {
        signal: AbortSignal.timeout(10_000),
      });
      if (longRes.ok) {
        const longJson = readJsonRecord(await longRes.json().catch(() => ({})));
        if (typeof longJson.access_token === 'string') {
          accessToken = longJson.access_token;
          expiresIn = longJson.expires_in;
        }
      }
    } catch {
      // Keep short-lived token if upgrade fails
    }

    let username: string | null = null;
    let displayName: string | null = null;
    let resolvedUserId = rawUserId;
    try {
      const meUrl = new URL('https://graph.threads.net/v1.0/me');
      meUrl.searchParams.set('fields', 'id,username,name');
      meUrl.searchParams.set('access_token', accessToken);
      const meRes = await fetchFn(meUrl.toString(), {
        signal: AbortSignal.timeout(10_000),
      });
      if (meRes.ok) {
        const meJson = readJsonRecord(await meRes.json().catch(() => ({})));
        if (typeof meJson.id === 'string') resolvedUserId = meJson.id;
        username = typeof meJson.username === 'string' ? meJson.username : null;
        displayName = typeof meJson.name === 'string' ? meJson.name : null;
      }
    } catch {
      // Non-fatal fallback
    }

    if (!resolvedUserId) {
      throw new SocialOAuthError('Gagal membaca ID profil Threads.', 502);
    }

    return {
      platform,
      platformUserId: resolvedUserId,
      username,
      displayName,
      pageId: null,
      scopes: [...meta.scopes],
      accessToken,
      refreshToken: null,
      tokenExpiresAt: toExpiresAtIso(expiresIn),
    };
  }

  // Instagram Business / Facebook Page via Meta Graph OAuth v21.0
  const tokenUrl = new URL(meta.tokenUrl);
  tokenUrl.searchParams.set('client_id', opts.creds.clientId);
  tokenUrl.searchParams.set('client_secret', opts.creds.clientSecret);
  tokenUrl.searchParams.set('redirect_uri', opts.redirectUri);
  tokenUrl.searchParams.set('code', opts.code);

  const tokenRes = await fetchFn(tokenUrl.toString(), {
    signal: AbortSignal.timeout(15_000),
  });
  const tokenJson = readJsonRecord(await tokenRes.json().catch(() => ({})));
  let accessToken =
    typeof tokenJson.access_token === 'string' ? tokenJson.access_token : '';
  if (!tokenRes.ok || !accessToken) {
    const reason = extractSafeProviderError(tokenJson);
    throw new SocialOAuthError(
      reason
        ? `Gagal menukar kode OAuth ${meta.label} (${reason}).`
        : `Gagal menukar kode OAuth ${meta.label}. Silakan coba lagi.`,
      502,
    );
  }

  let expiresIn: unknown = tokenJson.expires_in;
  try {
    const longUrl = new URL('https://graph.facebook.com/v21.0/oauth/access_token');
    longUrl.searchParams.set('grant_type', 'fb_exchange_token');
    longUrl.searchParams.set('client_id', opts.creds.clientId);
    longUrl.searchParams.set('client_secret', opts.creds.clientSecret);
    longUrl.searchParams.set('fb_exchange_token', accessToken);
    const longRes = await fetchFn(longUrl.toString(), {
      signal: AbortSignal.timeout(10_000),
    });
    if (longRes.ok) {
      const longJson = readJsonRecord(await longRes.json().catch(() => ({})));
      if (typeof longJson.access_token === 'string') {
        accessToken = longJson.access_token;
        expiresIn = longJson.expires_in;
      }
    }
  } catch {
    // Non-fatal
  }

  const accountsUrl = new URL('https://graph.facebook.com/v21.0/me/accounts');
  accountsUrl.searchParams.set(
    'fields',
    platform === 'instagram'
      ? 'id,name,access_token,instagram_business_account{id,username,name}'
      : 'id,name,access_token',
  );
  accountsUrl.searchParams.set('access_token', accessToken);

  const accountsRes = await fetchFn(accountsUrl.toString(), {
    signal: AbortSignal.timeout(12_000),
  });
  const accountsJson = readJsonRecord(await accountsRes.json().catch(() => ({})));
  const pages = Array.isArray(accountsJson.data)
    ? (accountsJson.data as Array<Record<string, unknown>>)
    : [];

  if (!accountsRes.ok || pages.length === 0) {
    throw new SocialOAuthError(
      platform === 'instagram'
        ? 'Tidak ditemukan Halaman Facebook yang terhubung ke akun Instagram Business/Creator.'
        : 'Tidak ditemukan Halaman Facebook yang dikelola oleh akun ini.',
      422,
    );
  }

  if (platform === 'facebook') {
    const page = pages[0];
    const pageId = typeof page.id === 'string' ? page.id : '';
    const pageToken =
      typeof page.access_token === 'string' ? page.access_token : accessToken;
    const pageName = typeof page.name === 'string' ? page.name : 'Facebook Page';
    if (!pageId) {
      throw new SocialOAuthError('Halaman Facebook tidak memiliki ID yang valid.', 502);
    }
    return {
      platform,
      platformUserId: pageId,
      username: pageName,
      displayName: pageName,
      pageId,
      scopes: [...meta.scopes],
      accessToken: pageToken,
      refreshToken: null,
      tokenExpiresAt: toExpiresAtIso(expiresIn),
    };
  }

  const pageWithIg = pages.find((p) => {
    const ig = readJsonRecord(p.instagram_business_account);
    return typeof ig.id === 'string' && ig.id.length > 0;
  });
  if (!pageWithIg) {
    throw new SocialOAuthError(
      'Akun Instagram Anda belum bertipe Business/Creator atau belum ditautkan ke Halaman Facebook.',
      422,
    );
  }
  const igAccount = readJsonRecord(pageWithIg.instagram_business_account);
  const igId = String(igAccount.id);
  const igUsername =
    typeof igAccount.username === 'string' ? igAccount.username : null;
  const igName =
    typeof igAccount.name === 'string' ? igAccount.name : igUsername;
  const pageId = typeof pageWithIg.id === 'string' ? pageWithIg.id : null;
  const pageToken =
    typeof pageWithIg.access_token === 'string'
      ? pageWithIg.access_token
      : accessToken;

  return {
    platform,
    platformUserId: igId,
    username: igUsername,
    displayName: igName,
    pageId,
    scopes: [...meta.scopes],
    accessToken: pageToken,
    refreshToken: null,
    tokenExpiresAt: toExpiresAtIso(expiresIn),
  };
}

export async function listSocialConnections(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  env: Partial<AppEnv>,
): Promise<SafeSocialConnectionItem[]> {
  let rowMap = new Map<SocialPlatform, RawSocialConnectionRow>();

  try {
    const { data, error } = await admin
      .from('social_connections')
      .select(
        'platform, platform_user_id, platform_username, platform_display_name, page_id, token_expires_at, is_active, updated_at',
      )
      .eq('creator_id', creatorId);

    if (!error && Array.isArray(data)) {
      rowMap = new Map(
        (data as RawSocialConnectionRow[]).map((row) => [row.platform, row]),
      );
    }
  } catch {
    // Graceful empty fallback if migration 0003 is not yet applied
  }

  return SOCIAL_PLATFORM_CATALOG.map((meta) => {
    const row = rowMap.get(meta.platform);
    const configured = Boolean(resolvePlatformOAuthCredentials(meta.platform, env));
    return {
      platform: meta.platform,
      label: meta.label,
      shortLabel: meta.shortLabel,
      description: meta.description,
      connected: Boolean(row?.is_active),
      configured,
      username: row?.platform_username ?? null,
      displayName: row?.platform_display_name ?? null,
      pageId: row?.page_id ?? null,
      tokenExpiresAt: row?.token_expires_at ?? null,
      supportsVideo: meta.supportsVideo,
      supportsCarousel: meta.supportsCarousel,
      envHint: meta.envHint,
      updatedAt: row?.updated_at ?? null,
    };
  });
}

export async function upsertSocialConnection(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  profile: ExchangedSocialProfile,
  masterKeyHex: string,
): Promise<void> {
  const accessTokenEnc = encryptSecret(profile.accessToken, masterKeyHex);
  const refreshTokenEnc = profile.refreshToken
    ? encryptSecret(profile.refreshToken, masterKeyHex)
    : null;

  const { error } = await admin.from('social_connections').upsert(
    {
      creator_id: creatorId,
      platform: profile.platform,
      platform_user_id: profile.platformUserId,
      platform_username: profile.username,
      platform_display_name: profile.displayName,
      page_id: profile.pageId,
      scopes: profile.scopes,
      access_token_enc: accessTokenEnc,
      refresh_token_enc: refreshTokenEnc,
      token_expires_at: profile.tokenExpiresAt,
      is_active: true,
    },
    { onConflict: 'creator_id,platform' },
  );

  if (error) {
    throw error;
  }
}

export async function disconnectSocialConnection(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  platform: SocialPlatform,
): Promise<void> {
  const { error } = await admin
    .from('social_connections')
    .delete()
    .eq('creator_id', creatorId)
    .eq('platform', platform);

  if (error) {
    throw error;
  }
}

export async function resolveDecryptedSocialConnection(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  platform: SocialPlatform,
  masterKeyHex: string,
): Promise<DecryptedSocialConnection | null> {
  try {
    const { data, error } = await admin
      .from('social_connections')
      .select(
        'platform, platform_user_id, platform_username, platform_display_name, page_id, access_token_enc, refresh_token_enc, token_expires_at, is_active, updated_at',
      )
      .eq('creator_id', creatorId)
      .eq('platform', platform)
      .eq('is_active', true)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    const row = data as RawSocialConnectionRow;
    if (!row.access_token_enc) {
      return null;
    }
    const accessToken = decryptSecret(row.access_token_enc, masterKeyHex).trim();
    if (!accessToken) {
      return null;
    }
    const refreshToken = row.refresh_token_enc
      ? decryptSecret(row.refresh_token_enc, masterKeyHex).trim() || null
      : null;

    return {
      platform: row.platform,
      platformUserId: row.platform_user_id,
      username: row.platform_username,
      displayName: row.platform_display_name,
      pageId: row.page_id,
      accessToken,
      refreshToken,
      tokenExpiresAt: row.token_expires_at,
    };
  } catch {
    return null;
  }
}

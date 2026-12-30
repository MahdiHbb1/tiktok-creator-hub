import { z } from 'zod';
import type { AppEnv } from '@/lib/env';

export const SOCIAL_PLATFORM_VALUES = [
  'tiktok',
  'instagram',
  'facebook',
  'threads',
  'x',
] as const;

export type SocialPlatform = (typeof SOCIAL_PLATFORM_VALUES)[number];

export const SocialPlatformSchema = z.enum(SOCIAL_PLATFORM_VALUES);

export interface SocialPlatformMeta {
  platform: SocialPlatform;
  label: string;
  shortLabel: string;
  description: string;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: readonly string[];
  usesPkce: boolean;
  supportsVideo: boolean;
  supportsCarousel: boolean;
  envHint: string;
}

export const SOCIAL_PLATFORM_CATALOG: readonly SocialPlatformMeta[] = [
  {
    platform: 'tiktok',
    label: 'TikTok',
    shortLabel: 'TikTok',
    description: 'Publikasi video vertikal 9:16 dan slide foto langsung ke akun kreator.',
    authorizeUrl: 'https://www.tiktok.com/v2/auth/authorize/',
    tokenUrl: 'https://open.tiktokapis.com/v2/oauth/token/',
    scopes: ['user.info.basic', 'video.upload'],
    usesPkce: true,
    supportsVideo: true,
    supportsCarousel: true,
    envHint: 'TIKTOK_CLIENT_KEY & TIKTOK_CLIENT_SECRET',
  },
  {
    platform: 'instagram',
    label: 'Instagram',
    shortLabel: 'IG',
    description: 'Kirim Reels 9:16 dan Carousel 4:5 ke akun Instagram Business/Creator.',
    authorizeUrl: 'https://www.facebook.com/v21.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v21.0/oauth/access_token',
    scopes: [
      'pages_show_list',
      'pages_read_engagement',
      'instagram_basic',
      'instagram_content_publish',
    ],
    usesPkce: false,
    supportsVideo: true,
    supportsCarousel: true,
    envHint: 'META_APP_ID & META_APP_SECRET',
  },
  {
    platform: 'facebook',
    label: 'Facebook Page',
    shortLabel: 'FB',
    description: 'Unggah Reels/video dan rangkaian foto langsung ke Halaman Facebook Anda.',
    authorizeUrl: 'https://www.facebook.com/v21.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v21.0/oauth/access_token',
    scopes: [
      'pages_show_list',
      'pages_read_engagement',
      'pages_manage_posts',
    ],
    usesPkce: false,
    supportsVideo: true,
    supportsCarousel: true,
    envHint: 'META_APP_ID & META_APP_SECRET',
  },
  {
    platform: 'threads',
    label: 'Threads',
    shortLabel: 'Threads',
    description: 'Publikasi postingan video, foto, dan carousel singkat ke profil Threads.',
    authorizeUrl: 'https://threads.net/oauth/authorize',
    tokenUrl: 'https://graph.threads.net/oauth/access_token',
    scopes: ['threads_basic', 'threads_content_publish'],
    usesPkce: false,
    supportsVideo: true,
    supportsCarousel: true,
    envHint: 'THREADS_APP_ID & THREADS_APP_SECRET (dari Use Case Threads API di Meta Developer)',
  },
  {
    platform: 'x',
    label: 'X (Twitter)',
    shortLabel: 'X',
    description: 'Bagikan ringkasan konten dan tautan video/carousel langsung ke linimasa X.',
    authorizeUrl: 'https://x.com/i/oauth2/authorize',
    tokenUrl: 'https://api.x.com/2/oauth2/token',
    scopes: ['tweet.read', 'tweet.write', 'users.read', 'offline.access'],
    usesPkce: true,
    supportsVideo: true,
    supportsCarousel: true,
    envHint: 'X_CLIENT_ID & X_CLIENT_SECRET',
  },
] as const;

export function getSocialPlatformMeta(
  platform: SocialPlatform,
): SocialPlatformMeta {
  const found = SOCIAL_PLATFORM_CATALOG.find((item) => item.platform === platform);
  if (!found) {
    throw new Error(`Unsupported social platform: ${platform}`);
  }
  return found;
}

export interface PlatformOAuthCredentials {
  clientId: string;
  clientSecret: string;
}

export function resolvePlatformOAuthCredentials(
  platform: SocialPlatform,
  env: Partial<
    Pick<
      AppEnv,
      | 'TIKTOK_CLIENT_KEY'
      | 'TIKTOK_CLIENT_SECRET'
      | 'META_APP_ID'
      | 'META_APP_SECRET'
      | 'THREADS_APP_ID'
      | 'THREADS_APP_SECRET'
      | 'X_CLIENT_ID'
      | 'X_CLIENT_SECRET'
    >
  >,
): PlatformOAuthCredentials | null {
  switch (platform) {
    case 'tiktok': {
      const clientId = env.TIKTOK_CLIENT_KEY?.trim();
      const clientSecret = env.TIKTOK_CLIENT_SECRET?.trim();
      return clientId && clientSecret ? { clientId, clientSecret } : null;
    }
    case 'instagram':
    case 'facebook': {
      const clientId = env.META_APP_ID?.trim();
      const clientSecret = env.META_APP_SECRET?.trim();
      return clientId && clientSecret ? { clientId, clientSecret } : null;
    }
    case 'threads': {
      // Threads API requires its own dedicated Threads App ID & Secret (META_APP_ID causes "Ada masalah" on threads.net).
      const clientId = env.THREADS_APP_ID?.trim();
      const clientSecret = env.THREADS_APP_SECRET?.trim();
      return clientId && clientSecret ? { clientId, clientSecret } : null;
    }
    case 'x': {
      const clientId = env.X_CLIENT_ID?.trim();
      const clientSecret = env.X_CLIENT_SECRET?.trim();
      return clientId && clientSecret ? { clientId, clientSecret } : null;
    }
  }
}

export function buildOAuthCallbackUrl(
  platform: SocialPlatform,
  appUrl: string,
): string {
  const origin = new URL(appUrl).origin;
  return `${origin}/api/social/oauth/${platform}/callback`;
}

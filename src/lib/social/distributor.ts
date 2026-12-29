import type { AuthContext } from '@/lib/auth/session';
import { assertCanPublish } from '@/lib/auth/session';
import type { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import {
  resolveDecryptedSocialConnection,
  type DecryptedSocialConnection,
} from '@/lib/social/oauth-service';
import type { SocialPlatform } from '@/lib/social/platforms';

export type DistributionMediaKind = 'video' | 'carousel';
export type DistributionStatus = 'pending' | 'publishing' | 'published' | 'failed';

export interface PublishToPlatformInput {
  connection: DecryptedSocialConnection;
  mediaKind: DistributionMediaKind;
  videoUrl?: string | null;
  carouselImageUrls?: string[];
  caption: string;
  title?: string | null;
  fetchFn?: typeof fetch;
}

export interface PublishToPlatformResult {
  externalPostId: string | null;
  externalPostUrl: string | null;
}

export interface JobDistributionRecord {
  id: string;
  job_id: string;
  platform: SocialPlatform;
  media_kind: DistributionMediaKind;
  status: DistributionStatus;
  external_post_id: string | null;
  external_post_url: string | null;
  caption_used: string | null;
  error_message: string | null;
  published_at: string | null;
  updated_at: string;
}

function readRecord(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  return raw as Record<string, unknown>;
}

/**
 * Safely truncates post text to X's 280-character limit while preserving an optional media URL.
 */
export function formatXPostText(
  caption: string,
  mediaUrl?: string | null,
): string {
  const cleanCaption = caption.replace(/\s+/g, ' ').trim();
  const url = mediaUrl?.trim() || '';
  if (!url) {
    return cleanCaption.length <= 280
      ? cleanCaption
      : `${cleanCaption.slice(0, 277).trimEnd()}...`;
  }
  // X counts t.co URLs as 23 chars; keep full URL literal while budget-capping caption conservatively
  const suffix = `\n\n${url}`;
  const maxCaptionLen = Math.max(40, 280 - Math.min(url.length, 60) - 2);
  const trimmedCaption =
    cleanCaption.length <= maxCaptionLen
      ? cleanCaption
      : `${cleanCaption.slice(0, maxCaptionLen - 3).trimEnd()}...`;
  return `${trimmedCaption}${suffix}`;
}

/**
 * Publishes rendered video or carousel slides to a connected social platform API.
 */
export async function publishToPlatform(
  platform: SocialPlatform,
  input: PublishToPlatformInput,
): Promise<PublishToPlatformResult> {
  const fetchFn = input.fetchFn ?? fetch;
  const caption = input.caption.trim();
  const carouselUrls = (input.carouselImageUrls ?? []).filter((u) =>
    /^https:\/\//i.test(u),
  );
  const videoUrl = input.videoUrl?.trim() || null;

  if (input.mediaKind === 'video' && !videoUrl) {
    throw new Error('URL video final belum tersedia untuk dipublikasikan.');
  }
  if (input.mediaKind === 'carousel' && carouselUrls.length === 0) {
    throw new Error('Slide gambar carousel belum tersedia untuk dipublikasikan.');
  }

  if (platform === 'tiktok') {
    const endpoint =
      input.mediaKind === 'carousel'
        ? 'https://open.tiktokapis.com/v2/post/publish/content/init/'
        : 'https://open.tiktokapis.com/v2/post/publish/video/init/';

    const body =
      input.mediaKind === 'carousel'
        ? {
            post_info: {
              title: (input.title || caption).slice(0, 90),
              description: caption.slice(0, 2200),
              privacy_level: 'SELF_ONLY',
            },
            source_info: {
              source: 'PULL_FROM_URL',
              photo_cover_index: 0,
              photo_images: carouselUrls.slice(0, 10),
            },
            post_mode: 'DIRECT_POST',
            media_type: 'PHOTO',
          }
        : {
            post_info: {
              title: caption.slice(0, 150),
              privacy_level: 'SELF_ONLY',
              disable_duet: false,
              disable_stitch: false,
              disable_comment: false,
            },
            source_info: {
              source: 'PULL_FROM_URL',
              video_url: videoUrl,
            },
          };

    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.connection.accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const json = readRecord(await res.json().catch(() => ({})));
    const data = readRecord(json.data);
    const errObj = readRecord(json.error);
    const publishId =
      typeof data.publish_id === 'string' ? data.publish_id : null;
    if (!res.ok || (typeof errObj.code === 'string' && errObj.code !== 'ok')) {
      throw new Error(
        typeof errObj.message === 'string'
          ? errObj.message
          : 'Gagal mengirim konten ke TikTok.',
      );
    }
    return {
      externalPostId: publishId,
      externalPostUrl: input.connection.username
        ? `https://www.tiktok.com/@${input.connection.username}`
        : null,
    };
  }

  if (platform === 'instagram') {
    const igUserId = input.connection.platformUserId;
    const token = input.connection.accessToken;
    let containerId = '';

    if (input.mediaKind === 'carousel' && carouselUrls.length >= 2) {
      const childIds: string[] = [];
      for (const imgUrl of carouselUrls.slice(0, 10)) {
        const childParams = new URLSearchParams({
          image_url: imgUrl,
          is_carousel_item: 'true',
          access_token: token,
        });
        const childRes = await fetchFn(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media`,
          {
            method: 'POST',
            body: childParams,
            signal: AbortSignal.timeout(15_000),
          },
        );
        const childJson = readRecord(await childRes.json().catch(() => ({})));
        if (!childRes.ok || typeof childJson.id !== 'string') {
          throw new Error('Gagal membuat slide carousel Instagram.');
        }
        childIds.push(childJson.id);
      }

      const parentParams = new URLSearchParams({
        media_type: 'CAROUSEL',
        children: childIds.join(','),
        caption,
        access_token: token,
      });
      const parentRes = await fetchFn(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media`,
        {
          method: 'POST',
          body: parentParams,
          signal: AbortSignal.timeout(15_000),
        },
      );
      const parentJson = readRecord(await parentRes.json().catch(() => ({})));
      if (!parentRes.ok || typeof parentJson.id !== 'string') {
        throw new Error('Gagal membuat container carousel Instagram.');
      }
      containerId = parentJson.id;
    } else {
      const mediaParams = new URLSearchParams(
        input.mediaKind === 'carousel'
          ? {
              image_url: carouselUrls[0],
              caption,
              access_token: token,
            }
          : {
              media_type: 'REELS',
              video_url: videoUrl ?? '',
              caption,
              access_token: token,
            },
      );
      const createRes = await fetchFn(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media`,
        {
          method: 'POST',
          body: mediaParams,
          signal: AbortSignal.timeout(20_000),
        },
      );
      const createJson = readRecord(await createRes.json().catch(() => ({})));
      if (!createRes.ok || typeof createJson.id !== 'string') {
        throw new Error('Gagal menyiapkan media Instagram Reels/Post.');
      }
      containerId = createJson.id;
    }

    const publishRes = await fetchFn(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media_publish`,
      {
        method: 'POST',
        body: new URLSearchParams({
          creation_id: containerId,
          access_token: token,
        }),
        signal: AbortSignal.timeout(20_000),
      },
    );
    const publishJson = readRecord(await publishRes.json().catch(() => ({})));
    const postId =
      typeof publishJson.id === 'string' ? publishJson.id : containerId;
    if (!publishRes.ok) {
      throw new Error('Gagal menerbitkan konten ke Instagram.');
    }

    return {
      externalPostId: postId,
      externalPostUrl: input.connection.username
        ? `https://www.instagram.com/${input.connection.username}/`
        : null,
    };
  }

  if (platform === 'facebook') {
    const pageId = input.connection.pageId || input.connection.platformUserId;
    const token = input.connection.accessToken;

    if (input.mediaKind === 'carousel') {
      const photoRes = await fetchFn(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/photos`,
        {
          method: 'POST',
          body: new URLSearchParams({
            url: carouselUrls[0],
            caption,
            access_token: token,
          }),
          signal: AbortSignal.timeout(20_000),
        },
      );
      const photoJson = readRecord(await photoRes.json().catch(() => ({})));
      const id =
        typeof photoJson.post_id === 'string'
          ? photoJson.post_id
          : typeof photoJson.id === 'string'
            ? photoJson.id
            : null;
      if (!photoRes.ok || !id) {
        throw new Error('Gagal mempublikasikan foto ke Facebook Page.');
      }
      return {
        externalPostId: id,
        externalPostUrl: `https://www.facebook.com/${id}`,
      };
    }

    const videoRes = await fetchFn(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/videos`,
      {
        method: 'POST',
        body: new URLSearchParams({
          file_url: videoUrl ?? '',
          description: caption,
          title: (input.title || '').slice(0, 120),
          access_token: token,
        }),
        signal: AbortSignal.timeout(25_000),
      },
    );
    const videoJson = readRecord(await videoRes.json().catch(() => ({})));
    const id = typeof videoJson.id === 'string' ? videoJson.id : null;
    if (!videoRes.ok || !id) {
      throw new Error('Gagal mempublikasikan video ke Facebook Page.');
    }
    return {
      externalPostId: id,
      externalPostUrl: `https://www.facebook.com/${pageId}/videos/${id}`,
    };
  }

  if (platform === 'threads') {
    const userId = input.connection.platformUserId;
    const token = input.connection.accessToken;
    let creationId = '';

    if (input.mediaKind === 'carousel' && carouselUrls.length >= 2) {
      const childIds: string[] = [];
      for (const imgUrl of carouselUrls.slice(0, 10)) {
        const childRes = await fetchFn(
          `https://graph.threads.net/v1.0/${encodeURIComponent(userId)}/threads`,
          {
            method: 'POST',
            body: new URLSearchParams({
              media_type: 'IMAGE',
              image_url: imgUrl,
              is_carousel_item: 'true',
              access_token: token,
            }),
            signal: AbortSignal.timeout(15_000),
          },
        );
        const childJson = readRecord(await childRes.json().catch(() => ({})));
        if (!childRes.ok || typeof childJson.id !== 'string') {
          throw new Error('Gagal menyiapkan slide carousel Threads.');
        }
        childIds.push(childJson.id);
      }

      const parentRes = await fetchFn(
        `https://graph.threads.net/v1.0/${encodeURIComponent(userId)}/threads`,
        {
          method: 'POST',
          body: new URLSearchParams({
            media_type: 'CAROUSEL',
            children: childIds.join(','),
            text: caption.slice(0, 500),
            access_token: token,
          }),
          signal: AbortSignal.timeout(15_000),
        },
      );
      const parentJson = readRecord(await parentRes.json().catch(() => ({})));
      if (!parentRes.ok || typeof parentJson.id !== 'string') {
        throw new Error('Gagal membuat carousel Threads.');
      }
      creationId = parentJson.id;
    } else {
      const createRes = await fetchFn(
        `https://graph.threads.net/v1.0/${encodeURIComponent(userId)}/threads`,
        {
          method: 'POST',
          body: new URLSearchParams(
            input.mediaKind === 'carousel'
              ? {
                  media_type: 'IMAGE',
                  image_url: carouselUrls[0],
                  text: caption.slice(0, 500),
                  access_token: token,
                }
              : {
                  media_type: 'VIDEO',
                  video_url: videoUrl ?? '',
                  text: caption.slice(0, 500),
                  access_token: token,
                },
          ),
          signal: AbortSignal.timeout(20_000),
        },
      );
      const createJson = readRecord(await createRes.json().catch(() => ({})));
      if (!createRes.ok || typeof createJson.id !== 'string') {
        throw new Error('Gagal membuat draft postingan Threads.');
      }
      creationId = createJson.id;
    }

    const publishRes = await fetchFn(
      `https://graph.threads.net/v1.0/${encodeURIComponent(userId)}/threads_publish`,
      {
        method: 'POST',
        body: new URLSearchParams({
          creation_id: creationId,
          access_token: token,
        }),
        signal: AbortSignal.timeout(20_000),
      },
    );
    const publishJson = readRecord(await publishRes.json().catch(() => ({})));
    const postId =
      typeof publishJson.id === 'string' ? publishJson.id : creationId;
    if (!publishRes.ok) {
      throw new Error('Gagal menerbitkan postingan ke Threads.');
    }
    return {
      externalPostId: postId,
      externalPostUrl: input.connection.username
        ? `https://www.threads.net/@${input.connection.username}`
        : null,
    };
  }

  // X (Twitter) v2 Tweet creation with formatted caption + media URL
  const tweetText = formatXPostText(
    caption,
    input.mediaKind === 'video' ? videoUrl : carouselUrls[0],
  );
  const res = await fetchFn('https://api.x.com/2/tweets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.connection.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ text: tweetText }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = readRecord(await res.json().catch(() => ({})));
  const data = readRecord(json.data);
  const tweetId = typeof data.id === 'string' ? data.id : null;
  if (!res.ok || !tweetId) {
    throw new Error('Gagal mengirim postingan ke X (Twitter).');
  }
  const handle = input.connection.username || 'i';
  return {
    externalPostId: tweetId,
    externalPostUrl: `https://x.com/${handle}/status/${tweetId}`,
  };
}

export async function listJobDistributions(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  jobId: string,
): Promise<JobDistributionRecord[]> {
  try {
    const { data, error } = await admin
      .from('job_distributions')
      .select(
        'id, job_id, platform, media_kind, status, external_post_id, external_post_url, caption_used, error_message, published_at, updated_at',
      )
      .eq('job_id', jobId)
      .eq('creator_id', creatorId)
      .order('updated_at', { ascending: false });

    if (error || !Array.isArray(data)) {
      return [];
    }
    return data as JobDistributionRecord[];
  } catch {
    return [];
  }
}

export async function distributeJobToPlatforms(
  ctx: AuthContext,
  input: {
    jobId: string;
    platforms: SocialPlatform[];
    captionOverride?: string;
    mediaKind?: DistributionMediaKind;
    carouselImageUrls?: string[];
  },
  deps: {
    admin: ReturnType<typeof createSupabaseAdminClient>;
    masterKeyHex: string;
    fetchFn?: typeof fetch;
  },
): Promise<{ distributions: JobDistributionRecord[] }> {
  assertCanPublish(ctx);

  const uniquePlatforms = [...new Set(input.platforms)];
  if (uniquePlatforms.length === 0) {
    throw new Error('Pilih minimal satu platform tujuan.');
  }

  const { data: job, error: jobErr } = await deps.admin
    .from('content_jobs')
    .select(
      'id, creator_id, title, caption_text, hashtags, final_video_url',
    )
    .eq('id', input.jobId)
    .eq('creator_id', ctx.effectiveCreatorId)
    .maybeSingle();

  if (jobErr || !job) {
    throw new Error('Proyek konten tidak ditemukan.');
  }

  const jobRow = job as {
    id: string;
    creator_id: string;
    title: string | null;
    caption_text: string | null;
    hashtags: string[] | null;
    final_video_url: string | null;
  };

  const baseCaption =
    input.captionOverride?.trim() ||
    [
      jobRow.caption_text?.trim() || '',
      Array.isArray(jobRow.hashtags) && jobRow.hashtags.length > 0
        ? jobRow.hashtags.join(' ')
        : '',
    ]
      .filter(Boolean)
      .join('\n\n') ||
    jobRow.title ||
    'Konten baru dari Creator Studio';

  const mediaKind: DistributionMediaKind =
    input.mediaKind ??
    (jobRow.final_video_url ? 'video' : 'carousel');

  const results: JobDistributionRecord[] = [];

  for (const platform of uniquePlatforms) {
    const connection = await resolveDecryptedSocialConnection(
      deps.admin,
      ctx.effectiveCreatorId,
      platform,
      deps.masterKeyHex,
    );

    if (!connection) {
      const { data: failedRow } = await deps.admin
        .from('job_distributions')
        .upsert(
          {
            job_id: jobRow.id,
            creator_id: ctx.effectiveCreatorId,
            platform,
            media_kind: mediaKind,
            status: 'failed',
            caption_used: baseCaption,
            error_message: `Akun ${platform.toUpperCase()} belum terhubung. Hubungkan di Pengaturan.`,
          },
          { onConflict: 'job_id,platform' },
        )
        .select(
          'id, job_id, platform, media_kind, status, external_post_id, external_post_url, caption_used, error_message, published_at, updated_at',
        )
        .single();
      if (failedRow) results.push(failedRow as JobDistributionRecord);
      continue;
    }

    await deps.admin.from('job_distributions').upsert(
      {
        job_id: jobRow.id,
        creator_id: ctx.effectiveCreatorId,
        platform,
        media_kind: mediaKind,
        status: 'publishing',
        caption_used: baseCaption,
        error_message: null,
      },
      { onConflict: 'job_id,platform' },
    );

    try {
      const published = await publishToPlatform(platform, {
        connection,
        mediaKind,
        videoUrl: jobRow.final_video_url,
        carouselImageUrls: input.carouselImageUrls,
        caption: baseCaption,
        title: jobRow.title,
        fetchFn: deps.fetchFn,
      });

      const { data: okRow } = await deps.admin
        .from('job_distributions')
        .upsert(
          {
            job_id: jobRow.id,
            creator_id: ctx.effectiveCreatorId,
            platform,
            media_kind: mediaKind,
            status: 'published',
            external_post_id: published.externalPostId,
            external_post_url: published.externalPostUrl,
            caption_used: baseCaption,
            error_message: null,
            published_at: new Date().toISOString(),
          },
          { onConflict: 'job_id,platform' },
        )
        .select(
          'id, job_id, platform, media_kind, status, external_post_id, external_post_url, caption_used, error_message, published_at, updated_at',
        )
        .single();
      if (okRow) results.push(okRow as JobDistributionRecord);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal mengirim ke platform.';
      const { data: errRow } = await deps.admin
        .from('job_distributions')
        .upsert(
          {
            job_id: jobRow.id,
            creator_id: ctx.effectiveCreatorId,
            platform,
            media_kind: mediaKind,
            status: 'failed',
            caption_used: baseCaption,
            error_message: message,
          },
          { onConflict: 'job_id,platform' },
        )
        .select(
          'id, job_id, platform, media_kind, status, external_post_id, external_post_url, caption_used, error_message, published_at, updated_at',
        )
        .single();
      if (errRow) results.push(errRow as JobDistributionRecord);
    }
  }

  return { distributions: results };
}

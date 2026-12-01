import { randomUUID } from 'node:crypto';
import {
  assertCanPublish,
  ForbiddenError,
  type AuthContext,
} from '@/lib/auth/session';
import {
  CreatorValidationError,
  NotFoundError,
  type CreatorMode,
} from '@/lib/creator/dna-service';
import type { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import {
  assertValidJobTransition,
  InvalidJobTransitionError,
  type JobStatus,
} from '@/lib/jobs/state-machine';
import { createBufferPublisherAdapter } from '@/lib/adapters/publisher/buffer';
import type {
  PublisherAdapter,
  PublishMode,
  PublishProvider,
  PublishScheduleStatus,
} from '@/lib/adapters/publisher/types';

export interface PublishCreatorRecord {
  id: string;
  buffer_channel_id: string | null;
  buffer_token_enc: string | null;
  telegram_user_id: number | null;
  default_publish_mode?: PublishMode;
  timezone?: string;
}

export interface PublishJobRecord {
  id: string;
  creator_id: string;
  mode?: CreatorMode;
  status: JobStatus;
  title?: string | null;
  caption_text: string | null;
  hashtags: string[];
  sound_note: string | null;
  product_link_note: string | null;
  is_aigc: boolean;
  final_video_url: string | null;
}

export interface PublishScheduleRecord {
  id: string;
  job_id: string;
  creator_id: string;
  provider: PublishProvider;
  publish_mode: PublishMode;
  scheduled_at: string;
  reminder_sent_at: string | null;
  external_post_id: string | null;
  status: PublishScheduleStatus;
  response_payload: Record<string, unknown> | null;
  created_at: string;
}

export interface SchedulePublishInput {
  jobId: string;
  provider: PublishProvider;
  publishMode?: PublishMode;
  scheduledAt: string;
}

export interface ScheduleReminderInput {
  scheduleId: string;
  jobId: string;
  creatorId: string;
  telegramUserId: number | null;
  title: string | null;
  cleanCaption: string;
  soundNote: string | null;
  productLinkNote: string | null;
  isAigc: boolean;
  publishMode: PublishMode;
  provider: PublishProvider;
  scheduledAt: string;
  finalVideoUrl: string | null;
  kind?: 'scheduled' | 'due_reminder';
}

export interface PublishDeps {
  fetchJobAndCreator: (
    jobId: string,
    creatorId: string,
  ) => Promise<{ job: PublishJobRecord; creator: PublishCreatorRecord } | null>;
  publisher?: Pick<PublisherAdapter, 'schedulePost'>;
  chat?: {
    sendScheduleReminder?: (input: ScheduleReminderInput) => Promise<void>;
  };
  saveSchedule: (row: PublishScheduleRecord) => Promise<PublishScheduleRecord>;
  markJobScheduled: (jobId: string, creatorId: string) => Promise<void>;
  now?: Date;
}

export interface MarkPublishedDeps {
  fetchScheduleAndJob: (input: {
    scheduleId?: string;
    jobId?: string;
    creatorId: string;
  }) => Promise<{
    schedule: PublishScheduleRecord | null;
    job: Pick<PublishJobRecord, 'id' | 'creator_id' | 'mode' | 'status'>;
  } | null>;
  updateSchedulePublished: (
    scheduleId: string,
    creatorId: string,
  ) => Promise<PublishScheduleRecord | null>;
  updateJobPublished: (jobId: string, creatorId: string) => Promise<void>;
}

/**
 * Formats the public TikTok caption strictly from `caption_text` + `hashtags`,
 * never appending internal sound, product-link, or AIGC checklist notes.
 */
export function formatCleanTikTokCaption(
  captionText: string | null | undefined,
  hashtags: readonly string[] | null | undefined,
): string {
  const cleanCaption = (captionText ?? '').trim();
  const normalizedTags = (hashtags ?? [])
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
    .map((tag) => (tag.startsWith('#') ? tag : `#${tag}`));

  const tagsLine = normalizedTags.join(' ');
  if (cleanCaption && tagsLine) {
    return `${cleanCaption}\n\n${tagsLine}`;
  }
  return cleanCaption || tagsLine;
}

/**
 * Escapes untrusted/interpolated text for Telegram `parse_mode: 'HTML'`.
 */
export function escapeTelegramHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/**
 * Formats the private Telegram checklist reminder for the creator (never sent to Buffer).
 */
export function formatScheduleChecklistText(
  input: ScheduleReminderInput,
): string {
  const header =
    input.kind === 'due_reminder'
      ? '⏰ <b>Waktunya Posting TikTok!</b>'
      : '📅 <b>Jadwal Publish Siap!</b>';
  const modeLabel =
    input.publishMode === 'auto_publish' ? 'Auto Publish' : 'Notify Me';
  const lines: string[] = [
    header,
    input.title
      ? `Judul: ${escapeTelegramHtml(input.title)}`
      : `Job ID: ${escapeTelegramHtml(input.jobId)}`,
    `Mode: ${escapeTelegramHtml(modeLabel)} (${escapeTelegramHtml(input.provider)})`,
    `Jadwal: ${escapeTelegramHtml(input.scheduledAt)}`,
  ];

  if (input.cleanCaption) {
    lines.push(
      '',
      '📝 <b>Caption Siap Salin:</b>',
      escapeTelegramHtml(input.cleanCaption),
    );
  }
  if (input.soundNote?.trim()) {
    lines.push(
      '',
      `🎵 <b>Catatan Sound:</b> ${escapeTelegramHtml(input.soundNote.trim())}`,
    );
  }
  if (input.productLinkNote?.trim()) {
    lines.push(
      `🛒 <b>Keranjang / Produk:</b> ${escapeTelegramHtml(input.productLinkNote.trim())}`,
    );
  }
  if (input.isAigc) {
    lines.push(
      '🤖 <b>Pengingat AIGC:</b> Aktifkan label "AI-generated content" saat upload di TikTok.',
    );
  }
  if (input.finalVideoUrl && input.provider === 'manual_share') {
    lines.push('', `🎬 <b>Video:</b> ${escapeTelegramHtml(input.finalVideoUrl)}`);
  }
  lines.push(
    '',
    'Setelah tayang di TikTok, tekan tombol <b>✅ Sudah Tayang</b>.',
  );
  return lines.join('\n');
}

/**
 * Lightweight Telegram HTTP helper used for schedule reminders without importing Task 10.
 */
export async function sendTelegramBotMessage(
  botToken: string,
  chatId: number,
  text: string,
  replyMarkup?: Record<string, unknown>,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  if (!botToken.trim()) {
    return;
  }
  const response = await fetchFn(
    `https://api.telegram.org/bot${botToken}/sendMessage`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      }),
    },
  );
  if (!response.ok) {
    throw new Error(`Telegram sendMessage failed with status ${response.status}`);
  }
}

export function createTelegramScheduleReminderSender(
  botToken: string,
  fetchFn: typeof fetch = fetch,
): (input: ScheduleReminderInput) => Promise<void> {
  return async (input) => {
    if (!input.telegramUserId || !botToken.trim()) {
      return;
    }
    const text = formatScheduleChecklistText(input);
    await sendTelegramBotMessage(
      botToken,
      input.telegramUserId,
      text,
      {
        inline_keyboard: [
          [
            {
              text: '✅ Sudah Tayang',
              callback_data: `pub:done:${input.scheduleId}`,
            },
          ],
        ],
      },
      fetchFn,
    );
  };
}

function validateScheduleInput(input: SchedulePublishInput): Date {
  if (!input.jobId?.trim()) {
    throw new CreatorValidationError('ID job wajib diisi.');
  }
  if (input.provider !== 'buffer' && input.provider !== 'manual_share') {
    throw new CreatorValidationError('Provider publish tidak valid.');
  }
  if (
    input.publishMode !== undefined &&
    input.publishMode !== 'notify_me' &&
    input.publishMode !== 'auto_publish'
  ) {
    throw new CreatorValidationError('Mode publish tidak valid.');
  }
  const parsed = new Date(input.scheduledAt);
  if (Number.isNaN(parsed.getTime())) {
    throw new CreatorValidationError('Format waktu jadwal publish tidak valid.');
  }
  return parsed;
}

/**
 * Schedules a rendered video job for publishing via Buffer BYOK or Manual Share.
 * Hard-enforces `assertCanPublish(ctx)` FIRST before fetching or decrypting any Buffer token.
 */
export async function scheduleJobPublish(
  ctx: AuthContext,
  input: SchedulePublishInput,
  deps: PublishDeps,
): Promise<PublishScheduleRecord> {
  // Review Focus #1: Admin Assist MUST be blocked with 403 before touching tokens or external APIs.
  assertCanPublish(ctx);

  const scheduledDate = validateScheduleInput(input);
  const now = deps.now ?? new Date();

  const loaded = await deps.fetchJobAndCreator(
    input.jobId,
    ctx.effectiveCreatorId,
  );
  if (!loaded) {
    throw new NotFoundError('Job atau profil kreator tidak ditemukan.');
  }

  const { job, creator } = loaded;
  if (
    job.creator_id !== ctx.effectiveCreatorId ||
    creator.id !== ctx.effectiveCreatorId
  ) {
    throw new ForbiddenError('Forbidden: creator ownership mismatch');
  }

  assertValidJobTransition(
    job.status,
    'scheduled',
    job.mode ?? 'product_promo',
  );

  if (!job.final_video_url?.trim()) {
    throw new CreatorValidationError(
      'Video hasil render belum tersedia untuk dijadwalkan.',
    );
  }

  const cleanCaption = formatCleanTikTokCaption(job.caption_text, job.hashtags);
  const effectivePublishMode: PublishMode =
    input.publishMode ?? creator.default_publish_mode ?? 'notify_me';

  let externalPostId: string | null = null;
  let responsePayload: Record<string, unknown> | null = null;

  if (input.provider === 'buffer') {
    if (!creator.buffer_channel_id?.trim() || !creator.buffer_token_enc?.trim()) {
      throw new CreatorValidationError(
        'Akun Buffer belum terhubung. Simpan Channel ID dan token Buffer terlebih dahulu.',
      );
    }
    if (!deps.publisher) {
      throw new Error('Publisher adapter is required for Buffer scheduling');
    }

    const postResult = await deps.publisher.schedulePost({
      channelId: creator.buffer_channel_id,
      encryptedToken: creator.buffer_token_enc,
      videoUrl: job.final_video_url,
      cleanCaption,
      scheduledAt: scheduledDate.toISOString(),
      publishMode: effectivePublishMode,
      isAigc: Boolean(job.is_aigc),
    });

    externalPostId = postResult.externalPostId;
    responsePayload = postResult.raw;
  }

  const scheduleRecord: PublishScheduleRecord = {
    id: randomUUID(),
    job_id: job.id,
    creator_id: ctx.effectiveCreatorId,
    provider: input.provider,
    publish_mode: effectivePublishMode,
    scheduled_at: scheduledDate.toISOString(),
    reminder_sent_at: null,
    external_post_id: externalPostId,
    status: 'queued',
    response_payload: responsePayload,
    created_at: now.toISOString(),
  };

  const saved = await deps.saveSchedule(scheduleRecord);
  await deps.markJobScheduled(job.id, ctx.effectiveCreatorId);

  if (deps.chat?.sendScheduleReminder) {
    try {
      await deps.chat.sendScheduleReminder({
        scheduleId: saved.id,
        jobId: job.id,
        creatorId: ctx.effectiveCreatorId,
        telegramUserId: creator.telegram_user_id,
        title: job.title ?? null,
        cleanCaption,
        soundNote: job.sound_note,
        productLinkNote: job.product_link_note,
        isAigc: Boolean(job.is_aigc),
        publishMode: effectivePublishMode,
        provider: input.provider,
        scheduledAt: saved.scheduled_at,
        finalVideoUrl: job.final_video_url,
        kind: 'scheduled',
      });
    } catch (err) {
      console.warn(
        'Schedule reminder delivery failed:',
        err instanceof Error ? err.message : 'unknown error',
      );
    }
  }

  return saved;
}

/**
 * Marks a publish schedule and its owning content job as `published` (`[✅ Sudah Tayang]`).
 * Blocked during Admin Assist via `assertCanPublish(ctx)`.
 */
export async function markSchedulePublished(
  ctx: AuthContext,
  input: { scheduleId?: string; jobId?: string },
  deps: MarkPublishedDeps,
): Promise<{ schedule: PublishScheduleRecord | null; jobStatus: 'published' }> {
  assertCanPublish(ctx);

  const scheduleId = input.scheduleId?.trim() || undefined;
  const jobId = input.jobId?.trim() || undefined;
  if (!scheduleId && !jobId) {
    throw new CreatorValidationError(
      'scheduleId atau jobId wajib disertakan untuk menandai status tayang.',
    );
  }

  const loaded = await deps.fetchScheduleAndJob({
    scheduleId,
    jobId,
    creatorId: ctx.effectiveCreatorId,
  });
  if (!loaded) {
    throw new NotFoundError('Jadwal publish atau job tidak ditemukan.');
  }

  const { schedule, job } = loaded;
  if (
    job.creator_id !== ctx.effectiveCreatorId ||
    (schedule && schedule.creator_id !== ctx.effectiveCreatorId)
  ) {
    throw new ForbiddenError('Forbidden: creator ownership mismatch');
  }
  if (schedule && schedule.job_id !== job.id) {
    throw new NotFoundError('Jadwal publish tidak cocok dengan job ini.');
  }

  if (
    job.status === 'published' &&
    (!schedule || schedule.status === 'published')
  ) {
    return { schedule, jobStatus: 'published' };
  }

  if (job.status !== 'published') {
    assertValidJobTransition(
      job.status,
      'published',
      job.mode ?? 'product_promo',
    );
  }

  const updatedSchedule = schedule
    ? await deps.updateSchedulePublished(schedule.id, ctx.effectiveCreatorId)
    : null;

  if (job.status !== 'published') {
    await deps.updateJobPublished(job.id, ctx.effectiveCreatorId);
  }

  return { schedule: updatedSchedule, jobStatus: 'published' };
}

/**
 * Creates Postgres-backed `PublishDeps` and `MarkPublishedDeps` scoped strictly to `creatorId`.
 */
export function createSupabasePublishDeps(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  masterKeyHex: string,
  telegramBotToken?: string,
): PublishDeps & MarkPublishedDeps {
  const publisher = createBufferPublisherAdapter(masterKeyHex);
  const sendScheduleReminder = telegramBotToken
    ? createTelegramScheduleReminderSender(telegramBotToken)
    : undefined;

  return {
    publisher,
    chat: sendScheduleReminder ? { sendScheduleReminder } : undefined,
    async fetchJobAndCreator(jobId, creatorId) {
      const [jobRes, creatorRes] = await Promise.all([
        admin
          .from('content_jobs')
          .select(
            'id, creator_id, mode, status, title, caption_text, hashtags, sound_note, product_link_note, is_aigc, final_video_url',
          )
          .eq('id', jobId)
          .eq('creator_id', creatorId)
          .maybeSingle(),
        admin
          .from('creators')
          .select(
            'id, buffer_channel_id, buffer_token_enc, telegram_user_id, default_publish_mode, timezone',
          )
          .eq('id', creatorId)
          .maybeSingle(),
      ]);

      if (jobRes.error) throw jobRes.error;
      if (creatorRes.error) throw creatorRes.error;
      if (!jobRes.data || !creatorRes.data) return null;

      return {
        job: jobRes.data as unknown as PublishJobRecord,
        creator: creatorRes.data as unknown as PublishCreatorRecord,
      };
    },
    async saveSchedule(row) {
      const { data, error } = await admin
        .from('publish_schedules')
        .insert({
          id: row.id,
          job_id: row.job_id,
          creator_id: row.creator_id,
          provider: row.provider,
          publish_mode: row.publish_mode,
          scheduled_at: row.scheduled_at,
          reminder_sent_at: row.reminder_sent_at,
          external_post_id: row.external_post_id,
          status: row.status,
          response_payload: row.response_payload,
        })
        .select('*')
        .single();

      if (error || !data) {
        throw error ?? new Error('Gagal menyimpan jadwal publish.');
      }
      return data as unknown as PublishScheduleRecord;
    },
    async markJobScheduled(jobId, creatorId) {
      const { data, error } = await admin
        .from('content_jobs')
        .update({
          status: 'scheduled',
          error_message: null,
          last_failed_stage: null,
        })
        .eq('id', jobId)
        .eq('creator_id', creatorId)
        .in('status', ['awaiting_video_approval', 'failed'])
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        throw new InvalidJobTransitionError(
          'Status job berubah sebelum jadwal publish disimpan.',
        );
      }
    },
    async fetchScheduleAndJob({ scheduleId, jobId, creatorId }) {
      let schedule: PublishScheduleRecord | null = null;
      if (scheduleId) {
        let query = admin
          .from('publish_schedules')
          .select('*')
          .eq('id', scheduleId)
          .eq('creator_id', creatorId);
        if (jobId) {
          query = query.eq('job_id', jobId);
        }
        const { data, error } = await query.maybeSingle();
        if (error) throw error;
        schedule = (data as unknown as PublishScheduleRecord | null) ?? null;
        if (!schedule) {
          return null;
        }
      } else if (jobId) {
        const { data, error } = await admin
          .from('publish_schedules')
          .select('*')
          .eq('job_id', jobId)
          .eq('creator_id', creatorId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        schedule = (data as unknown as PublishScheduleRecord | null) ?? null;
      }

      const targetJobId = jobId ?? schedule?.job_id;
      if (!targetJobId) {
        return null;
      }
      if (schedule && schedule.job_id !== targetJobId) {
        return null;
      }

      const { data: jobData, error: jobErr } = await admin
        .from('content_jobs')
        .select('id, creator_id, mode, status')
        .eq('id', targetJobId)
        .eq('creator_id', creatorId)
        .maybeSingle();

      if (jobErr) throw jobErr;
      if (!jobData) return null;
      if (schedule && schedule.job_id !== (jobData as { id: string }).id) {
        return null;
      }

      return {
        schedule,
        job: jobData as unknown as Pick<
          PublishJobRecord,
          'id' | 'creator_id' | 'mode' | 'status'
        >,
      };
    },
    async updateSchedulePublished(scheduleId, creatorId) {
      const { data, error } = await admin
        .from('publish_schedules')
        .update({ status: 'published' })
        .eq('id', scheduleId)
        .eq('creator_id', creatorId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      return (data as unknown as PublishScheduleRecord | null) ?? null;
    },
    async updateJobPublished(jobId, creatorId) {
      const { error } = await admin
        .from('content_jobs')
        .update({ status: 'published' })
        .eq('id', jobId)
        .eq('creator_id', creatorId);
      if (error) throw error;
    },
  };
}

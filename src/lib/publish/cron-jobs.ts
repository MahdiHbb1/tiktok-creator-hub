import { createHash, timingSafeEqual } from 'node:crypto';
import type { DailyBrief, LlmAdapter } from '@/lib/adapters/llm/types';
import { createGeminiLlmAdapter } from '@/lib/adapters/llm/gemini';
import type { CreatorMode } from '@/lib/creator/dna-service';
import type { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import type { AppEnv } from '@/lib/env';
import {
  generateDailyBriefForCreator,
  type BlueprintAssetRecord,
  type BlueprintCreatorProfile,
  type BlueprintTrendRecord,
  type DailyBriefWithId,
} from '@/lib/prompt/blueprint-service';
import {
  escapeTelegramHtml,
  formatCleanTikTokCaption,
  sendTelegramBotMessage,
  createTelegramScheduleReminderSender,
  type ScheduleReminderInput,
} from '@/lib/publish/schedule-service';
import {
  assertCreatorStoragePath,
  type StorageBucket,
} from '@/lib/security/upload-guard';
import type {
  PublishMode,
  PublishProvider,
} from '@/lib/adapters/publisher/types';

export const INPUT_RETENTION_HOURS = 48;
export const FAILED_INPUT_RETENTION_DAYS = 7;
export const RENDER_RETENTION_DAYS = 14;
export const STALE_SCHEDULE_AUTO_PUBLISH_DAYS = 7;

/**
 * Constant-time verification of `Authorization: Bearer <CRON_SECRET>`.
 */
export function verifyCronBearerToken(
  authHeader: string | null,
  expectedSecret: string,
): boolean {
  if (!authHeader || !expectedSecret) {
    return false;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) {
    return false;
  }
  const providedToken = match[1].trim();
  if (!providedToken) {
    return false;
  }

  // Hash both tokens to fixed 32-byte digests before timingSafeEqual to avoid length leaks.
  const actualDigest = createHash('sha256').update(providedToken, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expectedSecret, 'utf8').digest();
  return timingSafeEqual(actualDigest, expectedDigest);
}

export interface DueScheduleItem {
  scheduleId: string;
  jobId: string;
  creatorId: string;
  telegramUserId: number | null;
  title: string | null;
  captionText: string | null;
  hashtags: string[];
  soundNote: string | null;
  productLinkNote: string | null;
  isAigc: boolean;
  publishMode: PublishMode;
  provider: PublishProvider;
  scheduledAt: string;
  finalVideoUrl: string | null;
}

export interface StaleScheduleItem {
  scheduleId: string;
  jobId: string;
  creatorId: string;
}

export interface ReminderDeps {
  listDueSchedules: (dueBeforeIso: string) => Promise<DueScheduleItem[]>;
  listStaleSchedules: (staleBeforeIso: string) => Promise<StaleScheduleItem[]>;
  sendReminder: (input: ScheduleReminderInput) => Promise<void>;
  markScheduleNotified: (
    scheduleId: string,
    creatorId: string,
    sentAtIso: string,
  ) => Promise<void>;
  autoMarkPublished: (
    scheduleId: string,
    jobId: string,
    creatorId: string,
  ) => Promise<void>;
}

/**
 * Sends due TikTok schedule reminders (30-min cron) and auto-marks schedules as
 * `published` after +7 days if the creator hasn't tapped `[✅ Sudah Tayang]`.
 */
export async function runScheduleReminders(
  now: Date,
  deps: ReminderDeps,
): Promise<{ reminded: number; autoMarkedPublished: number }> {
  const nowIso = now.toISOString();
  const staleCutoffIso = new Date(
    now.getTime() - STALE_SCHEDULE_AUTO_PUBLISH_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const dueSchedules = await deps.listDueSchedules(nowIso);
  let reminded = 0;

  for (const item of dueSchedules) {
    try {
      const cleanCaption = formatCleanTikTokCaption(
        item.captionText,
        item.hashtags,
      );
      await deps.sendReminder({
        scheduleId: item.scheduleId,
        jobId: item.jobId,
        creatorId: item.creatorId,
        telegramUserId: item.telegramUserId,
        title: item.title,
        cleanCaption,
        soundNote: item.soundNote,
        productLinkNote: item.productLinkNote,
        isAigc: item.isAigc,
        publishMode: item.publishMode,
        provider: item.provider,
        scheduledAt: item.scheduledAt,
        finalVideoUrl: item.finalVideoUrl,
        kind: 'due_reminder',
      });
      await deps.markScheduleNotified(item.scheduleId, item.creatorId, nowIso);
      reminded += 1;
    } catch (err) {
      console.warn(
        `Reminder failed for schedule ${item.scheduleId}:`,
        err instanceof Error ? err.message : 'unknown error',
      );
    }
  }

  const staleSchedules = await deps.listStaleSchedules(staleCutoffIso);
  let autoMarkedPublished = 0;

  for (const stale of staleSchedules) {
    try {
      await deps.autoMarkPublished(stale.scheduleId, stale.jobId, stale.creatorId);
      autoMarkedPublished += 1;
    } catch (err) {
      console.warn(
        `Auto-mark published failed for schedule ${stale.scheduleId}:`,
        err instanceof Error ? err.message : 'unknown error',
      );
    }
  }

  return { reminded, autoMarkedPublished };
}

export interface ExpiredInputRecord {
  id: string;
  creator_id: string;
  storage_path: string;
}

export interface ExpiredRenderRecord {
  id: string;
  creator_id: string;
  final_video_path: string;
  base_video_paths?: string[];
  generated_media_paths?: string[];
}

export interface ArchivedSceneMediaRecord {
  sceneId: string;
  jobId: string;
  creatorId: string;
  storagePath: string;
}

export interface RetentionDeps {
  listExpiredInputs: (
    cutoffIso: string,
    nowIso?: string,
  ) => Promise<ExpiredInputRecord[]>;
  listExpiredRenders: (cutoffIso: string) => Promise<ExpiredRenderRecord[]>;
  listBaseRenderPaths?: (jobId: string, creatorId: string) => Promise<string[]>;
  listSceneMediaPaths?: (jobId: string, creatorId: string) => Promise<string[]>;
  listArchivedSceneMedia?: (
    limit: number,
  ) => Promise<ArchivedSceneMediaRecord[]>;
  clearSceneMediaPath?: (sceneId: string, creatorId: string) => Promise<void>;
  deleteStorageObject: (bucket: StorageBucket, path: string) => Promise<void>;
  markInputDeleted: (inputId: string, deletedAtIso: string) => Promise<void>;
  markJobArchived: (jobId: string, creatorId: string) => Promise<void>;
  onInvalidPath?: (info: {
    kind: 'input' | 'render' | 'base_render' | 'scene_media';
    id: string;
    creatorId: string;
    storagePath: string;
    error: string;
  }) => void;
}

function validateJobScopedCreatorPath(
  bucket: StorageBucket,
  storagePath: string,
  creatorId: string,
  jobId: string,
): string {
  const safePath = assertCreatorStoragePath(storagePath, creatorId, bucket);
  const segments = safePath.split('/');
  if (segments.length < 3 || segments[1] !== jobId) {
    throw new Error(`Storage path in ${bucket} does not match owning jobId`);
  }
  return safePath;
}

function reportInvalidPath(
  deps: RetentionDeps,
  info: Parameters<NonNullable<RetentionDeps['onInvalidPath']>>[0],
): void {
  if (deps.onInvalidPath) {
    deps.onInvalidPath(info);
    return;
  }
  console.warn(
    `Refused unsafe storage path during retention cleanup (${info.kind} ${info.id}): ${info.error}`,
  );
}

/**
 * Purges expired `job_inputs` (> 48h post-render) and expired rendered videos
 * (> 14d from `scheduled_at` or `created_at`) plus associated `base-*.mp4` artifacts.
 * Every object path is validated via `assertCreatorStoragePath` before deletion.
 */
export async function runRetentionCleanup(
  now: Date,
  deps: RetentionDeps,
): Promise<{ deletedInputs: number; deletedRenders: number }> {
  const nowIso = now.toISOString();
  const inputsCutoffIso = new Date(
    now.getTime() - INPUT_RETENTION_HOURS * 60 * 60 * 1000,
  ).toISOString();
  const rendersCutoffIso = new Date(
    now.getTime() - RENDER_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const expiredInputs = await deps.listExpiredInputs(inputsCutoffIso, nowIso);
  let deletedInputs = 0;

  for (const input of expiredInputs) {
    let safePath: string;
    try {
      safePath = assertCreatorStoragePath(
        input.storage_path,
        input.creator_id,
        'inputs-ephemeral',
      );
    } catch (err) {
      reportInvalidPath(deps, {
        kind: 'input',
        id: input.id,
        creatorId: input.creator_id,
        storagePath: input.storage_path,
        error: err instanceof Error ? err.message : 'invalid path',
      });
      continue;
    }

    try {
      await deps.deleteStorageObject('inputs-ephemeral', safePath);
      await deps.markInputDeleted(input.id, nowIso);
      deletedInputs += 1;
    } catch (err) {
      console.warn(
        `Failed to delete expired input ${input.id}:`,
        err instanceof Error ? err.message : 'unknown error',
      );
    }
  }

  const expiredRenders = await deps.listExpiredRenders(rendersCutoffIso);
  let deletedRenders = 0;

  for (const job of expiredRenders) {
    let safeFinalPath: string;
    try {
      safeFinalPath = assertCreatorStoragePath(
        job.final_video_path,
        job.creator_id,
        'renders-public',
      );
    } catch (err) {
      reportInvalidPath(deps, {
        kind: 'render',
        id: job.id,
        creatorId: job.creator_id,
        storagePath: job.final_video_path,
        error: err instanceof Error ? err.message : 'invalid path',
      });
      continue;
    }

    try {
      await deps.deleteStorageObject('renders-public', safeFinalPath);

      const candidateBasePaths = new Set<string>(job.base_video_paths ?? []);
      if (deps.listBaseRenderPaths) {
        const discovered = await deps.listBaseRenderPaths(
          job.id,
          job.creator_id,
        );
        for (const p of discovered) {
          candidateBasePaths.add(p);
        }
      }
      candidateBasePaths.delete(safeFinalPath);

      for (const basePath of candidateBasePaths) {
        let safeBasePath: string;
        try {
          safeBasePath = validateJobScopedCreatorPath(
            'renders-public',
            basePath,
            job.creator_id,
            job.id,
          );
        } catch (err) {
          reportInvalidPath(deps, {
            kind: 'base_render',
            id: job.id,
            creatorId: job.creator_id,
            storagePath: basePath,
            error: err instanceof Error ? err.message : 'invalid base path',
          });
          continue;
        }
        await deps.deleteStorageObject('renders-public', safeBasePath);
      }

      const candidateScenePaths = new Set<string>(
        job.generated_media_paths ?? [],
      );
      if (deps.listSceneMediaPaths) {
        const discoveredScenes = await deps.listSceneMediaPaths(
          job.id,
          job.creator_id,
        );
        for (const p of discoveredScenes) {
          candidateScenePaths.add(p);
        }
      }

      for (const scenePath of candidateScenePaths) {
        let safeScenePath: string;
        try {
          safeScenePath = validateJobScopedCreatorPath(
            'inputs-ephemeral',
            scenePath,
            job.creator_id,
            job.id,
          );
        } catch (err) {
          reportInvalidPath(deps, {
            kind: 'scene_media',
            id: job.id,
            creatorId: job.creator_id,
            storagePath: scenePath,
            error: err instanceof Error ? err.message : 'invalid scene media path',
          });
          continue;
        }
        await deps.deleteStorageObject('inputs-ephemeral', safeScenePath);
      }

      await deps.markJobArchived(job.id, job.creator_id);
      deletedRenders += 1;
    } catch (err) {
      console.warn(
        `Failed to archive expired render ${job.id}:`,
        err instanceof Error ? err.message : 'unknown error',
      );
    }
  }

  if (deps.listArchivedSceneMedia) {
    const archivedScenes =
      await deps.listArchivedSceneMedia(RETENTION_BATCH_SIZE);
    for (const item of archivedScenes) {
      let safeScenePath: string;
      try {
        safeScenePath = validateJobScopedCreatorPath(
          'inputs-ephemeral',
          item.storagePath,
          item.creatorId,
          item.jobId,
        );
      } catch (err) {
        reportInvalidPath(deps, {
          kind: 'scene_media',
          id: item.sceneId,
          creatorId: item.creatorId,
          storagePath: item.storagePath,
          error: err instanceof Error ? err.message : 'invalid scene media path',
        });
        continue;
      }

      try {
        await deps.deleteStorageObject('inputs-ephemeral', safeScenePath);
        await deps.clearSceneMediaPath?.(item.sceneId, item.creatorId);
      } catch (err) {
        console.warn(
          `Failed to cleanup archived scene media ${item.sceneId}:`,
          err instanceof Error ? err.message : 'unknown error',
        );
      }
    }
  }

  return { deletedInputs, deletedRenders };
}

export interface DailyBriefCronCreator {
  id: string;
  display_name: string;
  telegram_user_id: number | null;
  timezone: string;
  default_mode: CreatorMode;
  default_audio_mode: BlueprintCreatorProfile['default_audio_mode'];
  dna_markdown: string;
}

export interface DailyBriefCronDeps {
  listCreators: () => Promise<DailyBriefCronCreator[]>;
  hasSentBrief: (creatorId: string, briefDate: string) => Promise<boolean>;
  generateBrief: (
    creator: DailyBriefCronCreator,
    briefDate: string,
  ) => Promise<DailyBriefWithId>;
  sendBriefNotification?: (
    creator: DailyBriefCronCreator,
    briefDate: string,
    brief: DailyBriefWithId,
  ) => Promise<void>;
  markBriefSent: (
    creatorId: string,
    briefDate: string,
    sentAtIso: string,
  ) => Promise<void>;
}

/**
 * Formats a `YYYY-MM-DD` date string in the creator's configured IANA timezone.
 */
export function formatLocalDateForTimezone(
  now: Date,
  timezone = 'Asia/Jakarta',
): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  }
}

function truncateTelegramButtonLabel(value: string, maxLen: number): string {
  const clean = value.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1))}…`;
}

export function buildDailyBriefInlineKeyboard(
  briefId: string,
  brief: DailyBrief,
): {
  inline_keyboard: Array<Array<{ text: string; callback_data: string }>>;
} {
  return {
    inline_keyboard: brief.ideas.map((idea, idx) => [
      {
        text: `✨ Ide ${idx + 1}: ${truncateTelegramButtonLabel(idea.title, 32)}`,
        callback_data: `brief:${briefId}:${idx}`,
      },
    ]),
  };
}

export function formatDailyBriefTelegramText(
  creatorName: string,
  briefDate: string,
  brief: DailyBrief,
): string {
  const safeName = escapeTelegramHtml(creatorName || 'Kreator');
  const safeDate = escapeTelegramHtml(briefDate);
  const lines = [
    `☀️ <b>Daily Brief (${safeDate})</b>`,
    `Halo ${safeName}! Ini 3 ide konten untuk hari ini:`,
    '',
  ];
  brief.ideas.forEach((idea, idx) => {
    lines.push(
      `${idx + 1}. <b>${escapeTelegramHtml(idea.title)}</b> (${escapeTelegramHtml(idea.suggested_mode)})`,
    );
    lines.push(`   Hook: ${escapeTelegramHtml(idea.hook)}`);
    lines.push(`   ${escapeTelegramHtml(idea.angle)}`);
  });
  lines.push('', 'Buka aplikasi atau balas lewat bot untuk mulai buat naskah.');
  return lines.join('\n');
}

/**
 * Runs the 07:00 WIB daily brief generator across active creators idempotently.
 */
export async function runDailyBriefCron(
  now: Date,
  deps: DailyBriefCronDeps,
): Promise<{ processed: number; sent: number; skipped: number; failed: number }> {
  const creators = await deps.listCreators();
  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const creator of creators) {
    try {
      const briefDate = formatLocalDateForTimezone(now, creator.timezone);
      const alreadySent = await deps.hasSentBrief(creator.id, briefDate);
      if (alreadySent) {
        skipped += 1;
        continue;
      }

      const brief = await deps.generateBrief(creator, briefDate);
      if (creator.telegram_user_id && deps.sendBriefNotification) {
        await deps.sendBriefNotification(creator, briefDate, brief);
      }
      await deps.markBriefSent(creator.id, briefDate, now.toISOString());
      sent += 1;
    } catch (err) {
      failed += 1;
      console.warn(
        `Daily brief failed for creator ${creator.id}:`,
        err instanceof Error ? err.message : 'unknown error',
      );
    }
  }

  return {
    processed: creators.length,
    sent,
    skipped,
    failed,
  };
}

/**
 * Creates Postgres-backed `ReminderDeps` scoped cleanly for the 30-min reminder cron.
 */
export function createSupabaseReminderDeps(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  telegramBotToken = '',
): ReminderDeps {
  const telegramSender = createTelegramScheduleReminderSender(telegramBotToken);

  return {
    async listDueSchedules(dueBeforeIso) {
      const { data: schedules, error } = await admin
        .from('publish_schedules')
        .select(
          'id, job_id, creator_id, provider, publish_mode, scheduled_at, reminder_sent_at, status',
        )
        .eq('status', 'queued')
        .is('reminder_sent_at', null)
        .lte('scheduled_at', dueBeforeIso)
        .order('scheduled_at', { ascending: true })
        .limit(100);

      if (error) throw error;
      const rows = (schedules ?? []) as Array<{
        id: string;
        job_id: string;
        creator_id: string;
        provider: PublishProvider;
        publish_mode: PublishMode;
        scheduled_at: string;
      }>;
      if (rows.length === 0) return [];

      const jobIds = Array.from(new Set(rows.map((r) => r.job_id)));
      const creatorIds = Array.from(new Set(rows.map((r) => r.creator_id)));

      const [jobsRes, creatorsRes] = await Promise.all([
        admin
          .from('content_jobs')
          .select(
            'id, creator_id, title, caption_text, hashtags, sound_note, product_link_note, is_aigc, final_video_url',
          )
          .in('id', jobIds),
        admin
          .from('creators')
          .select('id, telegram_user_id')
          .in('id', creatorIds),
      ]);

      if (jobsRes.error) throw jobsRes.error;
      if (creatorsRes.error) throw creatorsRes.error;

      const jobMap = new Map(
        ((jobsRes.data ?? []) as Array<{
          id: string;
          creator_id: string;
          title: string | null;
          caption_text: string | null;
          hashtags: string[];
          sound_note: string | null;
          product_link_note: string | null;
          is_aigc: boolean;
          final_video_url: string | null;
        }>).map((j) => [j.id, j]),
      );

      const creatorMap = new Map(
        ((creatorsRes.data ?? []) as Array<{
          id: string;
          telegram_user_id: number | null;
        }>).map((c) => [c.id, c]),
      );

      const dueItems: DueScheduleItem[] = [];
      for (const row of rows) {
        const job = jobMap.get(row.job_id);
        const creator = creatorMap.get(row.creator_id);
        if (!job || job.creator_id !== row.creator_id || !creator) {
          continue;
        }
        dueItems.push({
          scheduleId: row.id,
          jobId: row.job_id,
          creatorId: row.creator_id,
          telegramUserId: creator.telegram_user_id,
          title: job.title,
          captionText: job.caption_text,
          hashtags: job.hashtags ?? [],
          soundNote: job.sound_note,
          productLinkNote: job.product_link_note,
          isAigc: Boolean(job.is_aigc),
          publishMode: row.publish_mode,
          provider: row.provider,
          scheduledAt: row.scheduled_at,
          finalVideoUrl: job.final_video_url,
        });
      }
      return dueItems;
    },
    async listStaleSchedules(staleBeforeIso) {
      const { data, error } = await admin
        .from('publish_schedules')
        .select('id, job_id, creator_id')
        .in('status', ['queued', 'notified'])
        .lte('scheduled_at', staleBeforeIso)
        .limit(100);

      if (error) throw error;
      return ((data ?? []) as Array<{
        id: string;
        job_id: string;
        creator_id: string;
      }>).map((row) => ({
        scheduleId: row.id,
        jobId: row.job_id,
        creatorId: row.creator_id,
      }));
    },
    async sendReminder(input) {
      await telegramSender(input);
    },
    async markScheduleNotified(scheduleId, creatorId, sentAtIso) {
      const { error } = await admin
        .from('publish_schedules')
        .update({ status: 'notified', reminder_sent_at: sentAtIso })
        .eq('id', scheduleId)
        .eq('creator_id', creatorId)
        .eq('status', 'queued');
      if (error) throw error;
    },
    async autoMarkPublished(scheduleId, jobId, creatorId) {
      const { error: schedErr } = await admin
        .from('publish_schedules')
        .update({ status: 'published' })
        .eq('id', scheduleId)
        .eq('creator_id', creatorId)
        .in('status', ['queued', 'notified']);
      if (schedErr) throw schedErr;

      const { error: jobErr } = await admin
        .from('content_jobs')
        .update({ status: 'published' })
        .eq('id', jobId)
        .eq('creator_id', creatorId)
        .eq('status', 'scheduled');
      if (jobErr) throw jobErr;
    },
  };
}

const RETENTION_BATCH_SIZE = 200;
const RETENTION_MAX_SCAN_ROWS = 2000;

const POST_RENDER_INPUT_STATUSES = new Set([
  'awaiting_video_approval',
  'scheduled',
  'published',
]);

const FAILED_OR_ARCHIVED_INPUT_STATUSES = new Set(['failed', 'archived']);

/**
 * Creates Postgres-backed `RetentionDeps` for 48h post-render / 7d failed-or-archived
 * ephemeral input cleanup and 14d render cleanup, using deterministic ordered pagination.
 */
export function createSupabaseRetentionDeps(
  admin: ReturnType<typeof createSupabaseAdminClient>,
): RetentionDeps {
  return {
    async listExpiredInputs(cutoffIso, nowIso) {
      const postRenderCutoffMs = new Date(cutoffIso).getTime();
      const nowMs = nowIso
        ? new Date(nowIso).getTime()
        : postRenderCutoffMs + INPUT_RETENTION_HOURS * 60 * 60 * 1000;
      const failedCutoffMs =
        nowMs - FAILED_INPUT_RETENTION_DAYS * 24 * 60 * 60 * 1000;

      const eligible: ExpiredInputRecord[] = [];
      let offset = 0;

      while (
        eligible.length < RETENTION_BATCH_SIZE &&
        offset < RETENTION_MAX_SCAN_ROWS
      ) {
        const { data: inputs, error } = await admin
          .from('job_inputs')
          .select('id, job_id, creator_id, storage_path, created_at')
          .is('deleted_at', null)
          .order('created_at', { ascending: true })
          .range(offset, offset + RETENTION_BATCH_SIZE - 1);

        if (error) throw error;
        const candidateInputs = (inputs ?? []) as Array<{
          id: string;
          job_id: string;
          creator_id: string;
          storage_path: string;
          created_at: string;
        }>;
        if (candidateInputs.length === 0) {
          break;
        }

        const jobIds = Array.from(new Set(candidateInputs.map((i) => i.job_id)));
        const [runsRes, jobsRes] = await Promise.all([
          admin
            .from('render_runs')
            .select('job_id, creator_id, status, finished_at')
            .in('job_id', jobIds)
            .eq('status', 'succeeded'),
          admin
            .from('content_jobs')
            .select('id, creator_id, status, updated_at')
            .in('id', jobIds),
        ]);

        if (runsRes.error) throw runsRes.error;
        if (jobsRes.error) throw jobsRes.error;

        const latestSucceededRenderMsByJob = new Map<string, number>();
        for (const run of (runsRes.data ?? []) as Array<{
          job_id: string;
          creator_id: string;
          finished_at: string | null;
        }>) {
          if (!run.finished_at) continue;
          const finishedMs = new Date(run.finished_at).getTime();
          if (Number.isNaN(finishedMs)) continue;
          const key = `${run.creator_id}:${run.job_id}`;
          const prev = latestSucceededRenderMsByJob.get(key);
          if (prev === undefined || finishedMs > prev) {
            latestSucceededRenderMsByJob.set(key, finishedMs);
          }
        }

        const jobMap = new Map(
          ((jobsRes.data ?? []) as Array<{
            id: string;
            creator_id: string;
            status: string;
            updated_at?: string | null;
          }>).map((j) => [`${j.creator_id}:${j.id}`, j]),
        );

        for (const inp of candidateInputs) {
          const key = `${inp.creator_id}:${inp.job_id}`;
          const job = jobMap.get(key);
          if (!job) continue;

          const latestRenderMs = latestSucceededRenderMsByJob.get(key);
          let shouldDelete = false;

          if (POST_RENDER_INPUT_STATUSES.has(job.status)) {
            shouldDelete =
              latestRenderMs !== undefined &&
              latestRenderMs <= postRenderCutoffMs;
          } else if (FAILED_OR_ARCHIVED_INPUT_STATUSES.has(job.status)) {
            if (
              latestRenderMs !== undefined &&
              latestRenderMs <= postRenderCutoffMs
            ) {
              shouldDelete = true;
            } else {
              const inputCreatedMs = new Date(inp.created_at).getTime();
              const jobUpdatedMs = job.updated_at
                ? new Date(job.updated_at).getTime()
                : inputCreatedMs;
              const referenceMs = Math.max(inputCreatedMs, jobUpdatedMs);
              shouldDelete =
                !Number.isNaN(referenceMs) && referenceMs <= failedCutoffMs;
            }
          }

          if (shouldDelete) {
            eligible.push({
              id: inp.id,
              creator_id: inp.creator_id,
              storage_path: inp.storage_path,
            });
            if (eligible.length >= RETENTION_BATCH_SIZE) {
              break;
            }
          }
        }

        if (candidateInputs.length < RETENTION_BATCH_SIZE) {
          break;
        }
        offset += RETENTION_BATCH_SIZE;
      }

      return eligible;
    },
    async listExpiredRenders(cutoffIso) {
      const cutoffMs = new Date(cutoffIso).getTime();
      const eligible: ExpiredRenderRecord[] = [];
      let offset = 0;

      while (
        eligible.length < RETENTION_BATCH_SIZE &&
        offset < RETENTION_MAX_SCAN_ROWS
      ) {
        const { data: jobs, error } = await admin
          .from('content_jobs')
          .select('id, creator_id, final_video_path, created_at, status')
          .not('final_video_path', 'is', null)
          .neq('status', 'archived')
          .order('created_at', { ascending: true })
          .range(offset, offset + RETENTION_BATCH_SIZE - 1);

        if (error) throw error;
        const candidateJobs = (jobs ?? []) as Array<{
          id: string;
          creator_id: string;
          final_video_path: string;
          created_at: string;
          status: string;
        }>;
        if (candidateJobs.length === 0) {
          break;
        }

        const jobIds = candidateJobs.map((j) => j.id);
        const { data: schedules, error: schedErr } = await admin
          .from('publish_schedules')
          .select('job_id, creator_id, scheduled_at')
          .in('job_id', jobIds)
          .order('scheduled_at', { ascending: false });

        if (schedErr) throw schedErr;
        const latestScheduleByJob = new Map<string, string>();
        for (const row of (schedules ?? []) as Array<{
          job_id: string;
          creator_id: string;
          scheduled_at: string;
        }>) {
          const key = `${row.creator_id}:${row.job_id}`;
          if (!latestScheduleByJob.has(key)) {
            latestScheduleByJob.set(key, row.scheduled_at);
          }
        }

        for (const job of candidateJobs) {
          const key = `${job.creator_id}:${job.id}`;
          const referenceTime =
            latestScheduleByJob.get(key) ?? job.created_at;
          if (new Date(referenceTime).getTime() <= cutoffMs) {
            eligible.push({
              id: job.id,
              creator_id: job.creator_id,
              final_video_path: job.final_video_path,
            });
            if (eligible.length >= RETENTION_BATCH_SIZE) {
              break;
            }
          }
        }

        if (candidateJobs.length < RETENTION_BATCH_SIZE) {
          break;
        }
        offset += RETENTION_BATCH_SIZE;
      }

      return eligible;
    },
    async listBaseRenderPaths(jobId, creatorId) {
      const paths = new Set<string>();
      const prefix = `${creatorId}/${jobId}`;
      const { data: listed, error: listErr } = await admin.storage
        .from('renders-public')
        .list(prefix, { limit: 100 });
      if (!listErr && Array.isArray(listed)) {
        for (const item of listed) {
          if (item.name && /^base-.*\.mp4$/i.test(item.name)) {
            paths.add(`${prefix}/${item.name}`);
          }
        }
      }

      const { data: runs, error: runsErr } = await admin
        .from('render_runs')
        .select('id')
        .eq('job_id', jobId)
        .eq('creator_id', creatorId)
        .eq('render_kind', 'full');
      if (!runsErr && Array.isArray(runs)) {
        for (const run of runs as Array<{ id: string }>) {
          paths.add(`${prefix}/base-${run.id}.mp4`);
        }
      }
      return Array.from(paths);
    },
    async listSceneMediaPaths(jobId, creatorId) {
      const { data, error } = await admin
        .from('job_scenes')
        .select('generated_media_path')
        .eq('job_id', jobId)
        .eq('creator_id', creatorId)
        .not('generated_media_path', 'is', null);
      if (error) throw error;
      return ((data ?? []) as Array<{ generated_media_path: string | null }>)
        .map((row) => row.generated_media_path)
        .filter((p): p is string => typeof p === 'string' && p.length > 0);
    },
    async listArchivedSceneMedia(limit) {
      const { data: sceneRows, error: sceneErr } = await admin
        .from('job_scenes')
        .select('id, job_id, creator_id, generated_media_path')
        .not('generated_media_path', 'is', null)
        .limit(limit);
      if (sceneErr) throw sceneErr;
      const rows = (sceneRows ?? []) as Array<{
        id: string;
        job_id: string;
        creator_id: string;
        generated_media_path: string | null;
      }>;
      if (rows.length === 0) return [];

      const jobIds = Array.from(new Set(rows.map((r) => r.job_id)));
      const { data: jobs, error: jobErr } = await admin
        .from('content_jobs')
        .select('id, creator_id, status')
        .in('id', jobIds)
        .eq('status', 'archived');
      if (jobErr) throw jobErr;

      const archivedKeys = new Set(
        ((jobs ?? []) as Array<{ id: string; creator_id: string }>).map(
          (j) => `${j.creator_id}:${j.id}`,
        ),
      );
      return rows
        .filter(
          (r) =>
            typeof r.generated_media_path === 'string' &&
            r.generated_media_path.length > 0 &&
            archivedKeys.has(`${r.creator_id}:${r.job_id}`),
        )
        .map((r) => ({
          sceneId: r.id,
          jobId: r.job_id,
          creatorId: r.creator_id,
          storagePath: r.generated_media_path!,
        }));
    },
    async clearSceneMediaPath(sceneId, creatorId) {
      const { error } = await admin
        .from('job_scenes')
        .update({ generated_media_path: null })
        .eq('id', sceneId)
        .eq('creator_id', creatorId);
      if (error) throw error;
    },
    async deleteStorageObject(bucket, path) {
      const { error } = await admin.storage.from(bucket).remove([path]);
      if (error) throw error;
    },
    async markInputDeleted(inputId, deletedAtIso) {
      const { error } = await admin
        .from('job_inputs')
        .update({ deleted_at: deletedAtIso })
        .eq('id', inputId);
      if (error) throw error;
    },
    async markJobArchived(jobId, creatorId) {
      const { error } = await admin
        .from('content_jobs')
        .update({
          status: 'archived',
          final_video_path: null,
          final_video_url: null,
        })
        .eq('id', jobId)
        .eq('creator_id', creatorId);
      if (error) throw error;

      const { error: clearErr } = await admin
        .from('job_scenes')
        .update({ generated_media_path: null })
        .eq('job_id', jobId)
        .eq('creator_id', creatorId);
      if (clearErr) throw clearErr;
    },
  };
}

/**
 * Creates Postgres-backed `DailyBriefCronDeps` reusing `generateDailyBriefForCreator`.
 */
export function createSupabaseDailyBriefCronDeps(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  env: AppEnv,
  opts?: {
    llm?: Pick<LlmAdapter, 'generateDailyBrief' | 'humanizeIndonesianCopy'>;
  },
): DailyBriefCronDeps {
  const llm = opts?.llm ?? createGeminiLlmAdapter(env.GEMINI_API_KEY);

  return {
    async listCreators() {
      const { data, error } = await admin
        .from('creators')
        .select(
          'id, display_name, telegram_user_id, timezone, default_mode, default_audio_mode, dna_markdown',
        )
        .eq('onboarding_completed', true);
      if (error) throw error;
      return (data ?? []) as unknown as DailyBriefCronCreator[];
    },
    async hasSentBrief(creatorId, briefDate) {
      const { data, error } = await admin
        .from('daily_briefs')
        .select('id, sent_at')
        .eq('creator_id', creatorId)
        .eq('brief_date', briefDate)
        .maybeSingle();
      if (error) throw error;
      return Boolean((data as { sent_at?: string | null } | null)?.sent_at);
    },
    async generateBrief(creator, briefDate) {
      return generateDailyBriefForCreator(creator.id, briefDate, {
        llm,
        async fetchCreator() {
          return {
            id: creator.id,
            dna_markdown: creator.dna_markdown,
            default_mode: creator.default_mode,
            default_audio_mode: creator.default_audio_mode,
          };
        },
        async listAssets(creatorId) {
          const { data, error } = await admin
            .from('creator_assets')
            .select('id, creator_id, asset_type, label, metadata')
            .eq('creator_id', creatorId);
          if (error) throw error;
          return (data ?? []) as BlueprintAssetRecord[];
        },
        async listTrends(creatorId) {
          const nowIso = new Date().toISOString();
          const { data, error } = await admin
            .from('trend_notes')
            .select('id, creator_id, note_text, active, created_at, expires_at')
            .eq('active', true)
            .gt('expires_at', nowIso)
            .or(`creator_id.is.null,creator_id.eq.${creatorId}`);
          if (error) throw error;
          return (data ?? []) as BlueprintTrendRecord[];
        },
        async getExistingBrief(creatorId, dateStr) {
          const { data, error } = await admin
            .from('daily_briefs')
            .select('id, ideas_json')
            .eq('creator_id', creatorId)
            .eq('brief_date', dateStr)
            .maybeSingle();
          if (error) throw error;
          const row = data as {
            id?: string;
            ideas_json?: DailyBrief['ideas'];
          } | null;
          const ideas = row?.ideas_json;
          return Array.isArray(ideas) && ideas.length === 3
            ? { id: row?.id, ideas }
            : null;
        },
        async saveBrief(row) {
          const { data, error } = await admin
            .from('daily_briefs')
            .upsert(row, { onConflict: 'creator_id,brief_date' })
            .select('id')
            .single();
          if (error) throw error;
          return data ? { id: String((data as { id: string }).id) } : undefined;
        },
      });
    },
    async sendBriefNotification(creator, briefDate, brief) {
      if (!creator.telegram_user_id || !env.TELEGRAM_BOT_TOKEN) {
        return;
      }
      const text = formatDailyBriefTelegramText(
        creator.display_name,
        briefDate,
        brief,
      );
      const replyMarkup = brief.briefId
        ? buildDailyBriefInlineKeyboard(brief.briefId, brief)
        : undefined;
      await sendTelegramBotMessage(
        env.TELEGRAM_BOT_TOKEN,
        creator.telegram_user_id,
        text,
        replyMarkup,
      );
    },
    async markBriefSent(creatorId, briefDate, sentAtIso) {
      const { error } = await admin
        .from('daily_briefs')
        .update({ sent_at: sentAtIso })
        .eq('creator_id', creatorId)
        .eq('brief_date', briefDate);
      if (error) throw error;
    },
  };
}

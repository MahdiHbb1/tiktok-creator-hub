import { createHash, timingSafeEqual } from 'node:crypto';
import type { DailyBrief } from '@/lib/adapters/llm/types';
import { createGeminiLlmAdapter } from '@/lib/adapters/llm/gemini';
import type { CreatorMode } from '@/lib/creator/dna-service';
import type { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import type { AppEnv } from '@/lib/env';
import {
  generateDailyBriefForCreator,
  type BlueprintAssetRecord,
  type BlueprintCreatorProfile,
  type BlueprintTrendRecord,
} from '@/lib/prompt/blueprint-service';
import {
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
}

export interface RetentionDeps {
  listExpiredInputs: (cutoffIso: string) => Promise<ExpiredInputRecord[]>;
  listExpiredRenders: (cutoffIso: string) => Promise<ExpiredRenderRecord[]>;
  listBaseRenderPaths?: (jobId: string, creatorId: string) => Promise<string[]>;
  deleteStorageObject: (bucket: StorageBucket, path: string) => Promise<void>;
  markInputDeleted: (inputId: string, deletedAtIso: string) => Promise<void>;
  markJobArchived: (jobId: string, creatorId: string) => Promise<void>;
  onInvalidPath?: (info: {
    kind: 'input' | 'render' | 'base_render';
    id: string;
    creatorId: string;
    storagePath: string;
    error: string;
  }) => void;
}

function validateJobScopedRenderPath(
  storagePath: string,
  creatorId: string,
  jobId: string,
): string {
  const safePath = assertCreatorStoragePath(
    storagePath,
    creatorId,
    'renders-public',
  );
  const segments = safePath.split('/');
  if (segments.length < 3 || segments[1] !== jobId) {
    throw new Error('Render path does not match owning jobId');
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

  const expiredInputs = await deps.listExpiredInputs(inputsCutoffIso);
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
          safeBasePath = validateJobScopedRenderPath(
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

      await deps.markJobArchived(job.id, job.creator_id);
      deletedRenders += 1;
    } catch (err) {
      console.warn(
        `Failed to archive expired render ${job.id}:`,
        err instanceof Error ? err.message : 'unknown error',
      );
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
  ) => Promise<DailyBrief>;
  sendBriefNotification?: (
    creator: DailyBriefCronCreator,
    briefDate: string,
    brief: DailyBrief,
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

function formatDailyBriefTelegramText(
  creatorName: string,
  briefDate: string,
  brief: DailyBrief,
): string {
  const lines = [
    `☀️ *Daily Brief (${briefDate})*`,
    `Halo ${creatorName || 'Kreator'}! Ini 3 ide konten untuk hari ini:`,
    '',
  ];
  brief.ideas.forEach((idea, idx) => {
    lines.push(`${idx + 1}. *${idea.title}* (${idea.suggested_mode})`);
    lines.push(`   Hook: ${idea.hook}`);
    lines.push(`   ${idea.angle}`);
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

/**
 * Creates Postgres-backed `RetentionDeps` for 48h ephemeral input and 14d render cleanup.
 */
export function createSupabaseRetentionDeps(
  admin: ReturnType<typeof createSupabaseAdminClient>,
): RetentionDeps {
  return {
    async listExpiredInputs(cutoffIso) {
      const { data: inputs, error } = await admin
        .from('job_inputs')
        .select('id, job_id, creator_id, storage_path, created_at')
        .is('deleted_at', null)
        .lte('created_at', cutoffIso)
        .limit(200);

      if (error) throw error;
      const candidateInputs = (inputs ?? []) as Array<{
        id: string;
        job_id: string;
        creator_id: string;
        storage_path: string;
        created_at: string;
      }>;
      if (candidateInputs.length === 0) return [];

      const jobIds = Array.from(new Set(candidateInputs.map((i) => i.job_id)));
      const { data: runs, error: runErr } = await admin
        .from('render_runs')
        .select('job_id, creator_id, status, finished_at')
        .in('job_id', jobIds)
        .eq('status', 'succeeded')
        .lte('finished_at', cutoffIso);

      if (runErr) throw runErr;
      const renderedJobs = new Set(
        ((runs ?? []) as Array<{ job_id: string; creator_id: string }>).map(
          (r) => `${r.creator_id}:${r.job_id}`,
        ),
      );

      // Delete inputs 48h after a succeeded render (or 48h after creation if archived/never rendered).
      const { data: jobsData, error: jobsErr } = await admin
        .from('content_jobs')
        .select('id, creator_id, status')
        .in('id', jobIds);
      if (jobsErr) throw jobsErr;

      const postRenderStatuses = new Set([
        'awaiting_video_approval',
        'scheduled',
        'published',
        'archived',
      ]);
      const eligibleJobMap = new Map(
        ((jobsData ?? []) as Array<{
          id: string;
          creator_id: string;
          status: string;
        }>).map((j) => [`${j.creator_id}:${j.id}`, postRenderStatuses.has(j.status)]),
      );

      return candidateInputs
        .filter((inp) => {
          const key = `${inp.creator_id}:${inp.job_id}`;
          return renderedJobs.has(key) || eligibleJobMap.get(key) === true;
        })
        .map((inp) => ({
          id: inp.id,
          creator_id: inp.creator_id,
          storage_path: inp.storage_path,
        }));
    },
    async listExpiredRenders(cutoffIso) {
      const { data: jobs, error } = await admin
        .from('content_jobs')
        .select('id, creator_id, final_video_path, created_at, status')
        .not('final_video_path', 'is', null)
        .neq('status', 'archived')
        .limit(200);

      if (error) throw error;
      const candidateJobs = (jobs ?? []) as Array<{
        id: string;
        creator_id: string;
        final_video_path: string;
        created_at: string;
        status: string;
      }>;
      if (candidateJobs.length === 0) return [];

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

      const cutoffMs = new Date(cutoffIso).getTime();
      return candidateJobs
        .filter((job) => {
          const key = `${job.creator_id}:${job.id}`;
          const referenceTime =
            latestScheduleByJob.get(key) ?? job.created_at;
          return new Date(referenceTime).getTime() <= cutoffMs;
        })
        .map((job) => ({
          id: job.id,
          creator_id: job.creator_id,
          final_video_path: job.final_video_path,
        }));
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
    },
  };
}

/**
 * Creates Postgres-backed `DailyBriefCronDeps` reusing `generateDailyBriefForCreator`.
 */
export function createSupabaseDailyBriefCronDeps(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  env: AppEnv,
): DailyBriefCronDeps {
  const llm = createGeminiLlmAdapter(env.GEMINI_API_KEY);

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
            .select('ideas_json')
            .eq('creator_id', creatorId)
            .eq('brief_date', dateStr)
            .maybeSingle();
          if (error) throw error;
          const ideas = (data as { ideas_json?: DailyBrief['ideas'] } | null)
            ?.ideas_json;
          return ideas ? { ideas } : null;
        },
        async saveBrief(row) {
          const { error } = await admin
            .from('daily_briefs')
            .upsert(row, { onConflict: 'creator_id,brief_date' });
          if (error) throw error;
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
      await sendTelegramBotMessage(
        env.TELEGRAM_BOT_TOKEN,
        creator.telegram_user_id,
        text,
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

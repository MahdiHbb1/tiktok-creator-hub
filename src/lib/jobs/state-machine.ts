import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { AuthContext } from '@/lib/auth/session';
import type { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import {
  AssetValidationError,
  CreatorValidationError,
  handleCreatorApiError,
  isValidUuid,
  NotFoundError,
  type AudioMode,
  type CreatorMode,
} from '@/lib/creator/dna-service';
import { assertCreatorStoragePath } from '@/lib/security/upload-guard';

/**
 * Exact 12 `content_jobs.status` states from Spec 6.3 and `0001_init_schema.sql`.
 */
export const JOB_STATUSES = [
  'idea_received',
  'awaiting_script_approval',
  'script_ready',
  'awaiting_footage',
  'generating_visuals',
  'awaiting_visual_approval',
  'rendering_video',
  'awaiting_video_approval',
  'scheduled',
  'published',
  'archived',
  'failed',
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

export const JobStatusSchema = z.enum(JOB_STATUSES);

export const INPUTS_EPHEMERAL_BUCKET = 'inputs-ephemeral' as const;
export const MAX_EPHEMERAL_INPUT_BYTES = 50 * 1024 * 1024;
export const EPHEMERAL_SIGNED_URL_TTL_SEC = 600;

export const EPHEMERAL_INPUT_TYPES = [
  'product_clip',
  'vlog_take',
  'voice_note_audio',
  'ref_screen_recording',
] as const;

export type EphemeralInputType = (typeof EPHEMERAL_INPUT_TYPES)[number];
export const EphemeralInputTypeSchema = z.enum(EPHEMERAL_INPUT_TYPES);

const EPHEMERAL_MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
};

const VALID_CREATOR_MODES: ReadonlySet<CreatorMode> = new Set([
  'product_promo',
  'vlog_affiliate',
  'faceless_ai',
]);

const VALID_JOB_STATUSES: ReadonlySet<JobStatus> = new Set(JOB_STATUSES);

const STANDARD_MEDIA_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  idea_received: ['awaiting_script_approval', 'failed'],
  awaiting_script_approval: ['generating_visuals', 'archived', 'failed'],
  script_ready: [],
  awaiting_footage: [],
  generating_visuals: ['awaiting_visual_approval', 'archived', 'failed'],
  awaiting_visual_approval: [
    'generating_visuals',
    'rendering_video',
    'archived',
    'failed',
  ],
  rendering_video: ['awaiting_video_approval', 'archived', 'failed'],
  awaiting_video_approval: ['rendering_video', 'scheduled', 'archived', 'failed'],
  scheduled: ['published', 'archived', 'failed'],
  published: ['archived'],
  archived: [],
  failed: [
    'idea_received',
    'awaiting_script_approval',
    'generating_visuals',
    'awaiting_visual_approval',
    'rendering_video',
    'awaiting_video_approval',
    'scheduled',
    'archived',
  ],
};

const VLOG_AFFILIATE_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  idea_received: ['awaiting_script_approval', 'failed'],
  awaiting_script_approval: [
    'script_ready',
    'awaiting_footage',
    'archived',
    'failed',
  ],
  script_ready: ['awaiting_footage', 'published', 'archived', 'failed'],
  awaiting_footage: ['rendering_video', 'script_ready', 'archived', 'failed'],
  generating_visuals: [],
  awaiting_visual_approval: [],
  rendering_video: ['awaiting_video_approval', 'archived', 'failed'],
  awaiting_video_approval: ['rendering_video', 'scheduled', 'archived', 'failed'],
  scheduled: ['published', 'archived', 'failed'],
  published: ['archived'],
  archived: [],
  failed: [
    'idea_received',
    'awaiting_script_approval',
    'script_ready',
    'awaiting_footage',
    'rendering_video',
    'awaiting_video_approval',
    'scheduled',
    'archived',
  ],
};

const TRANSITIONS_BY_MODE: Record<
  CreatorMode,
  Record<JobStatus, readonly JobStatus[]>
> = {
  product_promo: STANDARD_MEDIA_TRANSITIONS,
  faceless_ai: STANDARD_MEDIA_TRANSITIONS,
  vlog_affiliate: VLOG_AFFILIATE_TRANSITIONS,
};

/**
 * Error thrown when a `content_jobs.status` transition violates the Spec 6.3 state machine.
 */
export class InvalidJobTransitionError extends Error {
  readonly statusCode = 409;

  constructor(message: string) {
    super(message);
    this.name = 'InvalidJobTransitionError';
  }
}

/**
 * Returns true if transitioning from `from` to `to` is valid for `mode`.
 */
export function canTransitionJob(
  from: JobStatus,
  to: JobStatus,
  mode: CreatorMode,
): boolean {
  if (
    !VALID_JOB_STATUSES.has(from) ||
    !VALID_JOB_STATUSES.has(to) ||
    !VALID_CREATOR_MODES.has(mode)
  ) {
    return false;
  }
  return TRANSITIONS_BY_MODE[mode][from].includes(to);
}

/**
 * Asserts that a `content_jobs.status` transition is valid for `mode`, throwing `InvalidJobTransitionError` otherwise.
 */
export function assertValidJobTransition(
  from: JobStatus,
  to: JobStatus,
  mode: CreatorMode,
): void {
  if (!canTransitionJob(from, to, mode)) {
    throw new InvalidJobTransitionError(
      `Transisi status job tidak valid untuk mode "${mode}": ${from} -> ${to}.`,
    );
  }
}

/**
 * Validates and resolves the stage to resume when retrying a `failed` job from `last_failed_stage`.
 */
export function resolveRetryTargetStatus(
  status: JobStatus,
  mode: CreatorMode,
  lastFailedStage: string | null | undefined,
  hasDraftContent = false,
): JobStatus {
  if (status !== 'failed') {
    throw new InvalidJobTransitionError(
      'Hanya job dengan status failed yang dapat diulang (retry).',
    );
  }

  const candidate: JobStatus =
    lastFailedStage && lastFailedStage.trim()
      ? (lastFailedStage.trim() as JobStatus)
      : hasDraftContent
        ? 'awaiting_script_approval'
        : 'idea_received';

  if (
    !VALID_JOB_STATUSES.has(candidate) ||
    candidate === 'failed' ||
    candidate === 'archived' ||
    candidate === 'published'
  ) {
    throw new InvalidJobTransitionError(
      `Tahap pemulihan job tidak valid: ${String(lastFailedStage ?? '')}.`,
    );
  }

  assertValidJobTransition('failed', candidate, mode);
  return candidate;
}

/**
 * Builds the `failed` status update payload preserving `last_failed_stage` and sanitized `error_message`.
 */
export function buildFailurePatch(
  currentStage: JobStatus,
  mode: CreatorMode,
  errorMessage: string,
): {
  status: 'failed';
  last_failed_stage: JobStatus;
  error_message: string;
} {
  assertValidJobTransition(currentStage, 'failed', mode);
  return {
    status: 'failed',
    last_failed_stage: currentStage,
    error_message: errorMessage.trim().slice(0, 1000) || 'Terjadi kegagalan proses.',
  };
}

/**
 * Validates ephemeral input upload size (`<= 50 MB`) and MIME allowlist before issuing signed upload URLs or registering `job_inputs`.
 */
export function validateEphemeralInputSpec(input: {
  mimeType: string;
  fileSizeBytes: number;
}): { normalizedMime: string; extension: string } {
  if (
    !Number.isFinite(input.fileSizeBytes) ||
    input.fileSizeBytes <= 0 ||
    !Number.isInteger(input.fileSizeBytes)
  ) {
    throw new AssetValidationError(
      'INVALID_ASSET_INPUT',
      'Ukuran file harus berupa bilangan bulat positif.',
    );
  }

  if (input.fileSizeBytes > MAX_EPHEMERAL_INPUT_BYTES) {
    throw new AssetValidationError(
      'SIZE_EXCEEDED',
      'Ukuran file melebihi batas maksimal 50 MB.',
    );
  }

  const normalizedMime = input.mimeType.split(';')[0].trim().toLowerCase();
  const extension = EPHEMERAL_MIME_EXTENSIONS[normalizedMime];
  if (!extension) {
    throw new AssetValidationError(
      'INVALID_TYPE',
      'Tipe file tidak diizinkan untuk bucket penyimpanan sementara.',
    );
  }

  return { normalizedMime, extension };
}

export interface ContentJobRow {
  id: string;
  creator_id: string;
  mode: CreatorMode;
  audio_mode: AudioMode;
  source_channel: 'telegram' | 'pwa' | 'daily_brief';
  status: JobStatus;
  input_text: string;
  input_reference_url: string | null;
  selected_asset_ids: string[];
  title: string | null;
  hook_text: string | null;
  voiceover_script: string | null;
  talking_points_json: unknown;
  caption_text: string | null;
  hashtags: string[];
  sound_note: string | null;
  product_link_note: string | null;
  is_aigc: boolean;
  final_video_path: string | null;
  final_video_url: string | null;
  duration_sec: number | null;
  error_message: string | null;
  last_failed_stage: string | null;
  created_at: string;
  updated_at: string;
}

export interface JobSceneRow {
  id: string;
  job_id: string;
  creator_id: string;
  scene_index: number;
  duration_sec: number;
  narration_text: string;
  on_screen_text: string;
  visual_type: 'locked_product_photo' | 'user_clip' | 'ai_image' | 'html_motion_card';
  visual_prompt: string;
  asset_id: string | null;
  job_input_id: string | null;
  generated_media_path: string | null;
  motion_preset: 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right' | 'static_card';
  approved: boolean;
}

export interface JobInputRow {
  id: string;
  job_id: string;
  creator_id: string;
  input_type: EphemeralInputType;
  storage_path: string;
  mime_type: string;
  file_size_bytes: number;
  deleted_at: string | null;
  created_at: string;
}

export interface JobSubtitleRow {
  id: string;
  job_id: string;
  creator_id: string;
  segment_index: number;
  start_ms: number;
  end_ms: number;
  text: string;
  words_json: unknown;
}

export const JOB_SAFE_SELECT_COLUMNS =
  'id, creator_id, mode, audio_mode, source_channel, status, input_text, input_reference_url, selected_asset_ids, title, hook_text, voiceover_script, talking_points_json, caption_text, hashtags, sound_note, product_link_note, is_aigc, final_video_path, final_video_url, duration_sec, error_message, last_failed_stage, created_at, updated_at';

export const JOB_SCENE_SELECT_COLUMNS =
  'id, job_id, creator_id, scene_index, duration_sec, narration_text, on_screen_text, visual_type, visual_prompt, asset_id, job_input_id, generated_media_path, motion_preset, approved';

export const JOB_INPUT_SELECT_COLUMNS =
  'id, job_id, creator_id, input_type, storage_path, mime_type, file_size_bytes, deleted_at, created_at';

export const JOB_SUBTITLE_SELECT_COLUMNS =
  'id, job_id, creator_id, segment_index, start_ms, end_ms, text, words_json';

/**
 * Fetches a single `content_jobs` record strictly scoped by `WHERE id = $1 AND creator_id = $2`,
 * throwing `NotFoundError` (404) when absent or owned by another creator.
 */
export async function fetchOwnedJobOrThrow(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  jobId: string,
  creatorId: string,
): Promise<ContentJobRow> {
  const { data, error } = await admin
    .from('content_jobs')
    .select(JOB_SAFE_SELECT_COLUMNS)
    .eq('id', jobId)
    .eq('creator_id', creatorId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  if (!data) {
    throw new NotFoundError('Job tidak ditemukan.');
  }
  return data as unknown as ContentJobRow;
}

/**
 * Verifies every UUID in `assetIds` belongs to `creatorId` (`creator_assets`), throwing `NotFoundError` otherwise.
 */
export async function verifyOwnedAssetIds(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  assetIds: string[],
): Promise<
  Array<{
    id: string;
    creator_id: string;
    asset_type: 'product_photo' | 'character_ref' | 'brand_logo' | 'style_ref';
    label: string;
    storage_path: string;
    metadata: Record<string, unknown>;
  }>
> {
  const uniqueIds = Array.from(new Set(assetIds));
  if (uniqueIds.length === 0) {
    return [];
  }

  const { data, error } = await admin
    .from('creator_assets')
    .select('id, creator_id, asset_type, label, storage_path, metadata')
    .eq('creator_id', creatorId)
    .in('id', uniqueIds);

  if (error) {
    throw error;
  }

  const owned = (data ?? []) as Array<{
    id: string;
    creator_id: string;
    asset_type: 'product_photo' | 'character_ref' | 'brand_logo' | 'style_ref';
    label: string;
    storage_path: string;
    metadata: Record<string, unknown>;
  }>;

  const ownedMap = new Map(owned.map((a) => [a.id, a]));
  for (const id of uniqueIds) {
    const asset = ownedMap.get(id);
    if (!asset || asset.creator_id !== creatorId) {
      throw new NotFoundError('Aset yang dipilih tidak ditemukan.');
    }
  }
  return uniqueIds.map((id) => ownedMap.get(id)!);
}

/**
 * Validates that an ephemeral storage object path belongs to `creatorId/jobId/...` inside `inputs-ephemeral`.
 */
export function assertJobEphemeralStoragePath(
  storagePath: string,
  ctx: Pick<AuthContext, 'effectiveCreatorId'>,
  jobId: string,
): string {
  const safePath = assertCreatorStoragePath(
    storagePath,
    ctx.effectiveCreatorId,
    INPUTS_EPHEMERAL_BUCKET,
  );
  const segments = safePath.split('/');
  if (segments.length < 3 || segments[1] !== jobId) {
    throw new CreatorValidationError(
      'Path penyimpanan input tidak sesuai dengan ID job ini.',
    );
  }
  return safePath;
}

export function extensionForEphemeralMime(mime: string): string {
  const normalized = mime.split(';')[0].trim().toLowerCase();
  return EPHEMERAL_MIME_EXTENSIONS[normalized] ?? 'mp4';
}

/**
 * Attaches short-lived signed preview URLs (`generated_media_url`) to scenes with valid
 * `inputs-ephemeral/{creatorId}/{jobId}/...` paths.
 */
export async function attachSignedScenePreviewUrls<
  T extends Pick<JobSceneRow, 'generated_media_path'>,
>(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  ctx: Pick<AuthContext, 'effectiveCreatorId'>,
  jobId: string,
  scenes: T[],
): Promise<Array<T & { generated_media_url?: string | null }>> {
  const bucketApi = admin.storage.from(INPUTS_EPHEMERAL_BUCKET) as unknown as {
    createSignedUrl?: (
      path: string,
      expiresIn: number,
    ) => Promise<{
      data?: { signedUrl?: string | null } | null;
      error?: unknown;
    }>;
  };
  if (typeof bucketApi.createSignedUrl !== 'function') {
    return scenes;
  }

  return Promise.all(
    scenes.map(async (scene) => {
      if (!scene.generated_media_path) {
        return { ...scene, generated_media_url: null };
      }
      let safePath: string;
      try {
        safePath = assertJobEphemeralStoragePath(
          scene.generated_media_path,
          ctx,
          jobId,
        );
      } catch {
        return { ...scene, generated_media_url: null };
      }
      try {
        const { data, error } = await bucketApi.createSignedUrl!(
          safePath,
          EPHEMERAL_SIGNED_URL_TTL_SEC,
        );
        if (error) {
          return { ...scene, generated_media_url: null };
        }
        return { ...scene, generated_media_url: data?.signedUrl ?? null };
      } catch {
        return { ...scene, generated_media_url: null };
      }
    }),
  );
}

/**
 * Awaits Next.js 15+ dynamic route `context.params` and validates the job UUID.
 */
export async function extractJobIdParam(context: {
  params: Promise<{ id: string }>;
}): Promise<string> {
  const { id } = await context.params;
  if (!id || !isValidUuid(id)) {
    throw new CreatorValidationError('ID job tidak valid.');
  }
  return id;
}

/**
 * Maps job API errors (including `InvalidJobTransitionError` -> 409) to consistent no-store JSON responses.
 */
export function handleJobApiError(err: unknown): NextResponse {
  if (err instanceof InvalidJobTransitionError) {
    return NextResponse.json(
      { error: err.message },
      { status: err.statusCode, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return handleCreatorApiError(err);
}

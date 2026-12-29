import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { AuthContext } from '@/lib/auth/session';
import type { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import {
  CreatorValidationError,
  isValidUuid,
  NotFoundError,
  recordAssistAudit,
  type AudioMode,
  type CreatorMode,
} from '@/lib/creator/dna-service';
import type { AppEnv } from '@/lib/env';
import {
  assertValidJobTransition,
  buildFailurePatch,
  fetchOwnedJobOrThrow,
  INPUTS_EPHEMERAL_BUCKET,
  InvalidJobTransitionError,
  JOB_SUBTITLE_SELECT_COLUMNS,
  type ContentJobRow,
  type JobStatus,
} from '@/lib/jobs/state-machine';
import type { SubtitleSegment } from '@/lib/media/ass-subtitle';
import {
  MOTION_CARD_TEMPLATES,
  VIDEO_FONT_PRESETS,
  VIDEO_TEXT_SIZES,
  type MotionCardTemplate,
  type VideoFontPreset,
  type VideoTextSize,
} from '@/lib/media/motion-card-html';
import { signHmac, verifyHmac } from '@/lib/security/crypto';
import {
  assertCreatorStoragePath,
  type StorageBucket,
} from '@/lib/security/upload-guard';

export const RENDERS_PUBLIC_BUCKET = 'renders-public' as const;
export const ASSETS_PERMANENT_BUCKET = 'assets-permanent' as const;
export const RENDER_MANIFEST_TTL_SEC = 900;

const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const VALID_MODES = new Set<CreatorMode>([
  'product_promo',
  'vlog_affiliate',
  'faceless_ai',
]);
const VALID_AUDIO_MODES = new Set<AudioMode>([
  'silent_or_native',
  'edge_tts',
  'creator_voice_note',
]);

export type RenderKind = 'full' | 'subtitle_only';
export type RenderRunner = 'github_actions' | 'local_cli';
export const SCENE_TRANSITION_VALUES = [
  'cut',
  'fade',
  'slideleft',
  'wipeleft',
] as const;
export type SceneTransitionValue = (typeof SCENE_TRANSITION_VALUES)[number];

export const RenderKindSchema = z.enum(['full', 'subtitle_only']);
export const SceneTransitionPresetSchema = z.enum(SCENE_TRANSITION_VALUES);
export const MotionCardTemplateSchema = z.enum(MOTION_CARD_TEMPLATES);
export const VideoFontPresetSchema = z.enum(VIDEO_FONT_PRESETS);
export const VideoTextSizeSchema = z.enum(VIDEO_TEXT_SIZES);
export const HexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Warna harus format hex #RRGGBB.');

export const SubtitleWordSchema = z
  .object({
    word: z.string().max(120),
    start_ms: z.number().int().nonnegative(),
    end_ms: z.number().int().nonnegative(),
  })
  .refine((w) => w.end_ms >= w.start_ms, {
    message: 'end_ms kata harus >= start_ms',
  });

export const SubtitleSegmentInputSchema = z
  .object({
    segment_index: z.number().int().nonnegative(),
    start_ms: z.number().int().nonnegative(),
    end_ms: z.number().int().nonnegative(),
    text: z.string().max(1000),
    words_json: z.array(SubtitleWordSchema).max(200).optional().default([]),
  })
  .refine((s) => s.end_ms >= s.start_ms, {
    message: 'end_ms segmen harus >= start_ms',
  });

export const RenderDispatchBodySchema = z
  .object({
    renderKind: RenderKindSchema.optional(),
    render_kind: RenderKindSchema.optional(),
    subtitles: z.array(SubtitleSegmentInputSchema).max(2000).optional(),
    transitionPreset: SceneTransitionPresetSchema.optional(),
    transition_preset: SceneTransitionPresetSchema.optional(),
    motionTemplate: MotionCardTemplateSchema.optional(),
    motion_template: MotionCardTemplateSchema.optional(),
    fontPreset: VideoFontPresetSchema.optional(),
    font_preset: VideoFontPresetSchema.optional(),
    textSize: VideoTextSizeSchema.optional(),
    text_size: VideoTextSizeSchema.optional(),
    accentColor: HexColorSchema.optional(),
    accent_color: HexColorSchema.optional(),
    subtitleColor: HexColorSchema.optional(),
    subtitle_color: HexColorSchema.optional(),
    qualityTier: z.enum(['standard', 'premium']).optional(),
    quality_tier: z.enum(['standard', 'premium']).optional(),
  })
  .transform((val) => ({
    renderKind: val.renderKind ?? val.render_kind ?? 'full',
    subtitles: val.subtitles,
    transitionPreset: val.transitionPreset ?? val.transition_preset,
    motionTemplate: val.motionTemplate ?? val.motion_template,
    fontPreset: val.fontPreset ?? val.font_preset,
    textSize: val.textSize ?? val.text_size,
    accentColor: val.accentColor ?? val.accent_color,
    subtitleColor: val.subtitleColor ?? val.subtitle_color,
    qualityTier: val.qualityTier ?? val.quality_tier ?? 'standard',
  }));

export const RenderCallbackBodySchema = z
  .object({
    job_id: z.string().uuid(),
    render_run_id: z.string().uuid(),
    status: z.enum(['succeeded', 'failed']),
    video_path: z.string().min(1).max(500).optional().nullable(),
    video_url: z.string().url().max(2000).optional().nullable(),
    duration_sec: z.number().positive().max(3600).optional().nullable(),
    subtitles_json: z.array(SubtitleSegmentInputSchema).max(2000).optional(),
    error_message: z.string().max(2000).optional().nullable(),
    logs_excerpt: z.string().max(4000).optional().nullable(),
  })
  .refine(
    (val) => val.status !== 'succeeded' || Boolean(val.video_path?.trim()),
    {
      message: 'video_path wajib disertakan saat render berhasil.',
    },
  );

export type RenderCallbackBody = z.infer<typeof RenderCallbackBodySchema>;

export interface ManifestSceneInput {
  id: string;
  scene_index: number;
  duration_sec: number;
  narration_text: string;
  on_screen_text: string;
  visual_type:
    | 'locked_product_photo'
    | 'user_clip'
    | 'ai_image'
    | 'html_motion_card';
  visual_prompt?: string;
  asset_storage_path?: string | null;
  input_storage_path?: string | null;
  generated_media_path?: string | null;
  motion_preset:
    | 'zoom_in'
    | 'zoom_out'
    | 'pan_left'
    | 'pan_right'
    | 'static_card';
}

export interface ManifestJobInputItem {
  id: string;
  input_type:
    | 'product_clip'
    | 'vlog_take'
    | 'voice_note_audio'
    | 'ref_screen_recording';
  storage_path: string;
  mime_type: string;
}

export interface RenderTtsProviderConfig {
  provider: 'elevenlabs' | 'fish_audio' | 'openai';
  apiKey: string;
  model?: string;
  voiceId?: string;
}

export interface RenderGeminiTtsConfig {
  apiKey: string;
  model?: string;
  voiceName?: string;
}

export interface BuildManifestInput {
  jobId: string;
  renderRunId: string;
  creatorId: string;
  mode: CreatorMode;
  audioMode: AudioMode;
  renderKind: RenderKind;
  voiceId?: string;
  ttsProvider?: RenderTtsProviderConfig;
  geminiTts?: RenderGeminiTtsConfig;
  title?: string | null;
  hookText?: string | null;
  voiceoverScript?: string | null;
  isAigc?: boolean;
  baseVideoPath?: string | null;
  transitionPreset?: SceneTransitionValue;
  motionTemplate?: MotionCardTemplate;
  fontPreset?: VideoFontPreset;
  textSize?: VideoTextSize;
  accentColor?: string;
  subtitleColor?: string;
  scenes: ManifestSceneInput[];
  inputs?: ManifestJobInputItem[];
  subtitles: SubtitleSegment[];
}

export interface BuildManifestDeps {
  createSignedDownloadUrl: (
    storagePath: string,
    bucket?: StorageBucket,
  ) => Promise<string>;
  createSignedUploadUrl: (
    storagePath: string,
    bucket?: typeof RENDERS_PUBLIC_BUCKET,
  ) => Promise<string>;
}

export interface SignedManifestScene {
  id: string;
  scene_index: number;
  duration_sec: number;
  narration_text: string;
  on_screen_text: string;
  visual_type:
    | 'locked_product_photo'
    | 'user_clip'
    | 'ai_image'
    | 'html_motion_card';
  motion_preset:
    | 'zoom_in'
    | 'zoom_out'
    | 'pan_left'
    | 'pan_right'
    | 'static_card';
  downloadUrl: string | null;
}

export interface SignedManifestInputItem {
  id: string;
  input_type:
    | 'product_clip'
    | 'vlog_take'
    | 'voice_note_audio'
    | 'ref_screen_recording';
  mime_type: string;
  downloadUrl: string;
}

export interface SignedRenderManifest {
  jobId: string;
  renderRunId: string;
  creatorId: string;
  mode: CreatorMode;
  audioMode: AudioMode;
  renderKind: RenderKind;
  voiceId: string;
  ttsProvider?: RenderTtsProviderConfig;
  geminiTts?: RenderGeminiTtsConfig;
  title: string | null;
  hookText: string | null;
  voiceoverScript: string | null;
  isAigc: boolean;
  uploadPath: string;
  uploadUrl: string;
  baseUploadPath: string | null;
  baseUploadUrl: string | null;
  baseVideoDownloadUrl: string | null;
  transitionPreset?: SceneTransitionValue;
  motionTemplate?: MotionCardTemplate;
  fontPreset?: VideoFontPreset;
  textSize?: VideoTextSize;
  accentColor?: string;
  subtitleColor?: string;
  scenes: SignedManifestScene[];
  inputs: SignedManifestInputItem[];
  subtitles: SubtitleSegment[];
  expiresInSec: number;
}

export interface DispatchJobRecord {
  id: string;
  creator_id: string;
  mode: CreatorMode;
  status: JobStatus;
  final_video_path: string | null;
  error_message?: string | null;
  last_failed_stage?: string | null;
}

export interface RenderWorkflowDispatchPayload {
  job_id: string;
  render_run_id: string;
  manifest_url: string;
  callback_url: string;
}

export interface DispatchDeps {
  fetchOwnedJob: (
    jobId: string,
    creatorId: string,
  ) => Promise<DispatchJobRecord | null>;
  hasActiveRenderRun?: (jobId: string, creatorId: string) => Promise<boolean>;
  hasVlogTakeInput?: (jobId: string, creatorId: string) => Promise<boolean>;
  fetchSubtitles?: (
    jobId: string,
    creatorId: string,
  ) => Promise<SubtitleSegment[]>;
  replaceSubtitles?: (
    jobId: string,
    creatorId: string,
    subtitles: SubtitleSegment[],
  ) => Promise<void>;
  subtitles?: SubtitleSegment[];
  transitionPreset?: SceneTransitionValue;
  motionTemplate?: MotionCardTemplate;
  fontPreset?: VideoFontPreset;
  textSize?: VideoTextSize;
  accentColor?: string;
  subtitleColor?: string;
  estimatedCostIdr?: number;
  transitionJobToRendering: (
    jobId: string,
    creatorId: string,
    allowedFromStatuses: JobStatus[],
  ) => Promise<boolean>;
  rollbackJobStatus?: (
    jobId: string,
    creatorId: string,
    previousStatus: JobStatus,
    previousFailure?: {
      errorMessage: string | null;
      lastFailedStage: string | null;
    },
  ) => Promise<void>;
  createRenderRun: (input: {
    jobId: string;
    creatorId: string;
    runner: RenderRunner;
    renderKind: RenderKind;
    estimatedCostIdr: number;
  }) => Promise<{ id: string }>;
  markRenderRunFailed?: (
    renderRunId: string,
    jobId: string,
    creatorId: string,
    logsExcerpt: string,
  ) => Promise<void>;
  triggerWorkflowDispatch: (
    payload: RenderWorkflowDispatchPayload,
  ) => Promise<void>;
  recordAudit?: (entry: {
    action: string;
    resourceType: string;
    resourceId: string | null;
    metadata?: Record<string, unknown>;
  }) => Promise<void>;
  appBaseUrl: string;
  runner?: RenderRunner;
}

export interface RenderSucceededEvent {
  jobId: string;
  renderRunId: string;
  creatorId: string;
  videoPath: string;
  videoUrl: string | null;
  durationSec: number | null;
}

function assertSafeIdentifier(value: string, label: string): string {
  if (
    !value ||
    value.includes('/') ||
    value.includes('\\') ||
    value.includes('..') ||
    value.includes('\0')
  ) {
    throw new CreatorValidationError(`Invalid ${label}`);
  }
  return value;
}

/**
 * Validates that a storage object key is strictly scoped to `{creatorId}/{jobId}/...`
 * inside `inputs-ephemeral` or `renders-public`.
 */
export function assertJobScopedStoragePath(
  storagePath: string,
  creatorId: string,
  jobId: string,
  bucket: typeof INPUTS_EPHEMERAL_BUCKET | typeof RENDERS_PUBLIC_BUCKET,
): string {
  assertSafeIdentifier(jobId, 'jobId');
  const safePath = assertCreatorStoragePath(storagePath, creatorId, bucket);
  const segments = safePath.split('/');
  if (segments.length < 3 || segments[1] !== jobId) {
    throw new CreatorValidationError(
      'Path penyimpanan render tidak sesuai dengan ID job ini.',
    );
  }
  return safePath;
}

/**
 * Signs a render manifest/callback payload using HMAC-SHA256.
 */
export function signRenderRequest(payload: string, secret: string): string {
  return signHmac(payload, secret);
}

/**
 * Verifies an `X-Render-Signature` HMAC-SHA256 digest in constant time, failing closed on empty input.
 */
export function verifyRenderRequestSignature(
  payload: string,
  signatureHex: string,
  secret: string,
): boolean {
  if (!payload || !signatureHex || !secret) {
    return false;
  }
  return verifyHmac(payload, signatureHex.trim(), secret);
}

async function resolveSceneDownloadUrl(
  scene: ManifestSceneInput,
  creatorId: string,
  jobId: string,
  createSignedDownloadUrl: BuildManifestDeps['createSignedDownloadUrl'],
): Promise<string | null> {
  if (scene.generated_media_path) {
    const safePath = assertJobScopedStoragePath(
      scene.generated_media_path,
      creatorId,
      jobId,
      INPUTS_EPHEMERAL_BUCKET,
    );
    return createSignedDownloadUrl(safePath, INPUTS_EPHEMERAL_BUCKET);
  }
  if (scene.asset_storage_path) {
    const safePath = assertCreatorStoragePath(
      scene.asset_storage_path,
      creatorId,
      ASSETS_PERMANENT_BUCKET,
    );
    return createSignedDownloadUrl(safePath, ASSETS_PERMANENT_BUCKET);
  }
  if (scene.input_storage_path) {
    const safePath = assertJobScopedStoragePath(
      scene.input_storage_path,
      creatorId,
      jobId,
      INPUTS_EPHEMERAL_BUCKET,
    );
    return createSignedDownloadUrl(safePath, INPUTS_EPHEMERAL_BUCKET);
  }
  return null;
}

/**
 * Builds a least-privilege render manifest scoped to a single `(creatorId, jobId, renderRunId)`
 * with short-lived signed download URLs and a single random 128-bit upload path in `renders-public`.
 */
export async function buildSignedRenderManifest(
  input: BuildManifestInput,
  deps: BuildManifestDeps,
): Promise<SignedRenderManifest> {
  const creatorId = assertSafeIdentifier(input.creatorId, 'creatorId');
  const jobId = assertSafeIdentifier(input.jobId, 'jobId');
  const renderRunId = assertSafeIdentifier(input.renderRunId, 'renderRunId');

  if (!VALID_MODES.has(input.mode)) {
    throw new CreatorValidationError('Mode job tidak valid.');
  }
  if (!VALID_AUDIO_MODES.has(input.audioMode)) {
    throw new CreatorValidationError('Mode audio tidak valid.');
  }
  if (input.renderKind !== 'full' && input.renderKind !== 'subtitle_only') {
    throw new CreatorValidationError('Jenis render tidak valid.');
  }

  const randomHex128 = randomBytes(16).toString('hex');
  const uploadPath = assertJobScopedStoragePath(
    `${creatorId}/${jobId}/${randomHex128}.mp4`,
    creatorId,
    jobId,
    RENDERS_PUBLIC_BUCKET,
  );
  const uploadUrl = await deps.createSignedUploadUrl(
    uploadPath,
    RENDERS_PUBLIC_BUCKET,
  );

  let baseUploadPath: string | null = null;
  let baseUploadUrl: string | null = null;
  let baseVideoDownloadUrl: string | null = null;

  if (input.renderKind === 'full') {
    baseUploadPath = assertJobScopedStoragePath(
      `${creatorId}/${jobId}/base-${renderRunId}.mp4`,
      creatorId,
      jobId,
      RENDERS_PUBLIC_BUCKET,
    );
    baseUploadUrl = await deps.createSignedUploadUrl(
      baseUploadPath,
      RENDERS_PUBLIC_BUCKET,
    );
  } else if (input.baseVideoPath) {
    const safeBasePath = assertJobScopedStoragePath(
      input.baseVideoPath,
      creatorId,
      jobId,
      RENDERS_PUBLIC_BUCKET,
    );
    baseVideoDownloadUrl = await deps.createSignedDownloadUrl(
      safeBasePath,
      RENDERS_PUBLIC_BUCKET,
    );
  }

  const sortedScenes = [...input.scenes].sort(
    (a, b) => a.scene_index - b.scene_index,
  );
  const scenes: SignedManifestScene[] = await Promise.all(
    sortedScenes.map(async (scene) => ({
      id: scene.id,
      scene_index: scene.scene_index,
      duration_sec: scene.duration_sec,
      narration_text: scene.narration_text,
      on_screen_text: scene.on_screen_text,
      visual_type: scene.visual_type,
      motion_preset: scene.motion_preset,
      downloadUrl: await resolveSceneDownloadUrl(
        scene,
        creatorId,
        jobId,
        deps.createSignedDownloadUrl,
      ),
    })),
  );

  const inputs: SignedManifestInputItem[] = await Promise.all(
    (input.inputs ?? []).map(async (item) => {
      const safePath = assertJobScopedStoragePath(
        item.storage_path,
        creatorId,
        jobId,
        INPUTS_EPHEMERAL_BUCKET,
      );
      return {
        id: item.id,
        input_type: item.input_type,
        mime_type: item.mime_type,
        downloadUrl: await deps.createSignedDownloadUrl(
          safePath,
          INPUTS_EPHEMERAL_BUCKET,
        ),
      };
    }),
  );

  const subtitles: SubtitleSegment[] = [...input.subtitles]
    .sort((a, b) =>
      a.start_ms !== b.start_ms
        ? a.start_ms - b.start_ms
        : a.segment_index - b.segment_index,
    )
    .map((seg, idx) => ({
      segment_index: Number.isInteger(seg.segment_index) ? seg.segment_index : idx,
      start_ms: Math.max(0, Math.round(seg.start_ms)),
      end_ms: Math.max(Math.round(seg.start_ms), Math.round(seg.end_ms)),
      text: String(seg.text ?? ''),
      words_json: Array.isArray(seg.words_json) ? seg.words_json : [],
    }));

  return {
    jobId,
    renderRunId,
    creatorId,
    mode: input.mode,
    audioMode: input.audioMode,
    renderKind: input.renderKind,
    voiceId: input.voiceId?.trim() || 'id-ID-GadisNeural',
    ...(input.ttsProvider ? { ttsProvider: input.ttsProvider } : {}),
    ...(input.geminiTts ? { geminiTts: input.geminiTts } : {}),
    title: input.title ?? null,
    hookText: input.hookText ?? null,
    voiceoverScript: input.voiceoverScript ?? null,
    isAigc: Boolean(input.isAigc),
    uploadPath,
    uploadUrl,
    baseUploadPath,
    baseUploadUrl,
    baseVideoDownloadUrl,
    ...(input.transitionPreset ? { transitionPreset: input.transitionPreset } : {}),
    ...(input.motionTemplate ? { motionTemplate: input.motionTemplate } : {}),
    ...(input.fontPreset ? { fontPreset: input.fontPreset } : {}),
    ...(input.textSize ? { textSize: input.textSize } : {}),
    ...(input.accentColor ? { accentColor: input.accentColor } : {}),
    ...(input.subtitleColor ? { subtitleColor: input.subtitleColor } : {}),
    scenes,
    inputs,
    subtitles,
    expiresInSec: RENDER_MANIFEST_TTL_SEC,
  };
}

/**
 * Triggers `.github/workflows/render-video.yml` via GitHub Actions `workflow_dispatch`
 * passing only least-privilege URLs and IDs (never secrets).
 */
export async function triggerGitHubRenderWorkflow(input: {
  githubToken: string;
  githubRepo: string;
  ref?: string;
  payload: RenderWorkflowDispatchPayload;
  fetchFn?: typeof fetch;
}): Promise<void> {
  const token = input.githubToken.trim();
  const repo = input.githubRepo.trim();
  if (!token || !GITHUB_REPO_RE.test(repo)) {
    throw new Error(
      'Konfigurasi GITHUB_TOKEN atau GITHUB_REPO tidak valid untuk render dispatch.',
    );
  }

  const [owner, repoName] = repo.split('/');
  const endpoint = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/actions/workflows/render-video.yml/dispatches`;
  const fetchFn = input.fetchFn ?? fetch;

  const res = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      ref: input.ref ?? 'main',
      inputs: input.payload,
    }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(
      `GitHub workflow_dispatch gagal (${res.status}): ${detail.slice(0, 300)}`,
    );
  }
}

/**
 * Validates ownership & job state transitions, optionally replaces subtitles, creates a Rp0 `render_runs` row,
 * dispatches the stateless worker, and rolls back cleanly if workflow dispatch fails.
 */
export async function dispatchRenderRun(
  ctx: AuthContext,
  jobId: string,
  renderKind: RenderKind,
  deps: DispatchDeps,
): Promise<{ renderRunId: string }> {
  if (!ctx.effectiveCreatorId) {
    throw new CreatorValidationError('effectiveCreatorId wajib tersedia.');
  }
  if (renderKind !== 'full' && renderKind !== 'subtitle_only') {
    throw new CreatorValidationError('renderKind harus full atau subtitle_only.');
  }

  const job = await deps.fetchOwnedJob(jobId, ctx.effectiveCreatorId);
  if (!job || job.creator_id !== ctx.effectiveCreatorId) {
    throw new NotFoundError('Job tidak ditemukan.');
  }

  if (deps.hasActiveRenderRun) {
    const hasActive = await deps.hasActiveRenderRun(jobId, ctx.effectiveCreatorId);
    if (hasActive) {
      throw new InvalidJobTransitionError(
        'Proses render untuk job ini sedang berjalan.',
      );
    }
  }

  // `/api/jobs/[id]/inputs` transitions vlog_affiliate `awaiting_footage -> rendering_video` upon vlog upload;
  // allow dispatching that initial full render when no active render_runs record exists yet.
  const isPostUploadVlogDispatch =
    job.mode === 'vlog_affiliate' &&
    job.status === 'rendering_video' &&
    renderKind === 'full';

  if (renderKind === 'subtitle_only') {
    if (!job.final_video_path) {
      throw new InvalidJobTransitionError(
        'Belum ada video hasil render untuk re-render subtitle.',
      );
    }
    if (job.status !== 'awaiting_video_approval' && job.status !== 'failed') {
      throw new InvalidJobTransitionError(
        `Re-render subtitle tidak tersedia pada status "${job.status}".`,
      );
    }
  }

  if (!isPostUploadVlogDispatch) {
    assertValidJobTransition(job.status, 'rendering_video', job.mode);
  }

  if (
    renderKind === 'full' &&
    job.mode === 'vlog_affiliate' &&
    deps.hasVlogTakeInput
  ) {
    const hasVlogTake = await deps.hasVlogTakeInput(jobId, ctx.effectiveCreatorId);
    if (!hasVlogTake) {
      throw new CreatorValidationError(
        'Unggah video vlog utuh terlebih dahulu sebelum memulai render.',
      );
    }
  }

  const previousStatus = job.status;
  const previousFailure =
    previousStatus === 'failed'
      ? {
          errorMessage: job.error_message ?? null,
          lastFailedStage: job.last_failed_stage ?? null,
        }
      : undefined;
  const allowedFromStatuses: JobStatus[] = isPostUploadVlogDispatch
    ? ['rendering_video']
    : [previousStatus];

  const revertJobStatus = async (err?: unknown) => {
    if (!deps.rollbackJobStatus) {
      return;
    }
    if (previousStatus === 'rendering_video') {
      const msg =
        err instanceof Error ? err.message : 'Gagal memicu worker render video.';
      const failurePatch = buildFailurePatch(
        'rendering_video',
        job.mode,
        msg,
      );
      await deps
        .rollbackJobStatus(jobId, ctx.effectiveCreatorId, 'failed', {
          errorMessage: failurePatch.error_message,
          lastFailedStage: failurePatch.last_failed_stage,
        })
        .catch(() => undefined);
      return;
    }
    if (previousFailure) {
      await deps
        .rollbackJobStatus(
          jobId,
          ctx.effectiveCreatorId,
          previousStatus,
          previousFailure,
        )
        .catch(() => undefined);
    } else {
      await deps
        .rollbackJobStatus(jobId, ctx.effectiveCreatorId, previousStatus)
        .catch(() => undefined);
    }
  };

  const transitioned = await deps.transitionJobToRendering(
    jobId,
    ctx.effectiveCreatorId,
    allowedFromStatuses,
  );
  if (!transitioned) {
    throw new InvalidJobTransitionError(
      'Status job berubah sebelum antrean render dibuat.',
    );
  }

  let previousSubtitles: SubtitleSegment[] | null = null;
  if (deps.subtitles !== undefined && deps.replaceSubtitles) {
    try {
      if (deps.fetchSubtitles) {
        previousSubtitles = await deps.fetchSubtitles(
          jobId,
          ctx.effectiveCreatorId,
        );
      }
      await deps.replaceSubtitles(jobId, ctx.effectiveCreatorId, deps.subtitles);
    } catch (err) {
      await revertJobStatus(err);
      throw err;
    }
  }

  const restoreSubtitles = async () => {
    if (previousSubtitles !== null && deps.replaceSubtitles) {
      await deps
        .replaceSubtitles(jobId, ctx.effectiveCreatorId, previousSubtitles)
        .catch(() => undefined);
    }
  };

  let runId: string;
  try {
    const run = await deps.createRenderRun({
      jobId,
      creatorId: ctx.effectiveCreatorId,
      runner: deps.runner ?? 'github_actions',
      renderKind,
      estimatedCostIdr: deps.estimatedCostIdr ?? 0,
    });
    runId = run.id;
  } catch (err) {
    await restoreSubtitles();
    await revertJobStatus(err);
    throw err;
  }

  const baseUrl = deps.appBaseUrl.replace(/\/+$/, '');
  const manifestParams = new URLSearchParams({
    job_id: jobId,
    render_run_id: runId,
  });
  if (deps.transitionPreset && deps.transitionPreset !== 'cut') {
    manifestParams.set('transition', deps.transitionPreset);
  }
  if (deps.motionTemplate) {
    manifestParams.set('motion_template', deps.motionTemplate);
  }
  if (deps.fontPreset && deps.fontPreset !== 'jakarta') {
    manifestParams.set('font', deps.fontPreset);
  }
  if (deps.textSize && deps.textSize !== 'md') {
    manifestParams.set('text_size', deps.textSize);
  }
  if (deps.accentColor) {
    manifestParams.set('accent_color', deps.accentColor);
  }
  if (deps.subtitleColor) {
    manifestParams.set('subtitle_color', deps.subtitleColor);
  }
  const manifestUrl = `${baseUrl}/api/internal/render-manifest?${manifestParams.toString()}`;
  const callbackUrl = `${baseUrl}/api/internal/render-callback`;

  try {
    await deps.triggerWorkflowDispatch({
      job_id: jobId,
      render_run_id: runId,
      manifest_url: manifestUrl,
      callback_url: callbackUrl,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Gagal memicu worker render.';
    if (deps.markRenderRunFailed) {
      await deps
        .markRenderRunFailed(runId, jobId, ctx.effectiveCreatorId, msg.slice(0, 2000))
        .catch(() => undefined);
    }
    await restoreSubtitles();
    await revertJobStatus(err);
    throw err;
  }

  if (deps.recordAudit) {
    await deps.recordAudit({
      action: 'content_job.render',
      resourceType: 'content_job',
      resourceId: jobId,
      metadata: {
        render_run_id: runId,
        render_kind: renderKind,
        previous_status: previousStatus,
      },
    });
  }

  return { renderRunId: runId };
}

/**
 * Builds Postgres + GitHub Actions `DispatchDeps` shared by `/render` and `/retry`.
 */
export function createSupabaseRenderDispatchDeps(
  ctx: AuthContext,
  admin: ReturnType<typeof createSupabaseAdminClient>,
  env: Pick<AppEnv, 'NEXT_PUBLIC_APP_URL' | 'GITHUB_TOKEN' | 'GITHUB_REPO'>,
  opts?: {
    subtitles?: SubtitleSegment[];
    transitionPreset?: SceneTransitionValue;
    motionTemplate?: MotionCardTemplate;
    fontPreset?: VideoFontPreset;
    textSize?: VideoTextSize;
    accentColor?: string;
    subtitleColor?: string;
    estimatedCostIdr?: number;
  },
): DispatchDeps {
  return {
    appBaseUrl: env.NEXT_PUBLIC_APP_URL,
    subtitles: opts?.subtitles,
    transitionPreset: opts?.transitionPreset,
    motionTemplate: opts?.motionTemplate,
    fontPreset: opts?.fontPreset,
    textSize: opts?.textSize,
    accentColor: opts?.accentColor,
    subtitleColor: opts?.subtitleColor,
    estimatedCostIdr: opts?.estimatedCostIdr,
    async fetchOwnedJob(jobId, creatorId) {
      return fetchOwnedJobOrThrow(admin, jobId, creatorId);
    },
    async hasActiveRenderRun(jobId, creatorId) {
      const { data, error } = await admin
        .from('render_runs')
        .select('id')
        .eq('job_id', jobId)
        .eq('creator_id', creatorId)
        .in('status', ['queued', 'running'])
        .limit(1);
      if (error) {
        throw error;
      }
      return Array.isArray(data) && data.length > 0;
    },
    async hasVlogTakeInput(jobId, creatorId) {
      const { data, error } = await admin
        .from('job_inputs')
        .select('id')
        .eq('job_id', jobId)
        .eq('creator_id', creatorId)
        .eq('input_type', 'vlog_take')
        .is('deleted_at', null)
        .limit(1);
      if (error) {
        throw error;
      }
      return Array.isArray(data) && data.length > 0;
    },
    async fetchSubtitles(jobId, creatorId) {
      const { data, error } = await admin
        .from('job_subtitles')
        .select(JOB_SUBTITLE_SELECT_COLUMNS)
        .eq('job_id', jobId)
        .eq('creator_id', creatorId)
        .order('segment_index', { ascending: true });
      if (error) {
        throw error;
      }
      return (data ?? []) as SubtitleSegment[];
    },
    async replaceSubtitles(jobId, creatorId, subtitles) {
      await replaceJobSubtitlesInDb(admin, jobId, creatorId, subtitles);
    },
    async transitionJobToRendering(jobId, creatorId, allowedFromStatuses) {
      const { data, error } = await admin
        .from('content_jobs')
        .update({
          status: 'rendering_video',
          error_message: null,
          last_failed_stage: null,
        })
        .eq('id', jobId)
        .eq('creator_id', creatorId)
        .in('status', allowedFromStatuses)
        .select('id')
        .maybeSingle();
      if (error) {
        throw error;
      }
      return Boolean(data);
    },
    async rollbackJobStatus(jobId, creatorId, previousStatus, previousFailure) {
      const patch: Record<string, unknown> = { status: previousStatus };
      if (previousStatus === 'failed' && previousFailure) {
        patch.error_message = previousFailure.errorMessage;
        patch.last_failed_stage = previousFailure.lastFailedStage;
      }
      await admin
        .from('content_jobs')
        .update(patch)
        .eq('id', jobId)
        .eq('creator_id', creatorId)
        .eq('status', 'rendering_video')
        .select('id')
        .maybeSingle();
    },
    async createRenderRun({
      jobId,
      creatorId,
      runner,
      renderKind,
      estimatedCostIdr,
    }) {
      const { data, error } = await admin
        .from('render_runs')
        .insert({
          job_id: jobId,
          creator_id: creatorId,
          runner,
          render_kind: renderKind,
          status: 'queued',
          estimated_cost_idr: estimatedCostIdr,
        })
        .select('id')
        .single();
      if (error || !data) {
        throw error ?? new Error('Gagal mencatat antrean render.');
      }
      return { id: String((data as { id: string }).id) };
    },
    async markRenderRunFailed(renderRunIdToFail, jobId, creatorId, logsExcerpt) {
      await admin
        .from('render_runs')
        .update({
          status: 'failed',
          finished_at: new Date().toISOString(),
          logs_excerpt: logsExcerpt,
        })
        .eq('id', renderRunIdToFail)
        .eq('job_id', jobId)
        .eq('creator_id', creatorId)
        .in('status', ['queued', 'running'])
        .select('id')
        .maybeSingle();
    },
    async triggerWorkflowDispatch(payload) {
      await triggerGitHubRenderWorkflow({
        githubToken: env.GITHUB_TOKEN ?? '',
        githubRepo: env.GITHUB_REPO ?? '',
        payload,
      });
    },
    async recordAudit(entry) {
      await recordAssistAudit(admin, ctx, entry);
    },
  };
}

/**
 * Replaces all `job_subtitles` rows for `(jobId, creatorId)` atomically per job.
 */
export async function replaceJobSubtitlesInDb(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  jobId: string,
  creatorId: string,
  subtitles: SubtitleSegment[],
): Promise<void> {
  const { error: deleteErr } = await admin
    .from('job_subtitles')
    .delete()
    .eq('job_id', jobId)
    .eq('creator_id', creatorId);

  if (deleteErr) {
    throw deleteErr;
  }

  if (subtitles.length === 0) {
    return;
  }

  const rows = [...subtitles]
    .sort((a, b) =>
      a.start_ms !== b.start_ms
        ? a.start_ms - b.start_ms
        : a.segment_index - b.segment_index,
    )
    .map((seg, idx) => {
      const startMs = Math.max(0, Math.round(seg.start_ms));
      const endMs = Math.max(startMs, Math.round(seg.end_ms));
      return {
        job_id: jobId,
        creator_id: creatorId,
        segment_index: Number.isInteger(seg.segment_index)
          ? seg.segment_index
          : idx,
        start_ms: startMs,
        end_ms: endMs,
        text: String(seg.text ?? '').slice(0, 1000),
        words_json: Array.isArray(seg.words_json) ? seg.words_json : [],
      };
    });

  const { error: insertErr } = await admin.from('job_subtitles').insert(rows);
  if (insertErr) {
    throw insertErr;
  }
}

interface RenderRunLookupRow {
  id: string;
  job_id: string;
  creator_id: string;
  render_kind: RenderKind;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
}

function resolveCallbackVideoUrl(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  safeVideoPath: string,
  providedUrl: string | null | undefined,
): string | null {
  const bucketApi = admin.storage.from(RENDERS_PUBLIC_BUCKET) as unknown as {
    getPublicUrl?: (path: string) => { data?: { publicUrl?: string } };
  };
  const canonicalPublicUrl =
    typeof bucketApi.getPublicUrl === 'function'
      ? bucketApi.getPublicUrl(safeVideoPath).data?.publicUrl ?? null
      : null;

  if (providedUrl) {
    let parsed: URL;
    try {
      parsed = new URL(providedUrl);
    } catch {
      throw new CreatorValidationError('URL video callback tidak valid.');
    }
    const canonicalUrl = canonicalPublicUrl ? new URL(canonicalPublicUrl) : null;
    const expectedPathname = canonicalUrl
      ? canonicalUrl.pathname
      : `/storage/v1/object/public/${RENDERS_PUBLIC_BUCKET}/${safeVideoPath}`;

    if (parsed.protocol !== 'https:' || parsed.pathname !== expectedPathname) {
      throw new CreatorValidationError(
        'URL video callback tidak cocok dengan path render yang diizinkan.',
      );
    }
    if (canonicalUrl && parsed.origin !== canonicalUrl.origin) {
      throw new CreatorValidationError(
        'Origin URL video callback tidak cocok dengan storage resmi.',
      );
    }
    return parsed.toString();
  }

  return canonicalPublicUrl;
}

/**
 * Processes an authenticated worker render callback idempotently, validating
 * `(render_run_id, job_id)` ownership and `renders-public/{creator_id}/{job_id}/...` paths.
 */
export async function processRenderCallback(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  body: RenderCallbackBody,
  opts?: {
    onVideoReady?: (event: RenderSucceededEvent) => Promise<void>;
  },
): Promise<{
  ok: true;
  idempotent: boolean;
  renderRunId: string;
  status: 'succeeded' | 'failed';
}> {
  if (!isValidUuid(body.job_id) || !isValidUuid(body.render_run_id)) {
    throw new CreatorValidationError('job_id atau render_run_id tidak valid.');
  }

  const { data: runData, error: runErr } = await admin
    .from('render_runs')
    .select('id, job_id, creator_id, render_kind, status')
    .eq('id', body.render_run_id)
    .eq('job_id', body.job_id)
    .maybeSingle();

  if (runErr) {
    throw runErr;
  }
  const run = runData as unknown as RenderRunLookupRow | null;
  if (!run) {
    throw new NotFoundError('Render run tidak ditemukan.');
  }

  const { data: jobData, error: jobErr } = await admin
    .from('content_jobs')
    .select('id, creator_id, mode, status, duration_sec, final_video_path')
    .eq('id', body.job_id)
    .eq('creator_id', run.creator_id)
    .maybeSingle();

  if (jobErr) {
    throw jobErr;
  }
  const job = jobData as unknown as Pick<
    ContentJobRow,
    'id' | 'creator_id' | 'mode' | 'status' | 'duration_sec' | 'final_video_path'
  > | null;
  if (!job) {
    throw new NotFoundError('Job tidak ditemukan.');
  }

  if (run.status === 'succeeded' || run.status === 'failed') {
    return {
      ok: true,
      idempotent: true,
      renderRunId: run.id,
      status: run.status,
    };
  }

  const nowIso = new Date().toISOString();

  if (body.status === 'failed') {
    const failurePatch = buildFailurePatch(
      'rendering_video',
      job.mode,
      body.error_message?.trim() || 'Proses render video gagal.',
    );

    let alreadyTransitioned = false;
    if (job.status === 'rendering_video') {
      const { data: updatedJob, error: jobUpdateErr } = await admin
        .from('content_jobs')
        .update(failurePatch)
        .eq('id', job.id)
        .eq('creator_id', job.creator_id)
        .eq('status', 'rendering_video')
        .select('id')
        .maybeSingle();

      if (jobUpdateErr) {
        throw jobUpdateErr;
      }
      if (!updatedJob) {
        throw new InvalidJobTransitionError(
          'Status job berubah sebelum kegagalan render dicatat.',
        );
      }
    } else if (job.status === 'failed') {
      alreadyTransitioned = true;
    } else {
      throw new InvalidJobTransitionError(
        `Callback ditolak karena status job saat ini adalah "${job.status}".`,
      );
    }

    const { data: claimedRun, error: claimErr } = await admin
      .from('render_runs')
      .update({
        status: 'failed',
        finished_at: nowIso,
        logs_excerpt:
          body.logs_excerpt?.trim().slice(0, 4000) ??
          failurePatch.error_message,
      })
      .eq('id', run.id)
      .eq('job_id', job.id)
      .eq('creator_id', job.creator_id)
      .in('status', ['queued', 'running'])
      .select('id, status')
      .maybeSingle();

    if (claimErr) {
      throw claimErr;
    }

    return {
      ok: true,
      idempotent: alreadyTransitioned || !claimedRun,
      renderRunId: run.id,
      status: 'failed',
    };
  }

  assertValidJobTransition(
    'rendering_video',
    'awaiting_video_approval',
    job.mode,
  );

  let safeVideoPath: string;
  try {
    safeVideoPath = assertJobScopedStoragePath(
      String(body.video_path ?? '').trim(),
      job.creator_id,
      job.id,
      RENDERS_PUBLIC_BUCKET,
    );
  } catch {
    throw new CreatorValidationError(
      'Path video hasil render tidak valid atau tidak sesuai pemilik.',
    );
  }

  if (!safeVideoPath.toLowerCase().endsWith('.mp4')) {
    throw new CreatorValidationError('File hasil render harus berformat .mp4.');
  }

  const resolvedVideoUrl = resolveCallbackVideoUrl(
    admin,
    safeVideoPath,
    body.video_url,
  );

  const nextDuration = body.duration_sec ?? job.duration_sec ?? null;
  let alreadyTransitioned = false;

  if (job.status === 'rendering_video') {
    if (body.subtitles_json !== undefined) {
      await replaceJobSubtitlesInDb(
        admin,
        job.id,
        job.creator_id,
        body.subtitles_json,
      );
    }

    const { data: updatedJob, error: jobUpdateErr } = await admin
      .from('content_jobs')
      .update({
        status: 'awaiting_video_approval',
        final_video_path: safeVideoPath,
        final_video_url: resolvedVideoUrl,
        duration_sec: nextDuration,
        error_message: null,
        last_failed_stage: null,
      })
      .eq('id', job.id)
      .eq('creator_id', job.creator_id)
      .eq('status', 'rendering_video')
      .select('id')
      .maybeSingle();

    if (jobUpdateErr) {
      throw jobUpdateErr;
    }
    if (!updatedJob) {
      throw new InvalidJobTransitionError(
        'Status job berubah sebelum hasil render disimpan.',
      );
    }
  } else if (
    job.status === 'awaiting_video_approval' &&
    job.final_video_path === safeVideoPath
  ) {
    alreadyTransitioned = true;
  } else {
    throw new InvalidJobTransitionError(
      `Callback ditolak karena status job saat ini adalah "${job.status}".`,
    );
  }

  const { data: claimedRun, error: claimErr } = await admin
    .from('render_runs')
    .update({
      status: 'succeeded',
      finished_at: nowIso,
      logs_excerpt: body.logs_excerpt?.trim().slice(0, 4000) ?? null,
    })
    .eq('id', run.id)
    .eq('job_id', job.id)
    .eq('creator_id', job.creator_id)
    .in('status', ['queued', 'running'])
    .select('id, status')
    .maybeSingle();

  if (claimErr) {
    throw claimErr;
  }

  if (!alreadyTransitioned && claimedRun && opts?.onVideoReady) {
    await opts
      .onVideoReady({
        jobId: job.id,
        renderRunId: run.id,
        creatorId: job.creator_id,
        videoPath: safeVideoPath,
        videoUrl: resolvedVideoUrl,
        durationSec: nextDuration,
      })
      .catch(() => undefined);
  }

  return {
    ok: true,
    idempotent: alreadyTransitioned || !claimedRun,
    renderRunId: run.id,
    status: 'succeeded',
  };
}

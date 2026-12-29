import { NextResponse } from 'next/server';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { UnauthorizedError } from '@/lib/auth/session';
import {
  resolveCreatorApiKey,
  resolveFirstAvailableByokKey,
} from '@/lib/byok/byok-service';
import {
  CreatorValidationError,
  isValidUuid,
  jsonOk,
  NotFoundError,
} from '@/lib/creator/dna-service';
import {
  handleJobApiError,
  InvalidJobTransitionError,
  JOB_INPUT_SELECT_COLUMNS,
  JOB_SCENE_SELECT_COLUMNS,
  JOB_SUBTITLE_SELECT_COLUMNS,
  type ContentJobRow,
  type JobInputRow,
  type JobSceneRow,
} from '@/lib/jobs/state-machine';
import type { SubtitleSegment } from '@/lib/media/ass-subtitle';
import {
  buildSignedRenderManifest,
  HexColorSchema,
  MotionCardTemplateSchema,
  RENDER_MANIFEST_TTL_SEC,
  RENDERS_PUBLIC_BUCKET,
  SceneTransitionPresetSchema,
  verifyRenderRequestSignature,
  VideoFontPresetSchema,
  VideoTextSizeSchema,
  type RenderGeminiTtsConfig,
  type RenderKind,
  type RenderTtsProviderConfig,
} from '@/lib/media/render-dispatch';

interface RenderRunManifestRow {
  id: string;
  job_id: string;
  creator_id: string;
  render_kind: RenderKind;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  estimated_cost_idr?: number | null;
}

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const url = new URL(req.url);
    const jobId = url.searchParams.get('job_id')?.trim() ?? '';
    const renderRunId = url.searchParams.get('render_run_id')?.trim() ?? '';

    if (!isValidUuid(jobId) || !isValidUuid(renderRunId)) {
      throw new CreatorValidationError('job_id dan render_run_id harus UUID valid.');
    }

    const env = getEnv();
    const signature = req.headers.get('x-render-signature')?.trim() ?? '';
    if (
      !verifyRenderRequestSignature(
        `${jobId}:${renderRunId}`,
        signature,
        env.RENDER_CALLBACK_SECRET,
      )
    ) {
      throw new UnauthorizedError('Tanda tangan manifest render tidak valid.');
    }

    const admin = createSupabaseAdminClient(env);

    const { data: runData, error: runErr } = await admin
      .from('render_runs')
      .select('id, job_id, creator_id, render_kind, status, estimated_cost_idr')
      .eq('id', renderRunId)
      .eq('job_id', jobId)
      .maybeSingle();

    if (runErr) {
      throw runErr;
    }
    const run = runData as unknown as RenderRunManifestRow | null;
    if (!run) {
      throw new NotFoundError('Render run tidak ditemukan.');
    }
    if (run.status !== 'queued' && run.status !== 'running') {
      throw new InvalidJobTransitionError(
        `Manifest tidak lagi tersedia untuk render run berstatus "${run.status}".`,
      );
    }

    const { data: jobData, error: jobErr } = await admin
      .from('content_jobs')
      .select(
        'id, creator_id, mode, audio_mode, status, title, hook_text, voiceover_script, is_aigc, final_video_path',
      )
      .eq('id', jobId)
      .eq('creator_id', run.creator_id)
      .maybeSingle();

    if (jobErr) {
      throw jobErr;
    }
    const job = jobData as unknown as Pick<
      ContentJobRow,
      | 'id'
      | 'creator_id'
      | 'mode'
      | 'audio_mode'
      | 'status'
      | 'title'
      | 'hook_text'
      | 'voiceover_script'
      | 'is_aigc'
      | 'final_video_path'
    > | null;
    if (!job) {
      throw new NotFoundError('Job tidak ditemukan.');
    }
    if (job.status !== 'rendering_video') {
      throw new InvalidJobTransitionError(
        `Manifest tidak tersedia karena status job adalah "${job.status}".`,
      );
    }

    if (run.status === 'queued') {
      await admin
        .from('render_runs')
        .update({
          status: 'running',
          started_at: new Date().toISOString(),
        })
        .eq('id', run.id)
        .eq('job_id', job.id)
        .eq('creator_id', job.creator_id)
        .eq('status', 'queued')
        .select('id')
        .maybeSingle();
    }

    const [creatorRes, scenesRes, inputsRes, subtitlesRes] = await Promise.all([
      admin
        .from('creators')
        .select('voice_id')
        .eq('id', job.creator_id)
        .maybeSingle(),
      admin
        .from('job_scenes')
        .select(JOB_SCENE_SELECT_COLUMNS)
        .eq('job_id', job.id)
        .eq('creator_id', job.creator_id)
        .order('scene_index', { ascending: true }),
      admin
        .from('job_inputs')
        .select(JOB_INPUT_SELECT_COLUMNS)
        .eq('job_id', job.id)
        .eq('creator_id', job.creator_id)
        .is('deleted_at', null),
      admin
        .from('job_subtitles')
        .select(JOB_SUBTITLE_SELECT_COLUMNS)
        .eq('job_id', job.id)
        .eq('creator_id', job.creator_id)
        .order('segment_index', { ascending: true }),
    ]);

    if (creatorRes.error) throw creatorRes.error;
    if (scenesRes.error) throw scenesRes.error;
    if (inputsRes.error) throw inputsRes.error;
    if (subtitlesRes.error) throw subtitlesRes.error;

    const scenes = (scenesRes.data ?? []) as JobSceneRow[];
    const inputs = (inputsRes.data ?? []) as JobInputRow[];
    const subtitles = (subtitlesRes.data ?? []) as SubtitleSegment[];

    const assetIds = Array.from(
      new Set(
        scenes
          .map((s) => s.asset_id)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    );
    const assetPathMap = new Map<string, string>();
    if (assetIds.length > 0) {
      const { data: assetsData, error: assetsErr } = await admin
        .from('creator_assets')
        .select('id, storage_path')
        .eq('creator_id', job.creator_id)
        .in('id', assetIds);
      if (assetsErr) {
        throw assetsErr;
      }
      for (const asset of (assetsData ?? []) as Array<{
        id: string;
        storage_path: string;
      }>) {
        assetPathMap.set(asset.id, asset.storage_path);
      }
    }

    const inputPathMap = new Map<string, string>(
      inputs.map((inp) => [inp.id, inp.storage_path]),
    );

    let baseVideoPath: string | null = null;
    if (run.render_kind === 'subtitle_only') {
      const { data: fullRuns } = await admin
        .from('render_runs')
        .select('id')
        .eq('job_id', job.id)
        .eq('creator_id', job.creator_id)
        .eq('render_kind', 'full')
        .eq('status', 'succeeded')
        .order('created_at', { ascending: false })
        .limit(1);

      const latestFullRunId =
        Array.isArray(fullRuns) && fullRuns[0]
          ? String((fullRuns[0] as { id: string }).id)
          : null;

      if (latestFullRunId) {
        const baseCandidate = `${job.creator_id}/${job.id}/base-${latestFullRunId}.mp4`;
        const { data: baseSigned, error: baseSignErr } = await admin.storage
          .from(RENDERS_PUBLIC_BUCKET)
          .createSignedUrl(baseCandidate, RENDER_MANIFEST_TTL_SEC);
        if (!baseSignErr && baseSigned?.signedUrl) {
          baseVideoPath = baseCandidate;
        }
      }

      if (!baseVideoPath) {
        baseVideoPath = job.final_video_path;
      }
      if (!baseVideoPath) {
        throw new InvalidJobTransitionError(
          'Video dasar untuk re-render subtitle tidak ditemukan.',
        );
      }
    }

    const voiceId =
      (creatorRes.data as { voice_id?: string } | null)?.voice_id ??
      'id-ID-GadisNeural';

    let ttsProvider: RenderTtsProviderConfig | undefined;
    const byokTts = await resolveFirstAvailableByokKey(
      admin,
      job.creator_id,
      ['elevenlabs', 'fish_audio', 'openai'],
      env.TOKEN_ENCRYPTION_KEY,
    );
    if (byokTts) {
      ttsProvider = {
        provider: byokTts.provider as RenderTtsProviderConfig['provider'],
        apiKey: byokTts.apiKey,
        ...(byokTts.preferredModel ? { model: byokTts.preferredModel } : {}),
      };
    } else if (
      env.ENABLE_PAID_PROVIDERS &&
      Number(run.estimated_cost_idr ?? 0) > 0
    ) {
      if (env.ELEVENLABS_API_KEY?.trim()) {
        ttsProvider = {
          provider: 'elevenlabs',
          apiKey: env.ELEVENLABS_API_KEY.trim(),
        };
      } else if (env.FISH_AUDIO_API_KEY?.trim()) {
        ttsProvider = {
          provider: 'fish_audio',
          apiKey: env.FISH_AUDIO_API_KEY.trim(),
        };
      } else if (env.OPENAI_API_KEY?.trim()) {
        ttsProvider = {
          provider: 'openai',
          apiKey: env.OPENAI_API_KEY.trim(),
        };
      }
    }

    let geminiTts: RenderGeminiTtsConfig | undefined;
    if (!ttsProvider && job.audio_mode === 'edge_tts') {
      const byokGemini = await resolveCreatorApiKey(
        admin,
        job.creator_id,
        'gemini',
        env.TOKEN_ENCRYPTION_KEY,
      );
      const geminiKey = byokGemini?.apiKey || env.GEMINI_API_KEY?.trim();
      if (geminiKey) {
        geminiTts = {
          apiKey: geminiKey,
          model: env.GEMINI_TTS_MODEL?.trim() || 'gemini-3.8-flash-tts',
        };
      }
    }

    const rawTransition = url.searchParams.get('transition')?.trim();
    const rawMotionTemplate = url.searchParams.get('motion_template')?.trim();
    const rawFontPreset = url.searchParams.get('font')?.trim();
    const rawTextSize = url.searchParams.get('text_size')?.trim();
    const rawAccentColor = url.searchParams.get('accent_color')?.trim();
    const rawSubtitleColor = url.searchParams.get('subtitle_color')?.trim();
    const parsedTransition = rawTransition
      ? SceneTransitionPresetSchema.safeParse(rawTransition)
      : null;
    const parsedMotionTemplate = rawMotionTemplate
      ? MotionCardTemplateSchema.safeParse(rawMotionTemplate)
      : null;
    const parsedFontPreset = rawFontPreset
      ? VideoFontPresetSchema.safeParse(rawFontPreset)
      : null;
    const parsedTextSize = rawTextSize
      ? VideoTextSizeSchema.safeParse(rawTextSize)
      : null;
    const parsedAccentColor = rawAccentColor
      ? HexColorSchema.safeParse(rawAccentColor)
      : null;
    const parsedSubtitleColor = rawSubtitleColor
      ? HexColorSchema.safeParse(rawSubtitleColor)
      : null;

    const manifest = await buildSignedRenderManifest(
      {
        jobId: job.id,
        renderRunId: run.id,
        creatorId: job.creator_id,
        mode: job.mode,
        audioMode: job.audio_mode,
        renderKind: run.render_kind,
        voiceId,
        ...(ttsProvider ? { ttsProvider } : {}),
        ...(geminiTts ? { geminiTts } : {}),
        title: job.title,
        hookText: job.hook_text,
        voiceoverScript: job.voiceover_script,
        isAigc: job.is_aigc,
        baseVideoPath,
        transitionPreset: parsedTransition?.success
          ? parsedTransition.data
          : undefined,
        motionTemplate: parsedMotionTemplate?.success
          ? parsedMotionTemplate.data
          : undefined,
        fontPreset: parsedFontPreset?.success ? parsedFontPreset.data : undefined,
        textSize: parsedTextSize?.success ? parsedTextSize.data : undefined,
        accentColor: parsedAccentColor?.success
          ? parsedAccentColor.data
          : undefined,
        subtitleColor: parsedSubtitleColor?.success
          ? parsedSubtitleColor.data
          : undefined,
        scenes: scenes.map((scene) => ({
          id: scene.id,
          scene_index: scene.scene_index,
          duration_sec: scene.duration_sec,
          narration_text: scene.narration_text,
          on_screen_text: scene.on_screen_text,
          visual_type: scene.visual_type,
          asset_storage_path: scene.asset_id
            ? assetPathMap.get(scene.asset_id) ?? null
            : null,
          input_storage_path: scene.job_input_id
            ? inputPathMap.get(scene.job_input_id) ?? null
            : null,
          generated_media_path: scene.generated_media_path,
          motion_preset: scene.motion_preset,
        })),
        inputs: inputs.map((inp) => ({
          id: inp.id,
          input_type: inp.input_type,
          storage_path: inp.storage_path,
          mime_type: inp.mime_type,
        })),
        subtitles,
      },
      {
        async createSignedDownloadUrl(storagePath, bucket) {
          const targetBucket = bucket ?? RENDERS_PUBLIC_BUCKET;
          const { data, error } = await admin.storage
            .from(targetBucket)
            .createSignedUrl(storagePath, RENDER_MANIFEST_TTL_SEC);
          if (error || !data?.signedUrl) {
            throw error ?? new Error('Gagal membuat signed download URL.');
          }
          return data.signedUrl;
        },
        async createSignedUploadUrl(storagePath, bucket) {
          const targetBucket = bucket ?? RENDERS_PUBLIC_BUCKET;
          const { data, error } = await admin.storage
            .from(targetBucket)
            .createSignedUploadUrl(storagePath);
          if (error || !data?.signedUrl) {
            throw error ?? new Error('Gagal membuat signed upload URL.');
          }
          return data.signedUrl;
        },
      },
    );

    return jsonOk(manifest);
  } catch (err) {
    return handleJobApiError(err);
  }
}

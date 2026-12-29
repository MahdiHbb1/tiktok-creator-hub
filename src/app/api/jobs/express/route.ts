import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import { createGeminiLlmAdapter } from '@/lib/adapters/llm/gemini';
import { generateFreeKeyframe } from '@/lib/adapters/image/free-image-router';
import {
  downloadStockVideoBytes,
  searchFreeVerticalStockVideo,
} from '@/lib/adapters/video/free-stock-video';
import { resolveCreatorApiKey } from '@/lib/byok/byok-service';
import { jsonOk, parseJsonBody } from '@/lib/creator/dna-service';
import {
  assertJobEphemeralStoragePath,
  extensionForEphemeralMime,
  handleJobApiError,
  INPUTS_EPHEMERAL_BUCKET,
  JOB_SAFE_SELECT_COLUMNS,
  JOB_SCENE_SELECT_COLUMNS,
  verifyOwnedAssetIds,
  type JobSceneRow,
} from '@/lib/jobs/state-machine';
import { CAROUSEL_MARKER_TAG } from '@/lib/media/carousel-slide';
import {
  createSupabaseRenderDispatchDeps,
  dispatchRenderRun,
} from '@/lib/media/render-dispatch';
import {
  createJobAndDraftBlueprint,
  createSupabaseBlueprintDeps,
} from '@/lib/prompt/blueprint-service';
import { enhanceVisualPromptForFreeImage } from '@/lib/prompt/prompts-catalog';

export const maxDuration = 60;

const ExpressJobSchema = z.object({
  prompt: z.string().trim().min(3).max(4000),
  format: z.enum(['video_9_16', 'photo_carousel']).default('video_9_16'),
  mode: z.enum(['product_promo', 'faceless_ai']).optional(),
  selectedAssetIds: z.array(z.string().uuid()).max(10).optional(),
  autoRender: z.boolean().default(true),
});

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const body = await parseJsonBody(
      req,
      ExpressJobSchema,
      'Data pembuatan konten cepat tidak valid.',
    );

    const selectedAssetIds = body.selectedAssetIds ?? [];
    if (selectedAssetIds.length > 0) {
      await verifyOwnedAssetIds(admin, ctx.effectiveCreatorId, selectedAssetIds);
    }

    const effectiveMode =
      body.mode ?? (selectedAssetIds.length > 0 ? 'product_promo' : 'faceless_ai');

    const userGeminiKey = await resolveCreatorApiKey(
      admin,
      ctx.effectiveCreatorId,
      'gemini',
      env.TOKEN_ENCRYPTION_KEY,
    );
    const llm = createGeminiLlmAdapter(
      userGeminiKey?.apiKey ?? env.GEMINI_API_KEY,
      {},
      userGeminiKey?.preferredModel ?? undefined,
    );

    const createdJob = await createJobAndDraftBlueprint(
      ctx,
      {
        mode: effectiveMode,
        audioMode:
          body.format === 'photo_carousel' ? 'silent_or_native' : 'edge_tts',
        sourceChannel: 'pwa',
        inputText: body.prompt,
        selectedAssetIds,
      },
      createSupabaseBlueprintDeps(admin, llm),
    );

    const { data: scenesData } = await admin
      .from('job_scenes')
      .select(JOB_SCENE_SELECT_COLUMNS)
      .eq('job_id', createdJob.id)
      .eq('creator_id', ctx.effectiveCreatorId)
      .order('scene_index', { ascending: true });
    let scenes = (scenesData ?? []) as JobSceneRow[];

    // Instant Photo Carousel mode: ready to customize theme & download PNG slides in seconds!
    if (body.format === 'photo_carousel') {
      const nextSoundNote = `${CAROUSEL_MARKER_TAG} ${(createdJob.sound_note ?? '').trim()}`.trim();
      const { data: updatedCarouselJob } = await admin
        .from('content_jobs')
        .update({
          status: 'script_ready',
          sound_note: nextSoundNote,
        })
        .eq('id', createdJob.id)
        .eq('creator_id', ctx.effectiveCreatorId)
        .select(JOB_SAFE_SELECT_COLUMNS)
        .single();

      return jsonOk(
        {
          job: updatedCarouselJob ?? {
            ...createdJob,
            status: 'script_ready',
            sound_note: nextSoundNote,
          },
          scenes,
          format: 'photo_carousel',
          autoDispatched: false,
          renderRunId: null,
        },
        201,
      );
    }

    // Express 9:16 Video mode: auto-bind product photos OR fetch free HD stock B-roll / FLUX keyframes.
    if (effectiveMode === 'product_promo' && selectedAssetIds.length > 0) {
      for (let i = 0; i < scenes.length; i++) {
        const scene = scenes[i];
        if (scene.visual_type !== 'html_motion_card') {
          const assetId = selectedAssetIds[i % selectedAssetIds.length];
          await admin
            .from('job_scenes')
            .update({
              visual_type: 'locked_product_photo',
              asset_id: assetId,
              job_input_id: null,
            })
            .eq('id', scene.id)
            .eq('job_id', createdJob.id)
            .eq('creator_id', ctx.effectiveCreatorId);
          scenes[i] = {
            ...scene,
            visual_type: 'locked_product_photo',
            asset_id: assetId,
            job_input_id: null,
          };
        }
      }
    } else if (effectiveMode === 'faceless_ai') {
      const [falByok, replicateByok] = await Promise.all([
        resolveCreatorApiKey(
          admin,
          ctx.effectiveCreatorId,
          'fal',
          env.TOKEN_ENCRYPTION_KEY,
        ),
        resolveCreatorApiKey(
          admin,
          ctx.effectiveCreatorId,
          'replicate',
          env.TOKEN_ENCRYPTION_KEY,
        ),
      ]);
      const hasStockProvider = Boolean(
        env.PEXELS_API_KEY?.trim() || env.PIXABAY_API_KEY?.trim(),
      );

      const aiScenes = scenes.filter(
        (s) => s.visual_type === 'ai_image' && s.visual_prompt.trim().length > 0,
      );

      const settled = await Promise.allSettled(
        aiScenes.map(async (scene) => {
          if (hasStockProvider && !falByok && !replicateByok) {
            const clip = await searchFreeVerticalStockVideo(
              scene.visual_prompt.trim(),
              {
                pexelsApiKey: env.PEXELS_API_KEY,
                pixabayApiKey: env.PIXABAY_API_KEY,
              },
            );
            if (clip) {
              const videoBytes = await downloadStockVideoBytes(clip.downloadUrl);
              if (videoBytes) {
                const inputId = randomUUID();
                const storagePath = assertJobEphemeralStoragePath(
                  `${ctx.effectiveCreatorId}/${createdJob.id}/${inputId}.mp4`,
                  ctx,
                  createdJob.id,
                );
                const { error: uploadErr } = await admin.storage
                  .from(INPUTS_EPHEMERAL_BUCKET)
                  .upload(storagePath, videoBytes, {
                    contentType: 'video/mp4',
                    upsert: false,
                  });
                if (!uploadErr) {
                  const { error: insertErr } = await admin
                    .from('job_inputs')
                    .insert({
                      id: inputId,
                      job_id: createdJob.id,
                      creator_id: ctx.effectiveCreatorId,
                      input_type: 'product_clip',
                      storage_path: storagePath,
                      mime_type: 'video/mp4',
                      file_size_bytes: videoBytes.byteLength,
                    });
                  if (!insertErr) {
                    return {
                      sceneId: scene.id,
                      kind: 'video' as const,
                      jobInputId: inputId,
                    };
                  }
                }
              }
            }
          }

          const generated = await generateFreeKeyframe(
            enhanceVisualPromptForFreeImage(scene.visual_prompt.trim()),
            {
              cfAccountId: env.CLOUDFLARE_ACCOUNT_ID,
              cfApiToken: env.CLOUDFLARE_API_TOKEN,
              byokFalKey: falByok?.apiKey,
              byokFalModel: falByok?.preferredModel,
              byokReplicateKey: replicateByok?.apiKey,
              byokReplicateModel: replicateByok?.preferredModel,
              env,
            },
          );
          const ext = extensionForEphemeralMime(generated.mime);
          const storagePath = assertJobEphemeralStoragePath(
            `${ctx.effectiveCreatorId}/${createdJob.id}/scene-${scene.id}.${ext}`,
            ctx,
            createdJob.id,
          );
          const { error: upErr } = await admin.storage
            .from(INPUTS_EPHEMERAL_BUCKET)
            .upload(storagePath, generated.bytes, {
              contentType: generated.mime,
              upsert: true,
            });
          if (upErr) throw upErr;
          return { sceneId: scene.id, kind: 'image' as const, storagePath };
        }),
      );

      for (const item of settled) {
        if (item.status !== 'fulfilled') continue;
        if (item.value.kind === 'video') {
          await admin
            .from('job_scenes')
            .update({
              visual_type: 'user_clip',
              job_input_id: item.value.jobInputId,
              generated_media_path: null,
            })
            .eq('id', item.value.sceneId)
            .eq('job_id', createdJob.id)
            .eq('creator_id', ctx.effectiveCreatorId);
          scenes = scenes.map((s) =>
            s.id === item.value.sceneId
              ? {
                  ...s,
                  visual_type: 'user_clip',
                  job_input_id:
                    item.value.kind === 'video' ? item.value.jobInputId : null,
                  generated_media_path: null,
                }
              : s,
          );
        } else {
          await admin
            .from('job_scenes')
            .update({ generated_media_path: item.value.storagePath })
            .eq('id', item.value.sceneId)
            .eq('job_id', createdJob.id)
            .eq('creator_id', ctx.effectiveCreatorId);
          scenes = scenes.map((s) =>
            s.id === item.value.sceneId && item.value.kind === 'image'
              ? { ...s, generated_media_path: item.value.storagePath }
              : s,
          );
        }
      }
    }

    const { data: readyJob } = await admin
      .from('content_jobs')
      .update({ status: 'awaiting_visual_approval' })
      .eq('id', createdJob.id)
      .eq('creator_id', ctx.effectiveCreatorId)
      .select(JOB_SAFE_SELECT_COLUMNS)
      .single();

    let finalJob = readyJob ?? {
      ...createdJob,
      status: 'awaiting_visual_approval',
    };
    let autoDispatched = false;
    let renderRunId: string | null = null;

    if (body.autoRender && env.GITHUB_TOKEN?.trim() && env.GITHUB_REPO?.trim()) {
      try {
        const dispatchRes = await dispatchRenderRun(
          ctx,
          createdJob.id,
          'full',
          createSupabaseRenderDispatchDeps(ctx, admin, env, {
            transitionPreset: 'fade',
            motionTemplate: 'kinetic_hook',
          }),
        );
        renderRunId = dispatchRes.renderRunId;
        autoDispatched = true;
        finalJob = { ...finalJob, status: 'rendering_video' };
      } catch {
        // Keep job cleanly at awaiting_visual_approval so creator never loses work.
      }
    }

    return jsonOk(
      {
        job: finalJob,
        scenes,
        format: 'video_9_16',
        autoDispatched,
        renderRunId,
      },
      201,
    );
  } catch (err) {
    return handleJobApiError(err);
  }
}

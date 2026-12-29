import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import { AudioModeSchema } from '@/lib/adapters/llm/types';
import { generateFreeKeyframe } from '@/lib/adapters/image/free-image-router';
import {
  downloadStockVideoBytes,
  searchFreeVerticalStockVideo,
} from '@/lib/adapters/video/free-stock-video';
import { resolveCreatorApiKey } from '@/lib/byok/byok-service';
import { enhanceVisualPromptForFreeImage } from '@/lib/prompt/prompts-catalog';

export const maxDuration = 60;
import {
  CreatorValidationError,
  jsonOk,
  recordAssistAudit,
} from '@/lib/creator/dna-service';
import {
  assertJobEphemeralStoragePath,
  assertValidJobTransition,
  attachSignedScenePreviewUrls,
  extensionForEphemeralMime,
  extractJobIdParam,
  fetchOwnedJobOrThrow,
  handleJobApiError,
  INPUTS_EPHEMERAL_BUCKET,
  InvalidJobTransitionError,
  JOB_SAFE_SELECT_COLUMNS,
  JOB_SCENE_SELECT_COLUMNS,
  verifyOwnedAssetIds,
  type JobInputRow,
  type JobSceneRow,
  type JobStatus,
} from '@/lib/jobs/state-machine';

const ApproveScriptBodySchema = z
  .object({
    audio_mode: AudioModeSchema.optional(),
    audioMode: AudioModeSchema.optional(),
    vlogAction: z.enum(['script_only', 'upload_vlog']).optional(),
    vlog_action: z.enum(['script_only', 'upload_vlog']).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    hook_text: z.string().trim().min(1).max(500).optional(),
    voiceover_script: z.string().trim().max(5000).optional(),
    talking_points: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
    talking_points_json: z
      .array(z.string().trim().min(1).max(500))
      .max(20)
      .optional(),
    caption_text: z.string().trim().min(1).max(2200).optional(),
    hashtags: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
    sound_note: z.string().trim().max(500).optional(),
    product_link_note: z.string().trim().max(500).optional(),
    selected_asset_ids: z.array(z.string().uuid()).max(10).optional(),
    selectedAssetIds: z.array(z.string().uuid()).max(10).optional(),
  })
  .transform((val) => ({
    audioMode: val.audio_mode ?? val.audioMode,
    vlogAction: val.vlogAction ?? val.vlog_action,
    title: val.title,
    hook_text: val.hook_text,
    voiceover_script: val.voiceover_script,
    talking_points_json: val.talking_points_json ?? val.talking_points,
    caption_text: val.caption_text,
    hashtags: val.hashtags,
    sound_note: val.sound_note,
    product_link_note: val.product_link_note,
    selectedAssetIds: val.selected_asset_ids ?? val.selectedAssetIds,
  }));

async function parseOptionalApproveBody(req: Request) {
  let rawText = '';
  try {
    rawText = await req.text();
  } catch {
    throw new CreatorValidationError('Gagal membaca isi permintaan.');
  }

  let rawJson: unknown = {};
  if (rawText.trim()) {
    try {
      rawJson = JSON.parse(rawText);
    } catch {
      throw new CreatorValidationError('Format JSON permintaan tidak valid.');
    }
  }

  const parsed = ApproveScriptBodySchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new CreatorValidationError('Data persetujuan script tidak valid.');
  }
  return parsed.data;
}

async function bindProductPromoScenes(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  jobId: string,
  creatorId: string,
  candidateAssetIds: string[],
): Promise<JobSceneRow[]> {
  let productPhotoIds: string[] = [];

  if (candidateAssetIds.length > 0) {
    const verified = await verifyOwnedAssetIds(admin, creatorId, candidateAssetIds);
    productPhotoIds = verified
      .filter((a) => a.asset_type === 'product_photo')
      .map((a) => a.id);
  }

  if (productPhotoIds.length === 0) {
    const { data: fallbackPhotos, error: photoErr } = await admin
      .from('creator_assets')
      .select('id, asset_type')
      .eq('creator_id', creatorId)
      .eq('asset_type', 'product_photo')
      .order('created_at', { ascending: false });
    if (photoErr) {
      throw photoErr;
    }
    productPhotoIds = ((fallbackPhotos ?? []) as Array<{ id: string }>).map(
      (a) => a.id,
    );
  }

  const [clipsRes, scenesRes] = await Promise.all([
    admin
      .from('job_inputs')
      .select('id, input_type')
      .eq('job_id', jobId)
      .eq('creator_id', creatorId)
      .eq('input_type', 'product_clip')
      .is('deleted_at', null),
    admin
      .from('job_scenes')
      .select(JOB_SCENE_SELECT_COLUMNS)
      .eq('job_id', jobId)
      .eq('creator_id', creatorId)
      .order('scene_index', { ascending: true }),
  ]);

  if (clipsRes.error) throw clipsRes.error;
  if (scenesRes.error) throw scenesRes.error;

  const productClipIds = ((clipsRes.data ?? []) as Pick<JobInputRow, 'id'>[]).map(
    (c) => c.id,
  );
  const ownedPhotoSet = new Set(productPhotoIds);
  const ownedClipSet = new Set(productClipIds);
  const scenes = (scenesRes.data ?? []) as JobSceneRow[];

  const updatedScenes: JobSceneRow[] = [];
  for (let idx = 0; idx < scenes.length; idx++) {
    const scene = scenes[idx];
    let nextVisualType = scene.visual_type;
    let nextAssetId = scene.asset_id;
    let nextInputId = scene.job_input_id;

    if (scene.visual_type === 'html_motion_card') {
      // Preserve intentional promo/CTA HTML motion cards.
    } else if (
      (scene.visual_type === 'user_clip' || productPhotoIds.length === 0) &&
      productClipIds.length > 0
    ) {
      nextVisualType = 'user_clip';
      nextInputId =
        nextInputId && ownedClipSet.has(nextInputId)
          ? nextInputId
          : productClipIds[idx % productClipIds.length];
      nextAssetId = null;
    } else {
      // Enforce Product-Lock: product_promo must lock real product photos, never ai_image.
      nextVisualType = 'locked_product_photo';
      nextInputId = null;
      if (productPhotoIds.length > 0) {
        nextAssetId =
          nextAssetId && ownedPhotoSet.has(nextAssetId)
            ? nextAssetId
            : productPhotoIds[idx % productPhotoIds.length];
      } else {
        nextAssetId = null;
      }
    }

    if (
      nextVisualType !== scene.visual_type ||
      nextAssetId !== scene.asset_id ||
      nextInputId !== scene.job_input_id
    ) {
      const { error: sceneUpdateErr } = await admin
        .from('job_scenes')
        .update({
          visual_type: nextVisualType,
          asset_id: nextAssetId,
          job_input_id: nextInputId,
        })
        .eq('id', scene.id)
        .eq('job_id', jobId)
        .eq('creator_id', creatorId);

      if (sceneUpdateErr) {
        throw sceneUpdateErr;
      }
    }

    updatedScenes.push({
      ...scene,
      visual_type: nextVisualType,
      asset_id: nextAssetId,
      job_input_id: nextInputId,
    });
  }

  return updatedScenes;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const id = await extractJobIdParam(context);

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const job = await fetchOwnedJobOrThrow(admin, id, ctx.effectiveCreatorId);

    if (job.status !== 'awaiting_script_approval') {
      throw new InvalidJobTransitionError(
        `Gate 1 tidak dapat dijalankan karena status job saat ini adalah "${job.status}".`,
      );
    }

    const body = await parseOptionalApproveBody(req);

    if (body.selectedAssetIds !== undefined && body.selectedAssetIds.length > 0) {
      await verifyOwnedAssetIds(
        admin,
        ctx.effectiveCreatorId,
        body.selectedAssetIds,
      );
    }

    const updatePatch: Record<string, unknown> = {};
    if (body.title !== undefined) updatePatch.title = body.title;
    if (body.hook_text !== undefined) updatePatch.hook_text = body.hook_text;
    if (body.voiceover_script !== undefined) {
      updatePatch.voiceover_script = body.voiceover_script;
    }
    if (body.talking_points_json !== undefined) {
      updatePatch.talking_points_json = body.talking_points_json;
    }
    if (body.caption_text !== undefined) {
      updatePatch.caption_text = body.caption_text;
    }
    if (body.hashtags !== undefined) updatePatch.hashtags = body.hashtags;
    if (body.sound_note !== undefined) updatePatch.sound_note = body.sound_note;
    if (body.product_link_note !== undefined) {
      updatePatch.product_link_note = body.product_link_note;
    }
    if (body.audioMode !== undefined) {
      updatePatch.audio_mode = body.audioMode;
    }
    if (body.selectedAssetIds !== undefined) {
      updatePatch.selected_asset_ids = Array.from(new Set(body.selectedAssetIds));
    }

    let nextStatus: JobStatus;
    let scenes: JobSceneRow[] = [];
    let updatedJob: unknown = null;

    if (job.mode === 'vlog_affiliate') {
      if (!body.vlogAction) {
        throw new CreatorValidationError(
          'Mode vlog_affiliate wajib memilih vlogAction: "script_only" atau "upload_vlog".',
        );
      }
      nextStatus =
        body.vlogAction === 'script_only' ? 'script_ready' : 'awaiting_footage';
      assertValidJobTransition(job.status, nextStatus, 'vlog_affiliate');
      updatePatch.status = nextStatus;

      const { data, error: updateError } = await admin
        .from('content_jobs')
        .update(updatePatch)
        .eq('id', id)
        .eq('creator_id', ctx.effectiveCreatorId)
        .eq('status', 'awaiting_script_approval')
        .select(JOB_SAFE_SELECT_COLUMNS)
        .maybeSingle();

      if (updateError) {
        throw updateError;
      }
      if (!data) {
        throw new InvalidJobTransitionError(
          'Status job sudah berubah sebelum persetujuan disimpan.',
        );
      }
      updatedJob = data;
    } else if (job.mode === 'product_promo') {
      assertValidJobTransition(job.status, 'generating_visuals', 'product_promo');
      assertValidJobTransition(
        'generating_visuals',
        'awaiting_visual_approval',
        'product_promo',
      );

      // Atomically claim the job BEFORE mutating job_scenes so concurrent transitions cannot leak partial scene edits.
      const { data: claimedJob, error: claimError } = await admin
        .from('content_jobs')
        .update({ ...updatePatch, status: 'generating_visuals' })
        .eq('id', id)
        .eq('creator_id', ctx.effectiveCreatorId)
        .eq('status', 'awaiting_script_approval')
        .select(JOB_SAFE_SELECT_COLUMNS)
        .maybeSingle();

      if (claimError) {
        throw claimError;
      }
      if (!claimedJob) {
        throw new InvalidJobTransitionError(
          'Status job sudah berubah sebelum persetujuan disimpan.',
        );
      }

      const assetPoolIds =
        body.selectedAssetIds ?? job.selected_asset_ids ?? [];
      try {
        scenes = await bindProductPromoScenes(
          admin,
          id,
          ctx.effectiveCreatorId,
          assetPoolIds,
        );
      } catch (bindErr) {
        await admin
          .from('content_jobs')
          .update({ status: 'awaiting_script_approval' })
          .eq('id', id)
          .eq('creator_id', ctx.effectiveCreatorId)
          .eq('status', 'generating_visuals')
          .select('status')
          .maybeSingle();
        throw bindErr;
      }

      nextStatus = 'awaiting_visual_approval';
      const { data: finalizedJob, error: finalizeError } = await admin
        .from('content_jobs')
        .update({ status: nextStatus })
        .eq('id', id)
        .eq('creator_id', ctx.effectiveCreatorId)
        .eq('status', 'generating_visuals')
        .select(JOB_SAFE_SELECT_COLUMNS)
        .maybeSingle();

      if (finalizeError) {
        throw finalizeError;
      }
      if (!finalizedJob) {
        throw new InvalidJobTransitionError(
          'Status job sudah berubah sebelum persetujuan visual disimpan.',
        );
      }
      updatedJob = finalizedJob;
    } else {
      assertValidJobTransition(job.status, 'generating_visuals', 'faceless_ai');
      assertValidJobTransition(
        'generating_visuals',
        'awaiting_visual_approval',
        'faceless_ai',
      );

      // Atomically claim generating_visuals before creating/uploading scene keyframes.
      const { data: claimedJob, error: claimError } = await admin
        .from('content_jobs')
        .update({ ...updatePatch, status: 'generating_visuals' })
        .eq('id', id)
        .eq('creator_id', ctx.effectiveCreatorId)
        .eq('status', 'awaiting_script_approval')
        .select(JOB_SAFE_SELECT_COLUMNS)
        .maybeSingle();

      if (claimError) {
        throw claimError;
      }
      if (!claimedJob) {
        throw new InvalidJobTransitionError(
          'Status job sudah berubah sebelum persetujuan disimpan.',
        );
      }

      try {
        const { data: existingScenes, error: scenesErr } = await admin
          .from('job_scenes')
          .select(JOB_SCENE_SELECT_COLUMNS)
          .eq('job_id', id)
          .eq('creator_id', ctx.effectiveCreatorId)
          .order('scene_index', { ascending: true });
        if (scenesErr) throw scenesErr;

        const fetchedScenes = (existingScenes ?? []) as JobSceneRow[];
        const aiScenes = fetchedScenes.filter(
          (scene) =>
            scene.visual_type === 'ai_image' &&
            scene.visual_prompt.trim().length > 0,
        );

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

        const hasStockVideoProvider = Boolean(
          env.PEXELS_API_KEY?.trim() || env.PIXABAY_API_KEY?.trim(),
        );

        const settled = await Promise.allSettled(
          aiScenes.map(async (scene) => {
            if (hasStockVideoProvider && !falByok && !replicateByok) {
              const stockClip = await searchFreeVerticalStockVideo(
                scene.visual_prompt.trim(),
                {
                  pexelsApiKey: env.PEXELS_API_KEY,
                  pixabayApiKey: env.PIXABAY_API_KEY,
                },
              );
              if (stockClip) {
                const videoBytes = await downloadStockVideoBytes(
                  stockClip.downloadUrl,
                );
                if (videoBytes) {
                  const inputId = randomUUID();
                  const storagePath = assertJobEphemeralStoragePath(
                    `${ctx.effectiveCreatorId}/${id}/${inputId}.mp4`,
                    ctx,
                    id,
                  );
                  const { error: vidUploadErr } = await admin.storage
                    .from(INPUTS_EPHEMERAL_BUCKET)
                    .upload(storagePath, videoBytes, {
                      contentType: 'video/mp4',
                      upsert: false,
                    });
                  if (!vidUploadErr) {
                    const { error: inputInsertErr } = await admin
                      .from('job_inputs')
                      .insert({
                        id: inputId,
                        job_id: id,
                        creator_id: ctx.effectiveCreatorId,
                        input_type: 'product_clip',
                        storage_path: storagePath,
                        mime_type: 'video/mp4',
                        file_size_bytes: videoBytes.byteLength,
                      });
                    if (!inputInsertErr) {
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
              `${ctx.effectiveCreatorId}/${id}/scene-${scene.id}.${ext}`,
              ctx,
              id,
            );
            const { error: uploadError } = await admin.storage
              .from(INPUTS_EPHEMERAL_BUCKET)
              .upload(storagePath, generated.bytes, {
                contentType: generated.mime,
                upsert: true,
              });
            if (uploadError) {
              throw uploadError;
            }
            return { sceneId: scene.id, kind: 'image' as const, storagePath };
          }),
        );

        const generatedPathByScene = new Map<string, string>();
        const stockInputIdByScene = new Map<string, string>();
        for (const result of settled) {
          if (result.status !== 'fulfilled') {
            continue;
          }
          if (result.value.kind === 'video') {
            const { sceneId, jobInputId } = result.value;
            const { error: sceneUpdateErr } = await admin
              .from('job_scenes')
              .update({
                visual_type: 'user_clip',
                job_input_id: jobInputId,
                generated_media_path: null,
              })
              .eq('id', sceneId)
              .eq('job_id', id)
              .eq('creator_id', ctx.effectiveCreatorId);
            if (sceneUpdateErr) {
              throw sceneUpdateErr;
            }
            stockInputIdByScene.set(sceneId, jobInputId);
            continue;
          }
          const { sceneId, storagePath } = result.value;
          const { error: sceneUpdateErr } = await admin
            .from('job_scenes')
            .update({ generated_media_path: storagePath })
            .eq('id', sceneId)
            .eq('job_id', id)
            .eq('creator_id', ctx.effectiveCreatorId);
          if (sceneUpdateErr) {
            throw sceneUpdateErr;
          }
          generatedPathByScene.set(sceneId, storagePath);
        }

        scenes = fetchedScenes.map((scene) => {
          if (stockInputIdByScene.has(scene.id)) {
            return {
              ...scene,
              visual_type: 'user_clip' as const,
              job_input_id: stockInputIdByScene.get(scene.id)!,
              generated_media_path: null,
            };
          }
          if (generatedPathByScene.has(scene.id)) {
            return {
              ...scene,
              generated_media_path: generatedPathByScene.get(scene.id)!,
            };
          }
          return scene;
        });

        nextStatus = 'awaiting_visual_approval';
        const { data: finalizedJob, error: finalizeError } = await admin
          .from('content_jobs')
          .update({ status: nextStatus })
          .eq('id', id)
          .eq('creator_id', ctx.effectiveCreatorId)
          .eq('status', 'generating_visuals')
          .select(JOB_SAFE_SELECT_COLUMNS)
          .maybeSingle();

        if (finalizeError) {
          throw finalizeError;
        }
        if (!finalizedJob) {
          throw new InvalidJobTransitionError(
            'Status job sudah berubah sebelum persetujuan visual disimpan.',
          );
        }
        updatedJob = finalizedJob;
      } catch (visualErr) {
        await admin
          .from('content_jobs')
          .update({ status: 'awaiting_script_approval' })
          .eq('id', id)
          .eq('creator_id', ctx.effectiveCreatorId)
          .eq('status', 'generating_visuals')
          .select('status')
          .maybeSingle();
        throw visualErr;
      }
    }

    if (job.mode === 'vlog_affiliate') {
      const { data: existingScenes, error: scenesErr } = await admin
        .from('job_scenes')
        .select(JOB_SCENE_SELECT_COLUMNS)
        .eq('job_id', id)
        .eq('creator_id', ctx.effectiveCreatorId)
        .order('scene_index', { ascending: true });
      if (scenesErr) throw scenesErr;
      scenes = (existingScenes ?? []) as JobSceneRow[];
    }

    const scenesWithPreview = await attachSignedScenePreviewUrls(
      admin,
      ctx,
      id,
      scenes,
    );

    await recordAssistAudit(admin, ctx, {
      action: 'content_job.approve_script',
      resourceType: 'content_job',
      resourceId: id,
      metadata: {
        mode: job.mode,
        next_status: nextStatus,
        audio_mode: updatePatch.audio_mode ?? job.audio_mode,
        vlog_action: body.vlogAction ?? null,
      },
    });

    return jsonOk({ job: updatedJob, scenes: scenesWithPreview });
  } catch (err) {
    return handleJobApiError(err);
  }
}

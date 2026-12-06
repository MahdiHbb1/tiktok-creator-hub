import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import { MotionPresetSchema } from '@/lib/adapters/llm/types';
import { generateFreeKeyframe } from '@/lib/adapters/image/free-image-router';
import { resolveCreatorApiKey } from '@/lib/byok/byok-service';
import { enhanceVisualPromptForFreeImage } from '@/lib/prompt/prompts-catalog';
import {
  CreatorValidationError,
  isValidUuid,
  jsonOk,
  NotFoundError,
  parseJsonBody,
  recordAssistAudit,
} from '@/lib/creator/dna-service';
import {
  assertJobEphemeralStoragePath,
  attachSignedScenePreviewUrls,
  extensionForEphemeralMime,
  fetchOwnedJobOrThrow,
  handleJobApiError,
  INPUTS_EPHEMERAL_BUCKET,
  InvalidJobTransitionError,
  JOB_SCENE_SELECT_COLUMNS,
  type JobSceneRow,
  type JobStatus,
} from '@/lib/jobs/state-machine';

const SCENE_EDITABLE_STATUSES: ReadonlySet<JobStatus> = new Set([
  'awaiting_script_approval',
  'generating_visuals',
  'awaiting_visual_approval',
  'awaiting_video_approval',
]);

const PatchSceneSchema = z.object({
  on_screen_text: z.string().trim().max(300).optional(),
  visual_prompt: z.string().trim().max(1000).optional(),
  motion_preset: MotionPresetSchema.optional(),
  approved: z.boolean().optional(),
});

const RegenerateSceneBodySchema = z.object({
  visual_prompt: z.string().trim().min(1).max(1000).optional(),
});

async function extractSceneRouteParams(context: {
  params: Promise<{ id: string; sceneId: string }>;
}): Promise<{ id: string; sceneId: string }> {
  const { id, sceneId } = await context.params;
  if (!id || !isValidUuid(id)) {
    throw new CreatorValidationError('ID job tidak valid.');
  }
  if (!sceneId || !isValidUuid(sceneId)) {
    throw new CreatorValidationError('ID scene tidak valid.');
  }
  return { id, sceneId };
}

async function fetchOwnedSceneOrThrow(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  jobId: string,
  sceneId: string,
  creatorId: string,
): Promise<JobSceneRow> {
  const { data, error } = await admin
    .from('job_scenes')
    .select(JOB_SCENE_SELECT_COLUMNS)
    .eq('id', sceneId)
    .eq('job_id', jobId)
    .eq('creator_id', creatorId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  if (!data) {
    throw new NotFoundError('Scene tidak ditemukan.');
  }
  return data as unknown as JobSceneRow;
}

async function parseOptionalRegenerateBody(
  req: Request,
): Promise<{ visual_prompt?: string }> {
  let rawText = '';
  try {
    rawText = await req.text();
  } catch {
    throw new CreatorValidationError('Gagal membaca isi permintaan.');
  }
  if (!rawText.trim()) {
    return {};
  }
  let rawJson: unknown;
  try {
    rawJson = JSON.parse(rawText);
  } catch {
    throw new CreatorValidationError('Format JSON permintaan tidak valid.');
  }
  const parsed = RegenerateSceneBodySchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new CreatorValidationError('Data regenerasi scene tidak valid.');
  }
  return parsed.data;
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; sceneId: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const { id, sceneId } = await extractSceneRouteParams(context);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const job = await fetchOwnedJobOrThrow(admin, id, ctx.effectiveCreatorId);
    if (!SCENE_EDITABLE_STATUSES.has(job.status)) {
      throw new InvalidJobTransitionError(
        `Scene pada job berstatus "${job.status}" tidak dapat diedit.`,
      );
    }

    await fetchOwnedSceneOrThrow(admin, id, sceneId, ctx.effectiveCreatorId);

    const body = await parseJsonBody(
      req,
      PatchSceneSchema,
      'Data pembaruan scene tidak valid.',
    );

    const patch: Record<string, unknown> = {};
    if (body.on_screen_text !== undefined) {
      patch.on_screen_text = body.on_screen_text;
    }
    if (body.visual_prompt !== undefined) {
      patch.visual_prompt = body.visual_prompt;
    }
    if (body.motion_preset !== undefined) {
      patch.motion_preset = body.motion_preset;
    }
    if (body.approved !== undefined) {
      patch.approved = body.approved;
    }

    if (Object.keys(patch).length === 0) {
      throw new CreatorValidationError(
        'Minimal satu kolom pembaruan scene harus disertakan.',
      );
    }

    const { data: updated, error } = await admin
      .from('job_scenes')
      .update(patch)
      .eq('id', sceneId)
      .eq('job_id', id)
      .eq('creator_id', ctx.effectiveCreatorId)
      .select(JOB_SCENE_SELECT_COLUMNS)
      .maybeSingle();

    if (error) {
      throw error;
    }
    if (!updated) {
      throw new NotFoundError('Scene tidak ditemukan.');
    }

    const [sceneWithPreview] = await attachSignedScenePreviewUrls(admin, ctx, id, [
      updated as JobSceneRow,
    ]);

    await recordAssistAudit(admin, ctx, {
      action: 'job_scene.update',
      resourceType: 'job_scene',
      resourceId: sceneId,
      metadata: {
        job_id: id,
        fields: Object.keys(patch),
      },
    });

    return jsonOk({ scene: sceneWithPreview ?? updated });
  } catch (err) {
    return handleJobApiError(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string; sceneId: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const { id, sceneId } = await extractSceneRouteParams(context);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const job = await fetchOwnedJobOrThrow(admin, id, ctx.effectiveCreatorId);
    if (!SCENE_EDITABLE_STATUSES.has(job.status)) {
      throw new InvalidJobTransitionError(
        `Scene pada job berstatus "${job.status}" tidak dapat diregenerasi.`,
      );
    }

    if (job.mode !== 'faceless_ai') {
      throw new InvalidJobTransitionError(
        'Regenerasi gambar AI hanya diizinkan pada job mode faceless_ai.',
      );
    }

    const scene = await fetchOwnedSceneOrThrow(
      admin,
      id,
      sceneId,
      ctx.effectiveCreatorId,
    );
    if (scene.visual_type !== 'ai_image') {
      throw new InvalidJobTransitionError(
        'Hanya scene bertipe ai_image yang dapat diregenerasi.',
      );
    }

    const body = await parseOptionalRegenerateBody(req);
    const prompt = (body.visual_prompt ?? scene.visual_prompt).trim();
    if (!prompt) {
      throw new CreatorValidationError(
        'visual_prompt wajib diisi untuk regenerasi gambar AI.',
      );
    }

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

    const generated = await generateFreeKeyframe(
      enhanceVisualPromptForFreeImage(prompt),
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
      `${ctx.effectiveCreatorId}/${id}/scene-${sceneId}.${ext}`,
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

    const updatePatch: Record<string, unknown> = {
      generated_media_path: storagePath,
    };
    if (body.visual_prompt !== undefined) {
      updatePatch.visual_prompt = prompt;
    }

    const { data: updated, error: updateError } = await admin
      .from('job_scenes')
      .update(updatePatch)
      .eq('id', sceneId)
      .eq('job_id', id)
      .eq('creator_id', ctx.effectiveCreatorId)
      .eq('visual_type', 'ai_image')
      .select(JOB_SCENE_SELECT_COLUMNS)
      .maybeSingle();

    if (updateError) {
      throw updateError;
    }
    if (!updated) {
      throw new NotFoundError('Scene tidak ditemukan.');
    }

    if (
      scene.generated_media_path &&
      scene.generated_media_path !== storagePath
    ) {
      try {
        const previousPath = assertJobEphemeralStoragePath(
          scene.generated_media_path,
          ctx,
          id,
        );
        const ephemeralBucket = admin.storage.from(
          INPUTS_EPHEMERAL_BUCKET,
        ) as unknown as { remove?: (paths: string[]) => Promise<unknown> };
        if (typeof ephemeralBucket.remove === 'function') {
          await ephemeralBucket.remove([previousPath]);
        }
      } catch {
        // Best-effort cleanup of stale extension keyframe after DB update succeeds.
      }
    }

    const [sceneWithPreview] = await attachSignedScenePreviewUrls(admin, ctx, id, [
      updated as JobSceneRow,
    ]);

    await recordAssistAudit(admin, ctx, {
      action: 'job_scene.regenerate',
      resourceType: 'job_scene',
      resourceId: sceneId,
      metadata: {
        job_id: id,
        provider: generated.provider,
        layout_mode: generated.layoutMode,
        generated_media_path: storagePath,
      },
    });

    return jsonOk({
      scene: sceneWithPreview ?? updated,
      provider: generated.provider,
      layoutMode: generated.layoutMode,
    });
  } catch (err) {
    return handleJobApiError(err);
  }
}

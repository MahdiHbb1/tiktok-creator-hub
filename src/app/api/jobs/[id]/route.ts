import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import { AudioModeSchema } from '@/lib/adapters/llm/types';
import {
  CreatorValidationError,
  jsonOk,
  parseJsonBody,
  recordAssistAudit,
} from '@/lib/creator/dna-service';
import {
  assertJobEphemeralStoragePath,
  extractJobIdParam,
  fetchOwnedJobOrThrow,
  handleJobApiError,
  INPUTS_EPHEMERAL_BUCKET,
  InvalidJobTransitionError,
  JOB_INPUT_SELECT_COLUMNS,
  JOB_SAFE_SELECT_COLUMNS,
  JOB_SCENE_SELECT_COLUMNS,
  JOB_SUBTITLE_SELECT_COLUMNS,
  verifyOwnedAssetIds,
  type JobInputRow,
  type JobStatus,
} from '@/lib/jobs/state-machine';

const EDITABLE_JOB_STATUSES: ReadonlySet<JobStatus> = new Set([
  'awaiting_script_approval',
  'script_ready',
  'awaiting_footage',
  'awaiting_visual_approval',
  'awaiting_video_approval',
]);

const PatchJobSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  hook_text: z.string().trim().min(1).max(500).optional(),
  voiceover_script: z.string().trim().max(5000).optional(),
  talking_points: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
  talking_points_json: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
  caption_text: z.string().trim().min(1).max(2200).optional(),
  hashtags: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
  sound_note: z.string().trim().max(500).optional(),
  product_link_note: z.string().trim().max(500).optional(),
  audio_mode: AudioModeSchema.optional(),
  audioMode: AudioModeSchema.optional(),
  selected_asset_ids: z.array(z.string().uuid()).max(10).optional(),
  selectedAssetIds: z.array(z.string().uuid()).max(10).optional(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const id = await extractJobIdParam(context);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const job = await fetchOwnedJobOrThrow(admin, id, ctx.effectiveCreatorId);

    const [scenesRes, inputsRes, subtitlesRes] = await Promise.all([
      admin
        .from('job_scenes')
        .select(JOB_SCENE_SELECT_COLUMNS)
        .eq('job_id', id)
        .eq('creator_id', ctx.effectiveCreatorId)
        .order('scene_index', { ascending: true }),
      admin
        .from('job_inputs')
        .select(JOB_INPUT_SELECT_COLUMNS)
        .eq('job_id', id)
        .eq('creator_id', ctx.effectiveCreatorId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false }),
      admin
        .from('job_subtitles')
        .select(JOB_SUBTITLE_SELECT_COLUMNS)
        .eq('job_id', id)
        .eq('creator_id', ctx.effectiveCreatorId)
        .order('segment_index', { ascending: true }),
    ]);

    if (scenesRes.error) throw scenesRes.error;
    if (inputsRes.error) throw inputsRes.error;
    if (subtitlesRes.error) throw subtitlesRes.error;

    const scenes = scenesRes.data ?? [];
    const inputs = inputsRes.data ?? [];
    const subtitles = subtitlesRes.data ?? [];

    return jsonOk({
      job: { ...job, scenes },
      scenes,
      inputs,
      subtitles,
    });
  } catch (err) {
    return handleJobApiError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const id = await extractJobIdParam(context);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const existing = await fetchOwnedJobOrThrow(admin, id, ctx.effectiveCreatorId);
    if (!EDITABLE_JOB_STATUSES.has(existing.status)) {
      throw new InvalidJobTransitionError(
        `Job berstatus "${existing.status}" tidak dapat diedit secara langsung.`,
      );
    }

    const body = await parseJsonBody(
      req,
      PatchJobSchema,
      'Data pembaruan job tidak valid.',
    );

    const patch: Record<string, unknown> = {};
    if (body.title !== undefined) patch.title = body.title;
    if (body.hook_text !== undefined) patch.hook_text = body.hook_text;
    if (body.voiceover_script !== undefined) {
      patch.voiceover_script = body.voiceover_script;
    }
    const talkingPoints = body.talking_points_json ?? body.talking_points;
    if (talkingPoints !== undefined) patch.talking_points_json = talkingPoints;
    if (body.caption_text !== undefined) patch.caption_text = body.caption_text;
    if (body.hashtags !== undefined) patch.hashtags = body.hashtags;
    if (body.sound_note !== undefined) patch.sound_note = body.sound_note;
    if (body.product_link_note !== undefined) {
      patch.product_link_note = body.product_link_note;
    }
    const audioMode = body.audio_mode ?? body.audioMode;
    if (audioMode !== undefined) patch.audio_mode = audioMode;

    const selectedAssetIds = body.selected_asset_ids ?? body.selectedAssetIds;
    if (selectedAssetIds !== undefined) {
      await verifyOwnedAssetIds(admin, ctx.effectiveCreatorId, selectedAssetIds);
      patch.selected_asset_ids = Array.from(new Set(selectedAssetIds));
    }

    if (Object.keys(patch).length === 0) {
      throw new CreatorValidationError(
        'Minimal satu kolom pembaruan job harus disertakan.',
      );
    }

    const { data: updated, error } = await admin
      .from('content_jobs')
      .update(patch)
      .eq('id', id)
      .eq('creator_id', ctx.effectiveCreatorId)
      .in('status', Array.from(EDITABLE_JOB_STATUSES))
      .select(JOB_SAFE_SELECT_COLUMNS)
      .maybeSingle();

    if (error) {
      throw error;
    }
    if (!updated) {
      throw new InvalidJobTransitionError(
        'Status job berubah sehingga tidak lagi dapat diedit.',
      );
    }

    await recordAssistAudit(admin, ctx, {
      action: 'content_job.update',
      resourceType: 'content_job',
      resourceId: id,
      metadata: { fields: Object.keys(patch) },
    });

    return jsonOk({ job: updated });
  } catch (err) {
    return handleJobApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const id = await extractJobIdParam(context);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    await fetchOwnedJobOrThrow(admin, id, ctx.effectiveCreatorId);

    const { data: inputsData, error: inputsError } = await admin
      .from('job_inputs')
      .select('storage_path')
      .eq('job_id', id)
      .eq('creator_id', ctx.effectiveCreatorId)
      .is('deleted_at', null);

    if (inputsError) {
      throw inputsError;
    }

    const pathsToRemove = ((inputsData ?? []) as Pick<JobInputRow, 'storage_path'>[])
      .map((row) => {
        try {
          return assertJobEphemeralStoragePath(row.storage_path, ctx, id);
        } catch {
          return null;
        }
      })
      .filter((p): p is string => p !== null);

    const { error: deleteError } = await admin
      .from('content_jobs')
      .delete()
      .eq('id', id)
      .eq('creator_id', ctx.effectiveCreatorId);

    if (deleteError) {
      throw deleteError;
    }

    if (pathsToRemove.length > 0) {
      try {
        await admin.storage.from(INPUTS_EPHEMERAL_BUCKET).remove(pathsToRemove);
      } catch {
        // Best-effort ephemeral storage cleanup; retention cron clears leftovers.
      }
    }

    await recordAssistAudit(admin, ctx, {
      action: 'content_job.delete',
      resourceType: 'content_job',
      resourceId: id,
    });

    return jsonOk({ deleted: true, id });
  } catch (err) {
    return handleJobApiError(err);
  }
}

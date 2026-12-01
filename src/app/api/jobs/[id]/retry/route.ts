import { NextResponse } from 'next/server';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import {
  jsonOk,
  recordAssistAudit,
} from '@/lib/creator/dna-service';
import {
  extractJobIdParam,
  fetchOwnedJobOrThrow,
  handleJobApiError,
  InvalidJobTransitionError,
  JOB_SAFE_SELECT_COLUMNS,
  resolveRetryTargetStatus,
} from '@/lib/jobs/state-machine';
import {
  createSupabaseRenderDispatchDeps,
  dispatchRenderRun,
  type RenderKind,
} from '@/lib/media/render-dispatch';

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

    const resumedStage = resolveRetryTargetStatus(
      job.status,
      job.mode,
      job.last_failed_stage,
      Boolean(job.title || job.hook_text),
    );

    if (resumedStage === 'rendering_video') {
      const { data: latestFailedRun, error: runLookupErr } = await admin
        .from('render_runs')
        .select('render_kind')
        .eq('job_id', id)
        .eq('creator_id', ctx.effectiveCreatorId)
        .eq('status', 'failed')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (runLookupErr) {
        throw runLookupErr;
      }

      const rawKind = (latestFailedRun as { render_kind?: string } | null)
        ?.render_kind;
      const renderKind: RenderKind =
        rawKind === 'subtitle_only' && job.final_video_path
          ? 'subtitle_only'
          : 'full';

      const { renderRunId } = await dispatchRenderRun(
        ctx,
        id,
        renderKind,
        createSupabaseRenderDispatchDeps(ctx, admin, env),
      );

      const updatedJob = await fetchOwnedJobOrThrow(
        admin,
        id,
        ctx.effectiveCreatorId,
      );

      await recordAssistAudit(admin, ctx, {
        action: 'content_job.retry',
        resourceType: 'content_job',
        resourceId: id,
        metadata: {
          resumed_from_stage: resumedStage,
          render_run_id: renderRunId,
          render_kind: renderKind,
          previous_error: job.error_message,
        },
      });

      return jsonOk({
        job: updatedJob,
        resumedFromStage: resumedStage,
        renderRunId,
      });
    }

    const { data: updatedJob, error: updateError } = await admin
      .from('content_jobs')
      .update({
        status: resumedStage,
        error_message: null,
        last_failed_stage: null,
      })
      .eq('id', id)
      .eq('creator_id', ctx.effectiveCreatorId)
      .eq('status', 'failed')
      .select(JOB_SAFE_SELECT_COLUMNS)
      .maybeSingle();

    if (updateError) {
      throw updateError;
    }
    if (!updatedJob) {
      throw new InvalidJobTransitionError(
        'Status job berubah sebelum retry dijalankan.',
      );
    }

    await recordAssistAudit(admin, ctx, {
      action: 'content_job.retry',
      resourceType: 'content_job',
      resourceId: id,
      metadata: {
        resumed_from_stage: resumedStage,
        previous_error: job.error_message,
      },
    });

    return jsonOk({
      job: updatedJob,
      resumedFromStage: resumedStage,
    });
  } catch (err) {
    return handleJobApiError(err);
  }
}

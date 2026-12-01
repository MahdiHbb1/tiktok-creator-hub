import { NextResponse } from 'next/server';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import {
  CreatorValidationError,
  jsonOk,
  recordAssistAudit,
} from '@/lib/creator/dna-service';
import {
  extractJobIdParam,
  fetchOwnedJobOrThrow,
  handleJobApiError,
  JOB_SUBTITLE_SELECT_COLUMNS,
} from '@/lib/jobs/state-machine';
import type { SubtitleSegment } from '@/lib/media/ass-subtitle';
import {
  dispatchRenderRun,
  RenderDispatchBodySchema,
  replaceJobSubtitlesInDb,
  triggerGitHubRenderWorkflow,
} from '@/lib/media/render-dispatch';

async function parseOptionalRenderBody(req: Request) {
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

  const parsed = RenderDispatchBodySchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new CreatorValidationError('Parameter render job tidak valid.');
  }
  return parsed.data;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const id = await extractJobIdParam(context);
    const body = await parseOptionalRenderBody(req);

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const { renderRunId } = await dispatchRenderRun(ctx, id, body.renderKind, {
      appBaseUrl: env.NEXT_PUBLIC_APP_URL,
      subtitles: body.subtitles,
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
    });

    return jsonOk(
      {
        renderRunId,
        jobId: id,
        renderKind: body.renderKind,
        status: 'rendering_video',
      },
      202,
    );
  } catch (err) {
    return handleJobApiError(err);
  }
}

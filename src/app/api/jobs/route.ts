import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import { createGeminiLlmAdapter } from '@/lib/adapters/llm/gemini';
import { AudioModeSchema, CreatorModeSchema } from '@/lib/adapters/llm/types';
import {
  CreatorValidationError,
  jsonOk,
  parseJsonBody,
  recordAssistAudit,
} from '@/lib/creator/dna-service';
import {
  createJobAndDraftBlueprint,
  createSupabaseBlueprintDeps,
} from '@/lib/prompt/blueprint-service';
import {
  handleJobApiError,
  JOB_SAFE_SELECT_COLUMNS,
  JobStatusSchema,
  verifyOwnedAssetIds,
} from '@/lib/jobs/state-machine';

const CreateJobBodySchema = z
  .object({
    mode: CreatorModeSchema.optional(),
    audioMode: AudioModeSchema.optional(),
    audio_mode: AudioModeSchema.optional(),
    sourceChannel: z.enum(['telegram', 'pwa', 'daily_brief']).optional(),
    source_channel: z.enum(['telegram', 'pwa', 'daily_brief']).optional(),
    inputText: z.string().max(4000).optional(),
    input_text: z.string().max(4000).optional(),
    inputReferenceUrl: z.string().trim().max(1000).nullable().optional(),
    input_reference_url: z.string().trim().max(1000).nullable().optional(),
    referenceManualNotes: z.string().max(4000).optional(),
    reference_manual_notes: z.string().max(4000).optional(),
    selectedAssetIds: z.array(z.string().uuid()).max(10).optional(),
    selected_asset_ids: z.array(z.string().uuid()).max(10).optional(),
  })
  .transform((val) => ({
    mode: val.mode,
    audioMode: val.audioMode ?? val.audio_mode,
    sourceChannel: val.sourceChannel ?? val.source_channel ?? 'pwa',
    inputText: val.inputText ?? val.input_text,
    inputReferenceUrl:
      val.inputReferenceUrl !== undefined
        ? val.inputReferenceUrl
        : val.input_reference_url,
    referenceManualNotes:
      val.referenceManualNotes ?? val.reference_manual_notes,
    selectedAssetIds: val.selectedAssetIds ?? val.selected_asset_ids,
  }));

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const searchParams = new URL(req.url).searchParams;
    const rawStatus = searchParams.get('status');
    const rawMode = searchParams.get('mode');
    const rawLimit = searchParams.get('limit');

    let limit = 20;
    if (rawLimit !== null) {
      const parsedLimit = Number(rawLimit);
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 50) {
        throw new CreatorValidationError('Parameter limit harus antara 1 dan 50.');
      }
      limit = parsedLimit;
    }

    let query = admin
      .from('content_jobs')
      .select(JOB_SAFE_SELECT_COLUMNS)
      .eq('creator_id', ctx.effectiveCreatorId);

    if (rawStatus !== null) {
      const parsedStatus = JobStatusSchema.safeParse(rawStatus);
      if (!parsedStatus.success) {
        throw new CreatorValidationError('Filter status job tidak valid.');
      }
      query = query.eq('status', parsedStatus.data);
    }

    if (rawMode !== null) {
      const parsedMode = CreatorModeSchema.safeParse(rawMode);
      if (!parsedMode.success) {
        throw new CreatorValidationError('Filter mode job tidak valid.');
      }
      query = query.eq('mode', parsedMode.data);
    }

    const { data, error } = await query
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      throw error;
    }

    return jsonOk({ jobs: data ?? [] });
  } catch (err) {
    return handleJobApiError(err);
  }
}

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const body = await parseJsonBody(
      req,
      CreateJobBodySchema,
      'Data pembuatan job tidak valid.',
    );

    if (body.selectedAssetIds && body.selectedAssetIds.length > 0) {
      await verifyOwnedAssetIds(
        admin,
        ctx.effectiveCreatorId,
        body.selectedAssetIds,
      );
    }

    const llm = createGeminiLlmAdapter(env.GEMINI_API_KEY);
    const job = await createJobAndDraftBlueprint(
      ctx,
      body,
      createSupabaseBlueprintDeps(admin, llm),
    );

    await recordAssistAudit(admin, ctx, {
      action: 'content_job.create',
      resourceType: 'content_job',
      resourceId: job.id,
      metadata: {
        mode: job.mode,
        audio_mode: job.audio_mode,
        source_channel: job.source_channel,
        is_aigc: job.is_aigc,
      },
    });

    return jsonOk({ job }, 201);
  } catch (err) {
    return handleJobApiError(err);
  }
}

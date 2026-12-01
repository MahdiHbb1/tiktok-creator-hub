import { NextResponse } from 'next/server';
import { z } from 'zod';
import { BufferPublishError } from '@/lib/adapters/publisher/buffer';
import { assertCanPublish, resolveAuthContext } from '@/lib/auth/session';
import { CreatorValidationError, jsonOk, parseJsonBody } from '@/lib/creator/dna-service';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { getEnv } from '@/lib/env';
import { extractJobIdParam, handleJobApiError } from '@/lib/jobs/state-machine';
import {
  createSupabasePublishDeps,
  markSchedulePublished,
  scheduleJobPublish,
} from '@/lib/publish/schedule-service';

function handlePublishRouteError(err: unknown): NextResponse {
  if (err instanceof BufferPublishError) {
    return NextResponse.json(
      { error: err.message },
      { status: err.statusCode, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return handleJobApiError(err);
}

const PublishPostBodySchema = z
  .object({
    provider: z.enum(['buffer', 'manual_share']).optional(),
    publishMode: z.enum(['notify_me', 'auto_publish']).optional(),
    publish_mode: z.enum(['notify_me', 'auto_publish']).optional(),
    scheduledAt: z.string().trim().min(1).max(64).optional(),
    scheduled_at: z.string().trim().min(1).max(64).optional(),
  })
  .transform((val) => ({
    provider: val.provider ?? 'buffer',
    publishMode: val.publishMode ?? val.publish_mode,
    scheduledAt:
      val.scheduledAt ?? val.scheduled_at ?? new Date().toISOString(),
  }));

const PublishPatchBodySchema = z
  .object({
    scheduleId: z.string().uuid().optional(),
    schedule_id: z.string().uuid().optional(),
  })
  .transform((val) => ({
    scheduleId: val.scheduleId ?? val.schedule_id,
  }));

async function parseOptionalPatchBody(
  req: Request,
): Promise<{ scheduleId?: string }> {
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
  const parsed = PublishPatchBodySchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new CreatorValidationError('Parameter konfirmasi publish tidak valid.');
  }
  return parsed.data;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    assertCanPublish(ctx);

    const jobId = await extractJobIdParam(context);
    const body = await parseJsonBody(
      req,
      PublishPostBodySchema,
      'Parameter jadwal publish tidak valid.',
    );

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const deps = createSupabasePublishDeps(
      admin,
      env.TOKEN_ENCRYPTION_KEY,
      env.TELEGRAM_BOT_TOKEN,
    );

    const schedule = await scheduleJobPublish(
      ctx,
      {
        jobId,
        provider: body.provider,
        publishMode: body.publishMode,
        scheduledAt: body.scheduledAt,
      },
      deps,
    );

    return jsonOk({ schedule }, 201);
  } catch (err) {
    return handlePublishRouteError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    assertCanPublish(ctx);

    const jobId = await extractJobIdParam(context);
    const body = await parseOptionalPatchBody(req);

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const deps = createSupabasePublishDeps(
      admin,
      env.TOKEN_ENCRYPTION_KEY,
      env.TELEGRAM_BOT_TOKEN,
    );

    const result = await markSchedulePublished(
      ctx,
      { jobId, scheduleId: body.scheduleId },
      deps,
    );

    return jsonOk(result);
  } catch (err) {
    return handlePublishRouteError(err);
  }
}

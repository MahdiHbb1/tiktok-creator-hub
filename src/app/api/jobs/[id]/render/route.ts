import { NextResponse } from 'next/server';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import {
  CreatorValidationError,
  jsonOk,
} from '@/lib/creator/dna-service';
import {
  extractJobIdParam,
  handleJobApiError,
} from '@/lib/jobs/state-machine';
import {
  createSupabaseRenderDispatchDeps,
  dispatchRenderRun,
  RenderDispatchBodySchema,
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

    const { renderRunId } = await dispatchRenderRun(
      ctx,
      id,
      body.renderKind,
      createSupabaseRenderDispatchDeps(ctx, admin, env, {
        subtitles: body.subtitles,
        transitionPreset: body.transitionPreset,
        motionTemplate: body.motionTemplate,
        fontPreset: body.fontPreset,
        textSize: body.textSize,
        accentColor: body.accentColor,
        subtitleColor: body.subtitleColor,
      }),
    );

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

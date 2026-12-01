import { NextResponse } from 'next/server';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { UnauthorizedError } from '@/lib/auth/session';
import { CreatorValidationError, jsonOk } from '@/lib/creator/dna-service';
import { handleJobApiError } from '@/lib/jobs/state-machine';
import {
  processRenderCallback,
  RenderCallbackBodySchema,
  verifyRenderRequestSignature,
} from '@/lib/media/render-dispatch';

export async function POST(req: Request): Promise<NextResponse> {
  try {
    let rawBody = '';
    try {
      rawBody = await req.text();
    } catch {
      throw new CreatorValidationError('Gagal membaca payload callback.');
    }

    const env = getEnv();
    const signature = req.headers.get('x-render-signature')?.trim() ?? '';
    if (
      !verifyRenderRequestSignature(
        rawBody,
        signature,
        env.RENDER_CALLBACK_SECRET,
      )
    ) {
      throw new UnauthorizedError('Tanda tangan callback render tidak valid.');
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawBody);
    } catch {
      throw new CreatorValidationError('Format JSON callback tidak valid.');
    }

    const parsed = RenderCallbackBodySchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new CreatorValidationError('Data callback render tidak valid.');
    }

    const admin = createSupabaseAdminClient(env);
    const result = await processRenderCallback(admin, parsed.data);
    return jsonOk(result);
  } catch (err) {
    return handleJobApiError(err);
  }
}

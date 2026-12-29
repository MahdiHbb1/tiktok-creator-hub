import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertCanPublish, resolveAuthContext } from '@/lib/auth/session';
import { jsonOk, parseJsonBody } from '@/lib/creator/dna-service';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { getEnv } from '@/lib/env';
import { extractJobIdParam, handleJobApiError } from '@/lib/jobs/state-machine';
import {
  distributeJobToPlatforms,
  listJobDistributions,
} from '@/lib/social/distributor';
import { SocialPlatformSchema } from '@/lib/social/platforms';

const DistributePostBodySchema = z.object({
  platforms: z.array(SocialPlatformSchema).min(1).max(5),
  caption: z.string().max(2200).optional(),
  mediaKind: z.enum(['video', 'carousel']).optional(),
  carouselImageUrls: z.array(z.string().url()).max(10).optional(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const jobId = await extractJobIdParam(context);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const distributions = await listJobDistributions(
      admin,
      ctx.effectiveCreatorId,
      jobId,
    );
    return jsonOk({ distributions });
  } catch (err) {
    return handleJobApiError(err);
  }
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
      DistributePostBodySchema,
      'Pilih minimal satu platform yang valid untuk dipublikasikan.',
    );

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const result = await distributeJobToPlatforms(
      ctx,
      {
        jobId,
        platforms: body.platforms,
        captionOverride: body.caption,
        mediaKind: body.mediaKind,
        carouselImageUrls: body.carouselImageUrls,
      },
      {
        admin,
        masterKeyHex: env.TOKEN_ENCRYPTION_KEY,
      },
    );

    return jsonOk(result);
  } catch (err) {
    return handleJobApiError(err);
  }
}

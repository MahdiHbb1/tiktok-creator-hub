import { NextResponse } from 'next/server';
import { UnauthorizedError } from '@/lib/auth/session';
import { jsonOk } from '@/lib/creator/dna-service';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { getEnv } from '@/lib/env';
import { handleJobApiError } from '@/lib/jobs/state-machine';
import {
  createSupabaseDailyBriefCronDeps,
  runDailyBriefCron,
  verifyCronBearerToken,
} from '@/lib/publish/cron-jobs';

export const maxDuration = 60;

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const env = getEnv();
    if (
      !verifyCronBearerToken(req.headers.get('authorization'), env.CRON_SECRET)
    ) {
      throw new UnauthorizedError('Unauthorized cron request');
    }

    const admin = createSupabaseAdminClient(env);
    const result = await runDailyBriefCron(
      new Date(),
      createSupabaseDailyBriefCronDeps(admin, env),
    );
    return jsonOk(result);
  } catch (err) {
    return handleJobApiError(err);
  }
}

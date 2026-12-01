import { NextResponse } from 'next/server';
import { UnauthorizedError } from '@/lib/auth/session';
import { jsonOk } from '@/lib/creator/dna-service';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { getEnv } from '@/lib/env';
import { handleJobApiError } from '@/lib/jobs/state-machine';
import {
  createSupabaseReminderDeps,
  createSupabaseRetentionDeps,
  runRetentionCleanup,
  runScheduleReminders,
  verifyCronBearerToken,
} from '@/lib/publish/cron-jobs';

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const env = getEnv();
    if (
      !verifyCronBearerToken(req.headers.get('authorization'), env.CRON_SECRET)
    ) {
      throw new UnauthorizedError('Unauthorized cron request');
    }

    const now = new Date();
    const admin = createSupabaseAdminClient(env);

    const [reminders, cleanup] = await Promise.all([
      runScheduleReminders(
        now,
        createSupabaseReminderDeps(admin, env.TELEGRAM_BOT_TOKEN),
      ),
      runRetentionCleanup(now, createSupabaseRetentionDeps(admin)),
    ]);

    return jsonOk({ reminders, cleanup });
  } catch (err) {
    return handleJobApiError(err);
  }
}

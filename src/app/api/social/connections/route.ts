import { NextResponse } from 'next/server';
import { resolveAuthContext } from '@/lib/auth/session';
import { jsonOk } from '@/lib/creator/dna-service';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { getEnv } from '@/lib/env';
import { handleJobApiError } from '@/lib/jobs/state-machine';
import { listSocialConnections } from '@/lib/social/oauth-service';

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const connections = await listSocialConnections(
      admin,
      ctx.effectiveCreatorId,
      env,
    );
    return jsonOk({ connections });
  } catch (err) {
    return handleJobApiError(err);
  }
}

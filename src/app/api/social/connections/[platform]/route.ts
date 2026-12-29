import { NextResponse } from 'next/server';
import { assertCanPublish, resolveAuthContext } from '@/lib/auth/session';
import { CreatorValidationError, jsonOk } from '@/lib/creator/dna-service';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { getEnv } from '@/lib/env';
import { handleJobApiError } from '@/lib/jobs/state-machine';
import {
  disconnectSocialConnection,
  listSocialConnections,
} from '@/lib/social/oauth-service';
import { SocialPlatformSchema } from '@/lib/social/platforms';

export async function DELETE(
  req: Request,
  context: { params: Promise<{ platform: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    assertCanPublish(ctx);

    const { platform: rawPlatform } = await context.params;
    const parsed = SocialPlatformSchema.safeParse(rawPlatform);
    if (!parsed.success) {
      throw new CreatorValidationError('Platform sosial tidak dikenali.');
    }

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    await disconnectSocialConnection(
      admin,
      ctx.effectiveCreatorId,
      parsed.data,
    );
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

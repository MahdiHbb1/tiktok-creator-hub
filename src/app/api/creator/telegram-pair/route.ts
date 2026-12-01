import { NextResponse } from 'next/server';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { ForbiddenError, resolveAuthContext } from '@/lib/auth/session';
import {
  generateTelegramPairingCode,
  handleCreatorApiError,
  jsonOk,
} from '@/lib/creator/dna-service';

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    if (ctx.isAdminAssist) {
      throw new ForbiddenError(
        'Kode pairing Telegram hanya dapat dibuat oleh pemilik akun.',
      );
    }

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const { code, expiresAt } = await generateTelegramPairingCode(
      ctx,
      {
        async insertPairing(row) {
          const { error } = await admin
            .from('telegram_pairing_codes')
            .insert(row);
          if (error) {
            throw error;
          }
        },
      },
      env.APP_SIGNING_SECRET,
      new Date(),
    );

    return jsonOk(
      {
        code,
        expiresAt: expiresAt.toISOString(),
        command: `/link ${code}`,
      },
      201,
    );
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

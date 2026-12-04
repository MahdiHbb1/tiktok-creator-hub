import { NextResponse } from 'next/server';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { jsonError } from '@/lib/auth/session';
import { jsonOk } from '@/lib/creator/dna-service';
import {
  createSupabaseTelegramDeps,
  createTelegramChatAdapter,
  verifyTelegramWebhookSecret,
} from '@/lib/adapters/chat/telegram';

export const maxDuration = 60;

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const env = getEnv();
    const secretHeader = req.headers.get('x-telegram-bot-api-secret-token');
    if (
      !verifyTelegramWebhookSecret(secretHeader, env.TELEGRAM_WEBHOOK_SECRET)
    ) {
      return jsonError('Unauthorized', 401);
    }

    let update: unknown;
    try {
      update = await req.json();
    } catch {
      return jsonError('Invalid JSON payload', 400);
    }

    if (!update || typeof update !== 'object' || Array.isArray(update)) {
      return jsonError('Invalid Telegram update payload', 400);
    }

    const admin = createSupabaseAdminClient(env);
    const adapter = createTelegramChatAdapter(
      createSupabaseTelegramDeps(admin, env),
    );
    await adapter.handleIncomingUpdate(update);

    return jsonOk({ ok: true });
  } catch {
    return jsonError(
      'Terjadi kesalahan pada server. Silakan coba lagi.',
      500,
    );
  }
}

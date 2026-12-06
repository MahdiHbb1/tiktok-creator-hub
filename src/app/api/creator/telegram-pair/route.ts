import { NextResponse } from 'next/server';
import { getEnv, type AppEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { ForbiddenError, resolveAuthContext } from '@/lib/auth/session';
import {
  generateTelegramPairingCode,
  handleCreatorApiError,
  jsonOk,
} from '@/lib/creator/dna-service';

let cachedTelegramBotUsername: string | null = null;

async function resolveTelegramBotUsername(
  env: Pick<AppEnv, 'TELEGRAM_BOT_TOKEN' | 'TELEGRAM_BOT_USERNAME'>,
): Promise<string | null> {
  const fromEnv = env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, '');
  if (fromEnv && /^[A-Za-z0-9_]{3,64}$/.test(fromEnv)) {
    return fromEnv;
  }
  if (cachedTelegramBotUsername) {
    return cachedTelegramBotUsername;
  }
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) {
    return null;
  }
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${botToken}/getMe`,
      {
        method: 'GET',
        signal: AbortSignal.timeout(5_000),
      },
    );
    if (!res.ok) {
      return null;
    }
    const payload = (await res.json()) as {
      ok?: boolean;
      result?: { username?: unknown };
    };
    const username =
      payload?.ok && typeof payload.result?.username === 'string'
        ? payload.result.username.trim().replace(/^@/, '')
        : '';
    if (username && /^[A-Za-z0-9_]{3,64}$/.test(username)) {
      cachedTelegramBotUsername = username;
      return username;
    }
    return null;
  } catch {
    return null;
  }
}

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

    const [{ code, expiresAt }, botUsername] = await Promise.all([
      generateTelegramPairingCode(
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
      ),
      resolveTelegramBotUsername(env),
    ]);

    const deepLink = botUsername
      ? `https://t.me/${encodeURIComponent(botUsername)}?start=${encodeURIComponent(`link_${code}`)}`
      : null;

    return jsonOk(
      {
        code,
        expiresAt: expiresAt.toISOString(),
        command: `/link ${code}`,
        botUsername,
        deepLink,
      },
      201,
    );
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

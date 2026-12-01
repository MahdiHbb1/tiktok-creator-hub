import { NextResponse } from 'next/server';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { UnauthorizedError } from '@/lib/auth/session';
import { CreatorValidationError, jsonOk } from '@/lib/creator/dna-service';
import { handleJobApiError } from '@/lib/jobs/state-machine';
import {
  createTelegramBotApi,
  createTelegramChatAdapter,
  issueSingleUseMagicUrl,
} from '@/lib/adapters/chat/telegram';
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
    const result = await processRenderCallback(admin, parsed.data, {
      async onVideoReady(event) {
        if (!env.TELEGRAM_BOT_TOKEN.trim()) {
          return;
        }
        const { data: creator, error: creatorErr } = await admin
          .from('creators')
          .select('id, telegram_user_id')
          .eq('id', event.creatorId)
          .maybeSingle();

        if (creatorErr || !creator?.telegram_user_id) {
          return;
        }

        const { data: job } = await admin
          .from('content_jobs')
          .select('title')
          .eq('id', event.jobId)
          .eq('creator_id', event.creatorId)
          .maybeSingle();

        const magicUrl = await issueSingleUseMagicUrl(
          admin,
          env,
          event.creatorId,
          event.jobId,
        );
        const chatAdapter = createTelegramChatAdapter({
          botApi: createTelegramBotApi(env.TELEGRAM_BOT_TOKEN),
          findCreatorByTelegramId: async () => null,
        });
        await chatAdapter.sendVideoReady({
          creatorId: event.creatorId,
          telegramUserId: Number(creator.telegram_user_id),
          jobId: event.jobId,
          title: (job as { title?: string | null } | null)?.title ?? null,
          videoUrl: event.videoUrl,
          durationSec: event.durationSec,
          magicUrl,
        });
      },
    });
    return jsonOk(result);
  } catch (err) {
    return handleJobApiError(err);
  }
}

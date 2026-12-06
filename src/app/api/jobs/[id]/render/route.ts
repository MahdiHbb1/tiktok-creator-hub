import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import {
  getCreatorWalletSummary,
  tryConsumePremiumCredit,
  tryRefundPremiumCredit,
  type CreditBucket,
} from '@/lib/billing/billing-service';
import { hasAnyActiveByokKey } from '@/lib/byok/byok-service';
import {
  CreatorValidationError,
  jsonOk,
} from '@/lib/creator/dna-service';
import {
  extractJobIdParam,
  handleJobApiError,
} from '@/lib/jobs/state-machine';
import {
  createSupabaseRenderDispatchDeps,
  dispatchRenderRun,
  RenderDispatchBodySchema,
} from '@/lib/media/render-dispatch';

const PREMIUM_BYOK_PROVIDERS = [
  'elevenlabs',
  'fish_audio',
  'openai',
  'fal',
  'replicate',
] as const;

async function parseOptionalRenderBody(req: Request) {
  let rawText = '';
  try {
    rawText = await req.text();
  } catch {
    throw new CreatorValidationError('Gagal membaca isi permintaan.');
  }

  let rawJson: unknown = {};
  if (rawText.trim()) {
    try {
      rawJson = JSON.parse(rawText);
    } catch {
      throw new CreatorValidationError('Format JSON permintaan tidak valid.');
    }
  }

  const parsed = RenderDispatchBodySchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new CreatorValidationError('Parameter render job tidak valid.');
  }
  return parsed.data;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const id = await extractJobIdParam(context);
    const body = await parseOptionalRenderBody(req);

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    let consumedBucket: CreditBucket | null = null;
    let creditRefId: string | null = null;
    let estimatedCostIdr = 0;

    if (body.qualityTier === 'premium' && body.renderKind === 'full') {
      const hasByok = await hasAnyActiveByokKey(
        admin,
        ctx.effectiveCreatorId,
        PREMIUM_BYOK_PROVIDERS,
      );

      if (!hasByok) {
        const refId = `render:${id}:${randomUUID()}`;
        const consumed = await tryConsumePremiumCredit(
          admin,
          ctx.effectiveCreatorId,
          refId,
        );
        if (!consumed.consumed || !consumed.bucket) {
          const wallet = await getCreatorWalletSummary(
            admin,
            ctx.effectiveCreatorId,
          );
          return NextResponse.json(
            {
              error:
                'Kredit video AI Premium habis. Pilih paket Pro Bulanan, beli per video, atau pasang BYO API Key.',
              code: 'INSUFFICIENT_CREDITS',
              wallet,
            },
            { status: 402, headers: { 'Cache-Control': 'no-store' } },
          );
        }
        consumedBucket = consumed.bucket;
        creditRefId = refId;
        estimatedCostIdr = 5000;
      }
    }

    try {
      const { renderRunId } = await dispatchRenderRun(
        ctx,
        id,
        body.renderKind,
        createSupabaseRenderDispatchDeps(ctx, admin, env, {
          subtitles: body.subtitles,
          transitionPreset: body.transitionPreset,
          motionTemplate: body.motionTemplate,
          fontPreset: body.fontPreset,
          textSize: body.textSize,
          accentColor: body.accentColor,
          subtitleColor: body.subtitleColor,
          estimatedCostIdr,
        }),
      );

      return jsonOk(
        {
          renderRunId,
          jobId: id,
          renderKind: body.renderKind,
          qualityTier: body.qualityTier,
          status: 'rendering_video',
        },
        202,
      );
    } catch (dispatchErr) {
      if (consumedBucket && creditRefId) {
        await tryRefundPremiumCredit(
          admin,
          ctx.effectiveCreatorId,
          consumedBucket,
          creditRefId,
        );
      }
      throw dispatchErr;
    }
  } catch (err) {
    return handleJobApiError(err);
  }
}

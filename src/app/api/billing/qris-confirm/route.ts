import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import {
  handleBillingApiError,
  submitQrisPaymentConfirmation,
} from '@/lib/billing/billing-service';
import { jsonOk, parseJsonBody } from '@/lib/creator/dna-service';

const QrisConfirmBodySchema = z
  .object({
    orderId: z.string().trim().min(1).max(120).optional(),
    order_id: z.string().trim().min(1).max(120).optional(),
    payerNote: z.string().trim().max(200).optional(),
    payer_note: z.string().trim().max(200).optional(),
  })
  .transform((val, ctx) => {
    const orderId = val.orderId ?? val.order_id;
    if (!orderId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'orderId wajib diisi.',
      });
      return z.NEVER;
    }
    return {
      orderId,
      payerNote: val.payerNote ?? val.payer_note,
    };
  });

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const body = await parseJsonBody(
      req,
      QrisConfirmBodySchema,
      'Data konfirmasi transfer QRIS tidak valid.',
    );

    const result = await submitQrisPaymentConfirmation(admin, ctx, env, body);
    return jsonOk(result);
  } catch (err) {
    return handleBillingApiError(err);
  }
}

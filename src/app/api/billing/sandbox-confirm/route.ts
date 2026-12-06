import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import {
  confirmSandboxMockOrder,
  handleBillingApiError,
} from '@/lib/billing/billing-service';
import { jsonOk, parseJsonBody } from '@/lib/creator/dna-service';

const SandboxConfirmBodySchema = z
  .object({
    orderId: z.string().trim().min(1).max(120).optional(),
    order_id: z.string().trim().min(1).max(120).optional(),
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
    return { orderId };
  });

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const body = await parseJsonBody(
      req,
      SandboxConfirmBodySchema,
      'Data konfirmasi sandbox tidak valid.',
    );

    const result = await confirmSandboxMockOrder(
      admin,
      ctx,
      env,
      body.orderId,
    );
    return jsonOk(result);
  } catch (err) {
    return handleBillingApiError(err);
  }
}

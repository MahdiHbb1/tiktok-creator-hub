import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { ForbiddenError, resolveAuthContext } from '@/lib/auth/session';
import {
  handleBillingApiError,
  listPendingQrisOrdersForAdmin,
  reviewQrisOrderByAdmin,
} from '@/lib/billing/billing-service';
import { jsonOk, parseJsonBody } from '@/lib/creator/dna-service';

const AdminReviewBodySchema = z
  .object({
    orderId: z.string().trim().min(1).max(120).optional(),
    order_id: z.string().trim().min(1).max(120).optional(),
    decision: z.enum(['approve', 'reject']),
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
    return { orderId, decision: val.decision };
  });

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    if (ctx.role !== 'admin' || ctx.isAdminAssist) {
      throw new ForbiddenError(
        'Daftar verifikasi QRIS hanya dapat diakses oleh Admin.',
      );
    }

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const orders = await listPendingQrisOrdersForAdmin(admin);
    return jsonOk({ orders });
  } catch (err) {
    return handleBillingApiError(err);
  }
}

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    if (ctx.role !== 'admin' || ctx.isAdminAssist) {
      throw new ForbiddenError(
        'Persetujuan pembayaran QRIS hanya dapat dilakukan oleh Admin.',
      );
    }

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const body = await parseJsonBody(
      req,
      AdminReviewBodySchema,
      'Data review pembayaran QRIS tidak valid.',
    );

    const result = await reviewQrisOrderByAdmin(admin, ctx.actorId, env, body);
    return jsonOk(result);
  } catch (err) {
    return handleBillingApiError(err);
  }
}

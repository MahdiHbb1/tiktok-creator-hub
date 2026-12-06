import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import {
  handleBillingApiError,
  processMidtransWebhook,
} from '@/lib/billing/billing-service';
import { jsonOk, parseJsonBody } from '@/lib/creator/dna-service';

const MidtransNotificationSchema = z.object({
  order_id: z.string().trim().min(1).max(120),
  status_code: z.string().trim().min(1).max(20),
  gross_amount: z.string().trim().min(1).max(40),
  signature_key: z.string().trim().min(1).max(200),
  transaction_status: z.string().trim().min(1).max(60),
  fraud_status: z.string().trim().max(60).optional(),
  transaction_id: z.string().trim().max(120).optional(),
  payment_type: z.string().trim().max(60).optional(),
});

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const payload = await parseJsonBody(
      req,
      MidtransNotificationSchema,
      'Payload notifikasi Midtrans tidak valid.',
    );

    const result = await processMidtransWebhook(admin, env, payload);
    return jsonOk(result);
  } catch (err) {
    return handleBillingApiError(err);
  }
}

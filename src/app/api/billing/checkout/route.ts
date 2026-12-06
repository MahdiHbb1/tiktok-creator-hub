import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import {
  createCheckoutOrder,
  handleBillingApiError,
} from '@/lib/billing/billing-service';
import { BillingProductTypeSchema } from '@/lib/billing/pricing';
import { jsonOk, parseJsonBody } from '@/lib/creator/dna-service';

const CheckoutBodySchema = z
  .object({
    productType: BillingProductTypeSchema.optional(),
    product_type: BillingProductTypeSchema.optional(),
    quantity: z.number().int().min(1).max(50).optional(),
  })
  .transform((val, ctx) => {
    const productType = val.productType ?? val.product_type;
    if (!productType) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'productType wajib diisi.',
      });
      return z.NEVER;
    }
    return {
      productType,
      quantity: val.quantity ?? 1,
    };
  });

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const body = await parseJsonBody(
      req,
      CheckoutBodySchema,
      'Parameter pesanan checkout tidak valid.',
    );

    const result = await createCheckoutOrder(admin, ctx, env, body);
    return jsonOk(result, 201);
  } catch (err) {
    return handleBillingApiError(err);
  }
}

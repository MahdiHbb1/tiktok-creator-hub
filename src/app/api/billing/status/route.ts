import { NextResponse } from 'next/server';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import {
  getBillingCatalogMetadata,
  getCreatorWalletSummary,
  handleBillingApiError,
  listCreatorBillingOrders,
} from '@/lib/billing/billing-service';
import { jsonOk } from '@/lib/creator/dna-service';

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const [wallet, orders] = await Promise.all([
      getCreatorWalletSummary(admin, ctx.effectiveCreatorId),
      listCreatorBillingOrders(admin, ctx.effectiveCreatorId, 10),
    ]);

    const catalog = getBillingCatalogMetadata(env);
    return jsonOk({
      wallet,
      orders,
      ...catalog,
    });
  } catch (err) {
    return handleBillingApiError(err);
  }
}

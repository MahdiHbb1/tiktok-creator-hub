import { z } from 'zod';

export const BillingProductTypeSchema = z.enum([
  'pro_monthly',
  'pay_per_video',
]);
export type BillingProductType = z.infer<typeof BillingProductTypeSchema>;

export const PRO_MONTHLY_PLAN = {
  productType: 'pro_monthly' as const,
  name: 'Pro Bulanan',
  priceIdr: 99_000,
  credits: 30,
  durationDays: 30,
  badge: 'Paling Hemat',
  description: '30 kredit video AI premium per bulan untuk kreator rutin.',
};

export const PAY_PER_VIDEO_PLAN = {
  productType: 'pay_per_video' as const,
  name: 'Bayar per Video',
  unitPriceIdr: 5_000,
  allowedQuantities: [1, 3, 5, 10] as const,
  maxQuantity: 50,
  description:
    'Beli kredit satuan tanpa langganan bulanan. Kredit tidak hangus.',
};

export interface CalculatedOrderTotals {
  productType: BillingProductType;
  quantity: number;
  creditsGranted: number;
  amountIdr: number;
  itemName: string;
}

/**
 * Computes authoritative server-side Rupiah totals and video credits for a billing order.
 */
export function calculateOrderTotals(
  productType: BillingProductType,
  rawQuantity = 1,
): CalculatedOrderTotals {
  if (productType === 'pro_monthly') {
    if (rawQuantity !== 1) {
      throw new Error('Paket Pro Bulanan hanya mendukung kuantitas 1 per transaksi.');
    }
    return {
      productType: 'pro_monthly',
      quantity: 1,
      creditsGranted: PRO_MONTHLY_PLAN.credits,
      amountIdr: PRO_MONTHLY_PLAN.priceIdr,
      itemName: `${PRO_MONTHLY_PLAN.name} (${PRO_MONTHLY_PLAN.credits} Video)`,
    };
  }

  if (
    !Number.isInteger(rawQuantity) ||
    rawQuantity < 1 ||
    rawQuantity > PAY_PER_VIDEO_PLAN.maxQuantity
  ) {
    throw new Error(
      `Jumlah beli per video harus bilangan bulat antara 1 dan ${PAY_PER_VIDEO_PLAN.maxQuantity}.`,
    );
  }

  return {
    productType: 'pay_per_video',
    quantity: rawQuantity,
    creditsGranted: rawQuantity,
    amountIdr: PAY_PER_VIDEO_PLAN.unitPriceIdr * rawQuantity,
    itemName: `${PAY_PER_VIDEO_PLAN.name} (${rawQuantity} Kredit)`,
  };
}

/**
 * Formats an integer IDR amount as clean Indonesian Rupiah (e.g. `Rp99.000`).
 */
export function formatRupiah(amountIdr: number): string {
  const safe = Number.isFinite(amountIdr) ? Math.max(0, Math.round(amountIdr)) : 0;
  return `Rp${new Intl.NumberFormat('id-ID').format(safe)}`;
}

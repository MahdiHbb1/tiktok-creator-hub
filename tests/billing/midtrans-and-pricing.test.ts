import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '@/lib/auth/session';
import {
  confirmSandboxMockOrder,
  createCheckoutOrder,
  processMidtransWebhook,
} from '@/lib/billing/billing-service';
import {
  createMidtransSnapTransaction,
  mapMidtransTransactionStatus,
  verifyMidtransSignature,
} from '@/lib/billing/midtrans';
import {
  calculateOrderTotals,
  formatRupiah,
  PAY_PER_VIDEO_PLAN,
  PRO_MONTHLY_PLAN,
} from '@/lib/billing/pricing';

const OWNER_CTX: AuthContext = {
  actorId: 'creator-1',
  effectiveCreatorId: 'creator-1',
  role: 'creator',
  isAdminAssist: false,
};

function signMidtrans(
  orderId: string,
  statusCode: string,
  grossAmount: string,
  serverKey: string,
): string {
  return createHash('sha512')
    .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
    .digest('hex');
}

describe('Fase 2 billing pricing & Midtrans integration', () => {
  it('computes authoritative server-side totals for Pro Bulanan and Pay-per-Video', () => {
    expect(PRO_MONTHLY_PLAN.priceIdr).toBe(99_000);
    expect(PRO_MONTHLY_PLAN.credits).toBe(30);
    expect(PAY_PER_VIDEO_PLAN.unitPriceIdr).toBe(5_000);

    expect(calculateOrderTotals('pro_monthly', 1)).toEqual({
      productType: 'pro_monthly',
      quantity: 1,
      creditsGranted: 30,
      amountIdr: 99_000,
      itemName: 'Pro Bulanan (30 Video)',
    });
    expect(() => calculateOrderTotals('pro_monthly', 2)).toThrow();

    expect(calculateOrderTotals('pay_per_video', 5)).toEqual({
      productType: 'pay_per_video',
      quantity: 5,
      creditsGranted: 5,
      amountIdr: 25_000,
      itemName: 'Bayar per Video (5 Kredit)',
    });
    expect(() => calculateOrderTotals('pay_per_video', 0)).toThrow();
    expect(formatRupiah(99_000)).toBe('Rp99.000');
  });

  it('verifies Midtrans SHA-512 webhook signature in constant time and maps statuses accurately', () => {
    const serverKey = 'SB-Mid-server-secret-test';
    const validSig = signMidtrans('TCH-123', '200', '99000.00', serverKey);

    expect(
      verifyMidtransSignature(
        {
          orderId: 'TCH-123',
          statusCode: '200',
          grossAmount: '99000.00',
          signatureKey: validSig,
        },
        serverKey,
      ),
    ).toBe(true);

    expect(
      verifyMidtransSignature(
        {
          orderId: 'TCH-123',
          statusCode: '200',
          grossAmount: '5000.00',
          signatureKey: validSig,
        },
        serverKey,
      ),
    ).toBe(false);

    expect(mapMidtransTransactionStatus('settlement')).toBe('paid');
    expect(mapMidtransTransactionStatus('capture', 'accept')).toBe('paid');
    expect(mapMidtransTransactionStatus('capture', 'challenge')).toBe('pending');
    expect(mapMidtransTransactionStatus('expire')).toBe('expired');
    expect(mapMidtransTransactionStatus('cancel')).toBe('cancelled');
    expect(mapMidtransTransactionStatus('deny')).toBe('failed');
  });

  it('creates Midtrans Snap transactions with Basic Auth header', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          token: 'snap-tok-abc',
          redirect_url: 'https://app.sandbox.midtrans.com/snap/v2/vtweb/snap-tok-abc',
        }),
        { status: 201 },
      );
    }) as unknown as typeof fetch;

    const snap = await createMidtransSnapTransaction(
      {
        orderId: 'TCH-ORDER-1',
        amountIdr: 99_000,
        itemId: 'pro_monthly',
        itemName: 'Pro Bulanan',
        quantity: 1,
        unitPriceIdr: 99_000,
        customerName: 'Kreator A',
        finishRedirectUrl: 'https://app.example.com/settings?billing=finish',
      },
      { serverKey: 'SB-Mid-server-123', isProduction: false },
      { fetchFn: fetchMock },
    );

    expect(snap.token).toBe('snap-tok-abc');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(calledUrl).toBe(
      'https://app.sandbox.midtrans.com/snap/v1/transactions',
    );
    expect((init as RequestInit).headers).toMatchObject({
      Authorization: `Basic ${Buffer.from('SB-Mid-server-123:').toString('base64')}`,
    });
  });

  it('supports sandbox mock checkout + confirmation when server key is empty, and blocks confirmation in production', async () => {
    let insertedOrder: Record<string, unknown> | null = null;
    const rpcSpy = vi.fn(async () => ({
      data: [
        {
          fulfilled: true,
          already_paid: false,
          creator_id: 'creator-1',
          plan_tier: 'pro_monthly',
          monthly_remaining: 30,
          monthly_expires_at: '2027-01-05T00:00:00Z',
          payg_remaining: 0,
        },
      ],
      error: null,
    }));

    const adminMock = {
      from(table: string) {
        if (table === 'creators') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { display_name: 'Mahdi' },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'billing_orders') {
          return {
            insert: (row: Record<string, unknown>) => {
              insertedOrder = {
                ...row,
                payment_type: null,
                paid_at: null,
                created_at: '2026-12-06T08:00:00Z',
              };
              return {
                select: () => ({
                  single: async () => ({ data: insertedOrder, error: null }),
                }),
              };
            },
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: insertedOrder, error: null }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
      rpc: rpcSpy,
    } as unknown as Parameters<typeof createCheckoutOrder>[0];

    const checkoutRes = await createCheckoutOrder(
      adminMock,
      OWNER_CTX,
      {
        MIDTRANS_SERVER_KEY: undefined,
        MIDTRANS_IS_PRODUCTION: false,
        NEXT_PUBLIC_APP_URL: 'https://studio.example.com',
      },
      { productType: 'pro_monthly', quantity: 1 },
    );

    expect(checkoutRes.mode).toBe('sandbox_mock');
    expect(checkoutRes.order.amount_idr).toBe(99_000);
    expect(checkoutRes.order.credits_granted).toBe(30);

    await expect(
      confirmSandboxMockOrder(
        adminMock,
        OWNER_CTX,
        { MIDTRANS_IS_PRODUCTION: true },
        checkoutRes.order.order_id,
      ),
    ).rejects.toThrow(/Production/i);

    const confirmed = await confirmSandboxMockOrder(
      adminMock,
      OWNER_CTX,
      { MIDTRANS_IS_PRODUCTION: false },
      checkoutRes.order.order_id,
    );

    expect(confirmed.wallet.isProActive).toBe(true);
    expect(confirmed.wallet.monthlyCreditsRemaining).toBe(30);
    expect(rpcSpy).toHaveBeenCalledWith(
      'fulfill_billing_order',
      expect.objectContaining({ p_order_id: checkoutRes.order.order_id }),
    );
  });

  it('rejects Midtrans webhooks with mismatched gross_amount and fulfills valid settlements', async () => {
    const serverKey = 'SB-Mid-server-valid';
    const rpcSpy = vi.fn(async () => ({
      data: [
        {
          fulfilled: true,
          already_paid: false,
          creator_id: 'creator-1',
          plan_tier: 'free',
          monthly_remaining: 0,
          monthly_expires_at: null,
          payg_remaining: 3,
        },
      ],
      error: null,
    }));

    const adminMock = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                order_id: 'TCH-PAYG-1',
                amount_idr: 15_000,
                status: 'pending',
              },
              error: null,
            }),
          }),
        }),
      }),
      rpc: rpcSpy,
    } as unknown as Parameters<typeof processMidtransWebhook>[0];

    await expect(
      processMidtransWebhook(
        adminMock,
        { MIDTRANS_SERVER_KEY: serverKey },
        {
          order_id: 'TCH-PAYG-1',
          status_code: '200',
          gross_amount: '5000.00',
          signature_key: signMidtrans('TCH-PAYG-1', '200', '5000.00', serverKey),
          transaction_status: 'settlement',
        },
      ),
    ).rejects.toThrow(/gross_amount/i);

    const res = await processMidtransWebhook(
      adminMock,
      { MIDTRANS_SERVER_KEY: serverKey },
      {
        order_id: 'TCH-PAYG-1',
        status_code: '200',
        gross_amount: '15000.00',
        signature_key: signMidtrans('TCH-PAYG-1', '200', '15000.00', serverKey),
        transaction_status: 'settlement',
        transaction_id: 'tx-99',
        payment_type: 'qris',
      },
    );

    expect(res).toEqual({
      ok: true,
      orderId: 'TCH-PAYG-1',
      status: 'paid',
      fulfilled: true,
    });
  });
});

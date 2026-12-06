import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '@/lib/auth/session';
import {
  BillingConfigError,
  createCheckoutOrder,
  reviewQrisOrderByAdmin,
  submitQrisPaymentConfirmation,
} from '@/lib/billing/billing-service';
import {
  buildDynamicQrisPayload,
  computeCrc16CcittFalse,
  extractQrisMerchantName,
  normalizeQrisPayload,
  parseTopLevelEmvTags,
  renderQrisDataUrl,
  validateStaticQrisPayload,
} from '@/lib/billing/qris';

function makeSampleStaticQris(merchantName = 'STUDIO CONTOH'): string {
  const merchantTag = `59${String(merchantName.length).padStart(2, '0')}${merchantName}`;
  const body = `00020101021126280014ID.CO.QRIS.WWW0206ID00015204599953033605802ID${merchantTag}6007JAKARTA6304`;
  return `${body}${computeCrc16CcittFalse(body)}`;
}

const BUYER_CTX: AuthContext = {
  actorId: 'creator-1',
  effectiveCreatorId: 'creator-1',
  role: 'creator',
  isAdminAssist: false,
};

describe('Dynamic EMVCo QRIS engine & manual verification flow', () => {
  it('validates static QRIS, injects exact Rupiah Tag 54 + dynamic Tag 01=12 + valid CRC, and renders SVG data URL', async () => {
    const sampleStatic = makeSampleStaticQris('KREATOR TEST');
    expect(validateStaticQrisPayload(sampleStatic)).toBe(true);
    expect(validateStaticQrisPayload(`${sampleStatic.slice(0, -1)}X`)).toBe(
      false,
    );
    expect(
      normalizeQrisPayload(`  "${sampleStatic.slice(0, 10)}\n${sampleStatic.slice(10)}"  `),
    ).toBe(sampleStatic);
    expect(extractQrisMerchantName(sampleStatic)).toBe('KREATOR TEST');

    const dynamic99k = buildDynamicQrisPayload(sampleStatic, 99_000);
    expect(validateStaticQrisPayload(dynamic99k)).toBe(true);

    const tags = parseTopLevelEmvTags(dynamic99k);
    expect(tags.find((t) => t.tag === '01')?.value).toBe('12');
    expect(tags.find((t) => t.tag === '54')?.value).toBe('99000');
    expect(tags.find((t) => t.tag === '58')?.value).toBe('ID');

    const dataUrl = await renderQrisDataUrl(dynamic99k);
    expect(dataUrl).toMatch(/^data:image\/svg\+xml;base64,/);
  });

  it('creates qris_manual checkout order when QRIS_STATIC_PAYLOAD is set and notifies Telegram admin on confirmation', async () => {
    const sampleStatic = makeSampleStaticQris('MERCHANT STUDIO');
    let orderState: Record<string, unknown> | null = null;
    const tgFetchSpy = vi.fn(async () => new Response('{"ok":true}', { status: 200 })) as unknown as typeof fetch;

    const adminMock = {
      from(table: string) {
        if (table === 'creators') {
          return {
            select: () => ({
              eq: (_col: string, val: unknown) => {
                if (val === 'admin') {
                  return {
                    not: async () => ({
                      data: [{ telegram_user_id: 990011 }],
                      error: null,
                    }),
                  };
                }
                return {
                  maybeSingle: async () => ({
                    data:
                      val === 'admin-1'
                        ? { id: 'admin-1', role: 'admin' }
                        : { display_name: 'Rina Kreator', telegram_user_id: 551122 },
                    error: null,
                  }),
                };
              },
            }),
          };
        }
        if (table === 'billing_orders') {
          return {
            insert: (row: Record<string, unknown>) => {
              orderState = {
                ...row,
                payer_note: null,
                payment_type: null,
                paid_at: null,
                created_at: '2026-12-06T09:00:00Z',
              };
              return {
                select: () => ({
                  single: async () => ({ data: orderState, error: null }),
                }),
              };
            },
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: orderState, error: null }),
                }),
                maybeSingle: async () => ({ data: orderState, error: null }),
              }),
            }),
            update: (patch: Record<string, unknown>) => {
              orderState = { ...(orderState ?? {}), ...patch };
              return {
                eq: () => ({
                  eq: () => ({
                    eq: () => ({
                      select: () => ({
                        maybeSingle: async () => ({ data: orderState, error: null }),
                      }),
                    }),
                  }),
                }),
              };
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
      rpc: vi.fn(async () => ({
        data: [
          {
            fulfilled: true,
            already_paid: false,
            creator_id: 'creator-1',
            plan_tier: 'free',
            monthly_remaining: 0,
            monthly_expires_at: null,
            payg_remaining: 1,
          },
        ],
        error: null,
      })),
    } as unknown as Parameters<typeof createCheckoutOrder>[0];

    const checkout = await createCheckoutOrder(
      adminMock,
      BUYER_CTX,
      {
        MIDTRANS_SERVER_KEY: undefined,
        MIDTRANS_IS_PRODUCTION: false,
        NEXT_PUBLIC_APP_URL: 'https://studio.example.com',
        QRIS_STATIC_PAYLOAD: sampleStatic,
        QRIS_MERCHANT_NAME: 'MERCHANT STUDIO',
        QRIS_IMAGE_URL: undefined,
      },
      { productType: 'pay_per_video', quantity: 1 },
    );

    expect(checkout.mode).toBe('qris_manual');
    expect(checkout.order.amount_idr).toBe(5_000);
    expect(checkout.qris?.merchantName).toBe('MERCHANT STUDIO');
    expect(checkout.qris?.qrDataUrl).toMatch(/^data:image\/svg\+xml;base64,/);

    const confirmed = await submitQrisPaymentConfirmation(
      adminMock,
      BUYER_CTX,
      { TELEGRAM_BOT_TOKEN: 'bot-tok-1', ADMIN_TELEGRAM_CHAT_ID: undefined },
      { orderId: checkout.order.order_id, payerNote: 'GoPay a/n Rina' },
      { fetchFn: tgFetchSpy },
    );

    expect(confirmed.order.status).toBe('awaiting_verification');
    expect(confirmed.notifiedAdmins).toBe(1);
    expect(tgFetchSpy).toHaveBeenCalledTimes(1);

    const approved = await reviewQrisOrderByAdmin(
      adminMock,
      'admin-1',
      { TELEGRAM_BOT_TOKEN: 'bot-tok-1' },
      { orderId: checkout.order.order_id, decision: 'approve' },
      { fetchFn: tgFetchSpy },
    );

    expect(approved.status).toBe('paid');
    expect(approved.wallet?.paygCreditsRemaining).toBe(1);
    expect(tgFetchSpy).toHaveBeenCalledTimes(2);
  });

  it('throws BillingConfigError (503) with migration guidance when billing_orders table is missing in Supabase', async () => {
    const sampleStatic = makeSampleStaticQris('MERCHANT STUDIO');
    const missingTableAdmin = {
      from(table: string) {
        if (table === 'creators') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { display_name: 'Kreator' },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          insert: () => ({
            select: () => ({
              single: async () => ({
                data: null,
                error: {
                  code: 'PGRST205',
                  message: "Could not find the table 'public.billing_orders' in the schema cache",
                },
              }),
            }),
          }),
        };
      },
    } as unknown as Parameters<typeof createCheckoutOrder>[0];

    await expect(
      createCheckoutOrder(
        missingTableAdmin,
        BUYER_CTX,
        {
          MIDTRANS_SERVER_KEY: undefined,
          MIDTRANS_IS_PRODUCTION: false,
          NEXT_PUBLIC_APP_URL: 'https://studio.example.com',
          QRIS_STATIC_PAYLOAD: sampleStatic,
          QRIS_MERCHANT_NAME: 'MERCHANT STUDIO',
          QRIS_IMAGE_URL: undefined,
        },
        { productType: 'pro_monthly', quantity: 1 },
      ),
    ).rejects.toThrow(BillingConfigError);
  });
});

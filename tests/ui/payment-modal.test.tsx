// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaymentModal } from '@/components/billing/PaymentModal';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PaymentModal (Midtrans / Sandbox & Plan Picker)', () => {
  it('switches between Pro Bulanan (Rp99.000) and Pay-per-Video (Rp5.000 x qty), completes sandbox checkout, and shows BYO key link', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/billing/status') {
          return new Response(
            JSON.stringify({
              wallet: {
                planTier: 'free',
                monthlyCreditsRemaining: 0,
                monthlyExpiresAt: null,
                paygCreditsRemaining: 0,
                totalCreditsRemaining: 0,
                isProActive: false,
              },
              orders: [],
              plans: {
                proMonthly: {
                  productType: 'pro_monthly',
                  name: 'Pro Bulanan',
                  priceIdr: 99000,
                  credits: 30,
                  durationDays: 30,
                  badge: 'Paling Hemat',
                  description: '30 video/bln',
                },
                payPerVideo: {
                  productType: 'pay_per_video',
                  name: 'Bayar per Video',
                  unitPriceIdr: 5000,
                  allowedQuantities: [1, 3, 5, 10],
                  maxQuantity: 50,
                  description: 'Satuan',
                },
              },
              midtransConfigured: false,
              isProduction: false,
              clientKey: null,
              snapScriptUrl: 'https://app.sandbox.midtrans.com/snap/snap.js',
            }),
            { status: 200 },
          );
        }
        if (url === '/api/billing/checkout') {
          return new Response(
            JSON.stringify({
              mode: 'sandbox_mock',
              order: {
                order_id: 'TCH-SBX-100',
                product_type: 'pay_per_video',
                quantity: 3,
                credits_granted: 3,
                amount_idr: 15000,
                status: 'pending',
                payment_provider: 'sandbox_mock',
                snap_token: null,
                snap_redirect_url: null,
                payment_type: null,
                paid_at: null,
                created_at: '2026-12-06T08:00:00Z',
              },
            }),
            { status: 201 },
          );
        }
        if (url === '/api/billing/sandbox-confirm') {
          return new Response(
            JSON.stringify({
              alreadyPaid: false,
              wallet: {
                planTier: 'free',
                monthlyCreditsRemaining: 0,
                monthlyExpiresAt: null,
                paygCreditsRemaining: 3,
                totalCreditsRemaining: 3,
                isProActive: false,
              },
            }),
            { status: 200 },
          );
        }
        return new Response('{}', { status: 404 });
      });

    const onPaymentSuccess = vi.fn();
    render(
      <PaymentModal
        open={true}
        onClose={vi.fn()}
        onPaymentSuccess={onPaymentSuccess}
      />,
    );

    expect(await screen.findByText(/Pilih Paket AI Premium/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Bayar Sekarang · Rp99\.000/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /BYO API Key/i })).toHaveAttribute(
      'href',
      '/settings#byok',
    );

    fireEvent.click(screen.getByText(/Bayar per 1 Video/i));
    fireEvent.click(screen.getByRole('button', { name: '3 Video' }));
    expect(screen.getByRole('button', { name: /Bayar Sekarang · Rp15\.000/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Bayar Sekarang · Rp15\.000/i }));

    const confirmBtn = await screen.findByRole('button', {
      name: /Simulasikan Pembayaran Berhasil/i,
    });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(onPaymentSuccess).toHaveBeenCalledWith(
        expect.objectContaining({
          paygCreditsRemaining: 3,
          totalCreditsRemaining: 3,
        }),
      );
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/billing/checkout',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('renders dynamic QRIS image in popup when mode is qris_manual and posts confirmation to /api/billing/qris-confirm', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/billing/status') {
          return new Response(
            JSON.stringify({
              wallet: {
                planTier: 'free',
                monthlyCreditsRemaining: 0,
                monthlyExpiresAt: null,
                paygCreditsRemaining: 0,
                totalCreditsRemaining: 0,
                isProActive: false,
              },
              orders: [],
              plans: {
                proMonthly: {
                  productType: 'pro_monthly',
                  name: 'Pro Bulanan',
                  priceIdr: 99000,
                  credits: 30,
                  durationDays: 30,
                  badge: 'Paling Hemat',
                  description: '30 video/bln',
                },
                payPerVideo: {
                  productType: 'pay_per_video',
                  name: 'Bayar per Video',
                  unitPriceIdr: 5000,
                  allowedQuantities: [1, 3, 5, 10],
                  maxQuantity: 50,
                  description: 'Satuan',
                },
              },
              midtransConfigured: false,
              qrisConfigured: true,
              qrisMerchantName: 'MERCHANT DEMO',
              isProduction: false,
              clientKey: null,
              snapScriptUrl: 'https://app.sandbox.midtrans.com/snap/snap.js',
            }),
            { status: 200 },
          );
        }
        if (url === '/api/billing/checkout') {
          return new Response(
            JSON.stringify({
              mode: 'qris_manual',
              order: {
                order_id: 'TCH-QRIS-777',
                product_type: 'pro_monthly',
                quantity: 1,
                credits_granted: 30,
                amount_idr: 99000,
                status: 'pending',
                payment_provider: 'qris_manual',
                snap_token: null,
                snap_redirect_url: null,
                payment_type: null,
                paid_at: null,
                created_at: '2026-12-06T09:10:00Z',
              },
              qris: {
                qrDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
                fallbackImageUrl: null,
                merchantName: 'MERCHANT DEMO',
                amountIdr: 99000,
              },
            }),
            { status: 201 },
          );
        }
        if (url === '/api/billing/qris-confirm') {
          return new Response(
            JSON.stringify({
              order: {
                order_id: 'TCH-QRIS-777',
                product_type: 'pro_monthly',
                quantity: 1,
                credits_granted: 30,
                amount_idr: 99000,
                status: 'awaiting_verification',
                payment_provider: 'qris_manual',
                snap_token: null,
                snap_redirect_url: null,
                payer_note: 'GoPay Ani',
                payment_type: null,
                paid_at: null,
                created_at: '2026-12-06T09:10:00Z',
              },
              notifiedAdmins: 1,
            }),
            { status: 200 },
          );
        }
        return new Response('{}', { status: 404 });
      });

    render(<PaymentModal open={true} onClose={vi.fn()} />);

    fireEvent.click(
      await screen.findByRole('button', { name: /Bayar Sekarang · Rp99\.000/i }),
    );

    const qrImg = await screen.findByAltText(/QRIS Pembayaran TCH-QRIS-777/i);
    expect(qrImg).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=');
    expect(screen.getByText('MERCHANT DEMO')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/Nama pengirim/i), {
      target: { value: 'GoPay Ani' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Saya Sudah Bayar/i }));

    expect(
      await screen.findByText(/Konfirmasi transfer untuk order TCH-QRIS-777 terkirim/i),
    ).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/billing/qris-confirm',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});

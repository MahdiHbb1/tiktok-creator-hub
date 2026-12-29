'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  apiFetch,
  formatRupiahId,
  type BillingOrderDto,
  type BillingStatusDto,
  type QrisCheckoutDto,
  type WalletSummaryDto,
} from '@/lib/ui/creator-labels';

declare global {
  interface Window {
    snap?: {
      pay: (
        snapToken: string,
        callbacks?: {
          onSuccess?: (result: unknown) => void;
          onPending?: (result: unknown) => void;
          onError?: (result: unknown) => void;
          onClose?: () => void;
        },
      ) => void;
    };
  }
}

export interface PaymentModalProps {
  open: boolean;
  onClose: () => void;
  billingStatus?: BillingStatusDto | null;
  onPaymentSuccess?: (wallet: WalletSummaryDto) => void;
  reasonMessage?: string | null;
}

const PAYG_QUANTITIES = [1, 3, 5, 10] as const;

async function ensureMidtransSnapLoaded(
  snapScriptUrl: string,
  clientKey: string,
): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  if (window.snap && typeof window.snap.pay === 'function') {
    return true;
  }

  return new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${snapScriptUrl}"]`,
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.snap)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }

    const script = document.createElement('script');
    script.src = snapScriptUrl;
    script.setAttribute('data-client-key', clientKey);
    script.async = true;
    script.onload = () => resolve(Boolean(window.snap));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function PaymentModal({
  open,
  onClose,
  billingStatus,
  onPaymentSuccess,
  reasonMessage,
}: PaymentModalProps) {
  const [selectedPlan, setSelectedPlan] = useState<
    'pro_monthly' | 'pay_per_video'
  >('pro_monthly');
  const [paygQuantity, setPaygQuantity] = useState<number>(1);
  const [statusData, setStatusData] = useState<BillingStatusDto | null>(
    billingStatus ?? null,
  );
  const [submitting, setSubmitting] = useState(false);
  const [confirmingSandbox, setConfirmingSandbox] = useState(false);
  const [pendingSandboxOrder, setPendingSandboxOrder] =
    useState<BillingOrderDto | null>(null);
  const [pendingQrisCheckout, setPendingQrisCheckout] = useState<{
    order: BillingOrderDto;
    qris: QrisCheckoutDto;
  } | null>(null);
  const [payerNote, setPayerNote] = useState('');
  const [confirmingQris, setConfirmingQris] = useState(false);
  const [fallbackSnapUrl, setFallbackSnapUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (billingStatus) {
      setStatusData(billingStatus);
    }
  }, [billingStatus]);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!billingStatus && !statusData) {
      void apiFetch<BillingStatusDto>('/api/billing/status')
        .then((res) => setStatusData(res))
        .catch(() => {
          // Non-fatal; default catalog pricing still displays cleanly.
        });
    }
  }, [open, billingStatus, statusData]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const proPrice = statusData?.plans.proMonthly.priceIdr ?? 99_000;
  const proCredits = statusData?.plans.proMonthly.credits ?? 30;
  const unitPrice = statusData?.plans.payPerVideo.unitPriceIdr ?? 5_000;
  const totalAmount =
    selectedPlan === 'pro_monthly' ? proPrice : unitPrice * paygQuantity;

  const refreshWalletAfterMidtrans = async () => {
    try {
      const latest = await apiFetch<BillingStatusDto>('/api/billing/status');
      setStatusData(latest);
      onPaymentSuccess?.(latest.wallet);
      setSuccessMsg('Pembayaran tercatat! Saldo kredit AI Anda telah diperbarui.');
    } catch {
      setSuccessMsg('Pembayaran selesai. Muat ulang halaman untuk melihat saldo terbaru.');
    }
  };

  const handleCheckout = async () => {
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setFallbackSnapUrl(null);
    setPendingSandboxOrder(null);
    setPendingQrisCheckout(null);

    try {
      const res = await apiFetch<{
        mode: 'midtrans' | 'qris_manual' | 'sandbox_mock';
        order: BillingOrderDto;
        qris?: QrisCheckoutDto;
      }>('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productType: selectedPlan,
          quantity: selectedPlan === 'pro_monthly' ? 1 : paygQuantity,
        }),
      });

      if (res.mode === 'qris_manual' && res.qris) {
        setPendingQrisCheckout({ order: res.order, qris: res.qris });
        setPayerNote('');
        return;
      }

      if (res.mode === 'sandbox_mock') {
        setPendingSandboxOrder(res.order);
        return;
      }

      if (res.order.snap_redirect_url) {
        setFallbackSnapUrl(res.order.snap_redirect_url);
      }

      if (
        res.order.snap_token &&
        statusData?.clientKey &&
        statusData.snapScriptUrl
      ) {
        const loaded = await ensureMidtransSnapLoaded(
          statusData.snapScriptUrl,
          statusData.clientKey,
        );
        if (loaded && window.snap) {
          window.snap.pay(res.order.snap_token, {
            onSuccess: () => {
              void refreshWalletAfterMidtrans();
            },
            onPending: () => {
              setSuccessMsg(
                'Menunggu pembayaran selesai. Kredit akan masuk otomatis setelah lunas.',
              );
            },
            onError: () => {
              setErrorMsg(
                'Pembayaran Midtrans gagal diproses. Silakan coba lagi.',
              );
            },
            onClose: () => {
              // User dismissed Snap popup; fallback URL remains clickable.
            },
          });
          return;
        }
      }

      if (res.order.snap_redirect_url && typeof window !== 'undefined') {
        window.open(res.order.snap_redirect_url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal membuat pesanan pembayaran.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmSandbox = async () => {
    if (!pendingSandboxOrder || confirmingSandbox) return;
    setConfirmingSandbox(true);
    setErrorMsg(null);

    try {
      const res = await apiFetch<{
        wallet: WalletSummaryDto;
        alreadyPaid: boolean;
      }>('/api/billing/sandbox-confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: pendingSandboxOrder.order_id }),
      });

      setStatusData((prev) =>
        prev ? { ...prev, wallet: res.wallet } : prev,
      );
      setPendingSandboxOrder(null);
      setSuccessMsg(
        `Pembayaran Sandbox berhasil! Total kredit aktif sekarang: ${res.wallet.totalCreditsRemaining} video.`,
      );
      onPaymentSuccess?.(res.wallet);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal mengonfirmasi pembayaran Sandbox.',
      );
    } finally {
      setConfirmingSandbox(false);
    }
  };

  const handleConfirmQrisPayment = async () => {
    if (!pendingQrisCheckout || confirmingQris) return;
    setConfirmingQris(true);
    setErrorMsg(null);

    try {
      const res = await apiFetch<{
        order: BillingOrderDto;
        notifiedAdmins: number;
      }>('/api/billing/qris-confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: pendingQrisCheckout.order.order_id,
          ...(payerNote.trim() ? { payerNote: payerNote.trim() } : {}),
        }),
      });

      setPendingQrisCheckout(null);
      setPayerNote('');
      setSuccessMsg(
        `Konfirmasi transfer untuk order ${res.order.order_id} terkirim! Admin akan segera memeriksa mutasi dan mengaktifkan ${res.order.credits_granted} kredit video Anda.`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal mengirim konfirmasi pembayaran QRIS.',
      );
    } finally {
      setConfirmingQris(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-3 backdrop-blur-xs sm:items-center"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-modal-title"
        className="surface-card max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-[24px] p-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <h2
              id="payment-modal-title"
              className="text-lg font-bold tracking-tight text-[#F8FAFC]"
            >
              Pilih Paket AI Premium
            </h2>
            <p className="text-xs leading-relaxed text-[#A1A9BC]">
              Aktifkan suara AI natural &amp; visual HD untuk render video lebih
              menarik.
            </p>
          </div>
          <button
            type="button"
            aria-label="Tutup jendela pembayaran"
            onClick={onClose}
            className="pressable inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-[#1A1E29] text-sm font-bold text-[#F8FAFC] hover:bg-[#0E1117]"
          >
            ✕
          </button>
        </div>

        {reasonMessage ? (
          <div className="rounded-xl border border-amber-400/35 bg-amber-500/12 px-3.5 py-2.5 text-xs font-medium text-amber-200">
            {reasonMessage}
          </div>
        ) : null}

        {statusData ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-white/[0.07] bg-[#0E1117] px-3.5 py-2.5 text-xs">
            <div>
              <span className="font-medium text-[#A1A9BC]">Kredit: </span>
              <span className="tabular-nums font-bold text-[#F8FAFC]">
                {statusData.wallet.totalCreditsRemaining} video
                {statusData.wallet.isProActive ? ' · Pro Aktif' : ''}
              </span>
            </div>
            <span className="rounded-full border border-white/[0.10] bg-[#1A1E29] px-2.5 py-0.5 text-[11px] font-semibold text-[#F8FAFC]">
              {statusData.midtransConfigured
                ? 'Midtrans Snap'
                : statusData.qrisConfigured
                  ? `QRIS · ${statusData.qrisMerchantName || 'Merchant'}`
                  : 'Mode Sandbox'}
            </span>
          </div>
        ) : null}

        <div className="space-y-2.5">
          <button
            type="button"
            aria-pressed={selectedPlan === 'pro_monthly'}
            onClick={() => setSelectedPlan('pro_monthly')}
            className={`pressable w-full rounded-[18px] border p-4 text-left transition ${
              selectedPlan === 'pro_monthly'
                ? 'border-[#E11D48] bg-[#E11D48]/14 ring-2 ring-[#E11D48]/20'
                : 'border-white/15 bg-[#1A1E29] hover:border-white/30'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-[#F8FAFC]">
                  Pro Bulanan
                </span>
                <span className="rounded-full bg-[#E11D48] px-2 py-0.5 text-[11px] font-bold text-white">
                  Paling Hemat
                </span>
              </div>
              <span className="tabular-nums text-sm font-bold text-[#F8FAFC]">
                {formatRupiahId(proPrice)}/bln
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#A1A9BC]">
              Dapat {proCredits} kredit video AI premium (Rp3.300/video),
              berlaku 30 hari.
            </p>
          </button>

          <div
            role="button"
            tabIndex={0}
            aria-pressed={selectedPlan === 'pay_per_video'}
            onClick={() => setSelectedPlan('pay_per_video')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setSelectedPlan('pay_per_video');
              }
            }}
            className={`pressable cursor-pointer rounded-[18px] border p-4 text-left transition ${
              selectedPlan === 'pay_per_video'
                ? 'border-[#E11D48] bg-[#E11D48]/14 ring-2 ring-[#E11D48]/20'
                : 'border-white/15 bg-[#1A1E29] hover:border-white/30'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-[#F8FAFC]">
                Bayar per 1 Video
              </span>
              <span className="tabular-nums text-sm font-bold text-[#F8FAFC]">
                {formatRupiahId(unitPrice)}/video
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#A1A9BC]">
              Beli kredit satuan tanpa langganan bulanan. Kredit tidak pernah
              hangus.
            </p>

            {selectedPlan === 'pay_per_video' ? (
              <div
                className="mt-3 flex flex-wrap gap-1.5"
                onClick={(e) => e.stopPropagation()}
              >
                {PAYG_QUANTITIES.map((qty) => {
                  const active = paygQuantity === qty;
                  return (
                    <button
                      key={qty}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPaygQuantity(qty)}
                      className={`pressable min-h-[40px] rounded-xl border px-3 py-1.5 text-xs font-bold ${
                        active
                          ? 'border-[#F8FAFC] bg-[#F8FAFC] text-[#0B0D12]'
                          : 'border-white/15 bg-[#1A1E29] text-[#F8FAFC] hover:bg-[#0E1117]'
                      }`}
                    >
                      {qty} Video
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>

        <div className="rounded-[14px] border border-sky-400/30 bg-sky-500/12 px-3.5 py-2.5 text-xs leading-relaxed text-sky-100">
          Punya API Key sendiri (Gemini / ElevenLabs / Fal.ai)?{' '}
          <Link
            href="/settings#byok"
            onClick={onClose}
            className="font-bold underline underline-offset-2"
          >
            Pasang gratis di Pengaturan → BYO API Key
          </Link>
          .
        </div>

        {errorMsg ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-400/30 bg-rose-500/15 px-3.5 py-2.5 text-xs font-medium text-rose-200"
          >
            {errorMsg}
          </div>
        ) : null}

        {successMsg ? (
          <div
            role="status"
            className="rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-3.5 py-2.5 text-xs font-semibold text-emerald-200"
          >
            {successMsg}
          </div>
        ) : null}

        {pendingQrisCheckout ? (
          <div className="space-y-3 rounded-[18px] border border-sky-400/30 bg-[#1A1E29] p-4 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-sky-200">
                  Scan QRIS Langsung
                </p>
                <p className="text-sm font-bold text-[#F8FAFC]">
                  {pendingQrisCheckout.qris.merchantName}
                </p>
              </div>
              <span className="tabular-nums rounded-full bg-rose-500/15 px-3 py-1 text-sm font-bold text-[#E11D48]">
                {formatRupiahId(pendingQrisCheckout.qris.amountIdr)}
              </span>
            </div>

            {pendingQrisCheckout.qris.qrDataUrl ||
            pendingQrisCheckout.qris.fallbackImageUrl ? (
              <div className="flex justify-center rounded-2xl border border-black/[0.08] bg-white p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={
                    pendingQrisCheckout.qris.qrDataUrl ||
                    pendingQrisCheckout.qris.fallbackImageUrl ||
                    ''
                  }
                  alt={`QRIS Pembayaran ${pendingQrisCheckout.order.order_id}`}
                  className="h-56 w-56 object-contain"
                />
              </div>
            ) : null}

            <div className="space-y-1 text-xs text-[#A1A9BC]">
              <p>
                Order ID:{' '}
                <code className="font-mono font-semibold text-[#F8FAFC]">
                  {pendingQrisCheckout.order.order_id}
                </code>
              </p>
              <p>
                Scan dari GoPay, BCA, Mandiri, BNI, BRI, DANA, OVO, atau aplikasi
                bank mana saja.
              </p>
            </div>

            <input
              type="text"
              maxLength={160}
              value={payerNote}
              onChange={(e) => setPayerNote(e.target.value)}
              placeholder="Nama pengirim / rekening (opsional, mempermudah cek)"
              className="studio-input text-xs"
            />

            <button
              type="button"
              disabled={confirmingQris}
              onClick={() => void handleConfirmQrisPayment()}
              className="pressable min-h-[46px] w-full rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60"
            >
              {confirmingQris ? 'Mengirim Konfirmasi...' : 'Saya Sudah Bayar'}
            </button>
          </div>
        ) : null}

        {pendingSandboxOrder ? (
          <div className="space-y-2.5 rounded-[16px] border border-amber-400/35 bg-amber-500/12 p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-amber-200">
                Mode Sandbox Midtrans
              </span>
              <span className="font-mono text-[11px] text-amber-200">
                {pendingSandboxOrder.order_id}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-amber-200">
              Kunci Midtrans belum dipasang di server, sehingga pesanan{' '}
              <strong>{formatRupiahId(pendingSandboxOrder.amount_idr)}</strong>{' '}
              dapat disimulasikan langsung di Sandbox.
            </p>
            <button
              type="button"
              disabled={confirmingSandbox}
              onClick={() => void handleConfirmSandbox()}
              className="pressable min-h-[44px] w-full rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60"
            >
              {confirmingSandbox
                ? 'Memproses Sandbox...'
                : 'Simulasikan Pembayaran Berhasil (Sandbox)'}
            </button>
          </div>
        ) : null}

        {fallbackSnapUrl ? (
          <a
            href={fallbackSnapUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="pressable inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-white/15 bg-[#1A1E29] px-4 py-2 text-xs font-bold text-[#F8FAFC] hover:bg-[#0E1117]"
          >
            Buka Halaman Pembayaran Midtrans
          </a>
        ) : null}

        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleCheckout()}
          className="pressable cta-primary min-h-[50px] w-full rounded-[16px] px-4 py-3 text-sm font-bold text-white disabled:opacity-60"
        >
          {submitting
            ? 'Menyiapkan Pembayaran...'
            : `Bayar Sekarang · ${formatRupiahId(totalAmount)}`}
        </button>
      </div>
    </div>
  );
}

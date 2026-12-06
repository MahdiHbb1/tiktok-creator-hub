import { NextResponse } from 'next/server';
import { ForbiddenError, type AuthContext } from '@/lib/auth/session';
import type { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import type { AppEnv } from '@/lib/env';
import {
  CreatorValidationError,
  handleCreatorApiError,
  NotFoundError,
} from '@/lib/creator/dna-service';
import { escapeTelegramHtml } from '@/lib/publish/schedule-service';
import {
  buildMidtransOrderId,
  createMidtransSnapTransaction,
  getMidtransEndpoints,
  mapMidtransTransactionStatus,
  verifyMidtransSignature,
} from './midtrans';
import {
  calculateOrderTotals,
  formatRupiah,
  PAY_PER_VIDEO_PLAN,
  PRO_MONTHLY_PLAN,
  type BillingProductType,
} from './pricing';
import {
  buildDynamicQrisPayload,
  extractQrisMerchantName,
  normalizeQrisPayload,
  renderQrisDataUrl,
  validateStaticQrisPayload,
} from './qris';

export type WalletPlanTier = 'free' | 'pro_monthly';
export type CreditBucket = 'monthly' | 'payg';

export interface WalletSummary {
  planTier: WalletPlanTier;
  monthlyCreditsRemaining: number;
  monthlyExpiresAt: string | null;
  paygCreditsRemaining: number;
  totalCreditsRemaining: number;
  isProActive: boolean;
}

export interface SafeBillingOrder {
  order_id: string;
  product_type: BillingProductType;
  quantity: number;
  credits_granted: number;
  amount_idr: number;
  status:
    | 'pending'
    | 'awaiting_verification'
    | 'paid'
    | 'failed'
    | 'expired'
    | 'cancelled';
  payment_provider: 'midtrans' | 'qris_manual' | 'sandbox_mock';
  snap_token: string | null;
  snap_redirect_url: string | null;
  payer_note: string | null;
  payment_type: string | null;
  paid_at: string | null;
  created_at: string;
}

export interface QrisCheckoutPayload {
  qrDataUrl: string | null;
  fallbackImageUrl: string | null;
  merchantName: string;
  amountIdr: number;
}

export interface PendingAdminQrisOrder extends SafeBillingOrder {
  creator_id: string;
  creator_display_name: string;
}

export class BillingConfigError extends Error {
  readonly statusCode = 503;

  constructor(message: string) {
    super(message);
    this.name = 'BillingConfigError';
  }
}

export function handleBillingApiError(err: unknown): NextResponse {
  if (err instanceof BillingConfigError) {
    return NextResponse.json(
      { error: err.message },
      { status: err.statusCode, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return handleCreatorApiError(err);
}

interface RawWalletRow {
  creator_id: string;
  plan_tier: WalletPlanTier;
  monthly_credits_remaining: number;
  monthly_expires_at: string | null;
  payg_credits_remaining: number;
}

const ORDER_SAFE_SELECT_COLUMNS =
  'order_id, product_type, quantity, credits_granted, amount_idr, status, payment_provider, snap_token, snap_redirect_url, payer_note, payment_type, paid_at, created_at';

export function emptyFreeWallet(): WalletSummary {
  return {
    planTier: 'free',
    monthlyCreditsRemaining: 0,
    monthlyExpiresAt: null,
    paygCreditsRemaining: 0,
    totalCreditsRemaining: 0,
    isProActive: false,
  };
}

export function toWalletSummary(
  row: RawWalletRow | null | undefined,
  now = new Date(),
): WalletSummary {
  if (!row) {
    return emptyFreeWallet();
  }
  const expiresMs = row.monthly_expires_at
    ? new Date(row.monthly_expires_at).getTime()
    : 0;
  const hasValidMonthlyWindow =
    Boolean(row.monthly_expires_at) &&
    Number.isFinite(expiresMs) &&
    expiresMs > now.getTime();
  const monthly = hasValidMonthlyWindow
    ? Math.max(0, Number(row.monthly_credits_remaining) || 0)
    : 0;
  const payg = Math.max(0, Number(row.payg_credits_remaining) || 0);
  const isProActive = row.plan_tier === 'pro_monthly' && hasValidMonthlyWindow;

  return {
    planTier: isProActive ? 'pro_monthly' : 'free',
    monthlyCreditsRemaining: monthly,
    monthlyExpiresAt: hasValidMonthlyWindow ? row.monthly_expires_at : null,
    paygCreditsRemaining: payg,
    totalCreditsRemaining: monthly + payg,
    isProActive,
  };
}

export async function getCreatorWalletSummary(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  now = new Date(),
): Promise<WalletSummary> {
  try {
    const { data, error } = await admin
      .from('creator_wallets')
      .select(
        'creator_id, plan_tier, monthly_credits_remaining, monthly_expires_at, payg_credits_remaining',
      )
      .eq('creator_id', creatorId)
      .maybeSingle();
    if (error) {
      return emptyFreeWallet();
    }
    return toWalletSummary(data as RawWalletRow | null, now);
  } catch {
    return emptyFreeWallet();
  }
}

export async function listCreatorBillingOrders(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  limit = 10,
): Promise<SafeBillingOrder[]> {
  try {
    const { data, error } = await admin
      .from('billing_orders')
      .select(ORDER_SAFE_SELECT_COLUMNS)
      .eq('creator_id', creatorId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error || !Array.isArray(data)) {
      return [];
    }
    return data as SafeBillingOrder[];
  } catch {
    return [];
  }
}

export function getBillingCatalogMetadata(
  env: Pick<
    AppEnv,
    | 'MIDTRANS_SERVER_KEY'
    | 'MIDTRANS_CLIENT_KEY'
    | 'MIDTRANS_IS_PRODUCTION'
    | 'QRIS_STATIC_PAYLOAD'
    | 'QRIS_MERCHANT_NAME'
    | 'QRIS_IMAGE_URL'
  >,
) {
  const isProduction = Boolean(env.MIDTRANS_IS_PRODUCTION);
  const endpoints = getMidtransEndpoints(isProduction);
  const staticPayload = env.QRIS_STATIC_PAYLOAD
    ? normalizeQrisPayload(env.QRIS_STATIC_PAYLOAD)
    : '';
  const imageUrl = env.QRIS_IMAGE_URL?.trim() || '';
  const qrisMerchantName =
    env.QRIS_MERCHANT_NAME?.trim() ||
    (staticPayload ? extractQrisMerchantName(staticPayload) : null) ||
    'QRIS Merchant';

  return {
    plans: {
      proMonthly: PRO_MONTHLY_PLAN,
      payPerVideo: PAY_PER_VIDEO_PLAN,
    },
    midtransConfigured: Boolean(env.MIDTRANS_SERVER_KEY?.trim()),
    qrisConfigured: Boolean(staticPayload || imageUrl),
    qrisMerchantName,
    isProduction,
    clientKey: env.MIDTRANS_CLIENT_KEY?.trim() || null,
    snapScriptUrl: endpoints.snapScriptUrl,
  };
}

export async function createCheckoutOrder(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  ctx: AuthContext,
  env: Pick<
    AppEnv,
    | 'MIDTRANS_SERVER_KEY'
    | 'MIDTRANS_IS_PRODUCTION'
    | 'NEXT_PUBLIC_APP_URL'
    | 'QRIS_STATIC_PAYLOAD'
    | 'QRIS_MERCHANT_NAME'
    | 'QRIS_IMAGE_URL'
  >,
  input: { productType: BillingProductType; quantity?: number },
  deps?: {
    fetchFn?: typeof fetch;
    customerName?: string;
    customerEmail?: string;
  },
): Promise<{
  mode: 'midtrans' | 'qris_manual' | 'sandbox_mock';
  order: SafeBillingOrder;
  qris?: QrisCheckoutPayload;
}> {
  if (ctx.isAdminAssist) {
    throw new ForbiddenError(
      'Pembelian paket atau kredit hanya dapat dilakukan oleh pemilik akun.',
    );
  }

  let totals;
  try {
    totals = calculateOrderTotals(input.productType, input.quantity ?? 1);
  } catch (err) {
    throw new CreatorValidationError(
      err instanceof Error ? err.message : 'Parameter pesanan tidak valid.',
    );
  }

  const isProduction = Boolean(env.MIDTRANS_IS_PRODUCTION);
  const serverKey = env.MIDTRANS_SERVER_KEY?.trim() ?? '';
  const staticQris = env.QRIS_STATIC_PAYLOAD
    ? normalizeQrisPayload(env.QRIS_STATIC_PAYLOAD)
    : '';
  const qrisImageUrl = env.QRIS_IMAGE_URL?.trim() ?? '';

  if (!serverKey && !staticQris && !qrisImageUrl && isProduction) {
    throw new BillingConfigError(
      'Pembayaran Midtrans produksi atau QRIS belum dikonfigurasi pada server.',
    );
  }

  let customerName = deps?.customerName?.trim() ?? '';
  if (!customerName) {
    try {
      const { data: creatorRow } = await admin
        .from('creators')
        .select('display_name')
        .eq('id', ctx.effectiveCreatorId)
        .maybeSingle();
      customerName =
        (creatorRow as { display_name?: string } | null)?.display_name?.trim() ||
        'Kreator Studio';
    } catch {
      customerName = 'Kreator Studio';
    }
  }

  const orderId = buildMidtransOrderId(ctx.effectiveCreatorId);
  const baseAppUrl = env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, '');
  const finishRedirectUrl = `${baseAppUrl}/settings?billing=finish&order_id=${encodeURIComponent(orderId)}`;

  let paymentProvider: 'midtrans' | 'qris_manual' | 'sandbox_mock' =
    'sandbox_mock';
  let snapToken: string | null = null;
  let snapRedirectUrl: string | null = null;
  let qrisPayloadResult: QrisCheckoutPayload | undefined;

  if (serverKey) {
    paymentProvider = 'midtrans';
    const unitPriceIdr =
      totals.productType === 'pro_monthly'
        ? PRO_MONTHLY_PLAN.priceIdr
        : PAY_PER_VIDEO_PLAN.unitPriceIdr;
    const snap = await createMidtransSnapTransaction(
      {
        orderId,
        amountIdr: totals.amountIdr,
        itemId: totals.productType,
        itemName: totals.itemName,
        quantity: totals.quantity,
        unitPriceIdr,
        customerName,
        customerEmail: deps?.customerEmail,
        finishRedirectUrl,
      },
      {
        serverKey,
        isProduction,
      },
      { fetchFn: deps?.fetchFn },
    );
    snapToken = snap.token;
    snapRedirectUrl = snap.redirectUrl;
  } else if (staticQris || qrisImageUrl) {
    paymentProvider = 'qris_manual';
    let qrDataUrl: string | null = null;
    if (staticQris) {
      if (!validateStaticQrisPayload(staticQris)) {
        if (!qrisImageUrl) {
          throw new BillingConfigError(
            'Format QRIS_STATIC_PAYLOAD tidak valid.',
          );
        }
      } else {
        const dynamicPayload = buildDynamicQrisPayload(
          staticQris,
          totals.amountIdr,
        );
        qrDataUrl = await renderQrisDataUrl(dynamicPayload);
      }
    }

    const merchantName =
      env.QRIS_MERCHANT_NAME?.trim() ||
      (staticQris ? extractQrisMerchantName(staticQris) : null) ||
      'QRIS Merchant';

    qrisPayloadResult = {
      qrDataUrl,
      fallbackImageUrl: qrisImageUrl || null,
      merchantName,
      amountIdr: totals.amountIdr,
    };
  }

  const { data: inserted, error: insertError } = await admin
    .from('billing_orders')
    .insert({
      order_id: orderId,
      creator_id: ctx.effectiveCreatorId,
      product_type: totals.productType,
      quantity: totals.quantity,
      credits_granted: totals.creditsGranted,
      amount_idr: totals.amountIdr,
      status: 'pending',
      payment_provider: paymentProvider,
      snap_token: snapToken,
      snap_redirect_url: snapRedirectUrl,
    })
    .select(ORDER_SAFE_SELECT_COLUMNS)
    .single();

  if (insertError || !inserted) {
    const errObj = insertError as { code?: unknown; message?: unknown } | null;
    const code = typeof errObj?.code === 'string' ? errObj.code : '';
    const msg =
      errObj && typeof errObj.message === 'string'
        ? errObj.message
        : String(insertError ?? '');
    console.error('[billing-order-error]', code || 'UNKNOWN', msg.slice(0, 240));

    if (code === '23514' || /check constraint/i.test(msg)) {
      throw new BillingConfigError(
        'Skema billing_orders di Supabase perlu diperbarui agar mendukung qris_manual. Jalankan ulang migrasi 0002_billing_and_byok.sql di Supabase SQL Editor.',
      );
    }
    if (
      code === '42P01' ||
      code === 'PGRST205' ||
      code === '42703' ||
      /billing_orders|schema cache|does not exist/i.test(msg)
    ) {
      throw new BillingConfigError(
        'Tabel pembayaran belum aktif di Supabase. Jalankan migrasi supabase/migrations/0002_billing_and_byok.sql di Supabase SQL Editor lalu coba lagi.',
      );
    }
    throw insertError ?? new Error('Gagal menyimpan pesanan pembayaran.');
  }

  return {
    mode: paymentProvider,
    order: inserted as SafeBillingOrder,
    ...(qrisPayloadResult ? { qris: qrisPayloadResult } : {}),
  };
}

interface FulfillRpcRow {
  fulfilled: boolean;
  already_paid: boolean;
  creator_id: string;
  plan_tier: WalletPlanTier;
  monthly_remaining: number;
  monthly_expires_at: string | null;
  payg_remaining: number;
}

async function callFulfillOrderRpc(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  params: {
    orderId: string;
    transactionId?: string | null;
    paymentType?: string | null;
    rawNotification?: Record<string, unknown> | null;
  },
): Promise<{ fulfilled: boolean; alreadyPaid: boolean; wallet: WalletSummary }> {
  const { data, error } = await admin.rpc('fulfill_billing_order', {
    p_order_id: params.orderId,
    p_transaction_id: params.transactionId ?? null,
    p_payment_type: params.paymentType ?? null,
    p_raw: params.rawNotification ?? null,
    p_now: new Date().toISOString(),
  });

  if (error) {
    throw error;
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | FulfillRpcRow
    | undefined;
  if (!row) {
    throw new Error('RPC fulfill_billing_order tidak mengembalikan data.');
  }

  const wallet = toWalletSummary({
    creator_id: row.creator_id,
    plan_tier: row.plan_tier,
    monthly_credits_remaining: row.monthly_remaining,
    monthly_expires_at: row.monthly_expires_at,
    payg_credits_remaining: row.payg_remaining,
  });

  return {
    fulfilled: Boolean(row.fulfilled),
    alreadyPaid: Boolean(row.already_paid),
    wallet,
  };
}

async function sendTelegramBestEffort(
  botToken: string | undefined,
  chatId: number | string,
  text: string,
  replyMarkup?: {
    inline_keyboard: Array<Array<{ text: string; callback_data: string }>>;
  },
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  const cleanToken = botToken?.trim();
  if (!cleanToken) {
    return false;
  }
  try {
    const res = await fetchFn(
      `https://api.telegram.org/bot${cleanToken}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          parse_mode: 'HTML',
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        }),
        signal: AbortSignal.timeout(8_000),
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function submitQrisPaymentConfirmation(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  ctx: AuthContext,
  env: Pick<AppEnv, 'TELEGRAM_BOT_TOKEN' | 'ADMIN_TELEGRAM_CHAT_ID'>,
  input: { orderId: string; payerNote?: string },
  deps?: { fetchFn?: typeof fetch },
): Promise<{ order: SafeBillingOrder; notifiedAdmins: number }> {
  if (ctx.isAdminAssist) {
    throw new ForbiddenError(
      'Konfirmasi transfer QRIS hanya dapat dikirim oleh pemilik akun.',
    );
  }

  const cleanOrderId = input.orderId.trim();
  if (!cleanOrderId) {
    throw new CreatorValidationError('orderId wajib diisi.');
  }

  const { data: existing, error: fetchErr } = await admin
    .from('billing_orders')
    .select(ORDER_SAFE_SELECT_COLUMNS)
    .eq('order_id', cleanOrderId)
    .eq('creator_id', ctx.effectiveCreatorId)
    .maybeSingle();

  if (fetchErr) {
    throw fetchErr;
  }
  if (!existing) {
    throw new NotFoundError('Pesanan pembayaran tidak ditemukan.');
  }

  const order = existing as SafeBillingOrder;
  if (order.payment_provider !== 'qris_manual') {
    throw new ForbiddenError(
      'Konfirmasi manual hanya berlaku untuk pesanan QRIS.',
    );
  }
  if (order.status === 'paid' || order.status === 'awaiting_verification') {
    return { order, notifiedAdmins: 0 };
  }
  if (order.status !== 'pending') {
    throw new CreatorValidationError(
      `Pesanan berstatus "${order.status}" tidak dapat dikonfirmasi.`,
    );
  }

  const cleanNote = input.payerNote?.trim().slice(0, 200) || null;
  const { data: updated, error: updErr } = await admin
    .from('billing_orders')
    .update({
      status: 'awaiting_verification',
      payer_note: cleanNote,
    })
    .eq('order_id', cleanOrderId)
    .eq('creator_id', ctx.effectiveCreatorId)
    .eq('status', 'pending')
    .select(ORDER_SAFE_SELECT_COLUMNS)
    .maybeSingle();

  if (updErr) {
    throw updErr;
  }

  const confirmedOrder = (updated ?? {
    ...order,
    status: 'awaiting_verification',
    payer_note: cleanNote,
  }) as SafeBillingOrder;

  let notifiedAdmins = 0;
  if (env.TELEGRAM_BOT_TOKEN?.trim()) {
    const adminChatIds = new Set<number | string>();
    const envAdminChat = env.ADMIN_TELEGRAM_CHAT_ID?.trim();
    if (envAdminChat && /^-?\d+$/.test(envAdminChat)) {
      adminChatIds.add(envAdminChat);
    }

    let buyerName = 'Kreator';
    try {
      const [adminsRes, buyerRes] = await Promise.all([
        admin
          .from('creators')
          .select('telegram_user_id')
          .eq('role', 'admin')
          .not('telegram_user_id', 'is', null),
        admin
          .from('creators')
          .select('display_name')
          .eq('id', ctx.effectiveCreatorId)
          .maybeSingle(),
      ]);

      for (const row of (adminsRes.data ?? []) as Array<{
        telegram_user_id?: number | null;
      }>) {
        if (typeof row.telegram_user_id === 'number') {
          adminChatIds.add(row.telegram_user_id);
        }
      }
      const rawBuyer = (buyerRes.data as { display_name?: string } | null)
        ?.display_name;
      if (rawBuyer?.trim()) {
        buyerName = rawBuyer.trim();
      }
    } catch {
      // Keep fallback adminChatIds from env if DB query fails.
    }

    const planLabel =
      confirmedOrder.product_type === 'pro_monthly'
        ? `Pro Bulanan (${confirmedOrder.credits_granted} Kredit)`
        : `Bayar per Video (${confirmedOrder.credits_granted} Kredit)`;

    const lines = [
      '<b>Pembayaran QRIS Menunggu Verifikasi</b>',
      `Kreator: ${escapeTelegramHtml(buyerName)}`,
      `Paket: ${escapeTelegramHtml(planLabel)}`,
      `Nominal: <b>${escapeTelegramHtml(formatRupiah(confirmedOrder.amount_idr))}</b>`,
      `Order ID: <code>${escapeTelegramHtml(confirmedOrder.order_id)}</code>`,
      ...(cleanNote
        ? [`Catatan Pengirim: ${escapeTelegramHtml(cleanNote)}`]
        : []),
      '',
      'Cek mutasi GoPay Merchant Anda, lalu klik tombol di bawah:',
    ];

    const keyboard = {
      inline_keyboard: [
        [
          {
            text: 'Setujui Kredit',
            callback_data: `billing:approve:${confirmedOrder.order_id}`,
          },
          {
            text: 'Tolak',
            callback_data: `billing:reject:${confirmedOrder.order_id}`,
          },
        ],
      ],
    };

    for (const chatId of adminChatIds) {
      const sent = await sendTelegramBestEffort(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        lines.join('\n'),
        keyboard,
        deps?.fetchFn,
      );
      if (sent) notifiedAdmins += 1;
    }
  }

  return { order: confirmedOrder, notifiedAdmins };
}

export async function listPendingQrisOrdersForAdmin(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  limit = 20,
): Promise<PendingAdminQrisOrder[]> {
  try {
    const { data, error } = await admin
      .from('billing_orders')
      .select(`creator_id, ${ORDER_SAFE_SELECT_COLUMNS}`)
      .eq('payment_provider', 'qris_manual')
      .in('status', ['awaiting_verification', 'pending'])
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error || !Array.isArray(data) || data.length === 0) {
      return [];
    }

    const rows = data as Array<SafeBillingOrder & { creator_id: string }>;
    const creatorIds = Array.from(new Set(rows.map((r) => r.creator_id)));
    const nameMap = new Map<string, string>();
    if (creatorIds.length > 0) {
      const { data: creatorsData } = await admin
        .from('creators')
        .select('id, display_name')
        .in('id', creatorIds);
      for (const c of (creatorsData ?? []) as Array<{
        id: string;
        display_name?: string;
      }>) {
        nameMap.set(c.id, c.display_name?.trim() || 'Kreator');
      }
    }

    return rows.map((row) => ({
      ...row,
      creator_display_name: nameMap.get(row.creator_id) ?? 'Kreator',
    }));
  } catch {
    return [];
  }
}

export async function reviewQrisOrderByAdmin(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  adminCreatorId: string,
  env: Pick<AppEnv, 'TELEGRAM_BOT_TOKEN'>,
  input: { orderId: string; decision: 'approve' | 'reject' },
  deps?: { fetchFn?: typeof fetch },
): Promise<{
  orderId: string;
  status: 'paid' | 'cancelled';
  creditsGranted: number;
  alreadyPaid: boolean;
  wallet?: WalletSummary;
}> {
  const { data: adminRow, error: adminErr } = await admin
    .from('creators')
    .select('id, role')
    .eq('id', adminCreatorId)
    .maybeSingle();

  if (adminErr) {
    throw adminErr;
  }
  if (!adminRow || (adminRow as { role?: string }).role !== 'admin') {
    throw new ForbiddenError('Hanya admin yang dapat menyetujui pembayaran QRIS.');
  }

  const cleanOrderId = input.orderId.trim();
  if (!cleanOrderId) {
    throw new CreatorValidationError('orderId wajib diisi.');
  }

  const { data: orderRow, error: orderErr } = await admin
    .from('billing_orders')
    .select('order_id, creator_id, credits_granted, amount_idr, payment_provider, status')
    .eq('order_id', cleanOrderId)
    .maybeSingle();

  if (orderErr) {
    throw orderErr;
  }
  if (!orderRow) {
    throw new NotFoundError('Pesanan QRIS tidak ditemukan.');
  }

  const order = orderRow as {
    order_id: string;
    creator_id: string;
    credits_granted: number;
    amount_idr: number;
    payment_provider: string;
    status: string;
  };
  if (order.payment_provider !== 'qris_manual') {
    throw new CreatorValidationError(
      'Review manual hanya berlaku untuk pesanan QRIS.',
    );
  }

  let buyerTelegramId: number | null = null;
  try {
    const { data: buyerRow } = await admin
      .from('creators')
      .select('telegram_user_id')
      .eq('id', order.creator_id)
      .maybeSingle();
    const rawTg = (buyerRow as { telegram_user_id?: unknown } | null)
      ?.telegram_user_id;
    if (typeof rawTg === 'number') {
      buyerTelegramId = rawTg;
    }
  } catch {
    buyerTelegramId = null;
  }

  if (input.decision === 'approve') {
    const res = await callFulfillOrderRpc(admin, {
      orderId: cleanOrderId,
      transactionId: `QRIS-${cleanOrderId}`,
      paymentType: 'qris_manual',
      rawNotification: { approvedBy: adminCreatorId },
    });

    if (buyerTelegramId && !res.alreadyPaid && env.TELEGRAM_BOT_TOKEN?.trim()) {
      await sendTelegramBestEffort(
        env.TELEGRAM_BOT_TOKEN,
        buyerTelegramId,
        `<b>Pembayaran QRIS Disetujui</b>\nOrder <code>${escapeTelegramHtml(cleanOrderId)}</code> selesai diverifikasi. <b>+${order.credits_granted} kredit video AI</b> sudah masuk ke akun Anda (Total saldo: ${res.wallet.totalCreditsRemaining} kredit).`,
        undefined,
        deps?.fetchFn,
      );
    }

    return {
      orderId: cleanOrderId,
      status: 'paid',
      creditsGranted: order.credits_granted,
      alreadyPaid: res.alreadyPaid,
      wallet: res.wallet,
    };
  }

  if (order.status === 'paid') {
    throw new CreatorValidationError(
      'Pesanan yang sudah dibayar dan disetujui tidak dapat ditolak.',
    );
  }

  if (order.status === 'pending' || order.status === 'awaiting_verification') {
    const { error: updErr } = await admin
      .from('billing_orders')
      .update({ status: 'cancelled' })
      .eq('order_id', cleanOrderId)
      .in('status', ['pending', 'awaiting_verification']);
    if (updErr) {
      throw updErr;
    }

    if (buyerTelegramId && env.TELEGRAM_BOT_TOKEN?.trim()) {
      await sendTelegramBestEffort(
        env.TELEGRAM_BOT_TOKEN,
        buyerTelegramId,
        `<b>Konfirmasi QRIS Ditolak</b>\nOrder <code>${escapeTelegramHtml(cleanOrderId)}</code> (${escapeTelegramHtml(formatRupiah(order.amount_idr))}) tidak ditemukan pada mutasi. Silakan buat ulang pesanan jika sudah melakukan transfer.`,
        undefined,
        deps?.fetchFn,
      );
    }
  }

  return {
    orderId: cleanOrderId,
    status: 'cancelled',
    creditsGranted: 0,
    alreadyPaid: false,
  };
}

export async function confirmSandboxMockOrder(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  ctx: AuthContext,
  env: Pick<AppEnv, 'MIDTRANS_IS_PRODUCTION'>,
  orderId: string,
): Promise<{ wallet: WalletSummary; alreadyPaid: boolean }> {
  if (ctx.isAdminAssist) {
    throw new ForbiddenError(
      'Konfirmasi pembayaran hanya dapat dilakukan oleh pemilik akun.',
    );
  }
  if (Boolean(env.MIDTRANS_IS_PRODUCTION)) {
    throw new ForbiddenError(
      'Simulasi Sandbox tidak diizinkan saat mode Midtrans Production aktif.',
    );
  }

  const cleanOrderId = orderId.trim();
  if (!cleanOrderId) {
    throw new CreatorValidationError('orderId wajib diisi.');
  }

  const { data: orderRow, error: orderErr } = await admin
    .from('billing_orders')
    .select('order_id, creator_id, payment_provider, status')
    .eq('order_id', cleanOrderId)
    .eq('creator_id', ctx.effectiveCreatorId)
    .maybeSingle();

  if (orderErr) {
    throw orderErr;
  }
  if (!orderRow) {
    throw new NotFoundError('Pesanan pembayaran tidak ditemukan.');
  }

  const typedOrder = orderRow as {
    order_id: string;
    creator_id: string;
    payment_provider: string;
    status: string;
  };
  if (typedOrder.payment_provider !== 'sandbox_mock') {
    throw new ForbiddenError(
      'Pesanan ini tidak dapat dikonfirmasi lewat Sandbox.',
    );
  }
  if (typedOrder.status !== 'pending' && typedOrder.status !== 'paid') {
    throw new CreatorValidationError(
      `Pesanan berstatus "${typedOrder.status}" tidak dapat dikonfirmasi.`,
    );
  }

  const res = await callFulfillOrderRpc(admin, {
    orderId: cleanOrderId,
    transactionId: `SANDBOX-${cleanOrderId}`,
    paymentType: 'sandbox_mock',
    rawNotification: { source: 'sandbox_confirm' },
  });

  return { wallet: res.wallet, alreadyPaid: res.alreadyPaid };
}

export interface MidtransWebhookPayload {
  order_id: string;
  status_code: string;
  gross_amount: string;
  signature_key: string;
  transaction_status: string;
  fraud_status?: string;
  transaction_id?: string;
  payment_type?: string;
}

export async function processMidtransWebhook(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  env: Pick<AppEnv, 'MIDTRANS_SERVER_KEY'>,
  payload: MidtransWebhookPayload,
): Promise<{
  ok: true;
  orderId: string;
  status: string;
  fulfilled: boolean;
}> {
  const serverKey = env.MIDTRANS_SERVER_KEY?.trim() ?? '';
  if (!serverKey) {
    throw new BillingConfigError(
      'MIDTRANS_SERVER_KEY belum dikonfigurasi untuk memverifikasi webhook.',
    );
  }

  const validSig = verifyMidtransSignature(
    {
      orderId: payload.order_id,
      statusCode: payload.status_code,
      grossAmount: payload.gross_amount,
      signatureKey: payload.signature_key,
    },
    serverKey,
  );
  if (!validSig) {
    throw new ForbiddenError('Signature webhook Midtrans tidak valid.');
  }

  const { data: orderRow, error: orderErr } = await admin
    .from('billing_orders')
    .select('order_id, amount_idr, status')
    .eq('order_id', payload.order_id)
    .maybeSingle();

  if (orderErr) {
    throw orderErr;
  }
  if (!orderRow) {
    throw new NotFoundError('Order Midtrans tidak ditemukan.');
  }

  const order = orderRow as {
    order_id: string;
    amount_idr: number;
    status: string;
  };
  const parsedGross = Number(payload.gross_amount);
  if (
    !Number.isFinite(parsedGross) ||
    Math.round(parsedGross) !== order.amount_idr
  ) {
    throw new CreatorValidationError(
      'Nominal gross_amount webhook Midtrans tidak cocok dengan pesanan.',
    );
  }

  const mappedStatus = mapMidtransTransactionStatus(
    payload.transaction_status,
    payload.fraud_status,
  );

  if (mappedStatus === 'paid') {
    const res = await callFulfillOrderRpc(admin, {
      orderId: order.order_id,
      transactionId: payload.transaction_id ?? null,
      paymentType: payload.payment_type ?? null,
      rawNotification: payload as unknown as Record<string, unknown>,
    });
    return {
      ok: true,
      orderId: order.order_id,
      status: 'paid',
      fulfilled: res.fulfilled,
    };
  }

  if (order.status === 'pending' && mappedStatus !== 'pending') {
    const { error: updErr } = await admin
      .from('billing_orders')
      .update({
        status: mappedStatus,
        midtrans_transaction_id: payload.transaction_id ?? null,
        payment_type: payload.payment_type ?? null,
        raw_notification: payload as unknown as Record<string, unknown>,
      })
      .eq('order_id', order.order_id)
      .eq('status', 'pending');
    if (updErr) {
      throw updErr;
    }
  }

  return {
    ok: true,
    orderId: order.order_id,
    status: order.status === 'paid' ? 'paid' : mappedStatus,
    fulfilled: false,
  };
}

export async function tryConsumePremiumCredit(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  refId: string,
): Promise<{
  consumed: boolean;
  bucket: CreditBucket | null;
  monthlyRemaining: number;
  paygRemaining: number;
}> {
  try {
    const { data, error } = await admin.rpc('consume_video_credit', {
      p_creator_id: creatorId,
      p_ref_id: refId,
      p_now: new Date().toISOString(),
    });
    if (error) {
      return {
        consumed: false,
        bucket: null,
        monthlyRemaining: 0,
        paygRemaining: 0,
      };
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | {
          consumed?: boolean;
          bucket?: CreditBucket | null;
          monthly_remaining?: number;
          payg_remaining?: number;
        }
      | undefined;
    return {
      consumed: Boolean(row?.consumed),
      bucket: row?.bucket ?? null,
      monthlyRemaining: Number(row?.monthly_remaining ?? 0),
      paygRemaining: Number(row?.payg_remaining ?? 0),
    };
  } catch {
    return {
      consumed: false,
      bucket: null,
      monthlyRemaining: 0,
      paygRemaining: 0,
    };
  }
}

export async function tryRefundPremiumCredit(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  bucket: CreditBucket,
  refId: string,
): Promise<boolean> {
  try {
    const { data, error } = await admin.rpc('refund_video_credit', {
      p_creator_id: creatorId,
      p_bucket: bucket,
      p_ref_id: refId,
    });
    if (error) {
      return false;
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | { refunded?: boolean }
      | undefined;
    return Boolean(row?.refunded);
  } catch {
    return false;
  }
}

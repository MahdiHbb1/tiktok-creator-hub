import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export interface MidtransEndpoints {
  snapApiUrl: string;
  snapScriptUrl: string;
}

export interface CreateSnapTransactionInput {
  orderId: string;
  amountIdr: number;
  itemId: string;
  itemName: string;
  quantity: number;
  unitPriceIdr: number;
  customerName: string;
  customerEmail?: string;
  finishRedirectUrl: string;
}

export interface MidtransSnapResult {
  token: string;
  redirectUrl: string;
}

export type MappedOrderStatus =
  | 'paid'
  | 'pending'
  | 'expired'
  | 'cancelled'
  | 'failed';

const SHA512_HEX_RE = /^[0-9a-f]{128}$/;

export function getMidtransEndpoints(isProduction: boolean): MidtransEndpoints {
  const origin = isProduction
    ? 'https://app.midtrans.com'
    : 'https://app.sandbox.midtrans.com';
  return {
    snapApiUrl: `${origin}/snap/v1/transactions`,
    snapScriptUrl: `${origin}/snap/snap.js`,
  };
}

export function buildMidtransOrderId(creatorId: string): string {
  const prefix = creatorId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || 'CREATOR';
  const ts = Date.now().toString(36).toUpperCase();
  const rand = randomBytes(4).toString('hex').toUpperCase();
  return `TCH-${prefix}-${ts}-${rand}`;
}

/**
 * Creates a Midtrans Snap transaction via Basic-authenticated REST call.
 */
export async function createMidtransSnapTransaction(
  input: CreateSnapTransactionInput,
  config: { serverKey: string; isProduction: boolean },
  deps?: { fetchFn?: typeof fetch },
): Promise<MidtransSnapResult> {
  const serverKey = config.serverKey.trim();
  if (!serverKey) {
    throw new Error('MIDTRANS_SERVER_KEY wajib diisi.');
  }

  const endpoints = getMidtransEndpoints(config.isProduction);
  const fetchFn = deps?.fetchFn ?? fetch;
  const authHeader = `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`;

  const payload = {
    transaction_details: {
      order_id: input.orderId,
      gross_amount: Math.round(input.amountIdr),
    },
    item_details: [
      {
        id: input.itemId,
        price: Math.round(input.unitPriceIdr),
        quantity: input.quantity,
        name: input.itemName.slice(0, 50),
      },
    ],
    customer_details: {
      first_name: input.customerName.trim().slice(0, 60) || 'Kreator Studio',
      ...(input.customerEmail ? { email: input.customerEmail } : {}),
    },
    callbacks: {
      finish: input.finishRedirectUrl,
    },
  };

  const res = await fetchFn(endpoints.snapApiUrl, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: authHeader,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `Midtrans Snap API gagal (${res.status}): ${errText.slice(0, 240)}`,
    );
  }

  const json = (await res.json()) as {
    token?: unknown;
    redirect_url?: unknown;
  };
  const token = typeof json.token === 'string' ? json.token.trim() : '';
  const redirectUrl =
    typeof json.redirect_url === 'string' ? json.redirect_url.trim() : '';

  if (!token || !redirectUrl) {
    throw new Error('Midtrans Snap API mengembalikan payload tanpa token.');
  }

  return { token, redirectUrl };
}

/**
 * Verifies Midtrans webhook notification SHA-512 signature in constant time.
 */
export function verifyMidtransSignature(
  params: {
    orderId: string;
    statusCode: string;
    grossAmount: string;
    signatureKey: string;
  },
  serverKey: string,
): boolean {
  const cleanKey = serverKey.trim();
  const provided = params.signatureKey.trim().toLowerCase();
  if (!cleanKey || !SHA512_HEX_RE.test(provided)) {
    return false;
  }

  const expectedHex = createHash('sha512')
    .update(`${params.orderId}${params.statusCode}${params.grossAmount}${cleanKey}`)
    .digest('hex')
    .toLowerCase();

  return timingSafeEqual(
    Buffer.from(expectedHex, 'hex'),
    Buffer.from(provided, 'hex'),
  );
}

/**
 * Normalizes Midtrans transaction_status + fraud_status into internal billing order statuses.
 */
export function mapMidtransTransactionStatus(
  transactionStatus: string,
  fraudStatus?: string,
): MappedOrderStatus {
  const status = transactionStatus.trim().toLowerCase();
  const fraud = (fraudStatus ?? '').trim().toLowerCase();

  switch (status) {
    case 'settlement':
      return 'paid';
    case 'capture':
      if (fraud === 'challenge') return 'pending';
      if (fraud === 'deny') return 'failed';
      return 'paid';
    case 'pending':
      return 'pending';
    case 'expire':
      return 'expired';
    case 'cancel':
      return 'cancelled';
    case 'deny':
    case 'failure':
      return 'failed';
    default:
      return 'pending';
  }
}

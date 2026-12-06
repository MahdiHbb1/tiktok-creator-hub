import QRCode from 'qrcode';

export interface EmvTagEntry {
  tag: string;
  value: string;
}

/**
 * Normalizes a QRIS payload string from environment variables by stripping accidental outer quotes and line breaks.
 */
export function normalizeQrisPayload(raw: string): string {
  const trimmed = raw.trim().replace(/^["']+|["']+$/g, '').trim();
  return trimmed.replace(/[\r\n]+/g, '');
}

/**
 * Computes EMVCo CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) as 4 uppercase hex chars.
 */
export function computeCrc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= (input.charCodeAt(i) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function formatEmvTag(tag: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${tag}${len}${value}`;
}

/**
 * Parses top-level EMVCo TLV tags (`TTLLVV...`). Returns `[]` if malformed.
 */
export function parseTopLevelEmvTags(payload: string): EmvTagEntry[] {
  const raw = payload.trim();
  const entries: EmvTagEntry[] = [];
  let cursor = 0;

  while (cursor < raw.length) {
    if (cursor + 4 > raw.length) {
      return [];
    }
    const tag = raw.slice(cursor, cursor + 2);
    const lenStr = raw.slice(cursor + 2, cursor + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenStr)) {
      return [];
    }
    const len = Number.parseInt(lenStr, 10);
    const valueStart = cursor + 4;
    const valueEnd = valueStart + len;
    if (valueEnd > raw.length) {
      return [];
    }
    const value = raw.slice(valueStart, valueEnd);
    entries.push({ tag, value });
    cursor = valueEnd;
  }

  return entries;
}

export function extractQrisMerchantName(payload: string): string | null {
  const tags = parseTopLevelEmvTags(normalizeQrisPayload(payload));
  const tag59 = tags.find((entry) => entry.tag === '59');
  const trimmed = tag59?.value.trim();
  return trimmed ? trimmed : null;
}

/**
 * Validates EMVCo QRIS structure (`000201`, country `58=ID`, valid trailing `6304` CRC-16).
 */
export function validateStaticQrisPayload(rawPayload: string): boolean {
  const trimmed = normalizeQrisPayload(rawPayload);
  if (!trimmed.startsWith('000201') || trimmed.length < 24) {
    return false;
  }

  const tags = parseTopLevelEmvTags(trimmed);
  if (tags.length < 4) {
    return false;
  }

  const countryTag = tags.find((t) => t.tag === '58');
  if (!countryTag || countryTag.value !== 'ID') {
    return false;
  }

  const lastTag = tags[tags.length - 1];
  if (lastTag.tag !== '63' || !/^[0-9A-Fa-f]{4}$/.test(lastTag.value)) {
    return false;
  }

  const bodyBeforeCrc = trimmed.slice(0, trimmed.length - 4);
  const expectedCrc = computeCrc16CcittFalse(bodyBeforeCrc);
  return expectedCrc === lastTag.value.toUpperCase();
}

/**
 * Converts a static QRIS payload (`01=11`) into a dynamic QRIS with locked Rupiah amount (`54`)
 * and refreshed EMVCo CRC-16 (`63`).
 */
export function buildDynamicQrisPayload(
  staticPayload: string,
  amountIdr: number,
): string {
  const trimmed = normalizeQrisPayload(staticPayload);
  if (!validateStaticQrisPayload(trimmed)) {
    throw new Error('Payload QRIS statis tidak valid atau CRC tidak cocok.');
  }

  const safeAmount = Math.round(amountIdr);
  if (!Number.isFinite(amountIdr) || safeAmount < 1) {
    throw new Error('Nominal Rupiah QRIS harus lebih dari 0.');
  }

  const tags = parseTopLevelEmvTags(trimmed).filter(
    (entry) => entry.tag !== '63' && entry.tag !== '54',
  );

  const amountEntry: EmvTagEntry = {
    tag: '54',
    value: String(safeAmount),
  };

  const rebuilt: string[] = [];
  let insertedAmount = false;
  let sawPointOfInitiation = false;

  for (const entry of tags) {
    if (entry.tag === '01') {
      sawPointOfInitiation = true;
      rebuilt.push(formatEmvTag('01', '12'));
      continue;
    }
    if (entry.tag === '58' && !insertedAmount) {
      rebuilt.push(formatEmvTag(amountEntry.tag, amountEntry.value));
      insertedAmount = true;
    }
    rebuilt.push(formatEmvTag(entry.tag, entry.value));
  }

  if (!sawPointOfInitiation) {
    rebuilt.splice(1, 0, formatEmvTag('01', '12'));
  }
  if (!insertedAmount) {
    rebuilt.push(formatEmvTag(amountEntry.tag, amountEntry.value));
  }

  const payloadWithCrcTag = `${rebuilt.join('')}6304`;
  return `${payloadWithCrcTag}${computeCrc16CcittFalse(payloadWithCrcTag)}`;
}

/**
 * Renders a QRIS payload string as a pure-JS SVG data URL (serverless-safe, razor-sharp).
 */
export async function renderQrisDataUrl(qrisPayload: string): Promise<string> {
  const svg = await QRCode.toString(qrisPayload, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 320,
    color: {
      dark: '#111827',
      light: '#FFFFFF',
    },
  });
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

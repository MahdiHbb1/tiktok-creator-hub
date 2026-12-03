import { z } from 'zod';
import type { CreatorMode } from '@/lib/creator/dna-service';

export const MARKETING_ANGLES = [
  'auto',
  'problem_solution',
  'price_value',
  'unboxing_texture',
  'comparison_myth',
  'daily_routine',
] as const;

export type MarketingAngle = (typeof MARKETING_ANGLES)[number];
export type ResolvedMarketingAngle = Exclude<MarketingAngle, 'auto'>;

export const MarketingAngleSchema = z.enum(MARKETING_ANGLES);

export interface MarketingAngleOption {
  value: MarketingAngle;
  label: string;
  shortLabel: string;
  hint: string;
}

export const MARKETING_ANGLE_OPTIONS: readonly MarketingAngleOption[] = [
  {
    value: 'auto',
    label: 'Otomatis (Rekomendasi)',
    shortLabel: 'Otomatis',
    hint: 'Pilih sudut penyampaian paling cocok dengan isi ide dan produk.',
  },
  {
    value: 'problem_solution',
    label: 'Masalah & Solusi',
    shortLabel: 'Masalah-Solusi',
    hint: 'Buka dengan keluhan harian lalu tunjukkan cara produk membantu.',
  },
  {
    value: 'price_value',
    label: 'Harga & Nilai Hemat',
    shortLabel: 'Harga & Nilai',
    hint: 'Sorot harga, porsi, atau promo nyata tanpa bahasa berlebihan.',
  },
  {
    value: 'unboxing_texture',
    label: 'Detail Fisik & Tekstur',
    shortLabel: 'Detail & Tekstur',
    hint: 'Fokus pada tampilan dekat, bahan, kemasan, atau detail fisik asli.',
  },
  {
    value: 'comparison_myth',
    label: 'Banding & Luruskan Mitos',
    shortLabel: 'Banding Mitos',
    hint: 'Bandingkan anggapan umum dengan fakta spesifikasi yang jelas.',
  },
  {
    value: 'daily_routine',
    label: 'Rutinitas Harian',
    shortLabel: 'Rutinitas',
    hint: 'Selipkan produk ke momen keseharian yang dekat dengan penonton.',
  },
] as const;

export const CLAIM_BASIS_VALUES = [
  'research_and_specs',
  'first_hand_experience',
] as const;

export type ClaimBasis = (typeof CLAIM_BASIS_VALUES)[number];

export const ClaimBasisSchema = z.enum(CLAIM_BASIS_VALUES);

export interface ClaimBasisOption {
  value: ClaimBasis;
  label: string;
  hint: string;
}

export const CLAIM_BASIS_OPTIONS: readonly ClaimBasisOption[] = [
  {
    value: 'research_and_specs',
    label: 'Riset & Spesifikasi',
    hint: 'Bahasa fokus ke spek, harga, bahan, dan fakta kemasan. Tidak mengarang klaim sudah dipakai sendiri.',
  },
  {
    value: 'first_hand_experience',
    label: 'Pengalaman Pribadi',
    hint: 'Saya sudah mencoba produk ini secara langsung sehingga naskah boleh memakai POV pemakaian nyata.',
  },
] as const;

export interface OpportunityAssetInput {
  label?: string;
  assetType?: string;
  metadata?: Record<string, unknown>;
}

export interface ProductOpportunityInput {
  mode?: CreatorMode;
  inputText?: string;
  referenceManualNotes?: string;
  hasReferenceUrl?: boolean;
  selectedAssets?: OpportunityAssetInput[];
  hasProductClip?: boolean;
  hasVoiceNote?: boolean;
  claimBasis?: ClaimBasis;
}

export interface FlaggedClaim {
  phrase: string;
  reason: string;
  suggestion: string;
}

export interface ProductOpportunityResult {
  totalScore: number;
  grade: 'siap_gas' | 'cukup_kuat' | 'perlu_diperkuat';
  breakdown: {
    hookPotential: number;
    valueClarity: number;
    visualProof: number;
    complianceSafety: number;
  };
  recommendedAngle: ResolvedMarketingAngle;
  flaggedClaims: FlaggedClaim[];
  actionableTips: string[];
}

interface OverclaimRule {
  pattern: RegExp;
  reason: string;
  suggestion: string;
}

const OVERCLAIM_RULES: readonly OverclaimRule[] = [
  {
    pattern:
      /(?:100%\s*)?(?:menyembuhkan|sembuh\s+total|obat\s+(?:kanker|diabetes|hipertensi|stroke|jantung|maag\s+kronis|asam\s+lambung\s+permanen)|anti\s*kanker|bebas\s+diabetes)/i,
    reason: 'Klaim penyembuhan medis rawan terkena pelanggaran kebijakan TikTok Shop.',
    suggestion:
      'Ganti klaim medis dengan manfaat harian atau komposisi yang tercantum di kemasan resmi.',
  },
  {
    pattern:
      /(?:dijamin|pasti)\s+(?:putih|glowing|kurus|langsing|tinggi|tumbuh\s+rambut|hilang\s+jerawat|sembuh)(?:\s+dalam\s+\d+\s*(?:hari|jam|menit|detik))?|putih\s+(?:permanen|instan|dalam\s+\d+\s*(?:hari|jam))/i,
    reason: 'Janji hasil fisik instan atau permanen sering memicu penolakan moderasi affiliate.',
    suggestion:
      'Hindari janji instan; jelaskan tekstur, kandungan, atau kenyamanan pemakaian harian.',
  },
  {
    pattern:
      /(?:100%\s*(?:ampuh|berhasil|anti\s*gagal)|anti\s*gagal\s*100%|pasti\s+(?:laku\s+keras|viral|cuan|untung|laris\s+manis)|terbukti\s+(?:secara\s+)?medis)/i,
    reason: 'Klaim mutlak (100% / pasti / terbukti medis) tanpa bukti terverifikasi berisiko dibatasi.',
    suggestion:
      'Gunakan bahasa deskriptif yang wajar dan fokus pada keunggulan produk yang bisa dibuktikan.',
  },
  {
    pattern:
      /(?:nomor\s*1\s+di\s+(?:indonesia|dunia)|terbaik\s+se-?(?:indonesia|dunia)|satu-satunya\s+di\s+(?:indonesia|dunia))/i,
    reason: 'Klaim superlatif mutlak tanpa data resmi dapat memicu teguran kebijakan iklan.',
    suggestion:
      'Ganti superlatif mutlak dengan keunggulan spesifik produk (misalnya ukuran, bahan, atau harga).',
  },
];

const PAIN_HOOK_RE =
  /(?:capek|ribet|susah|bocor|mahal|kusam|berantakan|panas|lama|cepat\s+cair|cepat\s+rusak|sering\s+lupa|solusi|tips|cara|hemat|praktis|anti\s+[a-z]+)/i;

const NUMBER_SPEC_RE =
  /(?:rp\s*\d[\d.,]*|\d+\s*(?:rb|ribu|k|ml|l|gr|gram|g|kg|jam|menit|detik|%|pcs|kali|hari|tahun|watt|cm|mm)\b|diskon|promo|bundling|flash\s*sale)/i;

const PRICE_CUE_RE =
  /(?:rp\s*\d[\d.,]*|\d+\s*(?:rb|ribu|k)\b|harga|murah|hemat|diskon|promo|bundling|under\s*\d+|di\s*bawah\s*\d+)/i;

const BENEFIT_SPEC_RE =
  /(?:tahan|anti|bahan|varian|rasa|ukuran|isi|fitur|manfaat|spesifikasi|garansi|bpom|halal|katun|stainless|vacuum|waterproof|ringan|lembut|adem)/i;

const CTA_CUE_RE =
  /(?:keranjang\s*kuning|keranjang|etalase|checkout|cek\s+link|stok|pesan|order)/i;

const TEXTURE_CUE_RE =
  /(?:unboxing|tekstur|bahan|jahitan|kemasan|packaging|warna|detail|asli|porsi|lembut|tebal|adem|close[\s-]?up)/i;

const MYTH_CUE_RE =
  /(?:banding|dibanding|beda\s+banget|mitos|katanya|padahal|jangan\s+salah|vs\b|ternyata|sering\s+salah)/i;

const ROUTINE_CUE_RE =
  /(?:pagi|malam|harian|kerja|kantor|kuliah|rutinitas|tiap\s+hari|sehari-hari|travel|jalan-jalan|di\s+rumah)/i;

const FIRST_HAND_PHRASE_RE =
  /(?:sudah\s+(?:aku|saya|gue|gw)\s+(?:pakai|pake|coba)|udah\s+(?:aku|saya|gue|gw)\s+(?:pakai|pake|coba)|(?:aku|saya)\s+pakai\s+sendiri|pengalaman\s+pribadi\s+(?:aku|saya))/i;

const FACELESS_STRUCTURE_RE =
  /(?:fakta|langkah|cara|alasan|kesalahan|tips|rahasia|\b[3-7]\s+[a-z]+)/i;

function clamp25(val: number): number {
  return Math.max(0, Math.min(25, Math.round(val)));
}

function collectAssetText(assets: OpportunityAssetInput[]): {
  combined: string;
  hasPriceMeta: boolean;
  hasKeranjangMeta: boolean;
  hasStructuredBenefitMeta: boolean;
  productPhotoCount: number;
  otherAssetCount: number;
} {
  const parts: string[] = [];
  let hasPriceMeta = false;
  let hasKeranjangMeta = false;
  let hasStructuredBenefitMeta = false;
  let productPhotoCount = 0;
  let otherAssetCount = 0;

  for (const asset of assets) {
    if (asset.label?.trim()) {
      parts.push(asset.label.trim());
    }
    if (asset.assetType === 'product_photo') {
      productPhotoCount += 1;
    } else if (asset.assetType) {
      otherAssetCount += 1;
    }
    const meta = asset.metadata;
    if (meta && typeof meta === 'object') {
      const price = meta.price ?? meta.harga;
      if (price !== undefined && String(price).trim()) {
        hasPriceMeta = true;
        parts.push(String(price).trim());
      }
      const keranjang = meta.keranjang_note ?? meta.product_link_note;
      if (typeof keranjang === 'string' && keranjang.trim()) {
        hasKeranjangMeta = true;
        parts.push(keranjang.trim());
      }
      for (const key of ['usp', 'benefits', 'notes', 'description', 'variant']) {
        const value = meta[key];
        if (typeof value === 'string' && value.trim()) {
          hasStructuredBenefitMeta = true;
          parts.push(value.trim());
        }
      }
    }
  }

  return {
    combined: parts.join(' '),
    hasPriceMeta,
    hasKeranjangMeta,
    hasStructuredBenefitMeta,
    productPhotoCount,
    otherAssetCount,
  };
}

function pickRecommendedAngle(params: {
  userText: string;
  assetText: string;
  hasPriceSignal: boolean;
  hasProductPhoto: boolean;
  hasProductClip: boolean;
}): ResolvedMarketingAngle {
  const { userText, assetText, hasPriceSignal, hasProductPhoto, hasProductClip } =
    params;

  const scores: Record<ResolvedMarketingAngle, number> = {
    problem_solution: 0,
    price_value: 0,
    unboxing_texture: 0,
    comparison_myth: 0,
    daily_routine: 0,
  };

  if (MYTH_CUE_RE.test(userText)) scores.comparison_myth += 6;
  if (PAIN_HOOK_RE.test(userText)) {
    scores.problem_solution += 5;
    if (/(?:capek|ribet|susah|bocor|kusam|cepat\s+cair)/i.test(userText)) {
      scores.problem_solution += 2;
    }
  }
  if (PRICE_CUE_RE.test(userText)) {
    scores.price_value += 5;
    if (/(?:rp\s*\d|diskon|promo|bundling|hemat|murah|\d+\s*(?:rb|ribu|k)\b)/i.test(userText)) {
      scores.price_value += 2;
    }
  }
  if (TEXTURE_CUE_RE.test(userText)) {
    scores.unboxing_texture += 5;
    if (/(?:unboxing|tekstur|jahitan|bahan|kemasan|close[\s-]?up)/i.test(userText)) {
      scores.unboxing_texture += 2;
    }
  }
  if (ROUTINE_CUE_RE.test(userText)) scores.daily_routine += 4;

  // Secondary signals from selected asset metadata when user text is light
  if (assetText) {
    if (TEXTURE_CUE_RE.test(assetText)) scores.unboxing_texture += 1;
    if (PRICE_CUE_RE.test(assetText)) scores.price_value += 1;
  }
  if (hasPriceSignal && scores.price_value > 0) scores.price_value += 1;
  if (hasProductClip && scores.unboxing_texture > 0) scores.unboxing_texture += 1;

  const priorityOrder: ResolvedMarketingAngle[] = [
    'comparison_myth',
    'problem_solution',
    'price_value',
    'unboxing_texture',
    'daily_routine',
  ];

  let best: ResolvedMarketingAngle = hasPriceSignal
    ? 'price_value'
    : hasProductPhoto
      ? 'unboxing_texture'
      : 'problem_solution';
  let bestScore = 0;

  for (const angle of priorityOrder) {
    if (scores[angle] > bestScore) {
      bestScore = scores[angle];
      best = angle;
    }
  }

  return best;
}

/**
 * Pure, deterministic, Rp0 scorer that evaluates TikTok affiliate / promo content readiness
 * across Hook Potential, Value Clarity, Visual Proof, and TikTok Shop Compliance Safety.
 */
export function evaluateProductOpportunity(
  input: ProductOpportunityInput,
): ProductOpportunityResult {
  const mode: CreatorMode = input.mode ?? 'product_promo';
  const rawInput = (input.inputText ?? '').trim();
  const rawRefNotes = (input.referenceManualNotes ?? '').trim();
  const assets = input.selectedAssets ?? [];
  const assetSummary = collectAssetText(assets);
  const fullText = [rawInput, rawRefNotes, assetSummary.combined]
    .filter(Boolean)
    .join(' ');
  const userText = [rawInput, rawRefNotes].filter(Boolean).join(' ');

  // 1. Hook Potential (0..25)
  let hookPotential = 0;
  if (userText.length >= 10 || assetSummary.combined.length >= 4) {
    hookPotential += 4;
  }
  if (
    PAIN_HOOK_RE.test(fullText) ||
    MYTH_CUE_RE.test(fullText) ||
    fullText.includes('?')
  ) {
    hookPotential += 8;
  }
  if (NUMBER_SPEC_RE.test(fullText) || assetSummary.hasPriceMeta) {
    hookPotential += 7;
  }
  if (
    userText.length >= 35 ||
    Boolean(input.hasReferenceUrl) ||
    rawRefNotes.length >= 15
  ) {
    hookPotential += 6;
  }
  hookPotential = clamp25(hookPotential);

  // 2. Value Clarity (0..25)
  let valueClarity = 0;
  const hasPriceSignal = PRICE_CUE_RE.test(fullText) || assetSummary.hasPriceMeta;
  if (hasPriceSignal) {
    valueClarity += 10;
  } else if (mode === 'faceless_ai' && FACELESS_STRUCTURE_RE.test(fullText)) {
    valueClarity += 9;
  }
  if (
    BENEFIT_SPEC_RE.test(fullText) ||
    assetSummary.hasStructuredBenefitMeta ||
    assetSummary.productPhotoCount > 0
  ) {
    valueClarity += 9;
  }
  if (CTA_CUE_RE.test(fullText) || assetSummary.hasKeranjangMeta) {
    valueClarity += 6;
  } else if (userText.length >= 60) {
    valueClarity += 4;
  }
  valueClarity = clamp25(valueClarity);

  // 3. Visual Proof (0..25)
  let visualProof = 0;
  if (mode === 'faceless_ai') {
    if (userText.length >= 25) visualProof += 12;
    if (FACELESS_STRUCTURE_RE.test(fullText) || Boolean(input.hasReferenceUrl)) {
      visualProof += 7;
    }
    if (assetSummary.otherAssetCount > 0 || assetSummary.productPhotoCount > 0) {
      visualProof += 6;
    }
  } else {
    if (assetSummary.productPhotoCount >= 2) {
      visualProof += 18;
    } else if (assetSummary.productPhotoCount === 1) {
      visualProof += 12;
    }
    if (input.hasProductClip) {
      visualProof += 7;
    } else if (mode === 'vlog_affiliate' && userText.length >= 20) {
      visualProof += 8;
    }
    if (input.hasVoiceNote) {
      visualProof += 4;
    }
    if (assetSummary.otherAssetCount > 0) {
      visualProof += 4;
    }
  }
  visualProof = clamp25(visualProof);

  // 4. Compliance Safety (0..25)
  const flaggedClaims: FlaggedClaim[] = [];
  for (const rule of OVERCLAIM_RULES) {
    const match = fullText.match(rule.pattern);
    if (match) {
      flaggedClaims.push({
        phrase: match[0].trim(),
        reason: rule.reason,
        suggestion: rule.suggestion,
      });
    }
  }
  const complianceSafety = clamp25(25 - flaggedClaims.length * 10);

  const totalScore = Math.max(
    0,
    Math.min(100, hookPotential + valueClarity + visualProof + complianceSafety),
  );

  const grade: ProductOpportunityResult['grade'] =
    flaggedClaims.length > 0 || totalScore < 50
      ? 'perlu_diperkuat'
      : totalScore >= 75
        ? 'siap_gas'
        : 'cukup_kuat';

  const recommendedAngle = pickRecommendedAngle({
    userText,
    assetText: assetSummary.combined,
    hasPriceSignal,
    hasProductPhoto: assetSummary.productPhotoCount > 0,
    hasProductClip: Boolean(input.hasProductClip),
  });

  const actionableTips: string[] = [];
  for (const claim of flaggedClaims) {
    actionableTips.push(claim.suggestion);
  }

  const effectiveClaimBasis: ClaimBasis = input.claimBasis ?? 'research_and_specs';
  if (
    effectiveClaimBasis === 'research_and_specs' &&
    FIRST_HAND_PHRASE_RE.test(userText)
  ) {
    actionableTips.push(
      'Teks menyebut pemakaian pribadi. Ubah Dasar Klaim ke "Pengalaman Pribadi" jika benar sudah dicoba sendiri.',
    );
  }

  if (mode !== 'faceless_ai' && visualProof < 14) {
    actionableTips.push(
      'Pilih minimal 1-2 foto produk asli dari Gudang Aset agar visual Product-Lock lebih meyakinkan.',
    );
  }
  if (valueClarity < 15 && mode !== 'faceless_ai') {
    actionableTips.push(
      'Tambahkan angka harga, ukuran/isi kemasan, atau catatan Keranjang Kuning agar nilai produk langsung jelas.',
    );
  }
  if (hookPotential < 15) {
    actionableTips.push(
      'Pertajam 3 detik pertama dengan keluhan spesifik penonton atau angka kontras yang nyata.',
    );
  }

  return {
    totalScore,
    grade,
    breakdown: {
      hookPotential,
      valueClarity,
      visualProof,
      complianceSafety,
    },
    recommendedAngle,
    flaggedClaims,
    actionableTips: actionableTips.slice(0, 4),
  };
}

const ANGLE_PROMPT_GUIDANCE: Record<ResolvedMarketingAngle, string> = {
  problem_solution:
    'SUDUT PROMOSI (Masalah & Solusi): Buka 3 detik pertama dengan masalah konkret yang sering dialami audiens, lalu tunjukkan cara produk menyelesaikan masalah itu secara praktis.',
  price_value:
    'SUDUT PROMOSI (Harga & Nilai Hemat): Tonjolkan perbandingan harga, porsi/isi, atau nilai hemat produk secara jujur berdasarkan angka nyata dari input atau metadata produk.',
  unboxing_texture:
    'SUDUT PROMOSI (Detail Fisik & Tekstur): Arahkan visual dan teks layar pada detail fisik, tekstur, bahan, kemasan, atau tampilan close-up asli produk.',
  comparison_myth:
    'SUDUT PROMOSI (Banding & Luruskan Mitos): Buka dengan anggapan umum yang sering keliru, lalu luruskan dengan spesifikasi atau keunggulan nyata produk.',
  daily_routine:
    'SUDUT PROMOSI (Rutinitas Harian): Posisikan produk secara natural di dalam momen rutinitas harian penonton (pagi, kerja, kuliah, atau di rumah) tanpa terasa hard-selling.',
};

/**
 * Builds concise Bahasa Indonesia prompt rules for the chosen marketing angle and
 * research-vs-first-hand claim basis.
 */
export function buildAngleAndClaimGuidance(
  marketingAngle?: MarketingAngle,
  claimBasis?: ClaimBasis,
): string {
  const parts: string[] = [];

  if (marketingAngle && marketingAngle !== 'auto') {
    parts.push(ANGLE_PROMPT_GUIDANCE[marketingAngle]);
  }

  if (claimBasis === 'first_hand_experience') {
    parts.push(
      'ATURAN DASAR KLAIM (Pengalaman Pribadi): Kreator menyatakan sudah mencoba/memakai produk ini secara langsung. Naskah boleh menggunakan POV pengalaman pribadi yang natural dan jujur, tetap patuhi kebijakan TikTok Shop (tanpa overclaim medis atau janji hasil instan 100%).',
    );
  } else {
    parts.push(
      'ATURAN DASAR KLAIM (Riset & Spesifikasi): Naskah hanya boleh mengangkat spesifikasi, harga, komposisi, tampilan visual, dan fakta produk yang ada di input/metadata. DILARANG mengarang klaim seolah kreator sudah memakai produk sendiri (seperti "sudah aku pakai berbulan-bulan" atau "pengalaman pribadi aku").',
    );
  }

  return parts.join('\n');
}

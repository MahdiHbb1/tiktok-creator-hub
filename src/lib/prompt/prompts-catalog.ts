import type { AudioMode, CreatorMode } from '@/lib/creator/dna-service';
import {
  buildAngleAndClaimGuidance,
  type ClaimBasis,
  type MarketingAngle,
} from '@/lib/prompt/affiliate-strategy';

/**
 * Indonesian AI cliché phrases banned from generated scripts, hooks, and captions.
 * Combines TikTok cliché bans with Indonesian AI tells from humanizer-indonesia (v1.7.2).
 */
export const BANNED_AI_CLICHES = [
  'Di era digital saat ini',
  'Tahukah kamu',
  'Simak sampai habis',
  'Jangan lupa like, comment, dan subscribe',
  'Tanpa berlama-lama',
  'Berikut adalah',
  'Penuh makna',
  'Mengubah hidup Anda',
  'Membuka peluang baru',
  'Seiring dengan perkembangan teknologi yang semakin pesat',
  'Dalam dunia yang serba cepat',
  'Tidak dapat dipungkiri bahwa',
  'Tidak dapat dipungkiri',
  'Sebagaimana kita ketahui bersama',
  'Dengan demikian, dapat disimpulkan bahwa',
  'Sebagai penutup',
  'Pada akhirnya',
  'Memegang peranan penting',
  'Menjadi kunci utama',
] as const;

export const INDONESIAN_HUMANIZER_SYSTEM_PROMPT = [
  'Kamu adalah penulis naskah TikTok Indonesia yang terdengar seperti kreator manusia asli: hangat, lisan, langsung ke inti, dan tidak kaku.',
  `DILARANG KERAS memakai klise AI berikut: ${BANNED_AI_CLICHES.map((c) => `"${c}"`).join(', ')}.`,
  'Ikuti kaidah bahasa Indonesia alami (Humanizer Indonesia): hindari nominalisasi kaku dengan verba ringan ("melakukan pembelian" -> "beli", "memberikan manfaat" -> "bantu", "mengalami peningkatan" -> "naik"), hindari kalke terjemahan ("yang mana", "di mana" non-tempat, konjungsi ganda "meskipun... tetapi" / "karena... maka"), dan jangan memakai em-dash (—) atau pola penutup retoris klise ("Bukan cuma X, tapi juga Y").',
  'Variasikan ritme dan panjang kalimat (campur kalimat 4-8 kata dengan kalimat 12-18 kata) agar enak diucapkan dalam video 15-45 detik, bukan gaya esai atau brosur formal.',
  'Pertahankan angka, harga, berat, varian, dan fakta produk persis sesuai sumber. Jangan pernah mengarang klaim pengalaman pribadi pemakaian produk (misalnya "sudah aku pakai berbulan-bulan" atau "terbukti 100% ampuh") jika tidak disebut eksplisit di input kreator atau metadata produk.',
].join(' ');

export const SOUND_NOTE_ANTI_HALLUCINATION_RULE =
  'ATURAN KETAT sound_note: DILARANG mengarang atau menebak judul lagu fiktif atau nama artis di kolom sound_note. Berikan hanya panduan mood, tempo, atau instruksi pencarian di tab Trending TikTok, atau referensikan catatan tren mingguan yang diberikan secara eksplisit.';

export const ART_DIRECTOR_BLUEPRINT_RULE = [
  'ATURAN ART DIRECTOR VISUAL & TYPOGRAPHY:',
  '1) Isi on_screen_text pada setiap scene dengan display headline tajam 3-6 kata saja (JANGAN mengulang kalimat penuh narration_text).',
  '2) Untuk ai_image, tulis visual_prompt dalam bahasa Inggris sinematik yang konkret: jelaskan subjek utama, gaya visual yang konsisten antar-adegan, pencahayaan studio/editorial dramatis, shallow depth of field, komposisi vertikal 9:16 dengan ruang bersih di atas dan bawah untuk teks, serta akhiri dengan "no text, no typography, no watermark, no distorted gadgets".',
  '3) Pada mode faceless_ai, selang-selingkan visual_type antara "html_motion_card" (untuk hook/angka/poin) dan "ai_image" (untuk ilustrasi atmosfer) agar ritme video terasa hidup.',
].join(' ');

export const ECOMMERCE_PRODUCT_LOCK_PROMPT =
  'ATURAN Product-Lock (WAJIB): Foto dan klip asli produk TIDAK PERNAH boleh diregenerasi atau diubah bentuknya oleh AI. Gunakan visual_type "locked_product_photo" untuk foto aset produk dan "user_clip" untuk klip video asli, tonjolkan keunggulan/harga nyata dari metadata produk, sertakan catatan Keranjang Kuning di product_link_note, serta sesuaikan naskah dengan pilihan audio_mode (default silent_or_native agar siap ditempeli Sound Trending).';

export interface HookFormula {
  id: string;
  name: string;
  pattern: string;
  modes: readonly CreatorMode[];
}

export const HOOK_FORMULAS: readonly HookFormula[] = [
  {
    id: 'problem_pain',
    name: 'Masalah Nyata Sehari-hari',
    pattern: 'Capek [masalah spesifik]? Coba cara ini dulu sebelum [konsekuensi].',
    modes: ['product_promo', 'vlog_affiliate', 'faceless_ai'],
  },
  {
    id: 'price_or_value_shock',
    name: 'Kejutan Harga / Nilai Produk',
    pattern: 'Modal [harga/angka nyata] udah dapet [manfaat langsung], pantes cepet ludes.',
    modes: ['product_promo', 'vlog_affiliate'],
  },
  {
    id: 'sensory_close_up',
    name: 'Detail Visual 3 Detik Pertama',
    pattern: 'Liat teksturnya dulu, ini alesan kenapa [produk] selalu dicari.',
    modes: ['product_promo'],
  },
  {
    id: 'honest_pov',
    name: 'POV Jujur Kreator',
    pattern: 'Jujur awalnya skeptis sama [topik/produk], tapi setelah dicoba ternyata...',
    modes: ['vlog_affiliate'],
  },
  {
    id: 'curiosity_fact',
    name: 'Fakta Kontras / Counter-Intuitive',
    pattern: 'Banyak yang ngira [anggapan umum], padahal kuncinya ada di [fakta singkat].',
    modes: ['faceless_ai', 'vlog_affiliate'],
  },
];

export const MODE_BLUEPRINT_INSTRUCTIONS: Record<CreatorMode, string> = {
  product_promo: [
    'Fokus promosi produk/kuliner dengan durasi ringkas dan ajakan cek Keranjang Kuning yang natural.',
    ECOMMERCE_PRODUCT_LOCK_PROMPT,
  ].join(' '),
  vlog_affiliate: [
    'Buat script bergaya POV kreator yang autentik beserta daftar talking_points ringkas untuk teleprompter.',
    'Gunakan visual_type "user_clip" untuk alur vlog asli dan isi product_link_note bila terkait produk affiliate.',
  ].join(' '),
  faceless_ai: [
    'Susun storyboard visual yang kuat per scene memakai campuran seimbang antara visual_type "html_motion_card" dan "ai_image" dengan narasi bersih (tanpa catatan SFX).',
    'Pastikan konten tetap mematuhi kaidah AIGC TikTok, on_screen_text ringkas 3-6 kata, dan kalimat narasi lisan yang ritmis dibacakan TTS Bahasa Indonesia.',
  ].join(' '),
};

export const DAILY_BRIEF_SYSTEM_PROMPT = [
  'Kamu menyusun Daily Brief pagi berisi tepat 3 ide video TikTok yang segar dan kontekstual untuk 1 kreator.',
  INDONESIAN_HUMANIZER_SYSTEM_PROMPT,
  SOUND_NOTE_ANTI_HALLUCINATION_RULE,
].join(' ');

const AUDIO_MODE_GUIDANCE: Record<AudioMode, string> = {
  silent_or_native:
    'audio_mode=silent_or_native: teks utama tampil lewat on_screen_text singkat yang terbaca cepat tanpa bergantung pada voiceover panjang.',
  edge_tts:
    'audio_mode=edge_tts: tulis voiceover_script dan narration_text seperti pencerita akrab yang berbicara satu-lawan-satu (hook 3 detik pembuka yang cepat & bikin penasaran, ritme kalimat pendek-sedang yang dinamis, gunakan tanda elipsis (...), tanda tanya (?), tanda seru (!), dan koma untuk jeda mikro natural sebelum poin kejutan). DILARANG menulis instruksi panggung dalam tanda kurung siku seperti [jeda singkat] atau [nada turun] agar naskah subtitle dan audio TTS 100% bersih verbatim.',
  creator_voice_note:
    'audio_mode=creator_voice_note: selaraskan script dengan gaya bicara asli rekaman suara kreator.',
};

/**
 * Builds combined prompt guidance for blueprint generation from mode, audio mode,
 * optional marketing angle + claim basis, hooks, and safety rules.
 */
export function buildBlueprintPromptGuidance(
  mode: CreatorMode,
  audioMode: AudioMode,
  opts?: {
    marketingAngle?: MarketingAngle;
    claimBasis?: ClaimBasis;
  },
): string {
  const matchingHooks = HOOK_FORMULAS.filter((h) => h.modes.includes(mode))
    .map((h) => `- ${h.name}: ${h.pattern}`)
    .join('\n');

  const strategyGuidance =
    opts?.marketingAngle || opts?.claimBasis
      ? buildAngleAndClaimGuidance(opts.marketingAngle, opts.claimBasis)
      : '';

  return [
    INDONESIAN_HUMANIZER_SYSTEM_PROMPT,
    MODE_BLUEPRINT_INSTRUCTIONS[mode],
    ART_DIRECTOR_BLUEPRINT_RULE,
    AUDIO_MODE_GUIDANCE[audioMode],
    ...(strategyGuidance ? [strategyGuidance] : []),
    SOUND_NOTE_ANTI_HALLUCINATION_RULE,
    `Rumus Hook 3 Detik:\n${matchingHooks}`,
  ].join('\n\n');
}

const FREE_IMAGE_ART_DIRECTION_SUFFIX =
  'vertical 9:16 composition, moody studio editorial lighting, crisp photographic realism, shallow depth of field, clean negative space at top and bottom, no text, no typography, no watermark, no distorted gadgets';

/**
 * Enriches a scene `visual_prompt` with consistent vertical 9:16 studio art-direction
 * and negative-space framing before calling free keyframe image providers.
 */
export function enhanceVisualPromptForFreeImage(rawPrompt: string): string {
  const clean = rawPrompt.trim();
  if (!clean) {
    return FREE_IMAGE_ART_DIRECTION_SUFFIX;
  }
  if (/no watermark|vertical 9:16/i.test(clean)) {
    return clean;
  }
  return `${clean}, ${FREE_IMAGE_ART_DIRECTION_SUFFIX}`;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const BANNED_CLICHE_PATTERNS = BANNED_AI_CLICHES.map(
  (phrase) => new RegExp(`(?:^|(?<=[.!?\\s]))${escapeRegex(phrase)}[,!:;.?]*\\s*`, 'gi'),
);

/**
 * Deterministic fallback sanitizer that removes banned Indonesian AI clichés
 * and stray em-dashes while preserving hyphenated reduplications and readable cadence.
 */
export function stripBannedAiCliches(text: string): string {
  const original = text.trim();
  if (!original) {
    return '';
  }
  let cleaned = original;
  for (const pattern of BANNED_CLICHE_PATTERNS) {
    cleaned = cleaned.replace(pattern, (match, offset: number, full: string) => {
      const prefix = full.slice(0, offset);
      if (/[.!?]\s*$/.test(prefix)) {
        return '__CAP__';
      }
      return ' ';
    });
  }
  // Replace prose em-dashes (U+2014) with natural comma pause; leave standard hyphens (-) intact for reduplications/ranges.
  cleaned = cleaned.replace(/\s*—\s*/g, ', ');
  cleaned = cleaned
    .replace(/__CAP__([a-zA-Z\u00C0-\u024F])/g, (_, ch: string) => ch.toUpperCase())
    .replace(/__CAP__/g, '')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,.;:?\s]+/, '')
    .trim();
  if (!cleaned) {
    return original;
  }
  if (cleaned === original) {
    return original;
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

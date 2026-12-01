import type { AudioMode, CreatorMode } from '@/lib/creator/dna-service';

/**
 * Indonesian AI cliché phrases banned from generated scripts, hooks, and captions.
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
] as const;

export const INDONESIAN_HUMANIZER_SYSTEM_PROMPT = [
  'Kamu adalah penulis naskah TikTok Indonesia yang terdengar seperti kreator manusia asli — hangat, lisan, langsung ke inti, dan tidak kaku.',
  `DILARANG KERAS memakai klise AI berikut: ${BANNED_AI_CLICHES.map((c) => `"${c}"`).join(', ')}.`,
  'Gunakan kalimat pendek berirama untuk diucapkan dalam video 15-45 detik (bukan gaya esai atau brosur formal).',
  'Pertahankan angka, harga, berat, varian, dan fakta produk persis sesuai sumber tanpa mengarang klaim palsu.',
].join(' ');

export const SOUND_NOTE_ANTI_HALLUCINATION_RULE =
  'ATURAN KETAT sound_note: DILARANG mengarang atau menebak judul lagu fiktif atau nama artis di kolom sound_note. Berikan hanya panduan mood, tempo, atau instruksi pencarian di tab Trending TikTok, atau referensikan catatan tren mingguan yang diberikan secara eksplisit.';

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
    pattern: 'Liat teksturnya dulu—ini alesan kenapa [produk] selalu dicari.',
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
    'Susun storyboard visual yang kuat per scene memakai visual_type "html_motion_card" atau "ai_image" dengan narasi bersih (tanpa catatan SFX).',
    'Pastikan konten tetap mematuhi kaidah AIGC TikTok dan kalimat narasi mudah dibacakan oleh suara TTS Bahasa Indonesia.',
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
    'audio_mode=edge_tts: isi voiceover_script dan narration_text per scene dengan kalimat lisan singkat yang pas dibacakan TTS Bahasa Indonesia.',
  creator_voice_note:
    'audio_mode=creator_voice_note: selaraskan script dengan gaya bicara asli rekaman suara kreator.',
};

/**
 * Builds combined prompt guidance for blueprint generation from mode, audio mode, hooks, and safety rules.
 */
export function buildBlueprintPromptGuidance(
  mode: CreatorMode,
  audioMode: AudioMode,
): string {
  const matchingHooks = HOOK_FORMULAS.filter((h) => h.modes.includes(mode))
    .map((h) => `- ${h.name}: ${h.pattern}`)
    .join('\n');

  return [
    INDONESIAN_HUMANIZER_SYSTEM_PROMPT,
    MODE_BLUEPRINT_INSTRUCTIONS[mode],
    AUDIO_MODE_GUIDANCE[audioMode],
    SOUND_NOTE_ANTI_HALLUCINATION_RULE,
    `Rumus Hook 3 Detik:\n${matchingHooks}`,
  ].join('\n\n');
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const BANNED_CLICHE_PATTERNS = BANNED_AI_CLICHES.map(
  (phrase) => new RegExp(`(?:^|\\s)${escapeRegex(phrase)}[,!:;.?]*\\s*`, 'gi'),
);

/**
 * Deterministic fallback sanitizer that removes banned AI cliché phrases while keeping copy readable.
 */
export function stripBannedAiCliches(text: string): string {
  const original = text.trim();
  if (!original) {
    return '';
  }
  let cleaned = original;
  for (const pattern of BANNED_CLICHE_PATTERNS) {
    cleaned = cleaned.replace(pattern, ' ');
  }
  cleaned = cleaned.replace(/\s{2,}/g, ' ').replace(/^[,.;:?\s]+/, '').trim();
  if (!cleaned) {
    return original;
  }
  if (cleaned === original) {
    return original;
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

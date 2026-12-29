export type CreatorModeValue = 'product_promo' | 'vlog_affiliate' | 'faceless_ai';
export type AudioModeValue = 'silent_or_native' | 'edge_tts' | 'creator_voice_note';
export type PublishModeValue = 'notify_me' | 'auto_publish';
export type AssetTypeValue = 'product_photo' | 'character_ref' | 'brand_logo' | 'style_ref';
export type JobStatusValue =
  | 'idea_received'
  | 'awaiting_script_approval'
  | 'script_ready'
  | 'awaiting_footage'
  | 'generating_visuals'
  | 'awaiting_visual_approval'
  | 'rendering_video'
  | 'awaiting_video_approval'
  | 'scheduled'
  | 'published'
  | 'archived'
  | 'failed';

export interface CreatorProfileDto {
  id: string;
  display_name: string;
  role: 'creator' | 'admin';
  allow_admin_assist: boolean;
  onboarding_completed: boolean;
  default_mode: CreatorModeValue;
  default_audio_mode: AudioModeValue;
  telegram_user_id: number | null;
  telegram_linked: boolean;
  buffer_connected: boolean;
  buffer_channel_id: string | null;
  default_publish_mode: PublishModeValue;
  daily_brief_time: string;
  timezone: string;
  dna_markdown: string;
  voice_id: string;
  created_at: string;
  updated_at: string;
}

export interface CreatorAssetDto {
  id: string;
  creator_id: string;
  asset_type: AssetTypeValue;
  label: string;
  storage_path: string;
  metadata: Record<string, unknown>;
  created_at: string;
  signedUrl: string | null;
  signedUrlExpiresInSec: number;
}

export interface TrendNoteDto {
  id: string;
  creator_id: string | null;
  note_text: string;
  active: boolean;
  created_at: string;
  expires_at: string;
}

export interface ContentJobDto {
  id: string;
  creator_id: string;
  mode: CreatorModeValue;
  audio_mode: AudioModeValue;
  source_channel: 'telegram' | 'pwa' | 'daily_brief';
  status: JobStatusValue;
  input_text: string;
  title: string | null;
  hook_text: string | null;
  caption_text: string | null;
  is_aigc: boolean;
  duration_sec: number | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface JobDetailDto extends ContentJobDto {
  input_reference_url: string | null;
  selected_asset_ids: string[];
  voiceover_script: string | null;
  talking_points_json: unknown;
  hashtags: string[];
  sound_note: string | null;
  product_link_note: string | null;
  final_video_path: string | null;
  final_video_url: string | null;
  last_failed_stage: string | null;
}

export type SceneVisualTypeValue =
  | 'locked_product_photo'
  | 'user_clip'
  | 'ai_image'
  | 'html_motion_card';

export type MotionPresetValue =
  | 'zoom_in'
  | 'zoom_out'
  | 'pan_left'
  | 'pan_right'
  | 'static_card';

export type SceneTransitionPresetValue =
  | 'cut'
  | 'fade'
  | 'slideleft'
  | 'wipeleft';

export type MotionCardTemplateValue =
  | 'kinetic_hook'
  | 'promo_price_drop'
  | 'step_list_reveal'
  | 'editorial_quote';

export type VideoFontPresetValue =
  | 'jakarta'
  | 'editorial_serif'
  | 'mono_tech'
  | 'clean_sans';

export type VideoTextSizeValue = 'sm' | 'md' | 'lg';

export interface JobSceneDto {
  id: string;
  job_id: string;
  creator_id: string;
  scene_index: number;
  duration_sec: number;
  narration_text: string;
  on_screen_text: string;
  visual_type: SceneVisualTypeValue;
  visual_prompt: string;
  asset_id: string | null;
  job_input_id: string | null;
  generated_media_path: string | null;
  generated_media_url?: string | null;
  motion_preset: MotionPresetValue;
  approved: boolean;
}

export type EphemeralInputTypeValue =
  | 'product_clip'
  | 'vlog_take'
  | 'voice_note_audio'
  | 'ref_screen_recording';

export interface JobInputDto {
  id: string;
  job_id: string;
  creator_id: string;
  input_type: EphemeralInputTypeValue;
  storage_path: string;
  mime_type: string;
  file_size_bytes: number;
  deleted_at: string | null;
  created_at: string;
  signedUrl?: string | null;
}

export interface JobSubtitleWordDto {
  word: string;
  start_ms: number;
  end_ms: number;
}

export interface JobSubtitleDto {
  id?: string;
  segment_index: number;
  start_ms: number;
  end_ms: number;
  text: string;
  words_json?: JobSubtitleWordDto[];
}

export interface BufferConfigDto {
  connected: boolean;
  channelId: string | null;
  defaultPublishMode: PublishModeValue;
}

export interface OptInCreatorDto {
  id: string;
  display_name: string;
  default_mode: string;
  onboarding_completed: boolean;
}

export interface AssistStatusDto {
  isAdminAssist: boolean;
  actorId: string;
  effectiveCreatorId: string;
  role: 'creator' | 'admin';
  assistSessionId: string | null;
  targetName: string | null;
  expiresAtIso: string | null;
  optInCreators: OptInCreatorDto[];
  clearedStaleSession?: boolean;
}

export interface WalletSummaryDto {
  planTier: 'free' | 'pro_monthly';
  monthlyCreditsRemaining: number;
  monthlyExpiresAt: string | null;
  paygCreditsRemaining: number;
  totalCreditsRemaining: number;
  isProActive: boolean;
}

export interface BillingOrderDto {
  order_id: string;
  product_type: 'pro_monthly' | 'pay_per_video';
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
  payer_note?: string | null;
  payment_type: string | null;
  paid_at: string | null;
  created_at: string;
}

export interface PendingAdminQrisOrderDto extends BillingOrderDto {
  creator_id: string;
  creator_display_name: string;
}

export interface QrisCheckoutDto {
  qrDataUrl: string | null;
  fallbackImageUrl: string | null;
  merchantName: string;
  amountIdr: number;
}

export interface BillingStatusDto {
  wallet: WalletSummaryDto;
  orders: BillingOrderDto[];
  plans: {
    proMonthly: {
      productType: 'pro_monthly';
      name: string;
      priceIdr: number;
      credits: number;
      durationDays: number;
      badge: string;
      description: string;
    };
    payPerVideo: {
      productType: 'pay_per_video';
      name: string;
      unitPriceIdr: number;
      allowedQuantities: readonly number[];
      maxQuantity: number;
      description: string;
    };
  };
  midtransConfigured: boolean;
  qrisConfigured?: boolean;
  qrisMerchantName?: string;
  isProduction: boolean;
  clientKey: string | null;
  snapScriptUrl: string;
}

export interface ByokKeyItemDto {
  provider:
    | 'gemini'
    | 'elevenlabs'
    | 'fish_audio'
    | 'openai'
    | 'fal'
    | 'replicate';
  label: string;
  category: 'llm' | 'tts' | 'image';
  categoryLabel: string;
  defaultModel: string;
  placeholder: string;
  setupHint: string;
  connected: boolean;
  keyHint: string | null;
  preferredModel: string | null;
  isActive: boolean;
  updatedAt: string | null;
}

export function formatRupiahId(amountIdr: number): string {
  const safe = Number.isFinite(amountIdr) ? Math.max(0, Math.round(amountIdr)) : 0;
  return `Rp${new Intl.NumberFormat('id-ID').format(safe)}`;
}

export const CREATOR_MODE_OPTIONS: ReadonlyArray<{
  value: CreatorModeValue;
  label: string;
  description: string;
}> = [
  {
    value: 'product_promo',
    label: 'Promo Produk',
    description: 'Fokus foto & video produk, harga, keunggulan, dan ajakan keranjang.',
  },
  {
    value: 'vlog_affiliate',
    label: 'Vlog Affiliate',
    description: 'Rekam video Anda sendiri dengan bantuan naskah ringkas & subtitle rapi.',
  },
  {
    value: 'faceless_ai',
    label: 'Video AI Faceless',
    description: 'Narasi suara AI + gambar visual otomatis tanpa harus tampil kamera.',
  },
];

export const AUDIO_MODE_OPTIONS: ReadonlyArray<{
  value: AudioModeValue;
  label: string;
  description: string;
}> = [
  {
    value: 'edge_tts',
    label: 'Suara AI Otomatis',
    description: 'Suara narator Bahasa Indonesia otomatis mengikuti naskah.',
  },
  {
    value: 'creator_voice_note',
    label: 'Rekam Suara Sendiri',
    description: 'Gunakan rekaman suara asli Anda agar terasa lebih personal.',
  },
  {
    value: 'silent_or_native',
    label: 'Tanpa Suara / Suara Asli',
    description: 'Cocok untuk musik tren TikTok atau suara langsung dari rekaman video.',
  },
];

export const PUBLISH_MODE_OPTIONS: ReadonlyArray<{
  value: PublishModeValue;
  label: string;
  description: string;
}> = [
  {
    value: 'notify_me',
    label: 'Kirim Notifikasi ke Saya',
    description: 'Video siap unduh & Anda unggah sendiri ke TikTok (paling aman).',
  },
  {
    value: 'auto_publish',
    label: 'Jadwalkan Otomatis (Buffer)',
    description: 'Kirim jadwal otomatis ke kanal Buffer yang terhubung.',
  },
];

export const ASSET_TYPE_OPTIONS: ReadonlyArray<{
  value: AssetTypeValue;
  label: string;
  hint: string;
}> = [
  {
    value: 'product_photo',
    label: 'Foto Produk',
    hint: 'Foto kemasan, varian warna, atau produk yang ingin dipromosikan.',
  },
  {
    value: 'character_ref',
    label: 'Referensi Karakter',
    hint: 'Foto wajah/maskot agar tampilan karakter konsisten di tiap adegan.',
  },
  {
    value: 'brand_logo',
    label: 'Logo Merek',
    hint: 'Logo toko atau merek untuk ditempatkan di video.',
  },
  {
    value: 'style_ref',
    label: 'Referensi Gaya',
    hint: 'Contoh nuansa warna atau gaya visual yang Anda sukai.',
  },
];

export const VOICE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'id-ID-GadisNeural', label: 'Gadis (Perempuan, Hangat & Ramah)' },
  { value: 'id-ID-ArdiNeural', label: 'Ardi (Laki-laki, Tegas & Jelas)' },
];

export const TIMEZONE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'Asia/Jakarta', label: 'WIB — Asia/Jakarta' },
  { value: 'Asia/Makassar', label: 'WITA — Asia/Makassar' },
  { value: 'Asia/Jayapura', label: 'WIT — Asia/Jayapura' },
];

export const JOB_STATUS_META: Record<
  JobStatusValue,
  {
    label: string;
    badgeClass: string;
    group: 'action' | 'processing' | 'ready' | 'done';
  }
> = {
  idea_received: {
    label: 'Ide Diterima',
    badgeClass: 'bg-white/[0.07] text-[#CBD5E1] border-white/12',
    group: 'processing',
  },
  awaiting_script_approval: {
    label: 'Perlu Cek Naskah',
    badgeClass: 'bg-amber-500/15 text-amber-200 border-amber-400/30',
    group: 'action',
  },
  script_ready: {
    label: 'Siap Dipakai',
    badgeClass: 'bg-sky-500/15 text-sky-200 border-sky-400/30',
    group: 'ready',
  },
  awaiting_footage: {
    label: 'Perlu Unggah Rekaman',
    badgeClass: 'bg-amber-500/15 text-amber-200 border-amber-400/30',
    group: 'action',
  },
  generating_visuals: {
    label: 'Membuat Visual',
    badgeClass: 'bg-sky-500/15 text-sky-200 border-sky-400/30',
    group: 'processing',
  },
  awaiting_visual_approval: {
    label: 'Perlu Cek Visual',
    badgeClass: 'bg-amber-500/15 text-amber-200 border-amber-400/30',
    group: 'action',
  },
  rendering_video: {
    label: 'Merender Video',
    badgeClass: 'bg-sky-500/15 text-sky-200 border-sky-400/30',
    group: 'processing',
  },
  awaiting_video_approval: {
    label: 'Perlu Cek Video',
    badgeClass: 'bg-amber-500/15 text-amber-200 border-amber-400/30',
    group: 'action',
  },
  scheduled: {
    label: 'Terjadwal',
    badgeClass: 'bg-emerald-500/15 text-emerald-200 border-emerald-400/30',
    group: 'ready',
  },
  published: {
    label: 'Sudah Terbit',
    badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40',
    group: 'done',
  },
  archived: {
    label: 'Diarsipkan',
    badgeClass: 'bg-white/[0.06] text-[#A1A9BC] border-white/10',
    group: 'done',
  },
  failed: {
    label: 'Perlu Diulang',
    badgeClass: 'bg-rose-500/15 text-rose-200 border-rose-400/35',
    group: 'action',
  },
};

export function getModeLabel(mode: CreatorModeValue): string {
  return CREATOR_MODE_OPTIONS.find((m) => m.value === mode)?.label ?? mode;
}

export function getAssetTypeLabel(assetType: AssetTypeValue): string {
  return ASSET_TYPE_OPTIONS.find((a) => a.value === assetType)?.label ?? assetType;
}

export function formatShortDateTimeId(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatExpiryLabel(
  expiresAtIso: string | null | undefined,
  nowMs: number = Date.now(),
): string {
  if (!expiresAtIso) return 'Maks. 30 menit';
  const exp = new Date(expiresAtIso);
  if (Number.isNaN(exp.getTime())) return 'Maks. 30 menit';
  const diffMin = Math.ceil((exp.getTime() - nowMs) / 60_000);
  const clock = new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(exp);
  if (diffMin > 0 && diffMin <= 60) {
    return `Berakhir ${clock} (${diffMin} mnt lagi)`;
  }
  return `Berakhir ${formatShortDateTimeId(expiresAtIso)}`;
}

export class ApiUnauthorizedError extends Error {
  constructor(message = 'Sesi login berakhir. Silakan masuk kembali.') {
    super(message);
    this.name = 'ApiUnauthorizedError';
  }
}

export class ApiHttpError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly payload?: unknown;

  constructor(
    status: number,
    message: string,
    code?: string,
    payload?: unknown,
  ) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export async function apiFetch<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      credentials: 'same-origin',
      ...init,
    });
  } catch {
    throw new Error(
      'Koneksi ke server terputus sementara. Periksa internet Anda lalu ketuk Muat Ulang.',
    );
  }

  if (res.status === 401) {
    throw new ApiUnauthorizedError();
  }

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const errMsg =
      payload &&
      typeof payload === 'object' &&
      'error' in payload &&
      typeof (payload as { error: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : `Permintaan gagal (${res.status}).`;
    const errCode =
      payload &&
      typeof payload === 'object' &&
      'code' in payload &&
      typeof (payload as { code: unknown }).code === 'string'
        ? (payload as { code: string }).code
        : undefined;
    throw new ApiHttpError(res.status, errMsg, errCode, payload);
  }

  return payload as T;
}

import { invalidateClientCache } from '@/lib/ui/client-cache';

export const ASSIST_CHANGED_EVENT = 'tch:assist-changed';

export function notifyAssistStateChanged(): void {
  invalidateClientCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ASSIST_CHANGED_EVENT));
  }
}

export const MAX_EPHEMERAL_UPLOAD_BYTES = 50 * 1024 * 1024;

export const MOTION_PRESET_OPTIONS: ReadonlyArray<{
  value: MotionPresetValue;
  label: string;
}> = [
  { value: 'zoom_in', label: 'Zoom Masuk' },
  { value: 'zoom_out', label: 'Zoom Keluar' },
  { value: 'pan_left', label: 'Geser Kiri' },
  { value: 'pan_right', label: 'Geser Kanan' },
  { value: 'static_card', label: 'Kartu Diam' },
];

export const SCENE_TRANSITION_OPTIONS: ReadonlyArray<{
  value: SceneTransitionPresetValue;
  label: string;
}> = [
  { value: 'cut', label: 'Potong Langsung (Cepat)' },
  { value: 'fade', label: 'Halus (Crossfade)' },
  { value: 'slideleft', label: 'Geser Kiri (Dinamis)' },
  { value: 'wipeleft', label: 'Sapu Layar (Wipe)' },
];

export const MOTION_TEMPLATE_OPTIONS: ReadonlyArray<{
  value: MotionCardTemplateValue;
  label: string;
}> = [
  { value: 'kinetic_hook', label: 'Hook Kinetis (Kata Bertahap)' },
  { value: 'promo_price_drop', label: 'Kartu Harga Promo (Kontras)' },
  { value: 'step_list_reveal', label: 'Daftar Poin Bertahap' },
  { value: 'editorial_quote', label: 'Kutipan Editorial' },
];

export const VIDEO_FONT_OPTIONS: ReadonlyArray<{
  value: VideoFontPresetValue;
  label: string;
  previewFamily: string;
}> = [
  {
    value: 'jakarta',
    label: 'Modern Editorial (Plus Jakarta)',
    previewFamily: 'var(--font-sans), system-ui, sans-serif',
  },
  {
    value: 'editorial_serif',
    label: 'Serif Elegan (Georgia)',
    previewFamily: 'Georgia, Cambria, "Times New Roman", serif',
  },
  {
    value: 'mono_tech',
    label: 'Mono Tech (JetBrains)',
    previewFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
  {
    value: 'clean_sans',
    label: 'Sans Tegas (Clean Bold)',
    previewFamily: '"Trebuchet MS", Arial, sans-serif',
  },
];

export const VIDEO_TEXT_SIZE_OPTIONS: ReadonlyArray<{
  value: VideoTextSizeValue;
  label: string;
}> = [
  { value: 'sm', label: 'Kecil' },
  { value: 'md', label: 'Sedang' },
  { value: 'lg', label: 'Besar' },
];

export const VIDEO_ACCENT_COLOR_PRESETS: ReadonlyArray<{
  hex: string;
  label: string;
}> = [
  { hex: '#E11D48', label: 'Merah Editorial' },
  { hex: '#F59E0B', label: 'Emas Hangat' },
  { hex: '#0EA5E9', label: 'Biru Cerah' },
  { hex: '#10B981', label: 'Hijau Emerald' },
  { hex: '#8B5CF6', label: 'Ungu Modern' },
  { hex: '#18181B', label: 'Hitam Klasik' },
];

export const VIDEO_SUBTITLE_COLOR_PRESETS: ReadonlyArray<{
  hex: string;
  label: string;
}> = [
  { hex: '#FFE500', label: 'Kuning TikTok' },
  { hex: '#FFFFFF', label: 'Putih Bersih' },
  { hex: '#38BDF8', label: 'Biru Muda' },
  { hex: '#4ADE80', label: 'Hijau Neon' },
  { hex: '#FB7185', label: 'Coral Terang' },
];

export function formatCleanCaptionForCopy(
  captionText: string | null | undefined,
  hashtags: readonly string[] | null | undefined,
): string {
  const cleanCaption = (captionText ?? '').trim();
  const normalizedTags = (hashtags ?? [])
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
    .map((tag) => (tag.startsWith('#') ? tag : `#${tag}`));
  const tagsLine = normalizedTags.join(' ');
  if (cleanCaption && tagsLine) {
    return `${cleanCaption}\n\n${tagsLine}`;
  }
  return cleanCaption || tagsLine;
}

export function parseTalkingPoints(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0);
}

export function formatMsToTimestamp(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(safeMs / 1000);
  const tenths = Math.floor((safeMs % 1000) / 100);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const el = document.createElement('textarea');
  el.value = text;
  el.setAttribute('readonly', '');
  el.style.position = 'absolute';
  el.style.left = '-9999px';
  document.body.appendChild(el);
  el.select();
  document.execCommand('copy');
  document.body.removeChild(el);
}

const BROWSER_EXTENSION_MIME_MAP: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4v: 'video/mp4',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/**
 * Resolves a browser File MIME type, falling back to extension mapping when mobile/Windows pickers emit `""`.
 */
export function resolveBrowserFileMime(
  file: { type?: string | null; name?: string | null },
  preferredKind?: 'audio' | 'video' | 'image',
): string {
  const normalizedType = (file.type || '').split(';')[0].trim().toLowerCase();
  if (normalizedType && normalizedType !== 'application/octet-stream') {
    return normalizedType;
  }

  const name = (file.name || '').trim().toLowerCase();
  const lastDot = name.lastIndexOf('.');
  if (lastDot >= 0 && lastDot < name.length - 1) {
    const ext = name.slice(lastDot + 1);
    if (ext === 'webm' && preferredKind === 'audio') {
      return 'audio/webm';
    }
    if (ext === 'mp4' && preferredKind === 'audio') {
      return 'audio/mp4';
    }
    const mapped = BROWSER_EXTENSION_MIME_MAP[ext];
    if (mapped) {
      return mapped;
    }
  }

  return normalizedType;
}

export async function uploadJobEphemeralInput(params: {
  jobId: string;
  inputType: EphemeralInputTypeValue;
  file: File;
  allowedMimePrefixes?: readonly string[];
}): Promise<{ input: JobInputDto; jobStatus: JobStatusValue }> {
  const { jobId, inputType, file, allowedMimePrefixes } = params;
  const preferredKind =
    allowedMimePrefixes?.[0] === 'audio/' ? 'audio' : 'video';
  const rawMime = resolveBrowserFileMime(file, preferredKind);
  if (!rawMime) {
    throw new Error('Tipe file tidak dikenali. Gunakan MP4, MOV, WebM, atau audio M4A/MP3/OGG.');
  }
  if (
    allowedMimePrefixes &&
    !allowedMimePrefixes.some((prefix) => rawMime.startsWith(prefix))
  ) {
    throw new Error('Format file tidak sesuai untuk unggahan ini.');
  }
  if (file.size <= 0) {
    throw new Error('File unggahan kosong. Pilih file yang valid.');
  }
  if (file.size > MAX_EPHEMERAL_UPLOAD_BYTES) {
    throw new Error(
      'Ukuran file melebihi batas maksimal 50 MB. Kompres file terlebih dahulu.',
    );
  }

  const issueRes = await apiFetch<{
    uploadUrl: string;
    token: string | null;
    storagePath: string;
    inputId: string;
  }>(`/api/jobs/${encodeURIComponent(jobId)}/inputs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'create_upload_url',
      inputType,
      mimeType: rawMime,
      fileSizeBytes: file.size,
    }),
  });

  const putRes = await fetch(issueRes.uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': rawMime,
    },
    body: file,
  });

  if (!putRes.ok) {
    throw new Error('Gagal mengunggah file ke penyimpanan sementara.');
  }

  return apiFetch<{ input: JobInputDto; jobStatus: JobStatusValue }>(
    `/api/jobs/${encodeURIComponent(jobId)}/inputs`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'confirm',
        inputId: issueRes.inputId,
        inputType,
        mimeType: rawMime,
        fileSizeBytes: file.size,
        storagePath: issueRes.storagePath,
      }),
    },
  );
}

// Fase B: 5-Platform Social OAuth & Multi-Platform Auto-Publish DTOs
export type SocialPlatformValue =
  | 'tiktok'
  | 'instagram'
  | 'facebook'
  | 'threads'
  | 'x';

export interface SocialConnectionItemDto {
  platform: SocialPlatformValue;
  label: string;
  shortLabel: string;
  description: string;
  connected: boolean;
  configured: boolean;
  username: string | null;
  displayName: string | null;
  pageId: string | null;
  tokenExpiresAt: string | null;
  supportsVideo: boolean;
  supportsCarousel: boolean;
  envHint: string;
  updatedAt: string | null;
}

export interface JobDistributionDto {
  id: string;
  job_id: string;
  platform: SocialPlatformValue;
  media_kind: 'video' | 'carousel';
  status: 'pending' | 'publishing' | 'published' | 'failed';
  external_post_id: string | null;
  external_post_url: string | null;
  caption_used: string | null;
  error_message: string | null;
  published_at: string | null;
  updated_at: string;
}

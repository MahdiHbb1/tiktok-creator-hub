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
    badgeClass: 'bg-stone-100 text-stone-700 border-stone-200',
    group: 'processing',
  },
  awaiting_script_approval: {
    label: 'Perlu Cek Naskah',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
    group: 'action',
  },
  script_ready: {
    label: 'Naskah Siap',
    badgeClass: 'bg-sky-50 text-sky-900 border-sky-200',
    group: 'ready',
  },
  awaiting_footage: {
    label: 'Perlu Unggah Rekaman',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
    group: 'action',
  },
  generating_visuals: {
    label: 'Membuat Gambar',
    badgeClass: 'bg-sky-50 text-sky-900 border-sky-200',
    group: 'processing',
  },
  awaiting_visual_approval: {
    label: 'Perlu Cek Gambar',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
    group: 'action',
  },
  rendering_video: {
    label: 'Merender Video',
    badgeClass: 'bg-sky-50 text-sky-900 border-sky-200',
    group: 'processing',
  },
  awaiting_video_approval: {
    label: 'Perlu Cek Video',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
    group: 'action',
  },
  scheduled: {
    label: 'Terjadwal',
    badgeClass: 'bg-emerald-50 text-emerald-900 border-emerald-200',
    group: 'ready',
  },
  published: {
    label: 'Sudah Terbit',
    badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
    group: 'done',
  },
  archived: {
    label: 'Diarsipkan',
    badgeClass: 'bg-stone-100 text-stone-600 border-stone-200',
    group: 'done',
  },
  failed: {
    label: 'Perlu Diulang',
    badgeClass: 'bg-rose-50 text-rose-900 border-rose-200',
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

export async function apiFetch<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
  });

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
    throw new Error(errMsg);
  }

  return payload as T;
}

export const ASSIST_CHANGED_EVENT = 'tch:assist-changed';

export function notifyAssistStateChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ASSIST_CHANGED_EVENT));
  }
}

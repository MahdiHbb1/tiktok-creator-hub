'use client';

import { useEffect, useState } from 'react';
import {
  CheckIcon,
  DocumentTextIcon,
  VideoCameraIcon,
} from '@/components/Icons';
import {
  parseTalkingPoints,
  type AudioModeValue,
  type CreatorModeValue,
} from '@/lib/ui/creator-labels';

export interface Gate1JobFields {
  title?: string | null;
  hook_text?: string | null;
  voiceover_script?: string | null;
  talking_points_json?: unknown;
  caption_text?: string | null;
  hashtags?: string[] | null;
  sound_note?: string | null;
  product_link_note?: string | null;
}

export interface Gate1SubmitPayload {
  title: string;
  hook_text: string;
  voiceover_script: string;
  talking_points_json: string[];
  caption_text: string;
  hashtags: string[];
  sound_note: string;
  product_link_note: string;
  audio_mode?: AudioModeValue;
  vlogAction?: 'script_only' | 'upload_vlog';
}

export interface Gate1ScriptReviewProps {
  mode: CreatorModeValue;
  audioMode: AudioModeValue;
  job: Gate1JobFields;
  onSubmit: (payload: Gate1SubmitPayload) => void | Promise<void>;
  onSaveDraft?: (payload: Gate1SubmitPayload) => void | Promise<void>;
  submitting?: boolean;
  savingDraft?: boolean;
}

const PRODUCT_PROMO_AUDIO_CHOICES: ReadonlyArray<{
  value: AudioModeValue;
  label: string;
  hint: string;
}> = [
  {
    value: 'silent_or_native',
    label: 'Tanpa Suara / Suara Asli TikTok',
    hint: 'Video tanpa suara narasi; tambahkan musik tren langsung di TikTok.',
  },
  {
    value: 'edge_tts',
    label: 'Suara AI (Edge TTS)',
    hint: 'Narasi otomatis Bahasa Indonesia mengikuti naskah.',
  },
  {
    value: 'creator_voice_note',
    label: 'Voice Note Asli Saya',
    hint: 'Gunakan rekaman suara Anda sendiri agar terasa natural.',
  },
];

function parseHashtagsInput(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .map((t) => (t.startsWith('#') ? t : `#${t}`));
}

export function Gate1ScriptReview({
  mode,
  audioMode,
  job,
  onSubmit,
  onSaveDraft,
  submitting = false,
  savingDraft = false,
}: Gate1ScriptReviewProps) {
  const [title, setTitle] = useState(job.title ?? '');
  const [hookText, setHookText] = useState(job.hook_text ?? '');
  const [voiceoverScript, setVoiceoverScript] = useState(
    job.voiceover_script ?? '',
  );
  const [talkingPointsText, setTalkingPointsText] = useState(
    parseTalkingPoints(job.talking_points_json).join('\n'),
  );
  const [captionText, setCaptionText] = useState(job.caption_text ?? '');
  const [hashtagsText, setHashtagsText] = useState(
    (job.hashtags ?? []).join(' '),
  );
  const [soundNote, setSoundNote] = useState(job.sound_note ?? '');
  const [productLinkNote, setProductLinkNote] = useState(
    job.product_link_note ?? '',
  );
  const [selectedAudioMode, setSelectedAudioMode] =
    useState<AudioModeValue>(audioMode);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    setTitle(job.title ?? '');
    setHookText(job.hook_text ?? '');
    setVoiceoverScript(job.voiceover_script ?? '');
    setTalkingPointsText(parseTalkingPoints(job.talking_points_json).join('\n'));
    setCaptionText(job.caption_text ?? '');
    setHashtagsText((job.hashtags ?? []).join(' '));
    setSoundNote(job.sound_note ?? '');
    setProductLinkNote(job.product_link_note ?? '');
  }, [
    job.title,
    job.hook_text,
    job.voiceover_script,
    job.talking_points_json,
    job.caption_text,
    job.hashtags,
    job.sound_note,
    job.product_link_note,
  ]);

  useEffect(() => {
    setSelectedAudioMode(audioMode);
  }, [audioMode]);

  const buildPayload = (
    vlogAction?: 'script_only' | 'upload_vlog',
  ): Gate1SubmitPayload | null => {
    setLocalError(null);
    const trimmedHook = hookText.trim();
    const trimmedCaption = captionText.trim();

    if (!trimmedHook) {
      setLocalError('Hook pembuka wajib diisi sebelum menyetujui naskah.');
      return null;
    }
    if (!trimmedCaption) {
      setLocalError('Caption TikTok wajib diisi.');
      return null;
    }

    const talkingPoints = talkingPointsText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    return {
      title: title.trim() || trimmedHook.slice(0, 80),
      hook_text: trimmedHook,
      voiceover_script: voiceoverScript.trim(),
      talking_points_json: talkingPoints,
      caption_text: trimmedCaption,
      hashtags: parseHashtagsInput(hashtagsText),
      sound_note: soundNote.trim(),
      product_link_note: productLinkNote.trim(),
      ...(mode === 'product_promo' ? { audio_mode: selectedAudioMode } : {}),
      ...(vlogAction ? { vlogAction } : {}),
    };
  };

  const handleApprove = async (vlogAction?: 'script_only' | 'upload_vlog') => {
    if (submitting || savingDraft) return;
    const payload = buildPayload(vlogAction);
    if (!payload) return;
    await onSubmit(payload);
  };

  const handleSave = async () => {
    if (!onSaveDraft || submitting || savingDraft) return;
    const payload = buildPayload();
    if (!payload) return;
    await onSaveDraft(payload);
  };

  return (
    <section
      aria-label="Tinjau Naskah Gate 1"
      className="surface-card space-y-4 rounded-[20px] p-5"
    >
      <div className="space-y-1">
        <span className="inline-flex rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
          Tahap 1 · Cek Naskah & Caption
        </span>
        <h2 className="text-lg font-bold text-[#18181B]">
          Sesuaikan Draf Sebelum Produksi
        </h2>
        <p className="text-xs leading-relaxed text-[#57534E]">
          Perbaiki kalimat hook, isi naskah, dan caption agar terdengar paling pas dengan gaya bicara Anda.
        </p>
      </div>

      {localError ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
        >
          {localError}
        </div>
      ) : null}

      <div className="space-y-3.5">
        <div className="space-y-1.5">
          <label
            htmlFor="gate1-title"
            className="block text-sm font-medium text-[#18181B]"
          >
            Judul Proyek
          </label>
          <input
            id="gate1-title"
            type="text"
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Judul singkat agar mudah dicari"
            className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2 text-sm text-[#18181B]"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="gate1-hook"
            className="block text-sm font-medium text-[#18181B]"
          >
            Hook 3 Detik Pertama
          </label>
          <textarea
            id="gate1-hook"
            rows={2}
            maxLength={500}
            value={hookText}
            onChange={(e) => setHookText(e.target.value)}
            placeholder="Kalimat pembuka yang langsung menarik perhatian"
            className="w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm leading-relaxed text-[#18181B]"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="gate1-script"
            className="block text-sm font-medium text-[#18181B]"
          >
            {mode === 'vlog_affiliate' ? 'Naskah Panduan Bicara' : 'Naskah Narasi'}
          </label>
          <textarea
            id="gate1-script"
            rows={4}
            maxLength={5000}
            value={voiceoverScript}
            onChange={(e) => setVoiceoverScript(e.target.value)}
            placeholder="Tulis naskah singkat dan alami di sini..."
            className="w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm leading-relaxed text-[#18181B]"
          />
        </div>

        {mode === 'vlog_affiliate' ? (
          <div className="space-y-1.5">
            <label
              htmlFor="gate1-talking-points"
              className="block text-sm font-medium text-[#18181B]"
            >
              Poin Teleprompter (1 baris per poin)
            </label>
            <textarea
              id="gate1-talking-points"
              rows={4}
              value={talkingPointsText}
              onChange={(e) => setTalkingPointsText(e.target.value)}
              placeholder={'Sapa penonton dengan santai\nTunjukkan keunggulan utama produk\nAjak cek keranjang kuning'}
              className="w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm leading-relaxed text-[#18181B]"
            />
          </div>
        ) : null}

        <div className="space-y-1.5">
          <label
            htmlFor="gate1-caption"
            className="block text-sm font-medium text-[#18181B]"
          >
            Caption TikTok (bersih untuk disalin)
          </label>
          <textarea
            id="gate1-caption"
            rows={3}
            maxLength={2200}
            value={captionText}
            onChange={(e) => setCaptionText(e.target.value)}
            placeholder="Caption menarik untuk audiens TikTok"
            className="w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm leading-relaxed text-[#18181B]"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="gate1-hashtags"
            className="block text-sm font-medium text-[#18181B]"
          >
            Hashtag
          </label>
          <input
            id="gate1-hashtags"
            type="text"
            value={hashtagsText}
            onChange={(e) => setHashtagsText(e.target.value)}
            placeholder="#racuntiktok #promo #tips"
            className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2 text-sm text-[#18181B]"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="gate1-sound-note"
              className="block text-xs font-medium text-[#57534E]"
            >
              Catatan Sound (internal, tidak ikut tercopy)
            </label>
            <input
              id="gate1-sound-note"
              type="text"
              maxLength={500}
              value={soundNote}
              onChange={(e) => setSoundNote(e.target.value)}
              placeholder="Contoh: Pakai sound santai / upbeat"
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm text-[#18181B]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="gate1-product-note"
              className="block text-xs font-medium text-[#57534E]"
            >
              Catatan Keranjang Kuning (internal)
            </label>
            <input
              id="gate1-product-note"
              type="text"
              maxLength={500}
              value={productLinkNote}
              onChange={(e) => setProductLinkNote(e.target.value)}
              placeholder="Contoh: Tautkan etalase no. 2"
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm text-[#18181B]"
            />
          </div>
        </div>
      </div>

      {mode === 'product_promo' ? (
        <fieldset className="space-y-2 rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] p-3.5">
          <legend className="px-1 text-xs font-bold text-[#18181B]">
            Pilihan Suara Video Promo Produk
          </legend>
          <div className="space-y-2">
            {PRODUCT_PROMO_AUDIO_CHOICES.map((opt) => {
              const inputId = `gate1-audio-${opt.value}`;
              const checked = selectedAudioMode === opt.value;
              return (
                <label
                  key={opt.value}
                  htmlFor={inputId}
                  className={`pressable flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border p-3 ${
                    checked
                      ? 'border-[#18181B] bg-white ring-1 ring-[#18181B]/10'
                      : 'border-[#E7E5E4] bg-white hover:border-[#D6D3D1]'
                  }`}
                >
                  <input
                    id={inputId}
                    type="radio"
                    name="gate1-audio-mode"
                    value={opt.value}
                    checked={checked}
                    onChange={() => setSelectedAudioMode(opt.value)}
                    className="mt-0.5 h-4 w-4 accent-[#E11D48]"
                  />
                  <span className="space-y-0.5">
                    <span className="block text-sm font-semibold text-[#18181B]">
                      {opt.label}
                    </span>
                    <span className="block text-xs text-[#57534E]">
                      {opt.hint}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}

      <div className="space-y-2.5 pt-1">
        {mode === 'vlog_affiliate' ? (
          <div className="grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              disabled={submitting || savingDraft}
              onClick={() => void handleApprove('script_only')}
              className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#18181B] bg-white px-4 py-3 text-sm font-semibold text-[#18181B] hover:bg-[#FAF9F6] disabled:opacity-60"
            >
              <DocumentTextIcon className="h-4 w-4" />
              <span>{submitting ? 'Memproses...' : 'Script & Caption Saja'}</span>
            </button>
            <button
              type="button"
              disabled={submitting || savingDraft}
              onClick={() => void handleApprove('upload_vlog')}
              className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#E11D48] px-4 py-3 text-sm font-semibold text-white hover:bg-[#BE123C] disabled:opacity-60"
            >
              <VideoCameraIcon className="h-4 w-4" />
              <span>{submitting ? 'Memproses...' : 'Unggah Video Vlog'}</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={submitting || savingDraft}
            onClick={() => void handleApprove()}
            className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#E11D48] px-4 py-3 text-sm font-bold text-white hover:bg-[#BE123C] disabled:opacity-60"
          >
            <CheckIcon className="h-4 w-4" />
            <span>
              {submitting
                ? 'Menyimpan & Melanjutkan...'
                : 'Setujui Naskah & Lanjut ke Visual'}
            </span>
          </button>
        )}

        {onSaveDraft ? (
          <button
            type="button"
            disabled={submitting || savingDraft}
            onClick={() => void handleSave()}
            className="pressable min-h-[44px] w-full rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] px-4 py-2.5 text-xs font-semibold text-[#57534E] hover:text-[#18181B] disabled:opacity-60"
          >
            {savingDraft ? 'Menyimpan perubahan...' : 'Simpan Perubahan Draf'}
          </button>
        ) : null}
      </div>
    </section>
  );
}

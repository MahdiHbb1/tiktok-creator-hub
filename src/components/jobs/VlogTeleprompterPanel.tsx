'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { PauseIcon, PlayIcon } from '@/components/Icons';
import {
  MAX_EPHEMERAL_UPLOAD_BYTES,
  resolveBrowserFileMime,
  uploadJobEphemeralInput,
  type JobInputDto,
  type JobStatusValue,
} from '@/lib/ui/creator-labels';

export interface VlogTeleprompterPanelProps {
  jobId: string;
  talkingPoints: string[];
  voiceoverScript?: string | null;
  hookText?: string | null;
  soundNote?: string | null;
  productLinkNote?: string | null;
  inputs?: JobInputDto[];
  showUpload?: boolean;
  onUploadSuccess?: (result: {
    input: JobInputDto;
    jobStatus: JobStatusValue;
  }) => void;
}

const FONT_SIZE_PRESETS = [
  { label: 'Kecil', className: 'text-base leading-relaxed' },
  { label: 'Sedang', className: 'text-xl leading-relaxed' },
  { label: 'Besar', className: 'text-2xl leading-snug' },
  { label: 'Jumbo', className: 'text-3xl leading-snug' },
] as const;

const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
]);

export function VlogTeleprompterPanel({
  jobId,
  talkingPoints,
  voiceoverScript,
  hookText,
  soundNote,
  productLinkNote,
  inputs = [],
  showUpload = true,
  onUploadSuccess,
}: VlogTeleprompterPanelProps) {
  const [fontStep, setFontStep] = useState(1);
  const [autoScrolling, setAutoScrolling] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccessMsg, setUploadSuccessMsg] = useState<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!autoScrolling) return;
    const intervalId = window.setInterval(() => {
      const container = scrollContainerRef.current;
      if (!container) return;
      container.scrollTop += 1.5;
      if (
        container.scrollTop + container.clientHeight >=
        container.scrollHeight - 2
      ) {
        setAutoScrolling(false);
      }
    }, 50);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [autoScrolling]);

  const displayPoints =
    talkingPoints.length > 0
      ? talkingPoints
      : voiceoverScript?.trim()
        ? voiceoverScript
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
        : [];

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file || uploading) return;

    setUploadError(null);
    setUploadSuccessMsg(null);

    const normalizedMime = resolveBrowserFileMime(file, 'video');
    if (!ALLOWED_VIDEO_MIMES.has(normalizedMime)) {
      setUploadError(
        'Format video harus MP4, MOV, atau WebM. Silakan pilih file video yang sesuai.',
      );
      inputEl.value = '';
      return;
    }

    if (file.size <= 0) {
      setUploadError('File video kosong. Silakan pilih file rekaman yang valid.');
      inputEl.value = '';
      return;
    }

    if (file.size > MAX_EPHEMERAL_UPLOAD_BYTES) {
      setUploadError(
        'Ukuran video melebihi batas maksimal 50 MB. Kompres video atau potong durasi seperlunya sebelum mengunggah.',
      );
      inputEl.value = '';
      return;
    }

    setUploading(true);
    try {
      const result = await uploadJobEphemeralInput({
        jobId,
        inputType: 'vlog_take',
        file,
        allowedMimePrefixes: ['video/'],
      });
      setUploadSuccessMsg(
        'Video vlog berhasil diunggah dan mulai diproses ke tahap render.',
      );
      onUploadSuccess?.(result);
    } catch (err) {
      setUploadError(
        err instanceof Error
          ? err.message
          : 'Gagal mengunggah video vlog. Silakan coba lagi.',
      );
    } finally {
      setUploading(false);
      inputEl.value = '';
    }
  };

  const vlogInputs = inputs.filter((item) => item.input_type === 'vlog_take');

  return (
    <section
      aria-label="Teleprompter Vlog"
      className="surface-card space-y-4 rounded-[20px] p-5"
    >
      <div className="space-y-1">
        <span className="inline-flex rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-900">
          Teleprompter Siap Rekam
        </span>
        <h2 className="text-lg font-bold text-[#18181B]">
          Panduan Bicara di Depan Kamera
        </h2>
        <p className="text-xs leading-relaxed text-[#57534E]">
          Atur ukuran huruf senyaman mata Anda, lalu baca poin penting secara santai.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Ukuran huruf teleprompter"
          className="flex flex-wrap gap-1.5"
        >
          {FONT_SIZE_PRESETS.map((preset, idx) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => setFontStep(idx)}
              className={`pressable min-h-[44px] rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                fontStep === idx
                  ? 'border-[#18181B] bg-[#18181B] text-white'
                  : 'border-[#E7E5E4] bg-[#FAF9F6] text-[#57534E] hover:text-[#18181B]'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setAutoScrolling((prev) => !prev)}
          className={`pressable inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold ${
            autoScrolling
              ? 'border-[#E11D48] bg-rose-50 text-[#BE123C]'
              : 'border-[#D6D3D1] bg-white text-[#18181B] hover:bg-[#FAF9F6]'
          }`}
        >
          {autoScrolling ? (
            <PauseIcon className="h-3.5 w-3.5" />
          ) : (
            <PlayIcon className="h-3.5 w-3.5" />
          )}
          <span>{autoScrolling ? 'Jeda Gulir' : 'Gulir Otomatis'}</span>
        </button>
      </div>

      <div
        ref={scrollContainerRef}
        tabIndex={0}
        aria-label="Layar gulir teleprompter"
        className="max-h-80 overflow-y-auto overscroll-y-contain rounded-2xl bg-[#18181B] p-5 text-[#FAF9F6] shadow-inner"
      >
        {hookText?.trim() ? (
          <div className="mb-4 border-b border-zinc-700 pb-3">
            <p className="text-[11px] font-semibold tracking-wide text-rose-300 uppercase">
              Hook Pembuka (3 Detik Awal)
            </p>
            <p className={`mt-1 font-bold ${FONT_SIZE_PRESETS[fontStep].className}`}>
              {hookText.trim()}
            </p>
          </div>
        ) : null}

        {displayPoints.length === 0 ? (
          <p className="text-sm text-zinc-300">
            Belum ada poin teleprompter. Anda bisa mengeditnya di tahap draf atau langsung merekam dengan gaya bebas Anda.
          </p>
        ) : (
          <ol className="space-y-4">
            {displayPoints.map((point, index) => (
              <li key={`${index}-${point.slice(0, 20)}`} className="flex gap-3">
                <span className="mt-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E11D48] text-xs font-bold text-white">
                  {index + 1}
                </span>
                <p className={`font-medium ${FONT_SIZE_PRESETS[fontStep].className}`}>
                  {point}
                </p>
              </li>
            ))}
          </ol>
        )}
      </div>

      {soundNote?.trim() || productLinkNote?.trim() ? (
        <div className="space-y-1.5 rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] p-3 text-xs text-[#57534E]">
          {soundNote?.trim() ? (
            <p>
              <strong className="text-[#18181B]">Catatan Sound:</strong>{' '}
              {soundNote.trim()}
            </p>
          ) : null}
          {productLinkNote?.trim() ? (
            <p>
              <strong className="text-[#18181B]">Keranjang Kuning:</strong>{' '}
              {productLinkNote.trim()}
            </p>
          ) : null}
        </div>
      ) : null}

      {showUpload ? (
        <div className="space-y-3 rounded-2xl border border-dashed border-[#D6D3D1] bg-[#FAF9F6] p-4">
          <div className="space-y-1">
            <label
              htmlFor="vlog-take-upload"
              className="block text-sm font-bold text-[#18181B]"
            >
              Unggah Video Vlog Utuh (MP4, MOV, WebM — maks. 50 MB)
            </label>
            <p className="text-xs leading-relaxed text-[#57534E]">
              Setelah selesai merekam di kamera HP atau aplikasi TikTok, unggah video mentahnya di sini untuk dibuatkan subtitle otomatis & frame 9:16.
            </p>
          </div>

          {uploadError ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
            >
              {uploadError}
            </div>
          ) : null}

          {uploadSuccessMsg ? (
            <div
              role="status"
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
            >
              {uploadSuccessMsg}
            </div>
          ) : null}

          <input
            id="vlog-take-upload"
            type="file"
            accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
            disabled={uploading}
            onChange={(e) => void handleFileChange(e)}
            className="block min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-white px-3 py-2 text-xs text-[#18181B] file:mr-3 file:min-h-[36px] file:rounded-lg file:border-0 file:bg-[#E11D48] file:px-3.5 file:py-1.5 file:text-xs file:font-semibold file:text-white disabled:opacity-60"
          />

          {uploading ? (
            <p className="text-xs font-semibold text-[#E11D48]">
              Mengunggah rekaman video... Mohon tunggu hingga selesai.
            </p>
          ) : null}

          {vlogInputs.length > 0 ? (
            <p className="text-[11px] text-[#57534E]">
              Rekaman tersimpan: {vlogInputs.length} file (
              {(vlogInputs[0].file_size_bytes / (1024 * 1024)).toFixed(1)} MB)
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

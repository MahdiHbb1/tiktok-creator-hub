'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  copyTextToClipboard,
  formatCleanCaptionForCopy,
  formatMsToTimestamp,
  PUBLISH_MODE_OPTIONS,
  type JobStatusValue,
  type JobSubtitleDto,
  type PublishModeValue,
} from '@/lib/ui/creator-labels';

export interface PublishFormPayload {
  provider: 'buffer' | 'manual_share';
  publishMode: PublishModeValue;
  scheduledAt: string;
}

export interface VideoPreviewAndSubtitleEditorProps {
  isAdminAssist: boolean;
  isAigc: boolean;
  videoUrl: string | null;
  durationSec?: number | null;
  jobStatus?: JobStatusValue;
  title?: string | null;
  caption: string;
  hashtags: string[];
  soundNote: string;
  productNote: string;
  bufferConnected?: boolean;
  defaultPublishMode?: PublishModeValue;
  subtitles: JobSubtitleDto[];
  onSaveSubtitles: (subtitles: JobSubtitleDto[]) => void | Promise<void>;
  onPublish: (payload: PublishFormPayload) => void | Promise<void>;
  onMarkPublished?: () => void | Promise<void>;
  onSaveStyleSample?: () => void | Promise<void>;
  renderingSubtitles?: boolean;
  publishing?: boolean;
  savingStyleSample?: boolean;
  styleSaved?: boolean;
}

function getDefaultLocalDateTime(): string {
  const target = new Date(Date.now() + 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}`;
}

export function VideoPreviewAndSubtitleEditor({
  isAdminAssist,
  isAigc,
  videoUrl,
  durationSec,
  jobStatus,
  title,
  caption,
  hashtags,
  soundNote,
  productNote,
  bufferConnected = true,
  defaultPublishMode = 'notify_me',
  subtitles,
  onSaveSubtitles,
  onPublish,
  onMarkPublished,
  onSaveStyleSample,
  renderingSubtitles = false,
  publishing = false,
  savingStyleSample = false,
  styleSaved = false,
}: VideoPreviewAndSubtitleEditorProps) {
  const [editedSubtitles, setEditedSubtitles] = useState<JobSubtitleDto[]>(() =>
    [...subtitles].sort((a, b) => a.segment_index - b.segment_index),
  );
  const [scheduledLocal, setScheduledLocal] = useState<string>(
    getDefaultLocalDateTime,
  );
  const [publishMode, setPublishMode] =
    useState<PublishModeValue>(defaultPublishMode);
  const [copiedCaption, setCopiedCaption] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setEditedSubtitles(
      [...subtitles].sort((a, b) => a.segment_index - b.segment_index),
    );
  }, [subtitles]);

  useEffect(() => {
    setPublishMode(defaultPublishMode);
  }, [defaultPublishMode]);

  const cleanCaption = useMemo(
    () => formatCleanCaptionForCopy(caption, hashtags),
    [caption, hashtags],
  );

  const handleSubtitleTextChange = (segmentIndex: number, text: string) => {
    setEditedSubtitles((prev) =>
      prev.map((seg) =>
        seg.segment_index === segmentIndex
          ? { ...seg, text, words_json: [] }
          : seg,
      ),
    );
  };

  const handleCopyCaption = async () => {
    if (!cleanCaption) return;
    try {
      await copyTextToClipboard(cleanCaption);
      setCopiedCaption(true);
      window.setTimeout(() => setCopiedCaption(false), 2500);
    } catch {
      setShareFeedback(
        'Gagal menyalin otomatis. Anda bisa menyalin teks caption secara manual di kotak atas.',
      );
    }
  };

  const triggerDownloadFallback = (url: string) => {
    const link = document.createElement('a');
    link.href = url;
    link.download = `${(title || 'tiktok-video').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.mp4`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleShareToPhone = async () => {
    setShareFeedback(null);
    if (!videoUrl) {
      setShareFeedback('Video hasil render belum tersedia untuk dibagikan.');
      return;
    }

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: title || 'Video TikTok Siap Upload',
          text: cleanCaption || undefined,
          url: videoUrl,
        });
        setShareFeedback('Menu bagikan berhasil dibuka.');
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }

    triggerDownloadFallback(videoUrl);
    setShareFeedback(
      'Perangkat tidak mendukung menu Bagikan langsung — unduhan MP4 dimulai.',
    );
  };

  const submitSchedule = async (provider: 'buffer' | 'manual_share') => {
    setFormError(null);
    if (isAdminAssist || publishing) return;

    const parsedDate = new Date(scheduledLocal);
    if (Number.isNaN(parsedDate.getTime())) {
      setFormError('Pilih tanggal dan jam jadwal publish yang valid.');
      return;
    }

    await onPublish({
      provider,
      publishMode,
      scheduledAt: parsedDate.toISOString(),
    });
  };

  const handleBufferFormSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    await submitSchedule('buffer');
  };

  const isAlreadyPublishedOrScheduled =
    jobStatus === 'published' || jobStatus === 'scheduled';

  return (
    <div className="space-y-4">
      {isAigc ? (
        <aside
          role="note"
          aria-label="Pengingat Label AIGC TikTok"
          className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950"
        >
          <p className="text-xs font-bold tracking-wide uppercase">
            Pengingat Kepatuhan TikTok (AIGC)
          </p>
          <p className="mt-1 text-xs leading-relaxed text-amber-900">
            Video ini menggunakan visual AI. Pastikan Anda mengaktifkan label{' '}
            <strong>&ldquo;AI-generated content&rdquo;</strong> saat mengunggah ke TikTok agar akun tetap aman.
          </p>
        </aside>
      ) : null}

      <section
        aria-label="Pratinjau Video Vertikal"
        className="space-y-4 rounded-2xl border border-[#E7E5E4] bg-white p-5 shadow-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-900">
              Pratinjau 9:16
            </span>
            <h2 className="mt-1 text-lg font-bold text-[#18181B]">
              Cek Video, Subtitle & Publikasi
            </h2>
          </div>
          {typeof durationSec === 'number' && durationSec > 0 ? (
            <span className="rounded-full border border-[#E7E5E4] bg-[#FAF9F6] px-2.5 py-1 text-xs font-medium text-[#57534E]">
              {Math.round(durationSec)} dtk
            </span>
          ) : null}
        </div>

        <div className="mx-auto w-full max-w-[290px] overflow-hidden rounded-2xl border border-[#E7E5E4] bg-[#18181B]">
          {videoUrl ? (
            <video
              controls
              playsInline
              preload="metadata"
              src={videoUrl}
              className="aspect-[9/16] w-full bg-black object-contain"
            />
          ) : (
            <div className="flex aspect-[9/16] items-center justify-center p-4 text-center text-xs text-zinc-300">
              Video pratinjau belum tersedia.
            </div>
          )}
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => void handleShareToPhone()}
            disabled={!videoUrl}
            className="min-h-[44px] w-full rounded-xl bg-[#18181B] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50"
          >
            📤 Bagikan ke HP
          </button>

          {videoUrl ? (
            <a
              href={videoUrl}
              download
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-4 py-2.5 text-xs font-semibold text-[#18181B] transition hover:bg-stone-100"
            >
              ⬇️ Unduh MP4
            </a>
          ) : null}
        </div>

        {shareFeedback ? (
          <p className="text-xs text-[#57534E]">{shareFeedback}</p>
        ) : null}

        {onSaveStyleSample ? (
          <button
            type="button"
            disabled={savingStyleSample || styleSaved}
            onClick={() => void onSaveStyleSample()}
            className="min-h-[44px] w-full rounded-xl border border-amber-300 bg-amber-50/70 px-4 py-2.5 text-xs font-semibold text-amber-950 transition hover:bg-amber-100 disabled:opacity-60"
          >
            {styleSaved
              ? '⭐ Tersimpan ke Contoh Gaya Anda'
              : savingStyleSample
                ? 'Menyimpan ke Gaya Saya...'
                : '⭐ Simpan ke Contoh Gaya'}
          </button>
        ) : null}
      </section>

      <section
        aria-label="Editor Subtitle"
        className="space-y-3 rounded-2xl border border-[#E7E5E4] bg-white p-5 shadow-xs"
      >
        <div className="space-y-1">
          <h3 className="text-base font-bold text-[#18181B]">
            Edit Subtitle Cepat
          </h3>
          <p className="text-xs text-[#57534E]">
            Perbaiki salah ketik pada teks subtitle, lalu tekan re-render tanpa mengulang proses gambar/suara.
          </p>
          {isAlreadyPublishedOrScheduled ? (
            <p className="text-xs font-medium text-amber-900">
              Video sudah dijadwalkan atau tayang sehingga subtitle tidak dapat diedit atau dirender ulang.
            </p>
          ) : null}
        </div>

        {editedSubtitles.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[#D6D3D1] bg-[#FAF9F6] p-3 text-xs text-[#57534E]">
            Belum ada segmen subtitle pada video ini.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {editedSubtitles.map((seg) => (
              <li
                key={seg.id ?? seg.segment_index}
                className="space-y-1.5 rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] p-3"
              >
                <div className="flex items-center justify-between text-[11px] font-medium text-[#78716C]">
                  <span>Baris #{seg.segment_index + 1}</span>
                  <span>
                    {formatMsToTimestamp(seg.start_ms)} –{' '}
                    {formatMsToTimestamp(seg.end_ms)}
                  </span>
                </div>
                <input
                  type="text"
                  aria-label={`Subtitle baris ${seg.segment_index + 1}`}
                  value={seg.text}
                  disabled={renderingSubtitles || isAlreadyPublishedOrScheduled}
                  onChange={(e) =>
                    handleSubtitleTextChange(seg.segment_index, e.target.value)
                  }
                  className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-white px-3 py-2 text-sm text-[#18181B] disabled:cursor-not-allowed disabled:opacity-60"
                />
              </li>
            ))}
          </ul>
        )}

        <button
          type="button"
          disabled={renderingSubtitles || isAlreadyPublishedOrScheduled}
          onClick={() => void onSaveSubtitles(editedSubtitles)}
          className="min-h-[44px] w-full rounded-xl border border-[#18181B] bg-white px-4 py-2.5 text-xs font-bold text-[#18181B] transition hover:bg-[#FAF9F6] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {renderingSubtitles
            ? 'Merender Ulang Subtitle...'
            : '⚡ Re-render Subtitle'}
        </button>
      </section>

      <section
        aria-label="Caption Bersih dan Checklist"
        className="space-y-3 rounded-2xl border border-[#E7E5E4] bg-white p-5 shadow-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-bold text-[#18181B]">
            Caption Siap Tempel
          </h3>
          <button
            type="button"
            onClick={() => void handleCopyCaption()}
            disabled={!cleanCaption}
            className="min-h-[44px] rounded-xl bg-[#E11D48] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#BE123C] disabled:opacity-50"
          >
            {copiedCaption ? '✓ Tersalin' : '📋 Salin Caption'}
          </button>
        </div>

        <pre className="whitespace-pre-wrap rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] p-3.5 font-sans text-xs leading-relaxed text-[#18181B]">
          {cleanCaption || 'Belum ada caption.'}
        </pre>

        {soundNote.trim() || productNote.trim() ? (
          <div className="space-y-1 rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] p-3 text-xs text-[#57534E]">
            <p className="font-semibold text-[#18181B]">
              Checklist Internal (tidak ikut tersalin):
            </p>
            {soundNote.trim() ? <p>🎵 Sound: {soundNote.trim()}</p> : null}
            {productNote.trim() ? (
              <p>🛒 Keranjang: {productNote.trim()}</p>
            ) : null}
          </div>
        ) : null}
      </section>

      <section
        aria-label="Penjadwalan dan Publikasi"
        className="space-y-4 rounded-2xl border border-[#E7E5E4] bg-white p-5 shadow-xs"
      >
        <div className="space-y-1">
          <h3 className="text-base font-bold text-[#18181B]">
            Jadwalkan & Publikasikan
          </h3>
          <p className="text-xs text-[#57534E]">
            Kirim jadwal ke Buffer atau simpan pengingat agar tidak terlewat jam tayang terbaik.
          </p>
        </div>

        {isAdminAssist ? (
          <div
            role="alert"
            className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-950"
          >
            <strong>Publish Dikunci Saat Mode Bantuan Admin:</strong> Anda sedang membantu kreator lain. Demi keamanan akun, hanya pemilik akun kreator yang dapat menekan tombol publish atau menjadwalkan ke Buffer.
          </div>
        ) : null}

        {!isAdminAssist && !bufferConnected ? (
          <div className="rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] p-3 text-xs text-[#57534E]">
            Buffer belum terhubung. Anda tetap bisa menyimpan pengingat manual, atau{' '}
            <Link
              href="/settings"
              className="font-semibold text-[#E11D48] underline"
            >
              hubungkan Buffer di Pengaturan
            </Link>
            .
          </div>
        ) : null}

        {formError ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
          >
            {formError}
          </div>
        ) : null}

        <form onSubmit={handleBufferFormSubmit} className="space-y-3">
          <div className="space-y-1.5">
            <label
              htmlFor="publish-scheduled-at"
              className="block text-xs font-semibold text-[#18181B]"
            >
              Tanggal & Jam Tayang
            </label>
            <input
              id="publish-scheduled-at"
              type="datetime-local"
              value={scheduledLocal}
              onChange={(e) => setScheduledLocal(e.target.value)}
              disabled={isAdminAssist || isAlreadyPublishedOrScheduled}
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm text-[#18181B] disabled:opacity-60"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="publish-mode-select"
              className="block text-xs font-semibold text-[#18181B]"
            >
              Cara Publikasi
            </label>
            <select
              id="publish-mode-select"
              value={publishMode}
              onChange={(e) =>
                setPublishMode(e.target.value as PublishModeValue)
              }
              disabled={isAdminAssist || isAlreadyPublishedOrScheduled}
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm text-[#18181B] disabled:opacity-60"
            >
              {PUBLISH_MODE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2 pt-1">
            <button
              type="submit"
              disabled={
                isAdminAssist ||
                publishing ||
                !bufferConnected ||
                isAlreadyPublishedOrScheduled
              }
              className="min-h-[48px] w-full rounded-xl bg-[#E11D48] px-4 py-3 text-sm font-bold text-white transition hover:bg-[#BE123C] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {publishing ? 'Menjadwalkan...' : '📅 Jadwalkan ke Buffer'}
            </button>

            <button
              type="button"
              disabled={
                isAdminAssist || publishing || isAlreadyPublishedOrScheduled
              }
              onClick={() => void submitSchedule('manual_share')}
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-white px-4 py-2.5 text-xs font-semibold text-[#18181B] transition hover:bg-[#FAF9F6] disabled:cursor-not-allowed disabled:opacity-50"
            >
              🔔 Simpan Pengingat Manual (Tanpa Buffer)
            </button>

            {jobStatus === 'scheduled' && onMarkPublished ? (
              <button
                type="button"
                disabled={isAdminAssist || publishing}
                onClick={() => void onMarkPublished()}
                className="min-h-[44px] w-full rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                ✅ Sudah Tayang di TikTok
              </button>
            ) : null}
          </div>
        </form>
      </section>
    </div>
  );
}

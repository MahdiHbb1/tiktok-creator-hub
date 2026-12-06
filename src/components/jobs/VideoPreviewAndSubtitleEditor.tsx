'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  BellIcon,
  BookmarkIcon,
  CalendarIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  MusicNoteIcon,
  ShareIcon,
  ShoppingBagIcon,
  SubtitlesIcon,
} from '@/components/Icons';
import {
  copyTextToClipboard,
  formatCleanCaptionForCopy,
  formatMsToTimestamp,
  PUBLISH_MODE_OPTIONS,
  VIDEO_FONT_OPTIONS,
  VIDEO_SUBTITLE_COLOR_PRESETS,
  VIDEO_TEXT_SIZE_OPTIONS,
  type JobStatusValue,
  type JobSubtitleDto,
  type PublishModeValue,
  type VideoFontPresetValue,
  type VideoTextSizeValue,
} from '@/lib/ui/creator-labels';

export interface PublishFormPayload {
  provider: 'buffer' | 'manual_share';
  publishMode: PublishModeValue;
  scheduledAt: string;
}

export interface SubtitleStyleOptions {
  fontPreset?: VideoFontPresetValue;
  textSize?: VideoTextSizeValue;
  subtitleColor?: string;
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
  onSaveSubtitles: (
    subtitles: JobSubtitleDto[],
    styleOpts?: SubtitleStyleOptions,
  ) => void | Promise<void>;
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
  const [subFontPreset, setSubFontPreset] =
    useState<VideoFontPresetValue>('jakarta');
  const [subTextSize, setSubTextSize] = useState<VideoTextSizeValue>('md');
  const [subColor, setSubColor] = useState<string>('#FFE500');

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
        className="surface-card space-y-4 rounded-[20px] p-5"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="inline-flex rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-900">
              Pratinjau 9:16
            </span>
            <h2 className="mt-1 text-lg font-bold text-[#18181B]">
              Cek Video, Subtitle & Publikasi
            </h2>
          </div>
          {typeof durationSec === 'number' && durationSec > 0 ? (
            <span className="font-mono-nums rounded-lg border border-[#E7E5E4] bg-[#FAF9F6] px-2.5 py-1 text-xs font-medium text-[#57534E]">
              {Math.round(durationSec)} dtk
            </span>
          ) : null}
        </div>

        <div className="media-frame mx-auto w-full max-w-[290px] overflow-hidden rounded-2xl bg-[#18181B]">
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
            className="pressable inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#18181B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
          >
            <ShareIcon className="h-3.5 w-3.5" />
            <span>Bagikan ke HP</span>
          </button>

          {videoUrl ? (
            <a
              href={videoUrl}
              download
              target="_blank"
              rel="noopener noreferrer"
              className="pressable flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-4 py-2.5 text-xs font-semibold text-[#18181B] hover:bg-stone-100"
            >
              <DownloadIcon className="h-3.5 w-3.5" />
              <span>Unduh MP4</span>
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
            className="pressable inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-amber-300/90 bg-[#FFFBF2] px-4 py-2.5 text-xs font-semibold text-amber-950 hover:bg-amber-100/70 disabled:opacity-60"
          >
            {styleSaved ? (
              <CheckIcon className="h-3.5 w-3.5" />
            ) : (
              <BookmarkIcon className="h-3.5 w-3.5" />
            )}
            <span>
              {styleSaved
                ? 'Tersimpan ke Contoh Gaya Anda'
                : savingStyleSample
                  ? 'Menyimpan ke Gaya Saya...'
                  : 'Simpan ke Contoh Gaya'}
            </span>
          </button>
        ) : null}
      </section>

      <section
        aria-label="Editor Subtitle"
        className="surface-card space-y-3 rounded-[20px] p-5"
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
                  <span className="tabular-nums">Baris #{seg.segment_index + 1}</span>
                  <span className="font-mono-nums">
                    {formatMsToTimestamp(seg.start_ms)} -{' '}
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

        <div className="space-y-2.5 rounded-[18px] border border-black/[0.06] bg-[#F4F6FA]/85 p-3">
          <p className="text-xs font-bold text-[#18181B]">
            Gaya Subtitle (Font, Ukuran & Warna)
          </p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="subtitle-font-preset"
                className="block text-[11px] font-semibold text-[#57534E]"
              >
                Font Subtitle
              </label>
              <select
                id="subtitle-font-preset"
                value={subFontPreset}
                disabled={renderingSubtitles || isAlreadyPublishedOrScheduled}
                onChange={(e) =>
                  setSubFontPreset(e.target.value as VideoFontPresetValue)
                }
                className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-white px-3 py-2 text-xs text-[#18181B] disabled:opacity-60"
              >
                {VIDEO_FONT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <span className="block text-[11px] font-semibold text-[#57534E]">
                Ukuran Subtitle
              </span>
              <div
                role="group"
                aria-label="Ukuran Subtitle"
                className="grid grid-cols-3 gap-1"
              >
                {VIDEO_TEXT_SIZE_OPTIONS.map((opt) => {
                  const active = subTextSize === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      disabled={renderingSubtitles || isAlreadyPublishedOrScheduled}
                      onClick={() => setSubTextSize(opt.value)}
                      className={`min-h-[44px] rounded-xl border px-2 py-1.5 text-xs font-bold ${
                        active
                          ? 'border-[#18181B] bg-[#18181B] text-white'
                          : 'border-[#D6D3D1] bg-white text-[#18181B]'
                      } disabled:opacity-60`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[#57534E]">
                Warna Teks Subtitle
              </span>
              <span className="font-mono text-[11px] text-[#57534E]">
                {subColor.toUpperCase()}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {VIDEO_SUBTITLE_COLOR_PRESETS.map((preset) => {
                const active = subColor.toUpperCase() === preset.hex.toUpperCase();
                return (
                  <button
                    key={preset.hex}
                    type="button"
                    aria-label={`Warna Subtitle ${preset.label}`}
                    aria-pressed={active}
                    disabled={renderingSubtitles || isAlreadyPublishedOrScheduled}
                    onClick={() => setSubColor(preset.hex)}
                    className={`pressable inline-flex h-11 w-11 items-center justify-center rounded-xl border bg-white ${
                      active
                        ? 'border-[#18181B] ring-2 ring-[#18181B]/20'
                        : 'border-black/10 hover:border-black/25'
                    } disabled:opacity-60`}
                  >
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: preset.hex }}
                      className="h-6 w-6 rounded-full border border-black/20 shadow-xs"
                    />
                  </button>
                );
              })}
              <label className="pressable inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-[#D4D4D8] bg-white px-2.5 text-[11px] font-semibold text-[#18181B]">
                <input
                  type="color"
                  aria-label="Warna Subtitle Kustom"
                  disabled={renderingSubtitles || isAlreadyPublishedOrScheduled}
                  value={subColor}
                  onChange={(e) => setSubColor(e.target.value)}
                  className="h-5 w-5 cursor-pointer rounded-full border-0 bg-transparent p-0"
                />
                <span>Kustom</span>
              </label>
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={renderingSubtitles || isAlreadyPublishedOrScheduled}
          onClick={() => {
            const hasCustomStyle =
              subFontPreset !== 'jakarta' ||
              subTextSize !== 'md' ||
              subColor.toUpperCase() !== '#FFE500';
            if (hasCustomStyle) {
              void onSaveSubtitles(editedSubtitles, {
                fontPreset: subFontPreset,
                textSize: subTextSize,
                subtitleColor: subColor,
              });
            } else {
              void onSaveSubtitles(editedSubtitles);
            }
          }}
          className="pressable inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#18181B] bg-white px-4 py-2.5 text-xs font-bold text-[#18181B] hover:bg-[#FAF9F6] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <SubtitlesIcon className="h-4 w-4" />
          <span>
            {renderingSubtitles
              ? 'Merender Ulang Subtitle...'
              : 'Re-render Subtitle'}
          </span>
        </button>
      </section>

      <section
        aria-label="Caption Bersih dan Checklist"
        className="surface-card space-y-3 rounded-[20px] p-5"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-bold text-[#18181B]">
            Caption Siap Tempel
          </h3>
          <button
            type="button"
            onClick={() => void handleCopyCaption()}
            disabled={!cleanCaption}
            className="pressable inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#18181B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
          >
            {copiedCaption ? (
              <CheckIcon className="h-3.5 w-3.5" />
            ) : (
              <CopyIcon className="h-3.5 w-3.5" />
            )}
            <span>{copiedCaption ? 'Tersalin' : 'Salin Caption'}</span>
          </button>
        </div>

        <pre className="whitespace-pre-wrap rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] p-3.5 font-sans text-xs leading-relaxed text-[#18181B]">
          {cleanCaption || 'Belum ada caption.'}
        </pre>

        {soundNote.trim() || productNote.trim() ? (
          <div className="space-y-1.5 rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] p-3 text-xs text-[#57534E]">
            <p className="font-semibold text-[#18181B]">
              Checklist Internal (tidak ikut tersalin):
            </p>
            {soundNote.trim() ? (
              <p className="flex items-start gap-2">
                <MusicNoteIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#57534E]" />
                <span>Sound: {soundNote.trim()}</span>
              </p>
            ) : null}
            {productNote.trim() ? (
              <p className="flex items-start gap-2">
                <ShoppingBagIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#57534E]" />
                <span>Keranjang: {productNote.trim()}</span>
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      <section
        aria-label="Penjadwalan dan Publikasi"
        className="surface-card space-y-4 rounded-[20px] p-5"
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
              className="font-semibold text-[#18181B] underline decoration-[#D6D3D1] underline-offset-4 hover:decoration-[#18181B]"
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
              className="tabular-nums min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm text-[#18181B] disabled:opacity-60"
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
              className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#E11D48] px-4 py-3 text-sm font-bold text-white hover:bg-[#BE123C] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CalendarIcon className="h-4 w-4" />
              <span>{publishing ? 'Menjadwalkan...' : 'Jadwalkan ke Buffer'}</span>
            </button>

            <button
              type="button"
              disabled={
                isAdminAssist || publishing || isAlreadyPublishedOrScheduled
              }
              onClick={() => void submitSchedule('manual_share')}
              className="pressable inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#D6D3D1] bg-white px-4 py-2.5 text-xs font-semibold text-[#18181B] hover:bg-[#FAF9F6] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <BellIcon className="h-3.5 w-3.5" />
              <span>Simpan Pengingat Manual (Tanpa Buffer)</span>
            </button>

            {jobStatus === 'scheduled' && onMarkPublished ? (
              <button
                type="button"
                disabled={isAdminAssist || publishing}
                onClick={() => void onMarkPublished()}
                className="pressable inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <CheckIcon className="h-4 w-4" />
                <span>Sudah Tayang di TikTok</span>
              </button>
            ) : null}
          </div>
        </form>
      </section>
    </div>
  );
}

'use client';

import { useMemo, useState } from 'react';
import { CheckIcon, CopyIcon, DownloadIcon } from '@/components/Icons';
import {
  CAROUSEL_THEMES,
  buildCarouselSlidesFromJob,
  renderCarouselSlideSvg,
  type CarouselThemeId,
} from '@/lib/media/carousel-slide';
import {
  copyTextToClipboard,
  formatCleanCaptionForCopy,
  type JobDetailDto,
  type JobSceneDto,
} from '@/lib/ui/creator-labels';

export interface CarouselPreviewPanelProps {
  job: JobDetailDto;
  scenes: JobSceneDto[];
}

async function svgStringToPngBlob(svgString: string): Promise<Blob> {
  const svgBlob = new Blob([svgString], {
    type: 'image/svg+xml;charset=utf-8',
  });
  const blobUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal merender slide carousel.'));
      el.src = blobUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas tidak tersedia di browser ini.');
    }
    ctx.drawImage(img, 0, 0, 1080, 1350);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Gagal membuat file PNG.'));
        },
        'image/png',
        0.95,
      );
    });
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CarouselPreviewPanel({
  job,
  scenes,
}: CarouselPreviewPanelProps) {
  const [themeId, setThemeId] = useState<CarouselThemeId>('obsidian_studio');
  const [activeIdx, setActiveIdx] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [copiedCaption, setCopiedCaption] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const slides = useMemo(
    () => buildCarouselSlidesFromJob(job, scenes),
    [job, scenes],
  );
  const activeSlide = slides[Math.min(activeIdx, slides.length - 1)] ?? slides[0];
  const activeSvg = useMemo(
    () => renderCarouselSlideSvg(activeSlide, themeId),
    [activeSlide, themeId],
  );
  const activePreviewDataUrl = useMemo(() => {
    const encoded = encodeURIComponent(activeSvg);
    return `data:image/svg+xml;charset=utf-8,${encoded}`;
  }, [activeSvg]);

  const cleanCaption = useMemo(
    () => formatCleanCaptionForCopy(job.caption_text, job.hashtags),
    [job.caption_text, job.hashtags],
  );

  const handleDownloadCurrent = async () => {
    if (downloading) return;
    setDownloading(true);
    setStatusMsg(null);
    try {
      const pngBlob = await svgStringToPngBlob(activeSvg);
      triggerBlobDownload(
        pngBlob,
        `carousel-slide-${String(activeSlide.slideIndex + 1).padStart(2, '0')}.png`,
      );
      setStatusMsg(`Slide ${activeSlide.slideIndex + 1} diunduh (1080×1350 PNG).`);
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : 'Gagal mengunduh slide PNG.',
      );
    } finally {
      setDownloading(false);
    }
  };

  const handleDownloadAll = async () => {
    if (downloading) return;
    setDownloading(true);
    setStatusMsg(null);
    try {
      for (const slide of slides) {
        const svg = renderCarouselSlideSvg(slide, themeId);
        const pngBlob = await svgStringToPngBlob(svg);
        triggerBlobDownload(
          pngBlob,
          `carousel-slide-${String(slide.slideIndex + 1).padStart(2, '0')}.png`,
        );
        await new Promise((r) => setTimeout(r, 180));
      }
      setStatusMsg(`Semua ${slides.length} slide berhasil diunduh (PNG 4:5).`);
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : 'Gagal mengunduh semua slide.',
      );
    } finally {
      setDownloading(false);
    }
  };

  const handleCopyCaption = async () => {
    if (!cleanCaption) return;
    await copyTextToClipboard(cleanCaption);
    setCopiedCaption(true);
    window.setTimeout(() => setCopiedCaption(false), 2500);
  };

  return (
    <section className="surface-card space-y-4 rounded-[24px] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-[#F8FAFC]">
            Foto Carousel (4:5)
          </h2>
          <p className="text-xs text-[#A1A9BC]">
            Siap unggah ke Instagram, Threads, Facebook &amp; TikTok Photo Mode.
          </p>
        </div>
        <span className="tabular-nums rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 text-xs font-semibold text-[#F8FAFC]">
          {activeSlide.slideIndex + 1} / {slides.length}
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {Object.values(CAROUSEL_THEMES).map((theme) => {
          const active = themeId === theme.id;
          return (
            <button
              key={theme.id}
              type="button"
              aria-pressed={active}
              onClick={() => setThemeId(theme.id)}
              className={`pressable min-h-[38px] rounded-full border px-3 py-1.5 text-xs font-semibold ${
                active
                  ? 'border-[#E11D48] bg-[#E11D48] text-white'
                  : 'border-white/12 bg-[#1A1E29] text-[#A1A9BC] hover:text-[#F8FAFC]'
              }`}
            >
              {theme.label}
            </button>
          );
        })}
      </div>

      <div className="overflow-hidden rounded-[20px] border border-white/10 bg-[#0B0D12]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={activePreviewDataUrl}
          alt={`Slide carousel ${activeSlide.slideIndex + 1}: ${activeSlide.headline}`}
          className="aspect-[4/5] w-full object-contain"
        />
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {slides.map((slide, idx) => (
          <button
            key={slide.slideIndex}
            type="button"
            onClick={() => setActiveIdx(idx)}
            className={`pressable min-h-[40px] shrink-0 rounded-xl border px-3 text-xs font-semibold ${
              idx === activeIdx
                ? 'border-[#F8FAFC] bg-[#F8FAFC] text-[#0B0D12]'
                : 'border-white/10 bg-[#1A1E29] text-[#A1A9BC] hover:text-[#F8FAFC]'
            }`}
          >
            Slide {idx + 1}
          </button>
        ))}
      </div>

      {statusMsg ? (
        <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-xs font-medium text-emerald-200">
          {statusMsg}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={downloading}
          onClick={() => void handleDownloadCurrent()}
          className="pressable inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#1A1E29] px-4 py-2.5 text-xs font-bold text-[#F8FAFC] hover:bg-[#232838] disabled:opacity-60"
        >
          <DownloadIcon className="h-4 w-4" />
          <span>Unduh Slide {activeSlide.slideIndex + 1}</span>
        </button>
        <button
          type="button"
          disabled={downloading}
          onClick={() => void handleDownloadAll()}
          className="pressable cta-primary inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold text-white disabled:opacity-60"
        >
          <DownloadIcon className="h-4 w-4" />
          <span>
            {downloading ? 'Menyiapkan PNG...' : `Unduh Semua (${slides.length})`}
          </span>
        </button>
      </div>

      {cleanCaption ? (
        <div className="space-y-2 rounded-[16px] border border-white/10 bg-[#0E1117] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#F8FAFC]">
              Caption Siap Salin
            </span>
            <button
              type="button"
              onClick={() => void handleCopyCaption()}
              className="pressable inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-white/10 px-3 text-xs font-semibold text-[#F8FAFC] hover:bg-white/15"
            >
              {copiedCaption ? (
                <CheckIcon className="h-3.5 w-3.5" />
              ) : (
                <CopyIcon className="h-3.5 w-3.5" />
              )}
              <span>{copiedCaption ? 'Tersalin' : 'Salin'}</span>
            </button>
          </div>
          <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#A1A9BC]">
            {cleanCaption}
          </p>
        </div>
      ) : null}
    </section>
  );
}

'use client';

import { useEffect, useMemo, useState } from 'react';
import { CheckIcon, RefreshIcon } from '@/components/Icons';

export type RenderPipelineVariant = 'idea' | 'visuals' | 'render';

interface PipelineStepDef {
  label: string;
  detail: string;
  minSec: number;
}

const VARIANT_CONFIG: Record<
  RenderPipelineVariant,
  {
    badge: string;
    heading: string;
    subtitle: string;
    targetDurationSec: number;
    defaultRefreshLabel: string;
    steps: readonly PipelineStepDef[];
  }
> = {
  idea: {
    badge: 'Menyusun Naskah',
    heading: 'Merancang Ide & Naskah...',
    subtitle:
      'Menyusun hook 3 detik, alur narasi natural, dan struktur adegan sesuai gaya kreator Anda.',
    targetDurationSec: 18,
    defaultRefreshLabel: 'Segarkan Status',
    steps: [
      {
        label: 'Membaca brief & gaya kreator',
        detail: 'Memetakan topik dan audiens',
        minSec: 0,
      },
      {
        label: 'Menulis hook & naskah inti',
        detail: 'Menjaga ritme Bahasa Indonesia natural',
        minSec: 4,
      },
      {
        label: 'Menyusun adegan & caption',
        detail: 'Menyiapkan draft untuk Anda tinjau',
        minSec: 10,
      },
    ],
  },
  visuals: {
    badge: 'Menyiapkan Visual',
    heading: 'Menyiapkan Aset & Adegan...',
    subtitle:
      'Mengatur tata letak visual 9:16 dan materi pendukung untuk tiap adegan proyek.',
    targetDurationSec: 28,
    defaultRefreshLabel: 'Segarkan Status',
    steps: [
      {
        label: 'Memilih aset & komposisi',
        detail: 'Mengunci rasio 9:16 vertikal',
        minSec: 0,
      },
      {
        label: 'Menyiapkan B-roll & motion card',
        detail: 'Mengunduh media aman beresolusi tinggi',
        minSec: 6,
      },
      {
        label: 'Menyelaraskan papan adegan',
        detail: 'Menunggu persetujuan akhir Anda',
        minSec: 16,
      },
    ],
  },
  render: {
    badge: 'Merender Video 9:16',
    heading: 'Video Anda Sedang Dirakit...',
    subtitle:
      'Worker sedang menggabungkan audio narasi AI, visual B-roll 9:16, transisi, dan subtitle secara paralel.',
    targetDurationSec: 75,
    defaultRefreshLabel: 'Cek Status Render Sekarang',
    steps: [
      {
        label: 'Audio narasi AI & sinkron waktu',
        detail: 'Gemini 3.8 Flash TTS / fallback Edge TTS',
        minSec: 0,
      },
      {
        label: 'Visual, motion card & B-roll 9:16',
        detail: 'Merakit frame tajam di worker Chromium',
        minSec: 12,
      },
      {
        label: 'Komposisi FFmpeg & subtitle dinamis',
        detail: 'Mixing audio, xfade, dan burn-in teks',
        minSec: 34,
      },
      {
        label: 'Unggah video final HD',
        detail: 'Menyiapkan tautan pratinjau & unduh',
        minSec: 56,
      },
    ],
  },
};

function formatElapsedClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function buildTelemetryPath(progressPct: number): {
  areaPath: string;
  linePath: string;
  headX: number;
  headY: number;
} {
  const width = 320;
  const baseY = 66;
  const minY = 14;
  const endX = Math.max(18, Math.min(width - 8, (progressPct / 100) * (width - 16) + 8));
  const segments = 24;
  const pts: Array<{ x: number; y: number }> = [];

  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const x = t * endX;
    // Monotonic eased climb with subtle deterministic telemetry ripples
    const ease = 1 - Math.pow(1 - t * (progressPct / 100), 1.85);
    const wave =
      Math.sin(t * Math.PI * 5) * 2.8 +
      Math.cos(t * Math.PI * 9) * 1.4;
    const rawY = baseY - ease * (baseY - minY) + (i === 0 ? 0 : wave * (1 - t * 0.25));
    const y = Math.max(minY - 2, Math.min(baseY - 2, rawY));
    pts.push({ x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) });
  }

  const lineParts = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x} ${p.y}`);
  const linePath = lineParts.join(' ');
  const last = pts[pts.length - 1];
  const areaPath = `${linePath} L${last.x} ${baseY} L0 ${baseY} Z`;

  return {
    areaPath,
    linePath,
    headX: last.x,
    headY: last.y,
  };
}

export function RenderPipelineLoader({
  variant,
  startedAtIso,
  sceneCount,
  onRefresh,
  refreshLabel,
}: {
  variant: RenderPipelineVariant;
  startedAtIso?: string | null;
  sceneCount?: number;
  onRefresh: () => void;
  refreshLabel?: string;
}) {
  const cfg = VARIANT_CONFIG[variant];
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const anchorMs = (() => {
      if (!startedAtIso) return Date.now();
      const parsed = Date.parse(startedAtIso);
      if (!Number.isFinite(parsed)) return Date.now();
      // If timestamp is very stale (> 15 min) anchor from mount to avoid instant 94% on retried jobs.
      const diff = Date.now() - parsed;
      if (diff < 0 || diff > 15 * 60_000) return Date.now();
      return parsed;
    })();

    const tick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - anchorMs) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [startedAtIso, variant]);

  // Asymptotic curve: feels responsive right away and never claims 100% until worker finishes.
  const progressPct = useMemo(() => {
    const ratio = elapsedSec / cfg.targetDurationSec;
    const curved = 1 - Math.exp(-ratio * 1.9);
    return Math.round(Math.max(8, Math.min(94, 8 + curved * 86)));
  }, [elapsedSec, cfg.targetDurationSec]);

  const activeStepIdx = useMemo(() => {
    let idx = 0;
    for (let i = 0; i < cfg.steps.length; i += 1) {
      if (elapsedSec >= cfg.steps[i].minSec) {
        idx = i;
      }
    }
    return idx;
  }, [elapsedSec, cfg.steps]);

  const chart = useMemo(() => buildTelemetryPath(progressPct), [progressPct]);
  const eqDelays = ['0ms', '140ms', '280ms', '90ms', '210ms'];

  return (
    <section
      role="status"
      aria-live="polite"
      className="surface-card space-y-4 rounded-[24px] border border-white/[0.10] p-5"
    >
      {/* Top Status & Live Timer Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/30 bg-rose-500/15 px-2.5 py-0.5 text-xs font-semibold text-rose-200">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-400" aria-hidden="true" />
            {cfg.badge}
          </span>
          <h2 className="text-base font-bold text-[#F8FAFC]">{cfg.heading}</h2>
        </div>

        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <span className="font-mono-nums rounded-lg border border-white/[0.10] bg-[#0E1117] px-2.5 py-1 text-xs font-bold text-[#F8FAFC]">
            {formatElapsedClock(elapsedSec)}
          </span>
          <div
            aria-hidden="true"
            className="flex h-4 items-end gap-[3px] px-0.5"
          >
            {eqDelays.map((delay, idx) => (
              <span
                key={idx}
                style={{ animationDelay: delay }}
                className="animate-render-eq h-full w-[3px] rounded-full bg-[#F43F5E]"
              />
            ))}
          </div>
        </div>
      </div>

      <p className="text-xs leading-relaxed text-[#A1A9BC]">{cfg.subtitle}</p>

      {/* Studio Telemetry Graph */}
      <div className="space-y-2 rounded-[16px] border border-white/[0.08] bg-[#0E1117] p-3">
        <div className="flex items-center justify-between text-[11px] font-medium text-[#A1A9BC]">
          <span>
            Aktivitas Worker{sceneCount && sceneCount > 0 ? ` · ${sceneCount} adegan` : ''}
          </span>
          <span className="font-mono-nums font-bold text-[#FDA4AF]">
            ~{progressPct}%
          </span>
        </div>

        <svg
          viewBox="0 0 320 72"
          className="h-[72px] w-full overflow-visible"
          role="img"
          aria-label={`Grafik progres render sekitar ${progressPct} persen`}
        >
          <defs>
            <linearGradient id={`renderArea-${variant}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#E11D48" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#E11D48" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Subtle horizontal guide lines */}
          <line x1="0" y1="18" x2="320" y2="18" stroke="rgba(255,255,255,0.06)" strokeDasharray="3 4" />
          <line x1="0" y1="42" x2="320" y2="42" stroke="rgba(255,255,255,0.06)" strokeDasharray="3 4" />
          <line x1="0" y1="66" x2="320" y2="66" stroke="rgba(255,255,255,0.12)" />

          {/* Filled curve & animated telemetry track */}
          <path d={chart.areaPath} fill={`url(#renderArea-${variant})`} />
          <path
            d={chart.linePath}
            fill="none"
            stroke="#F43F5E"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d={chart.linePath}
            fill="none"
            stroke="#FFE4E6"
            strokeWidth="1.2"
            strokeOpacity="0.55"
            strokeLinecap="round"
            className="animate-render-wave"
          />

          {/* Live progress head node */}
          <circle cx={chart.headX} cy={chart.headY} r="6" fill="#E11D48" fillOpacity="0.32" />
          <circle cx={chart.headX} cy={chart.headY} r="3" fill="#FFF1F2" />
        </svg>

        {/* GPU-scaled horizontal progress bar */}
        <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
          <div
            style={{
              transform: `scaleX(${progressPct / 100})`,
              transformOrigin: 'left',
              transition: 'transform 600ms var(--ease-out)',
            }}
            className="h-full w-full rounded-full bg-gradient-to-r from-[#BE123C] to-[#F43F5E]"
          />
          <div
            aria-hidden="true"
            className="animate-render-scan pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/30 to-transparent"
          />
        </div>
      </div>

      {/* Ordered Pipeline Timeline */}
      <ol className="space-y-2.5">
        {cfg.steps.map((step, idx) => {
          const isDone = idx < activeStepIdx;
          const isActive = idx === activeStepIdx;
          return (
            <li key={step.label} className="flex items-start gap-3">
              <span
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold ${
                  isDone
                    ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                    : isActive
                      ? 'border-[#F43F5E] bg-[#E11D48]/25 text-rose-100'
                      : 'border-white/[0.12] bg-[#0E1117] text-[#8B94A7]'
                }`}
              >
                {isDone ? (
                  <CheckIcon className="h-3 w-3" />
                ) : (
                  <span className="font-mono-nums">{idx + 1}</span>
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p
                  className={`text-xs font-semibold ${
                    isDone || isActive ? 'text-[#F8FAFC]' : 'text-[#8B94A7]'
                  }`}
                >
                  {step.label}
                </p>
                <p className="text-[11px] text-[#A1A9BC]">{step.detail}</p>
              </div>
            </li>
          );
        })}
      </ol>

      {/* Manual Refresh Control */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
        <button
          type="button"
          onClick={onRefresh}
          className="pressable inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/15 bg-[#1A1E29] px-4 py-2 text-xs font-semibold text-[#F8FAFC] hover:bg-[#232838]"
        >
          <RefreshIcon className="h-3.5 w-3.5" />
          <span>{refreshLabel ?? cfg.defaultRefreshLabel}</span>
        </button>
        <span className="text-[11px] text-[#A1A9BC]">
          Auto-cek setiap 8 detik
        </span>
      </div>
    </section>
  );
}

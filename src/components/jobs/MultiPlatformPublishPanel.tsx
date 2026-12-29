'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckIcon, ShareIcon } from '@/components/Icons';
import {
  apiFetch,
  type JobDistributionDto,
  type SocialConnectionItemDto,
  type SocialPlatformValue,
} from '@/lib/ui/creator-labels';

export function MultiPlatformPublishPanel({
  jobId,
  caption,
  mediaKind = 'video',
  isAdminAssist = false,
}: {
  jobId: string;
  caption: string;
  mediaKind?: 'video' | 'carousel';
  isAdminAssist?: boolean;
}) {
  const [connections, setConnections] = useState<SocialConnectionItemDto[]>([]);
  const [distributions, setDistributions] = useState<JobDistributionDto[]>([]);
  const [selected, setSelected] = useState<SocialPlatformValue[]>([]);
  const [loading, setLoading] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [connRes, distRes] = await Promise.all([
        apiFetch<{ connections: SocialConnectionItemDto[] }>(
          '/api/social/connections',
        ),
        apiFetch<{ distributions: JobDistributionDto[] }>(
          `/api/jobs/${encodeURIComponent(jobId)}/distribute`,
        ),
      ]);
      const allConns = connRes.connections ?? [];
      setConnections(allConns);
      setDistributions(distRes.distributions ?? []);
      setSelected((prev) =>
        prev.length > 0
          ? prev
          : allConns.filter((c) => c.connected).map((c) => c.platform),
      );
    } catch {
      // Soft fail so video preview remains fully interactive
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const togglePlatform = (platform: SocialPlatformValue) => {
    setSelected((prev) =>
      prev.includes(platform)
        ? prev.filter((p) => p !== platform)
        : [...prev, platform],
    );
  };

  const handlePublish = async () => {
    if (selected.length === 0 || publishing) return;
    setPublishing(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ distributions: JobDistributionDto[] }>(
        `/api/jobs/${encodeURIComponent(jobId)}/distribute`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platforms: selected,
            caption,
            mediaKind,
          }),
        },
      );
      setDistributions((prev) => {
        const map = new Map(prev.map((d) => [d.platform, d]));
        for (const item of res.distributions ?? []) {
          map.set(item.platform, item);
        }
        return [...map.values()];
      });
      const okCount = (res.distributions ?? []).filter(
        (d) => d.status === 'published',
      ).length;
      setFeedback(
        okCount > 0
          ? `Berhasil terkirim ke ${okCount} platform!`
          : 'Pengiriman belum berhasil. Periksa detail error per platform.',
      );
    } catch (err) {
      setFeedback(
        err instanceof Error
          ? err.message
          : 'Gagal mengirim ke platform yang dipilih.',
      );
    } finally {
      setPublishing(false);
    }
  };

  const connectedPlatforms = connections.filter((c) => c.connected);

  return (
    <section className="surface-card space-y-4 rounded-[24px] p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#F8FAFC]">
            Publikasi Multi-Platform
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-[#A1A9BC]">
            Kirim sekaligus ke TikTok, Instagram, Facebook, Threads, dan X yang sudah terhubung.
          </p>
        </div>
        <Link
          href="/settings#social"
          className="pressable shrink-0 rounded-lg border border-white/[0.12] bg-white/[0.06] px-2.5 py-1.5 text-xs font-semibold text-[#CBD5E1] hover:bg-white/[0.12]"
        >
          Atur Akun
        </Link>
      </div>

      {loading ? (
        <div className="h-12 animate-pulse rounded-xl bg-white/[0.05]" />
      ) : connectedPlatforms.length === 0 ? (
        <div className="rounded-[16px] border border-dashed border-white/[0.15] bg-[#0E1117] p-4 text-center">
          <p className="text-xs text-[#A1A9BC]">
            Belum ada akun sosial yang terhubung.
          </p>
          <Link
            href="/settings#social"
            className="pressable mt-2.5 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white/[0.10] px-4 py-2 text-xs font-semibold text-[#F8FAFC] hover:bg-white/[0.16]"
          >
            Hubungkan TikTok / IG / FB / Threads / X
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {connectedPlatforms.map((item) => {
              const active = selected.includes(item.platform);
              return (
                <button
                  key={item.platform}
                  type="button"
                  disabled={isAdminAssist}
                  onClick={() => togglePlatform(item.platform)}
                  className={`pressable inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'border-[#E11D48] bg-[#E11D48]/20 text-rose-100'
                      : 'border-white/[0.12] bg-[#0E1117] text-[#A1A9BC] hover:bg-white/[0.06]'
                  }`}
                >
                  {active ? <CheckIcon className="h-3.5 w-3.5 text-rose-300" /> : null}
                  <span>{item.shortLabel}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={isAdminAssist || publishing || selected.length === 0}
            onClick={() => void handlePublish()}
            className="pressable cta-primary inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[14px] px-4 py-3 text-sm font-bold text-white disabled:opacity-50"
          >
            <ShareIcon className="h-4 w-4" />
            <span>
              {publishing
                ? 'Mengirim ke Platform...'
                : `Publikasikan ke ${selected.length} Platform`}
            </span>
          </button>
        </div>
      )}

      {feedback ? (
        <p className="rounded-xl border border-white/[0.10] bg-[#0E1117] px-3 py-2 text-xs font-medium text-[#E2E8F0]">
          {feedback}
        </p>
      ) : null}

      {distributions.length > 0 ? (
        <ul className="space-y-2 border-t border-white/[0.08] pt-3">
          {distributions.map((dist) => (
            <li
              key={dist.platform}
              className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-[#0E1117] px-3 py-2 text-xs"
            >
              <div className="min-w-0">
                <span className="font-bold uppercase text-[#F8FAFC]">
                  {dist.platform}
                </span>
                {dist.error_message ? (
                  <p className="mt-0.5 text-[11px] text-rose-300">
                    {dist.error_message}
                  </p>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {dist.external_post_url ? (
                  <a
                    href={dist.external_post_url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-sky-300 underline underline-offset-2"
                  >
                    Lihat
                  </a>
                ) : null}
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                    dist.status === 'published'
                      ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                      : dist.status === 'failed'
                        ? 'border-rose-400/30 bg-rose-500/15 text-rose-200'
                        : 'border-white/[0.12] bg-white/[0.06] text-[#CBD5E1]'
                  }`}
                >
                  {dist.status === 'published'
                    ? 'Terkirim'
                    : dist.status === 'failed'
                      ? 'Gagal'
                      : 'Proses'}
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

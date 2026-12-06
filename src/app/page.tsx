'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronRightIcon, PlusIcon } from '@/components/Icons';
import {
  getCachedJson,
  setCachedJson,
} from '@/lib/ui/client-cache';
import {
  apiFetch,
  ApiUnauthorizedError,
  ASSIST_CHANGED_EVENT,
  formatShortDateTimeId,
  getModeLabel,
  JOB_STATUS_META,
  type ContentJobDto,
  type CreatorProfileDto,
  type TrendNoteDto,
} from '@/lib/ui/creator-labels';

type FilterTab = 'all' | 'action' | 'processing' | 'done';

export default function HomeDashboardPage() {
  const router = useRouter();
  const cachedProfile = getCachedJson<{ profile: CreatorProfileDto }>(
    '/api/creator/profile',
  );
  const cachedJobs = getCachedJson<{ jobs: ContentJobDto[] }>(
    '/api/jobs?limit=25',
  );
  const cachedTrends = getCachedJson<{ trends: TrendNoteDto[] }>('/api/trends');
  const hasWarmCache = Boolean(cachedProfile && cachedJobs && cachedTrends);

  const [loading, setLoading] = useState(!hasWarmCache);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [profile, setProfile] = useState<CreatorProfileDto | null>(
    cachedProfile?.profile ?? null,
  );
  const [jobs, setJobs] = useState<ContentJobDto[]>(cachedJobs?.jobs ?? []);
  const [trends, setTrends] = useState<TrendNoteDto[]>(
    cachedTrends?.trends ?? [],
  );
  const [filter, setFilter] = useState<FilterTab>('all');

  const loadDashboard = useCallback(async () => {
    setErrorMsg(null);
    try {
      const [profileRes, jobsRes, trendsRes] = await Promise.all([
        apiFetch<{ profile: CreatorProfileDto }>('/api/creator/profile'),
        apiFetch<{ jobs: ContentJobDto[] }>('/api/jobs?limit=25'),
        apiFetch<{ trends: TrendNoteDto[] }>('/api/trends'),
      ]);
      setCachedJson('/api/creator/profile', profileRes);
      setCachedJson('/api/jobs?limit=25', jobsRes);
      setCachedJson('/api/trends', trendsRes);
      setProfile(profileRes.profile);
      setJobs(jobsRes.jobs ?? []);
      setTrends(trendsRes.trends ?? []);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memuat beranda kreator.',
      );
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    const onAssistChanged = () => {
      void loadDashboard();
    };
    window.addEventListener(ASSIST_CHANGED_EVENT, onAssistChanged);
    return () => {
      window.removeEventListener(ASSIST_CHANGED_EVENT, onAssistChanged);
    };
  }, [loadDashboard]);

  const filteredJobs = useMemo(() => {
    if (filter === 'all') return jobs;
    return jobs.filter((job) => {
      const meta = JOB_STATUS_META[job.status];
      if (filter === 'action') return meta.group === 'action';
      if (filter === 'processing') return meta.group === 'processing';
      return meta.group === 'ready' || meta.group === 'done';
    });
  }, [filter, jobs]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="glass-hero h-36 animate-pulse rounded-[26px]" />
        <div className="h-12 animate-pulse rounded-[16px] bg-black/[0.06]" />
        <div className="h-44 animate-pulse rounded-[22px] bg-white/80" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="glass-hero space-y-4 rounded-[26px] p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <p className="text-[11px] font-semibold tracking-wide text-[#52525B] uppercase">
              Studio Konten
            </p>
            <h1 className="truncate text-2xl font-bold tracking-tight text-[#18181B]">
              Halo, {profile?.display_name || 'Kreator'}
            </h1>
          </div>
          <span className="tabular-nums shrink-0 rounded-full border border-black/[0.07] bg-white/80 px-3 py-1 text-xs font-semibold text-[#18181B]">
            {jobs.length} proyek
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
              profile?.telegram_linked
                ? 'border-emerald-200 bg-emerald-50/90 text-emerald-900'
                : 'border-black/[0.07] bg-white/70 text-[#52525B]'
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                profile?.telegram_linked ? 'bg-emerald-600' : 'bg-zinc-400'
              }`}
            />
            {profile?.telegram_linked
              ? 'Telegram Terhubung'
              : 'Telegram Belum Terhubung'}
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
              profile?.buffer_connected
                ? 'border-emerald-200 bg-emerald-50/90 text-emerald-900'
                : 'border-black/[0.07] bg-white/70 text-[#52525B]'
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                profile?.buffer_connected ? 'bg-emerald-600' : 'bg-zinc-400'
              }`}
            />
            {profile?.buffer_connected
              ? 'Buffer Aktif'
              : 'Mode Notifikasi Mandiri'}
          </span>
        </div>

        <Link
          href="/jobs/new"
          prefetch={true}
          className="pressable cta-primary flex min-h-[50px] w-full items-center justify-center gap-2 rounded-[16px] px-4 py-3 text-sm font-bold text-white"
        >
          <PlusIcon className="h-4 w-4" />
          <span>Buat Video Baru</span>
        </Link>
      </header>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
        >
          {errorMsg}
        </div>
      ) : null}

      {profile && !profile.onboarding_completed ? (
        <section className="space-y-2.5 rounded-[22px] border border-amber-300/90 bg-amber-50/90 p-4">
          <h2 className="text-sm font-bold text-amber-950">
            Lengkapi Profil Gaya Konten Anda
          </h2>
          <p className="text-xs leading-relaxed text-amber-900">
            Ceritakan topik dan gaya bicara Anda agar setiap draf naskah terasa pas dengan karakter akun Anda.
          </p>
          <Link
            href="/onboarding"
            className="pressable inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#18181B] px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
          >
            Mulai Panduan 3 Langkah
          </Link>
        </section>
      ) : null}

      {trends.length > 0 ? (
        <section className="surface-card space-y-2.5 rounded-[22px] p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#18181B]">
              Catatan Tren Aktif
            </h2>
            <Link
              href="/settings#trends"
              className="pressable inline-flex min-h-[44px] items-center rounded-lg px-2 text-xs font-semibold text-[#52525B] hover:text-[#18181B]"
            >
              Kelola
            </Link>
          </div>
          <ul className="space-y-2">
            {trends.slice(0, 2).map((t) => (
              <li
                key={t.id}
                className="rounded-[14px] border border-black/[0.06] bg-[#F4F6FA] px-3 py-2 text-xs text-[#18181B]"
              >
                <p className="line-clamp-2 leading-relaxed">{t.note_text}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="text-base font-bold text-[#18181B]">
            Daftar Produksi Video
          </h2>
          <span className="tabular-nums text-xs font-medium text-[#71717A]">
            {filteredJobs.length} ditampilkan
          </span>
        </div>

        <div className="flex gap-1 overflow-x-auto overscroll-x-contain rounded-[16px] bg-black/[0.045] p-1">
          {(
            [
              { key: 'all', label: 'Semua' },
              { key: 'action', label: 'Perlu Tindakan' },
              { key: 'processing', label: 'Diproses' },
              { key: 'done', label: 'Siap / Selesai' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key)}
              className={`pressable min-h-[44px] shrink-0 rounded-[12px] px-3 py-2 text-xs font-semibold ${
                filter === tab.key
                  ? 'bg-white text-[#18181B] shadow-[0_1px_4px_rgba(15,23,42,0.12)]'
                  : 'text-[#52525B] hover:text-[#18181B]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {filteredJobs.length === 0 ? (
          <div className="surface-card space-y-3 rounded-[22px] p-6 text-center">
            <p className="text-sm font-semibold text-[#18181B]">
              Belum ada proyek video di kategori ini
            </p>
            <p className="text-xs leading-relaxed text-[#52525B]">
              Kirim ide lewat tombol Buat Video Baru atau chat ke bot Telegram Anda.
            </p>
            <Link
              href="/jobs/new"
              className="pressable inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#18181B] px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
            >
              Buat Ide Pertama
            </Link>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {filteredJobs.map((job) => {
              const statusMeta = JOB_STATUS_META[job.status];
              const displayTitle =
                job.title?.trim() ||
                job.hook_text?.trim() ||
                job.input_text?.trim() ||
                'Draf Konten Baru';
              return (
                <li key={job.id}>
                  <Link
                    href={`/jobs/${job.id}`}
                    className="pressable surface-card group block rounded-[22px] p-4 hover:shadow-[0_0_0_1px_rgba(15,23,42,0.11),0_12px_28px_-16px_rgba(15,23,42,0.18)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded-lg border px-2.5 py-0.5 text-[11px] font-semibold ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                      <span className="tabular-nums text-[11px] text-[#71717A]">
                        {formatShortDateTimeId(job.updated_at || job.created_at)}
                      </span>
                    </div>
                    <p className="mt-2.5 line-clamp-2 text-sm leading-snug font-semibold text-[#18181B]">
                      {displayTitle}
                    </p>
                    <div className="mt-2.5 flex items-center justify-between text-xs text-[#52525B]">
                      <span>{getModeLabel(job.mode)}</span>
                      <span className="inline-flex items-center gap-0.5 font-semibold text-[#18181B]">
                        <span>Buka</span>
                        <ChevronRightIcon className="h-3.5 w-3.5 text-[#71717A] transition-transform duration-150 group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

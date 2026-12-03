'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronRightIcon, PlusIcon } from '@/components/Icons';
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
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [profile, setProfile] = useState<CreatorProfileDto | null>(null);
  const [jobs, setJobs] = useState<ContentJobDto[]>([]);
  const [trends, setTrends] = useState<TrendNoteDto[]>([]);
  const [filter, setFilter] = useState<FilterTab>('all');

  const loadDashboard = useCallback(async () => {
    setErrorMsg(null);
    try {
      const [profileRes, jobsRes, trendsRes] = await Promise.all([
        apiFetch<{ profile: CreatorProfileDto }>('/api/creator/profile'),
        apiFetch<{ jobs: ContentJobDto[] }>('/api/jobs?limit=25'),
        apiFetch<{ trends: TrendNoteDto[] }>('/api/trends'),
      ]);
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
        <div className="h-16 animate-pulse rounded-2xl bg-white" />
        <div className="h-14 animate-pulse rounded-2xl bg-[#E7E5E4]" />
        <div className="h-44 animate-pulse rounded-2xl bg-white" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="space-y-2.5">
        <div className="min-w-0 space-y-1">
          <h1 className="truncate text-2xl font-bold tracking-tight text-[#18181B]">
            Halo, {profile?.display_name || 'Kreator'}
          </h1>
          <div className="flex flex-wrap gap-2 pt-0.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                profile?.telegram_linked
                  ? 'border-emerald-200/90 bg-emerald-50/80 text-emerald-900'
                  : 'border-[#E7E5E4] bg-white text-[#57534E]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${
                  profile?.telegram_linked ? 'bg-emerald-600' : 'bg-[#A8A29E]'
                }`}
              />
              {profile?.telegram_linked
                ? 'Telegram Terhubung'
                : 'Telegram Belum Terhubung'}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                profile?.buffer_connected
                  ? 'border-emerald-200/90 bg-emerald-50/80 text-emerald-900'
                  : 'border-[#E7E5E4] bg-white text-[#57534E]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${
                  profile?.buffer_connected ? 'bg-emerald-600' : 'bg-[#A8A29E]'
                }`}
              />
              {profile?.buffer_connected
                ? 'Buffer Aktif'
                : 'Mode Notifikasi Mandiri'}
            </span>
          </div>
        </div>
      </header>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
        >
          {errorMsg}
        </div>
      ) : null}

      {profile && !profile.onboarding_completed ? (
        <section className="space-y-2.5 rounded-[20px] border border-amber-300/90 bg-[#FFFBF2] p-4">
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

      <section className="space-y-2.5">
        <Link
          href="/jobs/new"
          className="pressable flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[#E11D48] px-4 py-3.5 text-sm font-bold text-white shadow-[0_6px_18px_-8px_rgba(225,29,72,0.6)] hover:bg-[#BE123C]"
        >
          <PlusIcon className="h-4 w-4" />
          <span>Buat Video Baru</span>
        </Link>

        <div className="grid grid-cols-2 gap-2.5">
          <Link
            href="/assets"
            className="pressable surface-card flex min-h-[46px] items-center justify-center rounded-xl px-3 py-2.5 text-xs font-semibold text-[#18181B] hover:bg-[#FAF9F6]"
          >
            Galeri Aset
          </Link>
          <Link
            href="/settings"
            className="pressable surface-card flex min-h-[46px] items-center justify-center rounded-xl px-3 py-2.5 text-xs font-semibold text-[#18181B] hover:bg-[#FAF9F6]"
          >
            Gaya & Pengaturan
          </Link>
        </div>
      </section>

      {trends.length > 0 ? (
        <section className="surface-card space-y-2.5 rounded-[20px] p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#18181B]">
              Catatan Tren Aktif
            </h2>
            <Link
              href="/settings#trends"
              className="pressable inline-flex min-h-[44px] items-center rounded-lg px-2 text-xs font-semibold text-[#57534E] hover:text-[#18181B]"
            >
              Kelola
            </Link>
          </div>
          <ul className="space-y-2">
            {trends.slice(0, 3).map((t) => (
              <li
                key={t.id}
                className="rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] px-3 py-2.5 text-xs text-[#18181B]"
              >
                <p className="leading-relaxed">{t.note_text}</p>
                <span className="mt-1 inline-block text-[11px] text-[#78716C]">
                  {t.creator_id === null ? 'Tren bersama' : 'Catatan pribadi'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#18181B]">
            Daftar Produksi Video
          </h2>
          <span className="tabular-nums text-xs font-medium text-[#78716C]">
            {filteredJobs.length} proyek
          </span>
        </div>

        <div className="flex gap-1.5 overflow-x-auto overscroll-x-contain pb-1">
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
              className={`pressable min-h-[44px] shrink-0 rounded-xl border px-3.5 py-2 text-xs font-semibold ${
                filter === tab.key
                  ? 'border-[#18181B] bg-[#18181B] text-white'
                  : 'border-[#E7E5E4] bg-white text-[#57534E] hover:text-[#18181B]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {filteredJobs.length === 0 ? (
          <div className="space-y-3 rounded-[20px] border border-dashed border-[#D6D3D1] bg-white p-6 text-center">
            <p className="text-sm font-semibold text-[#18181B]">
              Belum ada proyek video di kategori ini
            </p>
            <p className="text-xs leading-relaxed text-[#57534E]">
              Kirim ide lewat tombol Buat Video Baru atau cukup chat ke bot Telegram Anda.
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
                    className="pressable surface-card group block rounded-[18px] p-4 hover:shadow-[0_0_0_1px_rgba(24,24,27,0.12),0_4px_12px_-6px_rgba(24,24,27,0.12)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                      <span className="tabular-nums text-[11px] text-[#78716C]">
                        {formatShortDateTimeId(job.updated_at || job.created_at)}
                      </span>
                    </div>
                    <p className="mt-2.5 line-clamp-2 text-sm leading-snug font-semibold text-[#18181B]">
                      {displayTitle}
                    </p>
                    <div className="mt-2.5 flex items-center justify-between text-xs text-[#57534E]">
                      <span>{getModeLabel(job.mode)}</span>
                      <span className="inline-flex items-center gap-0.5 font-semibold text-[#18181B]">
                        <span>Buka</span>
                        <ChevronRightIcon className="h-3.5 w-3.5 text-[#78716C] transition-transform duration-150 group-hover:translate-x-0.5" />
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

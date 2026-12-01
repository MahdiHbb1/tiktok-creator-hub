'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
    <div className="space-y-5">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-semibold tracking-wide text-[#E11D48] uppercase">
            Beranda Kreator
          </p>
          <h1 className="truncate text-2xl font-bold tracking-tight text-[#18181B]">
            Halo, {profile?.display_name || 'Kreator'}
          </h1>
          <div className="flex flex-wrap gap-2 pt-1">
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                profile?.telegram_linked
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-[#E7E5E4] bg-white text-[#57534E]'
              }`}
            >
              {profile?.telegram_linked
                ? 'Telegram Terhubung'
                : 'Telegram Belum Terhubung'}
            </span>
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                profile?.buffer_connected
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-[#E7E5E4] bg-white text-[#57534E]'
              }`}
            >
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
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4 space-y-2.5">
          <h2 className="text-sm font-bold text-amber-950">
            Lengkapi Profil Gaya Konten Anda
          </h2>
          <p className="text-xs leading-relaxed text-amber-900">
            Ceritakan topik dan gaya bicara Anda agar setiap draf naskah terasa pas dengan karakter akun Anda.
          </p>
          <Link
            href="/onboarding"
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-amber-900 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-950"
          >
            Mulai Panduan 3 Langkah
          </Link>
        </section>
      ) : null}

      <section className="space-y-2.5">
        <Link
          href="/jobs/new"
          className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[#E11D48] px-4 py-3.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#BE123C]"
        >
          <span aria-hidden="true" className="text-lg leading-none">
            +
          </span>
          <span>Buat Video Baru</span>
        </Link>

        <div className="grid grid-cols-2 gap-2.5">
          <Link
            href="/assets"
            className="flex min-h-[48px] items-center justify-center rounded-xl border border-[#E7E5E4] bg-white px-3 py-2.5 text-xs font-semibold text-[#18181B] transition hover:bg-[#FAF9F6]"
          >
            Galeri Aset
          </Link>
          <Link
            href="/settings"
            className="flex min-h-[48px] items-center justify-center rounded-xl border border-[#E7E5E4] bg-white px-3 py-2.5 text-xs font-semibold text-[#18181B] transition hover:bg-[#FAF9F6]"
          >
            Gaya & Pengaturan
          </Link>
        </div>
      </section>

      {trends.length > 0 ? (
        <section className="rounded-2xl border border-[#E7E5E4] bg-white p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#18181B]">
              Catatan Tren Aktif
            </h2>
            <Link
              href="/settings#trends"
              className="inline-flex min-h-[44px] items-center px-2 text-xs font-semibold text-[#E11D48] hover:underline"
            >
              Kelola
            </Link>
          </div>
          <ul className="space-y-2">
            {trends.slice(0, 3).map((t) => (
              <li
                key={t.id}
                className="rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] px-3 py-2 text-xs text-[#18181B]"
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
          <span className="text-xs font-medium text-[#78716C]">
            {filteredJobs.length} proyek
          </span>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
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
              className={`min-h-[44px] shrink-0 rounded-full border px-3.5 py-2 text-xs font-semibold transition ${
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
          <div className="rounded-2xl border border-dashed border-[#D6D3D1] bg-white p-6 text-center space-y-3">
            <p className="text-sm font-semibold text-[#18181B]">
              Belum ada proyek video di kategori ini
            </p>
            <p className="text-xs leading-relaxed text-[#57534E]">
              Kirim ide lewat tombol Buat Video Baru atau cukup chat ke bot Telegram Anda.
            </p>
            <Link
              href="/jobs/new"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white hover:bg-[#BE123C]"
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
                    className="block rounded-2xl border border-[#E7E5E4] bg-white p-4 transition hover:border-[#D6D3D1]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                      <span className="text-[11px] text-[#78716C]">
                        {formatShortDateTimeId(job.updated_at || job.created_at)}
                      </span>
                    </div>
                    <p className="mt-2 line-clamp-2 text-sm font-semibold text-[#18181B]">
                      {displayTitle}
                    </p>
                    <div className="mt-2 flex items-center justify-between text-xs text-[#57534E]">
                      <span>{getModeLabel(job.mode)}</span>
                      <span className="font-semibold text-[#E11D48]">
                        Buka →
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

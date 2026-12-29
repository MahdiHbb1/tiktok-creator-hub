'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BrandMark, ChevronRightIcon, PlusIcon } from '@/components/Icons';
import { PaymentModal } from '@/components/billing/PaymentModal';
import { isCarouselJob } from '@/lib/media/carousel-slide';
import {
  getCachedJson,
  invalidateClientCache,
  setCachedJson,
} from '@/lib/ui/client-cache';
import {
  apiFetch,
  ApiUnauthorizedError,
  ASSIST_CHANGED_EVENT,
  formatShortDateTimeId,
  getModeLabel,
  JOB_STATUS_META,
  type BillingStatusDto,
  type ContentJobDto,
  type CreatorProfileDto,
  type TrendNoteDto,
  type WalletSummaryDto,
} from '@/lib/ui/creator-labels';

type FilterTab = 'all' | 'action' | 'processing' | 'done';
type ExpressFormat = 'video_9_16' | 'photo_carousel';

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
  const [billingStatus, setBillingStatus] = useState<BillingStatusDto | null>(
    null,
  );
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);

  // Prompt-First Express Composer state
  const [expressFormat, setExpressFormat] =
    useState<ExpressFormat>('video_9_16');
  const [expressPrompt, setExpressPrompt] = useState('');
  const [autoRender, setAutoRender] = useState(true);
  const [creatingExpress, setCreatingExpress] = useState(false);

  const loadBillingSoft = useCallback(async () => {
    try {
      const billingRes = await apiFetch<BillingStatusDto>('/api/billing/status');
      setBillingStatus(billingRes);
    } catch {
      // Soft fail so studio dashboard stays responsive.
    }
  }, []);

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
      void loadBillingSoft();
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
  }, [router, loadBillingSoft]);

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

  const handleExpressSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (creatingExpress) return;
    const cleanPrompt = expressPrompt.trim();
    if (cleanPrompt.length < 3) {
      setErrorMsg('Tulis ide konten atau produk minimal 3 karakter dulu.');
      return;
    }

    setCreatingExpress(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch<{ job: { id: string } }>('/api/jobs/express', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: cleanPrompt,
          format: expressFormat,
          autoRender: expressFormat === 'video_9_16' ? autoRender : false,
        }),
      });
      invalidateClientCache('/api/jobs?limit=25');
      router.push(`/jobs/${res.job.id}`);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal membuat konten otomatis. Coba lagi.',
      );
      setCreatingExpress(false);
    }
  };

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
        <div className="glass-hero h-16 animate-pulse rounded-[22px]" />
        <div className="surface-card h-56 animate-pulse rounded-[26px]" />
        <div className="surface-card h-24 animate-pulse rounded-[20px]" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Compact Obsidian Header */}
      <header className="flex items-center justify-between gap-3 pt-1">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandMark className="h-9 w-9 shrink-0" />
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold tracking-tight text-[#F8FAFC]">
              {profile?.display_name
                ? `Halo, ${profile.display_name}`
                : 'Creator Studio'}
            </h1>
            <p className="text-xs text-[#A1A9BC]">
              {jobs.length} proyek tersimpan
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setPaymentModalOpen(true)}
          className="pressable inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-full border border-white/12 bg-[#13161E] px-3.5 text-xs font-semibold text-[#F8FAFC] hover:border-white/25"
        >
          <span
            aria-hidden="true"
            className={`h-2 w-2 rounded-full ${
              billingStatus?.wallet.isProActive
                ? 'bg-emerald-400'
                : 'bg-[#E11D48]'
            }`}
          />
          <span className="tabular-nums">
            {billingStatus?.wallet.isProActive
              ? `Pro · ${billingStatus.wallet.totalCreditsRemaining}`
              : `${billingStatus?.wallet.totalCreditsRemaining ?? 0} Kredit`}
          </span>
        </button>
      </header>

      {/* Hero Prompt-First Express Composer (Glass accent 1 of 2) */}
      <section
        aria-label="Buat konten cepat"
        className="glass-hero space-y-3.5 rounded-[26px] p-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Pilih format output"
            className="inline-flex rounded-full border border-white/10 bg-[#0B0D12] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={expressFormat === 'video_9_16'}
              onClick={() => setExpressFormat('video_9_16')}
              className={`pressable min-h-[34px] rounded-full px-3.5 text-xs font-semibold ${
                expressFormat === 'video_9_16'
                  ? 'bg-[#F8FAFC] text-[#0B0D12]'
                  : 'text-[#A1A9BC] hover:text-[#F8FAFC]'
              }`}
            >
              Video 9:16
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={expressFormat === 'photo_carousel'}
              onClick={() => setExpressFormat('photo_carousel')}
              className={`pressable min-h-[34px] rounded-full px-3.5 text-xs font-semibold ${
                expressFormat === 'photo_carousel'
                  ? 'bg-[#F8FAFC] text-[#0B0D12]'
                  : 'text-[#A1A9BC] hover:text-[#F8FAFC]'
              }`}
            >
              Foto Carousel
            </button>
          </div>

          <Link
            href="/jobs/new"
            prefetch={true}
            className="pressable inline-flex min-h-[36px] items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-[#A1A9BC] hover:text-[#F8FAFC]"
          >
            <span>Detail</span>
            <ChevronRightIcon className="h-3.5 w-3.5" />
          </Link>
        </div>

        <form onSubmit={handleExpressSubmit} className="space-y-3">
          <label htmlFor="express-prompt-input" className="sr-only">
            Ide konten atau produk
          </label>
          <textarea
            id="express-prompt-input"
            rows={3}
            maxLength={4000}
            value={expressPrompt}
            onChange={(e) => setExpressPrompt(e.target.value)}
            placeholder={
              expressFormat === 'photo_carousel'
                ? 'Contoh: 5 cara hemat listrik AC di rumah untuk anak kos...'
                : 'Mau buat video apa? Contoh: Review singkat botol minum tahan dingin 24 jam, gaya santai...'
            }
            className="studio-input resize-none rounded-[18px] text-sm"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            {expressFormat === 'video_9_16' ? (
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#A1A9BC]">
                <input
                  type="checkbox"
                  checked={autoRender}
                  onChange={(e) => setAutoRender(e.target.checked)}
                  className="h-4 w-4 accent-[#E11D48]"
                />
                <span>Langsung render otomatis</span>
              </label>
            ) : (
              <span className="text-xs text-[#A1A9BC]">
                4–5 slide 4:5 siap unduh (IG, Threads, FB, TikTok)
              </span>
            )}
          </div>

          <button
            type="submit"
            disabled={creatingExpress}
            className="pressable cta-primary flex min-h-[50px] w-full items-center justify-center gap-2 rounded-[16px] px-4 py-3 text-sm font-bold text-white disabled:opacity-60"
          >
            <PlusIcon className="h-4 w-4" />
            <span>
              {creatingExpress
                ? 'Menyusun Konten...'
                : expressFormat === 'photo_carousel'
                  ? 'Buat Carousel Sekarang'
                  : 'Buat & Render Otomatis'}
            </span>
          </button>
        </form>
      </section>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/35 bg-rose-500/15 px-3.5 py-2.5 text-xs font-medium text-rose-200"
        >
          {errorMsg}
        </div>
      ) : null}

      <PaymentModal
        open={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        billingStatus={billingStatus}
        onPaymentSuccess={(wallet: WalletSummaryDto) => {
          setBillingStatus((prev) => (prev ? { ...prev, wallet } : prev));
        }}
      />

      {profile && !profile.onboarding_completed ? (
        <section className="surface-card space-y-2.5 rounded-[22px] border border-amber-400/25 p-4">
          <h2 className="text-sm font-bold text-amber-200">
            Lengkapi Gaya Konten Anda
          </h2>
          <p className="text-xs leading-relaxed text-[#A1A9BC]">
            Atur topik dan gaya bicara agar naskah buatan AI terasa pas dengan karakter akun Anda.
          </p>
          <Link
            href="/onboarding"
            className="pressable inline-flex min-h-[42px] items-center justify-center rounded-xl bg-white/[0.1] px-4 py-2 text-xs font-semibold text-[#F8FAFC] hover:bg-white/[0.16]"
          >
            Mulai Panduan 3 Langkah
          </Link>
        </section>
      ) : null}

      {/* Quick Connection Status Strip */}
      <div className="flex flex-wrap gap-2">
        <Link
          href="/settings"
          className={`pressable inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium ${
            profile?.telegram_linked
              ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
              : 'border-white/10 bg-[#13161E] text-[#A1A9BC] hover:text-[#F8FAFC]'
          }`}
        >
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 rounded-full ${
              profile?.telegram_linked ? 'bg-emerald-400' : 'bg-slate-500'
            }`}
          />
          {profile?.telegram_linked
            ? 'Telegram Terhubung'
            : 'Hubungkan Telegram'}
        </Link>
        <Link
          href="/settings"
          className={`pressable inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium ${
            profile?.buffer_connected
              ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
              : 'border-white/10 bg-[#13161E] text-[#A1A9BC] hover:text-[#F8FAFC]'
          }`}
        >
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 rounded-full ${
              profile?.buffer_connected ? 'bg-emerald-400' : 'bg-slate-500'
            }`}
          />
          {profile?.buffer_connected ? 'Buffer Aktif' : 'Koneksi Sosmed'}
        </Link>
      </div>

      {trends.length > 0 ? (
        <section className="surface-card space-y-2.5 rounded-[22px] p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#F8FAFC]">
              Catatan Tren Aktif
            </h2>
            <Link
              href="/settings#trends"
              className="pressable inline-flex min-h-[36px] items-center rounded-lg px-2 text-xs font-semibold text-[#A1A9BC] hover:text-[#F8FAFC]"
            >
              Kelola
            </Link>
          </div>
          <ul className="space-y-2">
            {trends.slice(0, 2).map((t) => (
              <li
                key={t.id}
                className="rounded-[14px] border border-white/[0.06] bg-[#0E1117] px-3 py-2 text-xs text-[#CBD5E1]"
              >
                <p className="line-clamp-2 leading-relaxed">{t.note_text}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Productions List */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="text-base font-bold text-[#F8FAFC]">
            Produksi Terbaru
          </h2>
          <span className="tabular-nums text-xs font-medium text-[#A1A9BC]">
            {filteredJobs.length} item
          </span>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {(
            [
              { id: 'all', label: 'Semua' },
              { id: 'action', label: 'Perlu Aksi' },
              { id: 'processing', label: 'Diproses' },
              { id: 'done', label: 'Siap / Selesai' },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(tab.id)}
                className={`pressable min-h-[40px] shrink-0 rounded-full border px-3.5 text-xs font-semibold ${
                  active
                    ? 'border-[#F8FAFC] bg-[#F8FAFC] text-[#0B0D12]'
                    : 'border-white/10 bg-[#13161E] text-[#A1A9BC] hover:text-[#F8FAFC]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {filteredJobs.length === 0 ? (
          <div className="surface-card space-y-2 rounded-[22px] p-6 text-center">
            <p className="text-sm font-semibold text-[#F8FAFC]">
              Belum ada konten di daftar ini
            </p>
            <p className="text-xs leading-relaxed text-[#A1A9BC]">
              Tulis ide singkat di kotak atas untuk langsung membuat Video 9:16 atau Foto Carousel.
            </p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {filteredJobs.map((job) => {
              const statusMeta = JOB_STATUS_META[job.status];
              const isCarousel = isCarouselJob(
                (job as ContentJobDto & { sound_note?: string | null }).sound_note,
              );
              const displayTitle =
                job.title?.trim() ||
                job.hook_text?.trim() ||
                job.input_text?.trim() ||
                'Proyek Konten';
              return (
                <li key={job.id}>
                  <Link
                    href={`/jobs/${job.id}`}
                    prefetch={true}
                    className="pressable surface-card flex items-center justify-between gap-3 rounded-[20px] p-4 hover:bg-[#171B25]"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                        <span className="rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[11px] font-medium text-[#A1A9BC]">
                          {isCarousel ? 'Carousel' : getModeLabel(job.mode)}
                        </span>
                      </div>
                      <p className="truncate text-sm font-semibold text-[#F8FAFC]">
                        {displayTitle}
                      </p>
                      <p className="tabular-nums text-xs text-[#8B94A7]">
                        {formatShortDateTimeId(job.updated_at || job.created_at)}
                      </p>
                    </div>
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-[#A1A9BC]">
                      <ChevronRightIcon className="h-4 w-4" />
                    </span>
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

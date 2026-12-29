'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckIcon, ChevronRightIcon } from '@/components/Icons';
import {
  apiFetch,
  type SocialConnectionItemDto,
  type SocialPlatformValue,
} from '@/lib/ui/creator-labels';

function PlatformGlyph({ platform }: { platform: SocialPlatformValue }) {
  switch (platform) {
    case 'tiktok':
      return (
        <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="currentColor" aria-hidden="true">
          <path d="M16.6 5.82A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 1 1-1.82-2.47V9.79a5.69 5.69 0 1 0 4.91 5.63V8.76a7.35 7.35 0 0 0 4.29 1.38V7.05a4.28 4.28 0 0 1-3.23-1.23Z" />
        </svg>
      );
    case 'instagram':
      return (
        <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
          <circle cx="12" cy="12" r="3.8" />
          <circle cx="17.2" cy="6.8" r="0.8" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'facebook':
      return (
        <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="currentColor" aria-hidden="true">
          <path d="M13.5 21v-8.1h2.7l.4-3.2h-3.1V7.7c0-.9.3-1.6 1.6-1.6h1.7V3.2c-.3 0-1.3-.1-2.5-.1-2.4 0-4.1 1.5-4.1 4.2v2.4H7.5v3.2h2.7V21h3.3Z" />
        </svg>
      );
    case 'threads':
      return (
        <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M19 12c0-4.4-3.1-7.5-7.2-7.5-4.2 0-7.3 3.2-7.3 7.5s3.1 7.5 7.4 7.5c2.2 0 4.1-.7 5.4-2" />
          <path d="M15.8 11.7c0 2.1-1.3 3.7-3.4 3.7-1.6 0-2.8-.9-2.8-2.2 0-1.4 1.3-2.2 3.1-2.2 1.1 0 2.1.3 3 .8.3-2.1-.6-3.7-3-3.7-1.4 0-2.6.5-3.3 1.4" />
          <path d="M15.7 11.8c.2 2.2 1.2 3.2 2.5 3 1-.1 1.6-1.1 1.6-2.7" />
        </svg>
      );
    case 'x':
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">
          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.657l-5.213-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.45-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117l11.966 15.644Z" />
        </svg>
      );
  }
}

export function SocialConnectionsCard({
  isAdminAssist = false,
  isAdmin = false,
}: {
  isAdminAssist?: boolean;
  isAdmin?: boolean;
}) {
  const [connections, setConnections] = useState<SocialConnectionItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [disconnecting, setDisconnecting] = useState<SocialPlatformValue | null>(
    null,
  );
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const loadConnections = useCallback(async () => {
    try {
      const res = await apiFetch<{ connections: SocialConnectionItemDto[] }>(
        '/api/social/connections',
      );
      setConnections(res.connections ?? []);
    } catch {
      // Soft fail so settings stays usable offline/pre-migration
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConnections();
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const connected = params.get('social_connected');
      const err = params.get('social_error');
      if (connected) {
        setFeedback({
          type: 'success',
          text: `Akun ${connected.toUpperCase()} berhasil terhubung! Siap dipakai untuk publikasi 1-klik.`,
        });
      } else if (err) {
        setFeedback({
          type: 'error',
          text: err,
        });
      }
    }
  }, [loadConnections]);

  const handleDisconnect = async (platform: SocialPlatformValue) => {
    setDisconnecting(platform);
    setFeedback(null);
    try {
      const res = await apiFetch<{ connections: SocialConnectionItemDto[] }>(
        `/api/social/connections/${encodeURIComponent(platform)}`,
        { method: 'DELETE' },
      );
      setConnections(res.connections ?? []);
      setFeedback({
        type: 'success',
        text: `Koneksi ${platform.toUpperCase()} berhasil diputuskan dan tokennya dihapus.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Gagal memutuskan koneksi platform.',
      });
    } finally {
      setDisconnecting(null);
    }
  };

  const connectedCount = connections.filter((c) => c.connected).length;
  const hasUnconfigured = connections.some((c) => !c.configured);

  return (
    <section
      id="social"
      className="surface-card space-y-4 rounded-[24px] p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="text-base font-bold text-[#F8FAFC]">
            Koneksi Platform Sosial (1-Klik)
          </h2>
          <p className="text-xs leading-relaxed text-[#A1A9BC]">
            Hubungkan TikTok, Instagram, Facebook, Threads, dan X sekali klik — login ke akun masing-masing lalu otomatis terhubung.
          </p>
        </div>
        <span className="shrink-0 rounded-full border border-white/[0.12] bg-[#0E1117] px-2.5 py-1 text-xs font-semibold tabular-nums text-[#F8FAFC]">
          {connectedCount}/5 Aktif
        </span>
      </div>

      {isAdmin && hasUnconfigured ? (
        <div className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-100">
          <strong>Info Admin (cukup 1× untuk semua user):</strong> Kunci OAuth App hanya dipasang sekali di env server/Vercel oleh pemilik aplikasi — user biasa tidak perlu mengisi kunci apa pun dan cukup klik <strong>Hubungkan</strong>.
        </div>
      ) : null}

      {feedback ? (
        <div
          role="alert"
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
            feedback.type === 'success'
              ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
              : 'border-rose-400/30 bg-rose-500/15 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      {loading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-16 animate-pulse rounded-[16px] bg-white/[0.05]"
            />
          ))}
        </div>
      ) : (
        <ul className="space-y-2.5">
          {connections.map((item) => (
            <li
              key={item.platform}
              className="flex items-center justify-between gap-3 rounded-[16px] border border-white/[0.08] bg-[#0E1117] p-3.5"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                    item.connected
                      ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                      : 'border-white/[0.10] bg-[#1A1E29] text-[#F8FAFC]'
                  }`}
                >
                  <PlatformGlyph platform={item.platform} />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-sm font-bold text-[#F8FAFC]">
                      {item.label}
                    </p>
                    {item.connected ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
                        <CheckIcon className="h-3 w-3" />
                        Terhubung
                      </span>
                    ) : !item.configured ? (
                      <span className="rounded-full border border-amber-400/25 bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                        {isAdmin ? 'Butuh Setup 1×' : 'Segera Aktif'}
                      </span>
                    ) : null}
                  </div>
                  <p className="truncate text-xs text-[#A1A9BC]">
                    {item.connected
                      ? item.username
                        ? `@${item.username.replace(/^@/, '')}`
                        : item.displayName || 'Akun aktif siap publikasi'
                      : item.configured || !isAdmin
                        ? item.description
                        : `Setup server 1×: ${item.envHint}`}
                  </p>
                </div>
              </div>

              {item.connected ? (
                <button
                  type="button"
                  disabled={isAdminAssist || disconnecting === item.platform}
                  onClick={() => void handleDisconnect(item.platform)}
                  className="pressable min-h-[40px] shrink-0 rounded-xl border border-rose-400/30 bg-[#1A1E29] px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/15 disabled:opacity-50"
                >
                  {disconnecting === item.platform ? '...' : 'Putuskan'}
                </button>
              ) : !item.configured && !isAdmin ? (
                <span className="inline-flex min-h-[40px] shrink-0 items-center rounded-xl border border-white/[0.10] bg-white/[0.05] px-3.5 py-1.5 text-xs font-semibold text-[#94A3B8]">
                  Segera
                </span>
              ) : (
                <a
                  href={`/api/social/oauth/${encodeURIComponent(item.platform)}/start`}
                  aria-disabled={isAdminAssist}
                  className={`pressable inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-bold ${
                    isAdminAssist
                      ? 'pointer-events-none border border-white/[0.10] bg-white/[0.06] text-[#64748B]'
                      : item.configured
                        ? 'cta-primary text-white'
                        : 'border border-white/[0.14] bg-white/[0.08] text-[#F8FAFC] hover:bg-white/[0.14]'
                  }`}
                >
                  <span>{item.configured ? 'Hubungkan' : 'Cek Setup'}</span>
                  <ChevronRightIcon className="h-3.5 w-3.5" />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

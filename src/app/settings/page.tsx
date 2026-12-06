'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckIcon, CopyIcon } from '@/components/Icons';
import {
  getCachedJson,
  invalidateClientCache,
  setCachedJson,
} from '@/lib/ui/client-cache';
import {
  apiFetch,
  ApiUnauthorizedError,
  ASSIST_CHANGED_EVENT,
  AUDIO_MODE_OPTIONS,
  CREATOR_MODE_OPTIONS,
  formatShortDateTimeId,
  getModeLabel,
  notifyAssistStateChanged,
  PUBLISH_MODE_OPTIONS,
  TIMEZONE_OPTIONS,
  VOICE_OPTIONS,
  type AssistStatusDto,
  type AudioModeValue,
  type BufferConfigDto,
  type CreatorModeValue,
  type CreatorProfileDto,
  type PublishModeValue,
  type TrendNoteDto,
} from '@/lib/ui/creator-labels';

interface PairingResult {
  code: string;
  expiresAt: string;
  command: string;
}

export default function SettingsPage() {
  const router = useRouter();
  const cachedProfile = getCachedJson<{ profile: CreatorProfileDto }>(
    '/api/creator/profile',
  );
  const cachedBuffer = getCachedJson<BufferConfigDto>('/api/creator/buffer');
  const cachedTrends = getCachedJson<{ trends: TrendNoteDto[] }>('/api/trends');
  const cachedAssist = getCachedJson<AssistStatusDto>(
    '/api/admin/assist',
    60_000,
  );
  const hasWarmCache = Boolean(
    cachedProfile && cachedBuffer && cachedTrends && cachedAssist,
  );

  const [loading, setLoading] = useState(!hasWarmCache);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [profile, setProfile] = useState<CreatorProfileDto | null>(
    cachedProfile?.profile ?? null,
  );
  const [assist, setAssist] = useState<AssistStatusDto | null>(
    cachedAssist ?? null,
  );
  const [bufferInfo, setBufferInfo] = useState<BufferConfigDto | null>(
    cachedBuffer ?? null,
  );
  const [trends, setTrends] = useState<TrendNoteDto[]>(
    cachedTrends?.trends ?? [],
  );

  // Creator Profile & DNA form
  const [displayName, setDisplayName] = useState(
    cachedProfile?.profile.display_name || '',
  );
  const [defaultMode, setDefaultMode] = useState<CreatorModeValue>(
    cachedProfile?.profile.default_mode ?? 'product_promo',
  );
  const [defaultAudioMode, setDefaultAudioMode] = useState<AudioModeValue>(
    cachedProfile?.profile.default_audio_mode ?? 'edge_tts',
  );
  const [dailyBriefTime, setDailyBriefTime] = useState(
    (cachedProfile?.profile.daily_brief_time || '07:00').slice(0, 5),
  );
  const [timezone, setTimezone] = useState(
    cachedProfile?.profile.timezone || 'Asia/Jakarta',
  );
  const [voiceId, setVoiceId] = useState(
    cachedProfile?.profile.voice_id || 'id-ID-GadisNeural',
  );
  const [dnaMarkdown, setDnaMarkdown] = useState(
    cachedProfile?.profile.dna_markdown || '',
  );
  const [sampleInput, setSampleInput] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Admin Assist opt-in toggle
  const [allowAdminAssist, setAllowAdminAssist] = useState(
    Boolean(cachedProfile?.profile.allow_admin_assist),
  );
  const [savingAssistOptIn, setSavingAssistOptIn] = useState(false);

  // Telegram pairing
  const [pairing, setPairing] = useState<PairingResult | null>(null);
  const [pairingLoading, setPairingLoading] = useState(false);
  const [copiedCommand, setCopiedCommand] = useState(false);

  // Buffer BYOK form (token NEVER pre-filled)
  const [bufferTokenInput, setBufferTokenInput] = useState('');
  const [bufferChannelId, setBufferChannelId] = useState(
    cachedBuffer?.channelId ?? '',
  );
  const [bufferPublishMode, setBufferPublishMode] = useState<PublishModeValue>(
    cachedBuffer?.defaultPublishMode ?? 'notify_me',
  );
  const [savingBuffer, setSavingBuffer] = useState(false);

  // Trend Notes form
  const [trendText, setTrendText] = useState('');
  const [trendDays, setTrendDays] = useState(7);
  const [trendScope, setTrendScope] = useState<'private' | 'shared'>('private');
  const [savingTrend, setSavingTrend] = useState(false);
  const [deletingTrendId, setDeletingTrendId] = useState<string | null>(null);

  // Admin Assist panel actions
  const [assistingCreatorId, setAssistingCreatorId] = useState<string | null>(
    null,
  );
  const [loggingOut, setLoggingOut] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [profileRes, bufferRes, trendsRes, assistRes] = await Promise.all([
        apiFetch<{ profile: CreatorProfileDto }>('/api/creator/profile'),
        apiFetch<BufferConfigDto>('/api/creator/buffer'),
        apiFetch<{ trends: TrendNoteDto[] }>('/api/trends'),
        apiFetch<AssistStatusDto>('/api/admin/assist'),
      ]);

      setCachedJson('/api/creator/profile', profileRes);
      setCachedJson('/api/creator/buffer', bufferRes);
      setCachedJson('/api/trends', trendsRes);
      setCachedJson('/api/admin/assist', assistRes);

      const p = profileRes.profile;
      setProfile(p);
      setDisplayName(p.display_name || '');
      setDefaultMode(p.default_mode);
      setDefaultAudioMode(p.default_audio_mode);
      setDailyBriefTime((p.daily_brief_time || '07:00').slice(0, 5));
      setTimezone(p.timezone || 'Asia/Jakarta');
      setVoiceId(p.voice_id || 'id-ID-GadisNeural');
      setDnaMarkdown(p.dna_markdown || '');
      setAllowAdminAssist(p.allow_admin_assist);

      setBufferInfo(bufferRes);
      setBufferChannelId(bufferRes.channelId ?? '');
      setBufferPublishMode(bufferRes.defaultPublishMode ?? 'notify_me');
      setBufferTokenInput('');

      setTrends(trendsRes.trends ?? []);
      setAssist(assistRes);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memuat pengaturan.',
      );
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const onAssistChanged = () => {
      void loadAll();
    };
    window.addEventListener(ASSIST_CHANGED_EVENT, onAssistChanged);
    return () => {
      window.removeEventListener(ASSIST_CHANGED_EVENT, onAssistChanged);
    };
  }, [loadAll]);

  const isAdminAssist = Boolean(assist?.isAdminAssist);
  const isAdminActor = assist?.role === 'admin';

  const handleSaveProfile = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (savingProfile) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!displayName.trim()) {
      setErrorMsg('Nama tampilan tidak boleh kosong.');
      return;
    }

    setSavingProfile(true);
    try {
      const payload: Record<string, unknown> = {
        display_name: displayName.trim(),
        default_mode: defaultMode,
        default_audio_mode: defaultAudioMode,
        daily_brief_time: dailyBriefTime,
        timezone,
        voice_id: voiceId,
        dna_markdown: dnaMarkdown,
      };
      if (sampleInput.trim()) {
        payload.appendSample = sampleInput.trim();
      }

      const res = await apiFetch<{ profile: CreatorProfileDto }>(
        '/api/creator/profile',
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      setProfile(res.profile);
      setCachedJson('/api/creator/profile', res);
      setDnaMarkdown(res.profile.dna_markdown);
      setSampleInput('');
      setSuccessMsg('Profil dan panduan gaya konten berhasil disimpan.');
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyimpan profil.',
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleToggleAdminAssist = async (nextVal: boolean) => {
    if (isAdminAssist || savingAssistOptIn) return;
    setSavingAssistOptIn(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiFetch<{ profile: CreatorProfileDto }>(
        '/api/creator/profile',
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ allow_admin_assist: nextVal }),
        },
      );
      setAllowAdminAssist(res.profile.allow_admin_assist);
      setProfile(res.profile);
      setSuccessMsg(
        res.profile.allow_admin_assist
          ? 'Izin Bantuan Admin diaktifkan.'
          : 'Izin Bantuan Admin dimatikan.',
      );
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal mengubah izin Bantuan Admin.',
      );
    } finally {
      setSavingAssistOptIn(false);
    }
  };

  const handleGeneratePairing = async () => {
    if (isAdminAssist || pairingLoading) return;
    setPairingLoading(true);
    setErrorMsg(null);
    setCopiedCommand(false);
    try {
      const res = await apiFetch<PairingResult>('/api/creator/telegram-pair', {
        method: 'POST',
      });
      setPairing(res);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal membuat kode Telegram.',
      );
    } finally {
      setPairingLoading(false);
    }
  };

  const handleCopyCommand = async () => {
    if (!pairing) return;
    try {
      await navigator.clipboard.writeText(pairing.command);
      setCopiedCommand(true);
    } catch {
      setCopiedCommand(false);
    }
  };

  const handleSaveBuffer = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isAdminAssist || savingBuffer) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!bufferChannelId.trim()) {
      setErrorMsg('Channel ID Buffer wajib diisi.');
      return;
    }
    if (!bufferInfo?.connected && !bufferTokenInput.trim()) {
      setErrorMsg('Masukkan Token API Buffer untuk menghubungkan pertama kali.');
      return;
    }

    setSavingBuffer(true);
    try {
      const payload: Record<string, unknown> = {
        channelId: bufferChannelId.trim(),
        defaultPublishMode: bufferPublishMode,
      };
      if (bufferTokenInput.trim()) {
        payload.rawToken = bufferTokenInput.trim();
      }

      const saved = await apiFetch<BufferConfigDto>('/api/creator/buffer', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      setBufferInfo(saved);
      setCachedJson('/api/creator/buffer', saved);
      setBufferTokenInput('');
      setSuccessMsg('Pengaturan Buffer terenkripsi berhasil disimpan.');
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyimpan pengaturan Buffer.',
      );
    } finally {
      setSavingBuffer(false);
    }
  };

  const handleDisconnectBuffer = async () => {
    if (isAdminAssist || savingBuffer) return;
    setSavingBuffer(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiFetch<BufferConfigDto>('/api/creator/buffer', {
        method: 'DELETE',
      });
      setBufferInfo(res);
      setBufferChannelId('');
      setBufferTokenInput('');
      setSuccessMsg('Koneksi Buffer telah diputuskan.');
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memutuskan Buffer.',
      );
    } finally {
      setSavingBuffer(false);
    }
  };

  const handleAddTrend = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (savingTrend) return;
    if (!trendText.trim()) {
      setErrorMsg('Isi catatan tren tidak boleh kosong.');
      return;
    }

    setSavingTrend(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiFetch<{ trend: TrendNoteDto }>('/api/trends', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          noteText: trendText.trim(),
          expiresInDays: trendDays,
          scope: isAdminActor && !isAdminAssist ? trendScope : 'private',
        }),
      });
      setTrends((prev) => [res.trend, ...prev]);
      invalidateClientCache('/api/trends');
      setTrendText('');
      setSuccessMsg('Catatan tren ditambahkan.');
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menambahkan catatan tren.',
      );
    } finally {
      setSavingTrend(false);
    }
  };

  const handleDeleteTrend = async (id: string) => {
    if (deletingTrendId) return;
    setDeletingTrendId(id);
    setErrorMsg(null);
    try {
      await apiFetch(`/api/trends?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      setTrends((prev) => prev.filter((item) => item.id !== id));
      invalidateClientCache('/api/trends');
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menghapus catatan tren.',
      );
    } finally {
      setDeletingTrendId(null);
    }
  };

  const handleStartAssist = async (targetCreatorId: string) => {
    if (assistingCreatorId) return;
    setAssistingCreatorId(targetCreatorId);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await apiFetch('/api/admin/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetCreatorId }),
      });
      notifyAssistStateChanged();
      router.refresh();
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memulai Mode Bantuan.',
      );
    } finally {
      setAssistingCreatorId(null);
    }
  };

  const handleStopAssist = async () => {
    setErrorMsg(null);
    try {
      await apiFetch('/api/admin/assist', { method: 'DELETE' });
      notifyAssistStateChanged();
      router.refresh();
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal keluar Mode Bantuan.',
      );
    }
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
      });
      notifyAssistStateChanged();
      router.replace('/login');
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-12 animate-pulse rounded-2xl bg-white" />
        <div className="h-56 animate-pulse rounded-2xl bg-white" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-[#18181B]">
          Gaya Konten & Integrasi
        </h1>
        <p className="text-sm leading-relaxed text-[#57534E]">
          Atur karakter naskah, sambungkan Telegram, Buffer, dan izin bantuan admin.
        </p>
      </header>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
        >
          {errorMsg}
        </div>
      ) : null}

      {successMsg ? (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
        >
          {successMsg}
        </div>
      ) : null}

      {/* 1. Profil & Creator DNA */}
      <form
        onSubmit={handleSaveProfile}
        className="surface-card space-y-4 rounded-[20px] p-5"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#18181B]">
            Profil & Panduan Gaya Konten
          </h2>
          <Link
            href="/onboarding"
            className="pressable inline-flex min-h-[44px] items-center rounded-lg px-2 text-xs font-semibold text-[#57534E] hover:text-[#18181B]"
          >
            Panduan Ulang
          </Link>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="set-display-name"
            className="block text-sm font-medium text-[#18181B]"
          >
            Nama Tampilan
          </label>
          <input
            id="set-display-name"
            type="text"
            maxLength={80}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2 text-sm"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="set-default-mode"
              className="block text-sm font-medium text-[#18181B]"
            >
              Mode Video Default
            </label>
            <select
              id="set-default-mode"
              value={defaultMode}
              onChange={(e) =>
                setDefaultMode(e.target.value as CreatorModeValue)
              }
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm"
            >
              {CREATOR_MODE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="set-audio-mode"
              className="block text-sm font-medium text-[#18181B]"
            >
              Suara Default
            </label>
            <select
              id="set-audio-mode"
              value={defaultAudioMode}
              onChange={(e) =>
                setDefaultAudioMode(e.target.value as AudioModeValue)
              }
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm"
            >
              {AUDIO_MODE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="set-voice-id"
            className="block text-sm font-medium text-[#18181B]"
          >
            Pilihan Suara AI Indonesia
          </label>
          <select
            id="set-voice-id"
            value={voiceId}
            onChange={(e) => setVoiceId(e.target.value)}
            className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm"
          >
            {VOICE_OPTIONS.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label
              htmlFor="set-brief-time"
              className="block text-sm font-medium text-[#18181B]"
            >
              Jam Ringkasan Pagi
            </label>
            <input
              id="set-brief-time"
              type="time"
              value={dailyBriefTime}
              onChange={(e) => setDailyBriefTime(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="set-timezone"
              className="block text-sm font-medium text-[#18181B]"
            >
              Zona Waktu
            </label>
            <select
              id="set-timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm"
            >
              {TIMEZONE_OPTIONS.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="set-dna"
            className="block text-sm font-medium text-[#18181B]"
          >
            Panduan Gaya & Karakteristik Konten
          </label>
          <textarea
            id="set-dna"
            rows={5}
            value={dnaMarkdown}
            onChange={(e) => setDnaMarkdown(e.target.value)}
            placeholder="Jelaskan topik, audiens, gaya bicara, dan ciri khas konten Anda..."
            className="w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm leading-relaxed"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="set-sample"
            className="block text-sm font-medium text-[#18181B]"
          >
            Tambah Contoh Kalimat / Caption Baru (opsional)
          </label>
          <input
            id="set-sample"
            type="text"
            maxLength={1000}
            value={sampleInput}
            onChange={(e) => setSampleInput(e.target.value)}
            placeholder="Tempel contoh kalimat pembuka atau caption yang ingin ditambahkan"
            className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2 text-sm"
          />
        </div>

        <button
          type="submit"
          disabled={savingProfile}
          className="pressable min-h-[48px] w-full rounded-xl bg-[#E11D48] px-4 py-3 text-sm font-semibold text-white hover:bg-[#BE123C] disabled:opacity-60"
        >
          {savingProfile ? 'Menyimpan...' : 'Simpan Profil & Gaya'}
        </button>
      </form>

      {/* 2. Integrasi Telegram */}
      <section className="surface-card space-y-3.5 rounded-[20px] p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#18181B]">
            Integrasi Bot Telegram
          </h2>
          <span
            className={`inline-flex rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${
              profile?.telegram_linked
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-[#E7E5E4] bg-[#FAF9F6] text-[#57534E]'
            }`}
          >
            {profile?.telegram_linked ? 'Terhubung' : 'Belum Terhubung'}
          </span>
        </div>

        <p className="text-xs leading-relaxed text-[#57534E]">
          Kirim ide video, rekaman suara, atau video pendek langsung lewat chat Telegram setelah akun terhubung.
        </p>

        {isAdminAssist ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
            Pembuatan kode pairing Telegram dinonaktifkan selama Mode Bantuan Admin aktif.
          </p>
        ) : (
          <>
            <button
              type="button"
              onClick={handleGeneratePairing}
              disabled={pairingLoading}
              className="pressable min-h-[44px] w-full rounded-xl bg-[#18181B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-60"
            >
              {pairingLoading
                ? 'Membuat kode...'
                : 'Buat Kode Pairing Telegram (/link)'}
            </button>

            {pairing ? (
              <div className="space-y-2 rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] p-3.5">
                <p className="text-xs text-[#57534E]">
                  Kirim pesan ini ke bot Telegram Anda dalam 10 menit:
                </p>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[#D6D3D1] bg-white px-3 py-1.5">
                  <code className="font-mono-nums text-sm font-semibold tracking-wider text-[#18181B]">
                    {pairing.command}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyCommand}
                    className="pressable inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#18181B] px-3 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
                  >
                    {copiedCommand ? (
                      <CheckIcon className="h-3.5 w-3.5" />
                    ) : (
                      <CopyIcon className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedCommand ? 'Tersalin' : 'Salin'}</span>
                  </button>
                </div>
                <p className="tabular-nums text-[11px] text-[#78716C]">
                  Berlaku hingga {formatShortDateTimeId(pairing.expiresAt)}
                </p>
              </div>
            ) : null}
          </>
        )}
      </section>

      {/* 3. Buffer Free BYOK */}
      <section className="surface-card space-y-3.5 rounded-[20px] p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#18181B]">
            Buffer Free (Penjadwalan Otomatis)
          </h2>
          <span
            className={`inline-flex rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${
              bufferInfo?.connected
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-[#E7E5E4] bg-[#FAF9F6] text-[#57534E]'
            }`}
          >
            {bufferInfo?.connected ? 'Terhubung' : 'Belum Terhubung'}
          </span>
        </div>

        <p className="text-xs leading-relaxed text-[#57534E]">
          Token Buffer Anda disimpan dalam bentuk terenkripsi dan tidak pernah ditampilkan kembali.
        </p>

        {isAdminAssist ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
            Pengaturan token Buffer dan mode publikasi dikunci selama Mode Bantuan Admin aktif.
          </p>
        ) : null}

        <form onSubmit={handleSaveBuffer} className="space-y-3">
          <div className="space-y-1.5">
            <label
              htmlFor="buffer-token"
              className="block text-sm font-medium text-[#18181B]"
            >
              Token API Buffer {bufferInfo?.connected ? '(isi hanya jika ingin ganti)' : ''}
            </label>
            <input
              id="buffer-token"
              type="password"
              autoComplete="off"
              disabled={isAdminAssist}
              value={bufferTokenInput}
              onChange={(e) => setBufferTokenInput(e.target.value)}
              placeholder={
                bufferInfo?.connected
                  ? 'Token sudah tersimpan aman — kosongkan jika tidak diubah'
                  : 'Tempel token Buffer Anda'
              }
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2 text-sm disabled:opacity-60"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="buffer-channel"
              className="block text-sm font-medium text-[#18181B]"
            >
              Channel ID Buffer
            </label>
            <input
              id="buffer-channel"
              type="text"
              autoCapitalize="none"
              autoCorrect="off"
              disabled={isAdminAssist}
              value={bufferChannelId}
              onChange={(e) => setBufferChannelId(e.target.value)}
              placeholder="Contoh: 66f1a2b3c4d5e6f7"
              className="font-mono-nums min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2 text-sm placeholder:font-sans disabled:opacity-60"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="buffer-publish-mode"
              className="block text-sm font-medium text-[#18181B]"
            >
              Mode Publikasi Default
            </label>
            <select
              id="buffer-publish-mode"
              disabled={isAdminAssist}
              value={bufferPublishMode}
              onChange={(e) =>
                setBufferPublishMode(e.target.value as PublishModeValue)
              }
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm disabled:opacity-60"
            >
              {PUBLISH_MODE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="submit"
              disabled={isAdminAssist || savingBuffer}
              className="pressable min-h-[44px] flex-1 rounded-xl bg-[#18181B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
            >
              {savingBuffer ? 'Menyimpan...' : 'Simpan Pengaturan Buffer'}
            </button>
            {bufferInfo?.connected ? (
              <button
                type="button"
                disabled={isAdminAssist || savingBuffer}
                onClick={handleDisconnectBuffer}
                className="pressable min-h-[44px] rounded-xl border border-rose-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
              >
                Putuskan
              </button>
            ) : null}
          </div>
        </form>
      </section>

      {/* 4. Izin Bantuan Admin */}
      <section className="surface-card space-y-3 rounded-[20px] p-5">
        <h2 className="text-base font-bold text-[#18181B]">
          Izin Bantuan Admin
        </h2>
        <p className="text-xs leading-relaxed text-[#57534E]">
          Jika diaktifkan, admin dapat masuk sementara (maks. 30 menit) untuk membantu menyiapkan draf naskah & aset Anda. Admin tidak pernah bisa menerbitkan video atau mengubah token Buffer Anda.
        </p>
        <label className="flex min-h-[52px] cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] px-4 py-3">
          <span className="text-sm font-semibold text-[#18181B]">
            Izinkan Admin Membantu Akun Ini
          </span>
          <input
            type="checkbox"
            checked={allowAdminAssist}
            disabled={isAdminAssist || savingAssistOptIn}
            onChange={(e) => void handleToggleAdminAssist(e.target.checked)}
            className="h-5 w-5 accent-[#E11D48]"
          />
        </label>
        {isAdminAssist ? (
          <p className="text-xs text-amber-800">
            Hanya pemilik akun asli yang dapat mengubah izin ini.
          </p>
        ) : null}
      </section>

      {/* 5. Catatan Tren */}
      <section
        id="trends"
        className="surface-card space-y-4 rounded-[20px] p-5"
      >
        <h2 className="text-base font-bold text-[#18181B]">
          Catatan Tren Konten
        </h2>
        <p className="text-xs leading-relaxed text-[#57534E]">
          Catatan tren aktif otomatis dijadikan bahan ide saat membuat naskah baru.
        </p>

        <form onSubmit={handleAddTrend} className="space-y-3">
          <div className="space-y-1.5">
            <label
              htmlFor="trend-text"
              className="block text-sm font-medium text-[#18181B]"
            >
              Catatan Tren Baru
            </label>
            <textarea
              id="trend-text"
              rows={2}
              maxLength={500}
              value={trendText}
              onChange={(e) => setTrendText(e.target.value)}
              placeholder="Contoh: Format unboxing 15 detik dengan teks besar di awal video lagi ramai."
              className="w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label
                htmlFor="trend-days"
                className="block text-xs font-medium text-[#57534E]"
              >
                Berlaku (hari)
              </label>
              <input
                id="trend-days"
                type="number"
                inputMode="numeric"
                min={1}
                max={30}
                value={trendDays}
                onChange={(e) =>
                  setTrendDays(
                    Math.min(30, Math.max(1, Number(e.target.value) || 7)),
                  )
                }
                className="tabular-nums min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>

            {isAdminActor && !isAdminAssist ? (
              <div className="space-y-1">
                <label
                  htmlFor="trend-scope"
                  className="block text-xs font-medium text-[#57534E]"
                >
                  Cakupan
                </label>
                <select
                  id="trend-scope"
                  value={trendScope}
                  onChange={(e) =>
                    setTrendScope(e.target.value as 'private' | 'shared')
                  }
                  className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm"
                >
                  <option value="private">Pribadi</option>
                  <option value="shared">Bersama (Semua Kreator)</option>
                </select>
              </div>
            ) : null}
          </div>

          <button
            type="submit"
            disabled={savingTrend}
            className="pressable min-h-[44px] w-full rounded-xl bg-[#18181B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-60"
          >
            {savingTrend ? 'Menyimpan...' : 'Tambah Catatan Tren'}
          </button>
        </form>

        {trends.length === 0 ? (
          <p className="text-xs text-[#78716C]">
            Belum ada catatan tren yang aktif.
          </p>
        ) : (
          <ul className="space-y-2">
            {trends.map((t) => {
              const isShared = t.creator_id === null;
              const canDelete = !isShared || (isAdminActor && !isAdminAssist);
              return (
                <li
                  key={t.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] p-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <span className="inline-block rounded-md border border-[#E7E5E4] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#57534E]">
                      {isShared ? 'Tren Bersama' : 'Catatan Pribadi'}
                    </span>
                    <p className="text-xs leading-relaxed text-[#18181B]">
                      {t.note_text}
                    </p>
                    <p className="tabular-nums text-[11px] text-[#78716C]">
                      Berakhir {formatShortDateTimeId(t.expires_at)}
                    </p>
                  </div>
                  {canDelete ? (
                    <button
                      type="button"
                      disabled={deletingTrendId === t.id}
                      onClick={() => void handleDeleteTrend(t.id)}
                      className="pressable min-h-[44px] shrink-0 rounded-lg border border-[#E7E5E4] bg-white px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      {deletingTrendId === t.id ? '...' : 'Hapus'}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 6. Panel Bantuan Admin (hanya role === 'admin') */}
      {isAdminActor ? (
        <section className="space-y-3 rounded-[20px] border border-amber-300/90 bg-[#FFFBF2] p-5">
          <h2 className="text-base font-bold text-amber-950">
            Panel Bantuan Admin
          </h2>
          <p className="text-xs leading-relaxed text-amber-900">
            Daftar kreator yang mengaktifkan izin Bantuan Admin. Sesi bantuan berlaku maksimal 30 menit dengan tombol publish terkunci.
          </p>

          {isAdminAssist ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-white p-3.5">
              <div className="text-xs">
                <p className="font-bold text-[#18181B]">
                  Sedang membantu: {assist?.targetName}
                </p>
                <p className="text-[#57534E]">
                  Keluar terlebih dahulu untuk beralih ke akun lain.
                </p>
              </div>
              <button
                type="button"
                onClick={handleStopAssist}
                className="pressable min-h-[44px] shrink-0 rounded-xl bg-amber-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-950"
              >
                Keluar
              </button>
            </div>
          ) : assist?.optInCreators && assist.optInCreators.length > 0 ? (
            <ul className="space-y-2">
              {assist.optInCreators.map((c) => (
                <li
                  key={c.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#E7E5E4] bg-white p-3.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#18181B]">
                      {c.display_name || 'Kreator'}
                    </p>
                    <p className="text-xs text-[#57534E]">
                      {getModeLabel(c.default_mode as CreatorModeValue)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={assistingCreatorId === c.id}
                    onClick={() => void handleStartAssist(c.id)}
                    className="pressable min-h-[44px] shrink-0 rounded-xl bg-[#18181B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-60"
                  >
                    {assistingCreatorId === c.id
                      ? 'Membuka...'
                      : 'Bantu Kreator'}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-amber-200 bg-white px-3.5 py-3 text-xs text-[#57534E]">
              Belum ada kreator yang mengaktifkan izin Bantuan Admin saat ini.
            </p>
          )}
        </section>
      ) : null}

      {/* 7. Keluar Akun */}
      <section className="pb-2">
        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          className="pressable surface-card min-h-[48px] w-full rounded-[18px] px-4 py-3 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
        >
          {loggingOut ? 'Keluar...' : 'Keluar dari Akun'}
        </button>
      </section>
    </div>
  );
}

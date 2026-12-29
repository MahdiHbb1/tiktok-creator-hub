'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckIcon, ChevronRightIcon, CopyIcon } from '@/components/Icons';
import { PaymentModal } from '@/components/billing/PaymentModal';
import { SocialConnectionsCard } from '@/components/social/SocialConnectionsCard';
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
  formatRupiahId,
  formatShortDateTimeId,
  getModeLabel,
  notifyAssistStateChanged,
  PUBLISH_MODE_OPTIONS,
  TIMEZONE_OPTIONS,
  VOICE_OPTIONS,
  type AssistStatusDto,
  type AudioModeValue,
  type BillingStatusDto,
  type BufferConfigDto,
  type ByokKeyItemDto,
  type CreatorModeValue,
  type CreatorProfileDto,
  type PendingAdminQrisOrderDto,
  type PublishModeValue,
  type TrendNoteDto,
  type WalletSummaryDto,
} from '@/lib/ui/creator-labels';

interface PairingResult {
  code: string;
  expiresAt: string;
  command: string;
  botUsername?: string | null;
  deepLink?: string | null;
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

  // Fase 2: Billing & BYO API Keys
  const [billingStatus, setBillingStatus] = useState<BillingStatusDto | null>(
    null,
  );
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [byokKeys, setByokKeys] = useState<ByokKeyItemDto[]>([]);
  const [byokKeyInputs, setByokKeyInputs] = useState<Record<string, string>>(
    {},
  );
  const [byokModelInputs, setByokModelInputs] = useState<
    Record<string, string>
  >({});
  const [savingByokProvider, setSavingByokProvider] = useState<string | null>(
    null,
  );
  const [deletingByokProvider, setDeletingByokProvider] = useState<
    string | null
  >(null);
  const [adminBillingOrders, setAdminBillingOrders] = useState<
    PendingAdminQrisOrderDto[]
  >([]);
  const [reviewingOrderId, setReviewingOrderId] = useState<string | null>(null);
  const [byokExpanded, setByokExpanded] = useState(false);
  const [selectedByokProvider, setSelectedByokProvider] =
    useState<ByokKeyItemDto['provider']>('gemini');

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash === '#byok') {
      setByokExpanded(true);
    }
  }, []);

  const loadBillingAndByokSoft = useCallback(async (isAdminOwner = false) => {
    const [billingRes, keysRes, adminBillingRes] = await Promise.allSettled([
      apiFetch<BillingStatusDto>('/api/billing/status'),
      apiFetch<{ keys: ByokKeyItemDto[] }>('/api/creator/api-keys'),
      isAdminOwner
        ? apiFetch<{ orders: PendingAdminQrisOrderDto[] }>('/api/admin/billing')
        : Promise.resolve({ orders: [] as PendingAdminQrisOrderDto[] }),
    ]);
    if (billingRes.status === 'fulfilled') {
      setBillingStatus(billingRes.value);
    }
    if (keysRes.status === 'fulfilled') {
      const list = keysRes.value.keys ?? [];
      setByokKeys(list);
      setByokModelInputs((prev) => {
        const next = { ...prev };
        for (const item of list) {
          if (item.preferredModel && !next[item.provider]) {
            next[item.provider] = item.preferredModel;
          }
        }
        return next;
      });
    }
    if (adminBillingRes.status === 'fulfilled') {
      setAdminBillingOrders(adminBillingRes.value.orders ?? []);
    }
  }, []);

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
      void loadBillingAndByokSoft(
        assistRes.role === 'admin' && !assistRes.isAdminAssist,
      );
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
  }, [router, loadBillingAndByokSoft]);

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

  const handleSaveByokKey = async (provider: ByokKeyItemDto['provider']) => {
    if (isAdminAssist || savingByokProvider) return;
    const rawApiKey = (byokKeyInputs[provider] ?? '').trim();
    if (!rawApiKey) {
      setErrorMsg('Masukkan API Key terlebih dahulu sebelum menyimpan.');
      return;
    }

    setSavingByokProvider(provider);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiFetch<{ key: ByokKeyItemDto }>(
        '/api/creator/api-keys',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider,
            rawApiKey,
            preferredModel: (byokModelInputs[provider] ?? '').trim() || null,
          }),
        },
      );
      setByokKeys((prev) =>
        prev.map((item) => (item.provider === provider ? res.key : item)),
      );
      setByokKeyInputs((prev) => ({ ...prev, [provider]: '' }));
      setSuccessMsg(`API Key ${res.key.label} tersimpan terenkripsi.`);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyimpan API Key.',
      );
    } finally {
      setSavingByokProvider(null);
    }
  };

  const handleDeleteByokKey = async (provider: ByokKeyItemDto['provider']) => {
    if (isAdminAssist || deletingByokProvider) return;
    setDeletingByokProvider(provider);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await apiFetch(
        `/api/creator/api-keys?provider=${encodeURIComponent(provider)}`,
        { method: 'DELETE' },
      );
      setByokKeys((prev) =>
        prev.map((item) =>
          item.provider === provider
            ? {
                ...item,
                connected: false,
                keyHint: null,
                preferredModel: null,
                isActive: false,
                updatedAt: null,
              }
            : item,
        ),
      );
      setByokKeyInputs((prev) => ({ ...prev, [provider]: '' }));
      setSuccessMsg('API Key pribadi berhasil dihapus.');
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menghapus API Key.',
      );
    } finally {
      setDeletingByokProvider(null);
    }
  };

  const handleAdminReviewQris = async (
    orderId: string,
    decision: 'approve' | 'reject',
  ) => {
    if (isAdminAssist || reviewingOrderId) return;
    setReviewingOrderId(orderId);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiFetch<{
        orderId: string;
        status: 'paid' | 'cancelled';
        creditsGranted: number;
      }>('/api/admin/billing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, decision }),
      });
      setAdminBillingOrders((prev) =>
        prev.filter((o) => o.order_id !== orderId),
      );
      setSuccessMsg(
        res.status === 'paid'
          ? `Order QRIS ${res.orderId} disetujui (+${res.creditsGranted} kredit).`
          : `Order QRIS ${res.orderId} ditolak.`,
      );
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memproses verifikasi QRIS.',
      );
    } finally {
      setReviewingOrderId(null);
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
        <div className="glass-hero h-20 animate-pulse rounded-[24px]" />
        <div className="h-56 animate-pulse rounded-[24px] bg-[#1A1E29]" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="glass-hero space-y-1 rounded-[24px] p-4">
        <h1 className="text-2xl font-bold tracking-tight text-[#F8FAFC]">
          Gaya Konten & Integrasi
        </h1>
        <p className="text-sm leading-relaxed text-[#A1A9BC]">
          Atur gaya naskah, sambungkan Telegram dan Buffer, serta kelola izin bantuan admin.
        </p>
      </header>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-400/30 bg-rose-500/15 px-3.5 py-2.5 text-xs font-medium text-rose-200"
        >
          {errorMsg}
        </div>
      ) : null}

      {successMsg ? (
        <div
          role="status"
          className="rounded-2xl border border-emerald-400/30 bg-emerald-500/15 px-3.5 py-2.5 text-xs font-medium text-emerald-200"
        >
          {successMsg}
        </div>
      ) : null}

      {/* 1. Profil & Creator DNA */}
      <form
        onSubmit={handleSaveProfile}
        className="surface-card space-y-4 rounded-[24px] p-5"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#F8FAFC]">
            Profil & Panduan Gaya Konten
          </h2>
          <Link
            href="/onboarding"
            className="pressable inline-flex min-h-[44px] items-center rounded-lg px-2 text-xs font-semibold text-[#A1A9BC] hover:text-[#F8FAFC]"
          >
            Panduan Ulang
          </Link>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="set-display-name"
            className="block text-sm font-semibold text-[#F8FAFC]"
          >
            Nama Tampilan
          </label>
          <input
            id="set-display-name"
            type="text"
            maxLength={80}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="studio-input"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="set-default-mode"
              className="block text-sm font-semibold text-[#F8FAFC]"
            >
              Mode Video Default
            </label>
            <select
              id="set-default-mode"
              value={defaultMode}
              onChange={(e) =>
                setDefaultMode(e.target.value as CreatorModeValue)
              }
              className="studio-input"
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
              className="block text-sm font-semibold text-[#F8FAFC]"
            >
              Suara Default
            </label>
            <select
              id="set-audio-mode"
              value={defaultAudioMode}
              onChange={(e) =>
                setDefaultAudioMode(e.target.value as AudioModeValue)
              }
              className="studio-input"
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
            className="block text-sm font-semibold text-[#F8FAFC]"
          >
            Pilihan Suara AI Indonesia
          </label>
          <select
            id="set-voice-id"
            value={voiceId}
            onChange={(e) => setVoiceId(e.target.value)}
            className="studio-input"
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
              className="block text-sm font-semibold text-[#F8FAFC]"
            >
              Jam Ringkasan Pagi
            </label>
            <input
              id="set-brief-time"
              type="time"
              value={dailyBriefTime}
              onChange={(e) => setDailyBriefTime(e.target.value)}
              className="studio-input px-3 py-2"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="set-timezone"
              className="block text-sm font-semibold text-[#F8FAFC]"
            >
              Zona Waktu
            </label>
            <select
              id="set-timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="studio-input px-3 py-2"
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
            className="block text-sm font-semibold text-[#F8FAFC]"
          >
            Panduan Gaya & Karakteristik Konten
          </label>
          <textarea
            id="set-dna"
            rows={5}
            value={dnaMarkdown}
            onChange={(e) => setDnaMarkdown(e.target.value)}
            placeholder="Jelaskan topik, audiens, gaya bicara, dan ciri khas konten Anda..."
            className="studio-input"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="set-sample"
            className="block text-sm font-semibold text-[#F8FAFC]"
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
            className="studio-input"
          />
        </div>

        <button
          type="submit"
          disabled={savingProfile}
          className="pressable cta-primary min-h-[50px] w-full rounded-[16px] px-4 py-3 text-sm font-bold text-white disabled:opacity-60"
        >
          {savingProfile ? 'Menyimpan...' : 'Simpan Profil & Gaya'}
        </button>
      </form>

      {/* 1B. Koneksi Platform Sosial (1-Klik: TikTok, IG, FB, Threads, X) */}
      <SocialConnectionsCard
        isAdminAssist={isAdminAssist}
        isAdmin={isAdminActor && !isAdminAssist}
      />

      {/* 2. Integrasi Telegram */}
      <section className="surface-card space-y-3.5 rounded-[24px] p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#F8FAFC]">
            Integrasi Bot Telegram
          </h2>
          <span
            className={`inline-flex rounded-lg border px-2.5 py-0.5 text-xs font-semibold ${
              profile?.telegram_linked
                ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                : 'border-white/[0.10] bg-[#0E1117] text-[#A1A9BC]'
            }`}
          >
            {profile?.telegram_linked ? 'Terhubung' : 'Belum Terhubung'}
          </span>
        </div>

        <p className="text-xs leading-relaxed text-[#A1A9BC]">
          Kirim ide video, rekaman suara, atau video pendek langsung lewat chat Telegram setelah akun terhubung.
        </p>

        {isAdminAssist ? (
          <p className="rounded-xl border border-amber-400/25 bg-amber-500/12 px-3 py-2 text-xs text-amber-200">
            Pembuatan kode pairing Telegram dinonaktifkan selama Mode Bantuan Admin aktif.
          </p>
        ) : (
          <>
            <button
              type="button"
              onClick={handleGeneratePairing}
              disabled={pairingLoading}
              className="pressable min-h-[44px] w-full rounded-xl bg-white/[0.11] px-4 py-2.5 text-xs font-semibold text-[#F8FAFC] border border-white/15 hover:bg-white/[0.18] disabled:opacity-60"
            >
              {pairingLoading
                ? 'Menyiapkan tautan bot...'
                : 'Hubungkan Telegram (1-Klik)'}
            </button>

            {pairing ? (
              <div className="space-y-2.5 rounded-[14px] border border-white/[0.07] bg-[#0E1117] p-3.5">
                {pairing.deepLink ? (
                  <div className="space-y-1.5">
                    <a
                      href={pairing.deepLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="pressable cta-primary inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold text-white"
                    >
                      <span>Buka Bot Telegram Sekarang</span>
                      <ChevronRightIcon className="h-4 w-4" />
                    </a>
                    <p className="text-xs leading-relaxed text-[#A1A9BC]">
                      Ketuk tombol di atas untuk langsung masuk ke bot Telegram, lalu tekan tombol <strong>Mulai / Start</strong> agar otomatis terhubung.
                    </p>
                  </div>
                ) : null}
                <p className="text-xs text-[#A1A9BC]">
                  {pairing.deepLink
                    ? 'Atau kirim perintah ini secara manual ke bot:'
                    : 'Kirim pesan ini ke bot Telegram Anda dalam 10 menit:'}
                </p>
                <div className="flex items-center justify-between gap-2 rounded-xl border border-white/15 bg-[#1A1E29] px-3 py-1.5">
                  <code className="font-mono-nums text-sm font-semibold tracking-wider text-[#F8FAFC]">
                    {pairing.command}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyCommand}
                    className="pressable inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-white/[0.11] px-3 py-2 text-xs font-semibold text-[#F8FAFC] border border-white/15 hover:bg-white/[0.18]"
                  >
                    {copiedCommand ? (
                      <CheckIcon className="h-3.5 w-3.5" />
                    ) : (
                      <CopyIcon className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedCommand ? 'Tersalin' : 'Salin'}</span>
                  </button>
                </div>
                <p className="tabular-nums text-xs text-[#A1A9BC]">
                  Berlaku hingga {formatShortDateTimeId(pairing.expiresAt)}
                </p>
              </div>
            ) : null}
          </>
        )}
      </section>

      {/* 3. Buffer Free BYOK */}
      <section className="surface-card space-y-3.5 rounded-[24px] p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#F8FAFC]">
            Buffer Free (Penjadwalan Otomatis)
          </h2>
          <span
            className={`inline-flex rounded-lg border px-2.5 py-0.5 text-xs font-semibold ${
              bufferInfo?.connected
                ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                : 'border-white/[0.10] bg-[#0E1117] text-[#A1A9BC]'
            }`}
          >
            {bufferInfo?.connected ? 'Terhubung' : 'Belum Terhubung'}
          </span>
        </div>

        <p className="text-xs leading-relaxed text-[#A1A9BC]">
          Token Buffer disimpan terenkripsi dan tidak pernah ditampilkan kembali.
        </p>

        {isAdminAssist ? (
          <p className="rounded-xl border border-amber-400/25 bg-amber-500/12 px-3 py-2 text-xs text-amber-200">
            Pengaturan token Buffer dan mode publikasi dikunci selama Mode Bantuan Admin aktif.
          </p>
        ) : null}

        <form onSubmit={handleSaveBuffer} className="space-y-3">
          <div className="space-y-1.5">
            <label
              htmlFor="buffer-token"
              className="block text-sm font-semibold text-[#F8FAFC]"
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
              className="studio-input disabled:opacity-60"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="buffer-channel"
              className="block text-sm font-semibold text-[#F8FAFC]"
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
              className="studio-input font-mono-nums placeholder:font-sans disabled:opacity-60"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="buffer-publish-mode"
              className="block text-sm font-semibold text-[#F8FAFC]"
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
              className="studio-input disabled:opacity-60"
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
              className="pressable min-h-[44px] flex-1 rounded-xl bg-white/[0.11] px-4 py-2.5 text-xs font-semibold text-[#F8FAFC] border border-white/15 hover:bg-white/[0.18] disabled:opacity-50"
            >
              {savingBuffer ? 'Menyimpan...' : 'Simpan Pengaturan Buffer'}
            </button>
            {bufferInfo?.connected ? (
              <button
                type="button"
                disabled={isAdminAssist || savingBuffer}
                onClick={handleDisconnectBuffer}
                className="pressable min-h-[44px] rounded-xl border border-rose-400/35 bg-[#1A1E29] px-3.5 py-2.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/15 disabled:opacity-50"
              >
                Putuskan
              </button>
            ) : null}
          </div>
        </form>
      </section>

      {/* 3B. Paket & Kredit AI (Midtrans) */}
      <section
        id="billing"
        className="surface-card space-y-4 rounded-[24px] p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#F8FAFC]">
              Paket &amp; Kredit AI
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-[#A1A9BC]">
              Pilih langganan Pro Bulanan (Rp99.000/30 video) atau bayar satuan per video (Rp5.000/video).
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-semibold ${
              billingStatus?.wallet.isProActive
                ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                : 'border-white/[0.10] bg-[#0E1117] text-[#A1A9BC]'
            }`}
          >
            {billingStatus?.wallet.isProActive ? 'Pro Aktif' : 'Paket Gratis'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-[14px] border border-white/[0.07] bg-[#0E1117] p-3">
            <p className="text-xs font-medium text-[#A1A9BC]">Kredit Bulanan</p>
            <p className="mt-0.5 tabular-nums text-lg font-bold text-[#F8FAFC]">
              {billingStatus?.wallet.monthlyCreditsRemaining ?? 0}
            </p>
          </div>
          <div className="rounded-[14px] border border-white/[0.07] bg-[#0E1117] p-3">
            <p className="text-xs font-medium text-[#A1A9BC]">Kredit Satuan</p>
            <p className="mt-0.5 tabular-nums text-lg font-bold text-[#F8FAFC]">
              {billingStatus?.wallet.paygCreditsRemaining ?? 0}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={isAdminAssist}
          onClick={() => setPaymentModalOpen(true)}
          className="pressable cta-primary min-h-[46px] w-full rounded-xl px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50"
        >
          Pilih Paket / Beli Kredit Video
        </button>

        {billingStatus?.orders && billingStatus.orders.length > 0 ? (
          <div className="space-y-2 pt-1">
            <p className="text-xs font-semibold text-[#A1A9BC]">
              Riwayat Transaksi Terakhir
            </p>
            <ul className="space-y-1.5">
              {billingStatus.orders.slice(0, 5).map((ord) => (
                <li
                  key={ord.order_id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-[#0E1117] px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#F8FAFC]">
                      {ord.product_type === 'pro_monthly'
                        ? 'Pro Bulanan (30 Kredit)'
                        : `Satuan (${ord.quantity} Kredit)`}
                    </p>
                    <p className="font-mono text-[11px] text-[#A1A9BC]">
                      {ord.order_id}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="tabular-nums font-bold text-[#F8FAFC]">
                      {formatRupiahId(ord.amount_idr)}
                    </p>
                    <p className="text-[11px] font-semibold uppercase text-[#A1A9BC]">
                      {ord.status}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <PaymentModal
        open={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        billingStatus={billingStatus}
        onPaymentSuccess={(wallet: WalletSummaryDto) => {
          setBillingStatus((prev) => (prev ? { ...prev, wallet } : prev));
          void loadBillingAndByokSoft();
        }}
      />

      {/* 3C. Kunci API Pribadi (BYO API Key - Collapsible Dropdown) */}
      <section id="byok" className="surface-card rounded-[24px] p-5">
        <button
          type="button"
          aria-expanded={byokExpanded}
          onClick={() => setByokExpanded((prev) => !prev)}
          className="pressable flex w-full items-center justify-between gap-3 text-left"
        >
          <div className="min-w-0 space-y-0.5">
            <h2 className="text-base font-bold text-[#F8FAFC]">
              Kunci API Pribadi (BYO API Key)
            </h2>
            <p className="text-xs leading-relaxed text-[#A1A9BC]">
              Ketuk untuk pasang atau ganti kunci AI Anda sendiri (opsional).
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {(() => {
              const connectedCount = byokKeys.filter((k) => k.connected).length;
              return (
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    connectedCount > 0
                      ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                      : 'border-white/[0.10] bg-[#0E1117] text-[#A1A9BC]'
                  }`}
                >
                  {connectedCount > 0
                    ? `${connectedCount} Terhubung`
                    : 'Opsional'}
                </span>
              );
            })()}
            <ChevronRightIcon
              className={`h-4 w-4 text-[#A1A9BC] transition-transform duration-200 ${
                byokExpanded ? 'rotate-90' : ''
              }`}
            />
          </div>
        </button>

        {byokExpanded ? (
          <div className="mt-4 space-y-4 border-t border-white/[0.07] pt-4">
            <p className="text-xs leading-relaxed text-[#A1A9BC]">
              Seluruh kunci dienkripsi AES-256-GCM di server dan tidak pernah dikirim balik dalam bentuk teks asli.
            </p>

            <div className="rounded-[14px] border border-sky-400/30 bg-sky-500/12 p-3 text-xs leading-relaxed text-sky-100">
              <strong>Catatan Gemini:</strong> Langganan chat web consumer (<em>Gemini Pro / Google One</em> di gemini.google.com) terpisah dari kuota API developer. Yang dapat diinput di sini adalah <strong>Gemini API Key</strong> dari Google AI Studio (<code>aistudio.google.com/apikey</code>).
            </div>

            {byokKeys.some((k) => k.connected) ? (
              <div className="flex flex-wrap gap-1.5">
                {byokKeys
                  .filter((k) => k.connected)
                  .map((k) => (
                    <button
                      key={k.provider}
                      type="button"
                      onClick={() => setSelectedByokProvider(k.provider)}
                      className={`pressable rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                        selectedByokProvider === k.provider
                          ? 'border-[#F8FAFC] bg-[#F8FAFC] text-[#0B0D12]'
                          : 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                      }`}
                    >
                      {k.label} · {k.keyHint}
                    </button>
                  ))}
              </div>
            ) : null}

            <div className="space-y-1.5">
              <label
                htmlFor="byok-provider-select"
                className="block text-xs font-semibold text-[#F8FAFC]"
              >
                Pilih Provider API
              </label>
              <select
                id="byok-provider-select"
                value={selectedByokProvider}
                onChange={(e) =>
                  setSelectedByokProvider(
                    e.target.value as ByokKeyItemDto['provider'],
                  )
                }
                className="studio-input text-xs"
              >
                {byokKeys.map((opt) => (
                  <option key={opt.provider} value={opt.provider}>
                    {opt.label} — {opt.categoryLabel}
                    {opt.connected ? ` (${opt.keyHint ?? 'Terhubung'})` : ''}
                  </option>
                ))}
              </select>
            </div>

            {(() => {
              const activeItem =
                byokKeys.find((k) => k.provider === selectedByokProvider) ??
                byokKeys[0];
              if (!activeItem) {
                return (
                  <p className="text-xs text-[#A1A9BC]">
                    Memuat daftar provider API...
                  </p>
                );
              }
              const savingThis = savingByokProvider === activeItem.provider;
              const deletingThis = deletingByokProvider === activeItem.provider;
              return (
                <div className="space-y-2.5 rounded-[16px] border border-white/[0.08] bg-[#0E1117] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-[#F8FAFC]">
                        {activeItem.label}
                      </p>
                      <p className="text-xs text-[#A1A9BC]">
                        {activeItem.categoryLabel} · Default:{' '}
                        <code>{activeItem.defaultModel}</code>
                      </p>
                    </div>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        activeItem.connected
                          ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/[0.10] bg-[#1A1E29] text-[#A1A9BC]'
                      }`}
                    >
                      {activeItem.connected
                        ? `Tersimpan ${activeItem.keyHint ?? ''}`
                        : 'Belum Diisi'}
                    </span>
                  </div>

                  <p className="text-xs leading-relaxed text-[#A1A9BC]">
                    {activeItem.setupHint}
                  </p>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      type="password"
                      autoComplete="off"
                      disabled={isAdminAssist || savingThis}
                      aria-label={`API Key ${activeItem.label}`}
                      value={byokKeyInputs[activeItem.provider] ?? ''}
                      onChange={(e) =>
                        setByokKeyInputs((prev) => ({
                          ...prev,
                          [activeItem.provider]: e.target.value,
                        }))
                      }
                      placeholder={
                        activeItem.connected
                          ? 'Isi kunci baru untuk mengganti...'
                          : activeItem.placeholder
                      }
                      className="studio-input text-xs"
                    />
                    <input
                      type="text"
                      disabled={isAdminAssist || savingThis}
                      aria-label={`Model opsional ${activeItem.label}`}
                      value={byokModelInputs[activeItem.provider] ?? ''}
                      onChange={(e) =>
                        setByokModelInputs((prev) => ({
                          ...prev,
                          [activeItem.provider]: e.target.value,
                        }))
                      }
                      placeholder={`Model opsional (${activeItem.defaultModel})`}
                      className="studio-input text-xs"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={isAdminAssist || savingThis}
                      onClick={() =>
                        void handleSaveByokKey(activeItem.provider)
                      }
                      className="pressable min-h-[40px] flex-1 rounded-xl bg-white/[0.11] px-3.5 py-2 text-xs font-semibold text-[#F8FAFC] border border-white/15 hover:bg-white/[0.18] disabled:opacity-50"
                    >
                      {savingThis
                        ? 'Menyimpan...'
                        : `Simpan ${activeItem.label}`}
                    </button>
                    {activeItem.connected ? (
                      <button
                        type="button"
                        disabled={isAdminAssist || deletingThis}
                        onClick={() =>
                          void handleDeleteByokKey(activeItem.provider)
                        }
                        className="pressable min-h-[40px] rounded-xl border border-rose-400/35 bg-[#1A1E29] px-3.5 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/15 disabled:opacity-50"
                      >
                        {deletingThis ? '...' : 'Hapus'}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })()}
          </div>
        ) : null}
      </section>

      {/* 4. Izin Bantuan Admin */}
      <section className="surface-card space-y-3 rounded-[24px] p-5">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          Izin Bantuan Admin
        </h2>
        <p className="text-xs leading-relaxed text-[#A1A9BC]">
          Jika diaktifkan, admin dapat masuk sementara (maks. 30 menit) untuk merapikan draf naskah dan aset. Admin tidak pernah bisa menerbitkan video atau mengubah token Buffer.
        </p>
        <label className="flex min-h-[52px] cursor-pointer items-center justify-between gap-3 rounded-[14px] border border-white/[0.07] bg-[#0E1117] px-4 py-3">
          <span className="text-sm font-semibold text-[#F8FAFC]">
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
          <p className="text-xs font-medium text-amber-200">
            Hanya pemilik akun asli yang dapat mengubah izin ini.
          </p>
        ) : null}
      </section>

      {/* 5. Catatan Tren */}
      <section
        id="trends"
        className="surface-card space-y-4 rounded-[24px] p-5"
      >
        <h2 className="text-base font-bold text-[#F8FAFC]">
          Catatan Tren Konten
        </h2>
        <p className="text-xs leading-relaxed text-[#A1A9BC]">
          Catatan tren aktif otomatis menjadi bahan referensi saat membuat naskah baru.
        </p>

        <form onSubmit={handleAddTrend} className="space-y-3">
          <div className="space-y-1.5">
            <label
              htmlFor="trend-text"
              className="block text-sm font-semibold text-[#F8FAFC]"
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
              className="studio-input"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label
                htmlFor="trend-days"
                className="block text-xs font-semibold text-[#A1A9BC]"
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
                className="studio-input tabular-nums"
              />
            </div>

            {isAdminActor && !isAdminAssist ? (
              <div className="space-y-1">
                <label
                  htmlFor="trend-scope"
                  className="block text-xs font-semibold text-[#A1A9BC]"
                >
                  Cakupan
                </label>
                <select
                  id="trend-scope"
                  value={trendScope}
                  onChange={(e) =>
                    setTrendScope(e.target.value as 'private' | 'shared')
                  }
                  className="studio-input"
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
            className="pressable min-h-[44px] w-full rounded-xl bg-white/[0.11] px-4 py-2.5 text-xs font-semibold text-[#F8FAFC] border border-white/15 hover:bg-white/[0.18] disabled:opacity-60"
          >
            {savingTrend ? 'Menyimpan...' : 'Tambah Catatan Tren'}
          </button>
        </form>

        {trends.length === 0 ? (
          <p className="text-xs text-[#A1A9BC]">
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
                  className="flex items-start justify-between gap-3 rounded-[14px] border border-white/[0.07] bg-[#0E1117] p-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <span className="inline-block rounded-md border border-white/[0.10] bg-[#1A1E29] px-2 py-0.5 text-xs font-semibold text-[#A1A9BC]">
                      {isShared ? 'Tren Bersama' : 'Catatan Pribadi'}
                    </span>
                    <p className="text-xs leading-relaxed text-[#F8FAFC]">
                      {t.note_text}
                    </p>
                    <p className="tabular-nums text-xs text-[#A1A9BC]">
                      Berakhir {formatShortDateTimeId(t.expires_at)}
                    </p>
                  </div>
                  {canDelete ? (
                    <button
                      type="button"
                      disabled={deletingTrendId === t.id}
                      onClick={() => void handleDeleteTrend(t.id)}
                      className="pressable min-h-[44px] shrink-0 rounded-lg border border-white/15 bg-[#1A1E29] px-3 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/15"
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
        <section className="space-y-3 rounded-[24px] border border-amber-400/30 bg-amber-500/12 p-5">
          <h2 className="text-base font-bold text-amber-200">
            Panel Bantuan Admin
          </h2>
          <p className="text-xs leading-relaxed text-amber-100/90">
            Daftar kreator yang mengaktifkan izin Bantuan Admin. Sesi bantuan berlaku maksimal 30 menit dengan tombol publish terkunci.
          </p>

          {isAdminAssist ? (
            <div className="flex items-center justify-between gap-3 rounded-[14px] border border-amber-400/35 bg-[#1A1E29] p-3.5">
              <div className="text-xs">
                <p className="font-bold text-[#F8FAFC]">
                  Sedang membantu: {assist?.targetName}
                </p>
                <p className="text-[#A1A9BC]">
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
                  className="flex items-center justify-between gap-3 rounded-[14px] border border-white/[0.07] bg-[#1A1E29] p-3.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#F8FAFC]">
                      {c.display_name || 'Kreator'}
                    </p>
                    <p className="text-xs text-[#A1A9BC]">
                      {getModeLabel(c.default_mode as CreatorModeValue)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={assistingCreatorId === c.id}
                    onClick={() => void handleStartAssist(c.id)}
                    className="pressable min-h-[44px] shrink-0 rounded-xl bg-white/[0.11] px-3.5 py-2 text-xs font-semibold text-[#F8FAFC] border border-white/15 hover:bg-white/[0.18] disabled:opacity-60"
                  >
                    {assistingCreatorId === c.id
                      ? 'Membuka...'
                      : 'Bantu Kreator'}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-[14px] border border-amber-400/25 bg-[#1A1E29] px-3.5 py-3 text-xs text-[#A1A9BC]">
              Belum ada kreator yang mengaktifkan izin Bantuan Admin saat ini.
            </p>
          )}

          {!isAdminAssist ? (
            <div className="space-y-2.5 border-t border-amber-400/25 pt-3">
              <h3 className="text-sm font-bold text-amber-200">
                Verifikasi Pembayaran QRIS
              </h3>
              {adminBillingOrders.length === 0 ? (
                <p className="rounded-[14px] border border-amber-400/25 bg-[#1A1E29] px-3.5 py-3 text-xs text-[#A1A9BC]">
                  Belum ada pesanan QRIS yang menunggu konfirmasi.
                </p>
              ) : (
                <ul className="space-y-2">
                  {adminBillingOrders.map((ord) => (
                    <li
                      key={ord.order_id}
                      className="space-y-2 rounded-[14px] border border-white/[0.10] bg-[#1A1E29] p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-bold text-[#F8FAFC]">
                            {ord.creator_display_name} ·{' '}
                            {formatRupiahId(ord.amount_idr)}
                          </p>
                          <p className="font-mono text-[11px] text-[#A1A9BC]">
                            {ord.order_id} (+{ord.credits_granted} kredit)
                          </p>
                          {ord.payer_note ? (
                            <p className="mt-0.5 text-xs text-[#A1A9BC]">
                              Catatan: {ord.payer_note}
                            </p>
                          ) : null}
                        </div>
                        <span className="shrink-0 rounded-full border border-amber-400/25 bg-amber-500/12 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
                          {ord.status === 'awaiting_verification'
                            ? 'Sudah Transfer'
                            : 'Menunggu'}
                        </span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={reviewingOrderId === ord.order_id}
                          onClick={() =>
                            void handleAdminReviewQris(ord.order_id, 'approve')
                          }
                          className="pressable min-h-[40px] flex-1 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          {reviewingOrderId === ord.order_id
                            ? '...'
                            : 'Setujui Kredit'}
                        </button>
                        <button
                          type="button"
                          disabled={reviewingOrderId === ord.order_id}
                          onClick={() =>
                            void handleAdminReviewQris(ord.order_id, 'reject')
                          }
                          className="pressable min-h-[40px] rounded-xl border border-rose-400/35 bg-[#1A1E29] px-3 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/15 disabled:opacity-50"
                        >
                          Tolak
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* 7. Keluar Akun */}
      <section className="space-y-4 pb-2">
        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          className="pressable surface-card min-h-[48px] w-full rounded-[18px] px-4 py-3 text-sm font-semibold text-rose-300 hover:bg-rose-500/15 disabled:opacity-60"
        >
          {loggingOut ? 'Keluar...' : 'Keluar dari Akun'}
        </button>

        <nav
          aria-label="Kebijakan layanan"
          className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-[#94A3B8]"
        >
          <Link href="/legal/privacy" className="hover:text-[#F8FAFC]">
            Privasi
          </Link>
          <span>·</span>
          <Link href="/legal/terms" className="hover:text-[#F8FAFC]">
            Syarat
          </Link>
          <span>·</span>
          <Link href="/legal/refund" className="hover:text-[#F8FAFC]">
            Refund
          </Link>
          <span>·</span>
          <Link href="/legal/data-deletion" className="hover:text-[#F8FAFC]">
            Hapus Data
          </Link>
        </nav>
      </section>
    </div>
  );
}

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeftIcon,
  CheckIcon,
  CopyIcon,
  RefreshIcon,
} from '@/components/Icons';
import {
  Gate1ScriptReview,
  type Gate1SubmitPayload,
} from '@/components/jobs/Gate1ScriptReview';
import { VlogTeleprompterPanel } from '@/components/jobs/VlogTeleprompterPanel';
import {
  SceneStoryboardPanel,
  type StartRenderOptions,
} from '@/components/jobs/SceneStoryboardPanel';
import {
  VideoPreviewAndSubtitleEditor,
  type PublishFormPayload,
  type SubtitleStyleOptions,
} from '@/components/jobs/VideoPreviewAndSubtitleEditor';
import { PaymentModal } from '@/components/billing/PaymentModal';
import { CarouselPreviewPanel } from '@/components/jobs/CarouselPreviewPanel';
import { MultiPlatformPublishPanel } from '@/components/jobs/MultiPlatformPublishPanel';
import { isCarouselJob } from '@/lib/media/carousel-slide';
import {
  apiFetch,
  ApiHttpError,
  ApiUnauthorizedError,
  ASSIST_CHANGED_EVENT,
  copyTextToClipboard,
  formatCleanCaptionForCopy,
  formatShortDateTimeId,
  getModeLabel,
  JOB_STATUS_META,
  parseTalkingPoints,
  uploadJobEphemeralInput,
  type AssistStatusDto,
  type CreatorAssetDto,
  type CreatorProfileDto,
  type JobDetailDto,
  type JobInputDto,
  type JobSceneDto,
  type JobSubtitleDto,
} from '@/lib/ui/creator-labels';

interface JobApiResponse {
  job: JobDetailDto;
  scenes: JobSceneDto[];
  inputs: JobInputDto[];
  subtitles: JobSubtitleDto[];
}

const POLLING_STATUSES = new Set([
  'idea_received',
  'generating_visuals',
  'rendering_video',
]);

function getStageProgressIndex(status: JobDetailDto['status']): number {
  switch (status) {
    case 'idea_received':
    case 'awaiting_script_approval':
      return 0;
    case 'script_ready':
    case 'awaiting_footage':
    case 'generating_visuals':
    case 'awaiting_visual_approval':
      return 1;
    case 'rendering_video':
      return 2;
    case 'awaiting_video_approval':
    case 'scheduled':
    case 'published':
    case 'archived':
      return 3;
    case 'failed':
      return -1;
  }
}

export default function JobStudioPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const jobId = typeof params?.id === 'string' ? params.id : '';

  const [loading, setLoading] = useState(true);
  const [job, setJob] = useState<JobDetailDto | null>(null);
  const [scenes, setScenes] = useState<JobSceneDto[]>([]);
  const [inputs, setInputs] = useState<JobInputDto[]>([]);
  const [subtitles, setSubtitles] = useState<JobSubtitleDto[]>([]);
  const [assets, setAssets] = useState<CreatorAssetDto[]>([]);
  const [profile, setProfile] = useState<CreatorProfileDto | null>(null);
  const [isAdminAssist, setIsAdminAssist] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [submittingGate1, setSubmittingGate1] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [startingRender, setStartingRender] = useState(false);
  const [renderingSubtitles, setRenderingSubtitles] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [savingStyleSample, setSavingStyleSample] = useState(false);
  const [styleSaved, setStyleSaved] = useState(false);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [billingReasonMsg, setBillingReasonMsg] = useState<string | null>(null);
  const [lastPendingRenderOpts, setLastPendingRenderOpts] =
    useState<StartRenderOptions | null>(null);
  const [copiedScriptCaption, setCopiedScriptCaption] = useState(false);
  const [uploadingVoiceNote, setUploadingVoiceNote] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadJobBundle = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!jobId) return;
      if (!options?.silent) {
        setErrorMsg(null);
      }

      try {
        if (options?.silent) {
          const jobRes = await apiFetch<JobApiResponse>(
            `/api/jobs/${encodeURIComponent(jobId)}`,
          );
          setJob(jobRes.job);
          setScenes(jobRes.scenes ?? []);
          setInputs(jobRes.inputs ?? []);
          setSubtitles(jobRes.subtitles ?? []);
          return;
        }

        const jobRes = await apiFetch<JobApiResponse>(
          `/api/jobs/${encodeURIComponent(jobId)}`,
        );
        const [assistRes, profileRes, assetsRes] = await Promise.allSettled([
          apiFetch<AssistStatusDto>('/api/admin/assist'),
          apiFetch<{ profile: CreatorProfileDto }>('/api/creator/profile'),
          apiFetch<{ assets: CreatorAssetDto[] }>('/api/creator/assets'),
        ]);

        setJob(jobRes.job);
        setScenes(jobRes.scenes ?? []);
        setInputs(jobRes.inputs ?? []);
        setSubtitles(jobRes.subtitles ?? []);
        if (assistRes.status === 'fulfilled') {
          setIsAdminAssist(Boolean(assistRes.value.isAdminAssist));
        }
        if (profileRes.status === 'fulfilled') {
          setProfile(profileRes.value.profile);
        }
        if (assetsRes.status === 'fulfilled') {
          setAssets(assetsRes.value.assets ?? []);
        }
      } catch (err) {
        if (err instanceof ApiUnauthorizedError) {
          router.replace('/login');
          return;
        }
        if (options?.silent) {
          // Keep current job visible on transient mobile polling blips.
          return;
        }
        setJob(null);
        setScenes([]);
        setInputs([]);
        setSubtitles([]);
        setErrorMsg(
          err instanceof Error ? err.message : 'Gagal memuat detail proyek video.',
        );
      } finally {
        setLoading(false);
      }
    },
    [jobId, router],
  );

  useEffect(() => {
    void loadJobBundle();
  }, [loadJobBundle]);

  useEffect(() => {
    const onAssistChanged = () => {
      // Clear target-creator job state immediately before reloading so no cross-creator data lingers.
      setJob(null);
      setScenes([]);
      setInputs([]);
      setSubtitles([]);
      setAssets([]);
      setErrorMsg(null);
      setSuccessMsg(null);
      setStyleSaved(false);
      setConfirmDelete(false);
      setLoading(true);
      void loadJobBundle();
    };
    window.addEventListener(ASSIST_CHANGED_EVENT, onAssistChanged);
    return () => {
      window.removeEventListener(ASSIST_CHANGED_EVENT, onAssistChanged);
    };
  }, [loadJobBundle]);

  const jobStatus = job?.status;
  const loadedJobId = job?.id;

  useEffect(() => {
    if (!loadedJobId || !jobStatus || !POLLING_STATUSES.has(jobStatus)) return;
    const timer = window.setInterval(() => {
      void loadJobBundle({ silent: true });
    }, 8000);
    return () => {
      window.clearInterval(timer);
    };
  }, [loadedJobId, jobStatus, loadJobBundle]);

  const talkingPoints = useMemo(
    () => parseTalkingPoints(job?.talking_points_json),
    [job?.talking_points_json],
  );

  const cleanCaptionForScriptOnly = useMemo(
    () => formatCleanCaptionForCopy(job?.caption_text, job?.hashtags),
    [job?.caption_text, job?.hashtags],
  );

  const handleSaveDraft = async (payload: Gate1SubmitPayload) => {
    if (!job) return;
    setSavingDraft(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiFetch<{ job: JobDetailDto }>(
        `/api/jobs/${encodeURIComponent(job.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      setJob((prev) => (prev ? { ...prev, ...res.job } : res.job));
      setSuccessMsg('Perubahan draf naskah berhasil disimpan.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyimpan draf naskah.',
      );
    } finally {
      setSavingDraft(false);
    }
  };

  const handleApproveScript = async (payload: Gate1SubmitPayload) => {
    if (!job) return;
    setSubmittingGate1(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiFetch<{ job: JobDetailDto; scenes?: JobSceneDto[] }>(
        `/api/jobs/${encodeURIComponent(job.id)}/approve-script`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      setJob(res.job);
      if (Array.isArray(res.scenes)) {
        setScenes(res.scenes);
      }
      setSuccessMsg('Naskah disetujui. Lanjut ke tahap berikutnya.');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal menyetujui naskah.';
      if (
        msg.includes('status job saat ini adalah') ||
        msg.includes('Status job sudah berubah')
      ) {
        setSuccessMsg('Proyek sudah melanjut ke tahap berikutnya. Memuat tampilan terbaru...');
        void loadJobBundle({ silent: true });
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setSubmittingGate1(false);
    }
  };

  const handleVlogUploadSuccess = async (result: {
    input: JobInputDto;
    jobStatus: JobDetailDto['status'];
  }) => {
    if (!job) return;
    setInputs((prev) => [result.input, ...prev]);
    setJob((prev) => (prev ? { ...prev, status: result.jobStatus } : prev));
    setErrorMsg(null);

    try {
      await apiFetch(`/api/jobs/${encodeURIComponent(job.id)}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ renderKind: 'full' }),
      });
      setSuccessMsg('Rekaman vlog diterima dan proses render video telah dimulai.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `Rekaman tersimpan, namun gagal memulai render otomatis: ${err.message}`
          : 'Rekaman tersimpan, namun gagal memulai render otomatis.',
      );
    }
    await loadJobBundle({ silent: true });
  };

  const handleVoiceNoteUpload = async (file: File | undefined) => {
    if (!job || !file || uploadingVoiceNote) return;
    setUploadingVoiceNote(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await uploadJobEphemeralInput({
        jobId: job.id,
        inputType: 'voice_note_audio',
        file,
        allowedMimePrefixes: ['audio/'],
      });
      setInputs((prev) => [res.input, ...prev]);
      setSuccessMsg('Rekaman voice note asli berhasil disimpan ke proyek ini.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal mengunggah rekaman suara asli.',
      );
    } finally {
      setUploadingVoiceNote(false);
    }
  };

  const handleStartFullRender = async (opts?: StartRenderOptions) => {
    if (!job || startingRender) return;
    setStartingRender(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await apiFetch(`/api/jobs/${encodeURIComponent(job.id)}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          renderKind: 'full',
          ...(opts?.transitionPreset
            ? { transitionPreset: opts.transitionPreset }
            : {}),
          ...(opts?.motionTemplate
            ? { motionTemplate: opts.motionTemplate }
            : {}),
          ...(opts?.fontPreset ? { fontPreset: opts.fontPreset } : {}),
          ...(opts?.textSize ? { textSize: opts.textSize } : {}),
          ...(opts?.accentColor ? { accentColor: opts.accentColor } : {}),
          ...(opts?.subtitleColor
            ? { subtitleColor: opts.subtitleColor }
            : {}),
          ...(opts?.qualityTier ? { qualityTier: opts.qualityTier } : {}),
        }),
      });
      setJob((prev) => (prev ? { ...prev, status: 'rendering_video' } : prev));
      setSuccessMsg('Antrean render video 9:16 telah dikirim ke worker.');
    } catch (err) {
      if (
        err instanceof ApiHttpError &&
        (err.status === 402 || err.code === 'INSUFFICIENT_CREDITS')
      ) {
        setLastPendingRenderOpts(opts ?? null);
        setBillingReasonMsg(err.message);
        setPaymentModalOpen(true);
        return;
      }
      const msg =
        err instanceof Error ? err.message : 'Gagal memulai proses render video.';
      if (
        msg.includes('sedang berjalan') ||
        msg.includes('Status job berubah')
      ) {
        setSuccessMsg('Proses render sudah berjalan. Memuat status terbaru...');
        void loadJobBundle({ silent: true });
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setStartingRender(false);
    }
  };

  const handleSaveSubtitles = async (
    nextSubtitles: JobSubtitleDto[],
    styleOpts?: SubtitleStyleOptions,
  ) => {
    if (!job || renderingSubtitles) return;
    setRenderingSubtitles(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const payloadSubtitles = nextSubtitles.map((seg, idx) => ({
        segment_index: Number.isInteger(seg.segment_index)
          ? seg.segment_index
          : idx,
        start_ms: Math.max(0, Math.round(seg.start_ms)),
        end_ms: Math.max(Math.round(seg.start_ms), Math.round(seg.end_ms)),
        text: seg.text,
        words_json: Array.isArray(seg.words_json) ? seg.words_json : [],
      }));

      await apiFetch(`/api/jobs/${encodeURIComponent(job.id)}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          renderKind: 'subtitle_only',
          subtitles: payloadSubtitles,
          ...(styleOpts?.fontPreset ? { fontPreset: styleOpts.fontPreset } : {}),
          ...(styleOpts?.textSize ? { textSize: styleOpts.textSize } : {}),
          ...(styleOpts?.subtitleColor
            ? { subtitleColor: styleOpts.subtitleColor }
            : {}),
        }),
      });
      setSubtitles(payloadSubtitles);
      setJob((prev) => (prev ? { ...prev, status: 'rendering_video' } : prev));
      setSuccessMsg('Re-render cepat subtitle sedang diproses.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memperbarui subtitle.',
      );
    } finally {
      setRenderingSubtitles(false);
    }
  };

  const handlePublish = async (payload: PublishFormPayload) => {
    if (!job || publishing || isAdminAssist) return;
    setPublishing(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await apiFetch(`/api/jobs/${encodeURIComponent(job.id)}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      setJob((prev) => (prev ? { ...prev, status: 'scheduled' } : prev));
      setSuccessMsg(
        payload.provider === 'buffer'
          ? 'Video berhasil dijadwalkan ke Buffer dan pengingat Telegram dikirim.'
          : 'Jadwal pengingat manual berhasil disimpan.',
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menjadwalkan publikasi.',
      );
    } finally {
      setPublishing(false);
    }
  };

  const handleMarkPublished = async () => {
    if (!job || publishing || isAdminAssist) return;
    setPublishing(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await apiFetch(`/api/jobs/${encodeURIComponent(job.id)}/publish`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      setJob((prev) => (prev ? { ...prev, status: 'published' } : prev));
      setSuccessMsg('Proyek ditandai sudah tayang di TikTok!');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal menandai status sudah tayang.',
      );
    } finally {
      setPublishing(false);
    }
  };

  const handleSaveStyleSample = async () => {
    if (!job || savingStyleSample || styleSaved) return;
    setSavingStyleSample(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const clampedTitle = job.title?.trim().slice(0, 160) || undefined;
      const clampedHook = job.hook_text?.trim().slice(0, 500) || undefined;
      const clampedScript =
        job.voiceover_script?.trim().slice(0, 2000) || undefined;
      const clampedCaption =
        job.caption_text?.trim().slice(0, 2000) || undefined;

      await apiFetch('/api/creator/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appendSample: {
            title: clampedTitle,
            hook: clampedHook,
            script: clampedScript,
            caption: clampedCaption,
          },
        }),
      });
      setStyleSaved(true);
      setSuccessMsg(
        'Naskah dan caption ini telah disimpan ke Contoh Gaya (DNA Kreator) Anda.',
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal menyimpan contoh gaya ke profil.',
      );
    } finally {
      setSavingStyleSample(false);
    }
  };

  const handleRetry = async () => {
    if (!job || retrying) return;
    setRetrying(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiFetch<{
        job: JobDetailDto;
        resumedFromStage: string;
      }>(`/api/jobs/${encodeURIComponent(job.id)}/retry`, {
        method: 'POST',
      });
      setJob(res.job);
      setSuccessMsg('Proyek dipulihkan ke tahap sebelumnya.');
      await loadJobBundle({ silent: true });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal mengulang proses proyek.',
      );
    } finally {
      setRetrying(false);
    }
  };

  const handleDeleteJob = async () => {
    if (!job || deleting) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await apiFetch(`/api/jobs/${encodeURIComponent(job.id)}`, {
        method: 'DELETE',
      });
      router.push('/');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menghapus proyek.',
      );
      setDeleting(false);
    }
  };

  const handleCopyScriptCaption = async () => {
    if (!cleanCaptionForScriptOnly) return;
    try {
      await copyTextToClipboard(cleanCaptionForScriptOnly);
      setCopiedScriptCaption(true);
      window.setTimeout(() => setCopiedScriptCaption(false), 2500);
    } catch {
      setErrorMsg('Gagal menyalin otomatis. Salin teks di kotak caption.');
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-16 animate-pulse rounded-2xl bg-[#1A1E29]" />
        <div className="h-64 animate-pulse rounded-2xl bg-[#1A1E29]" />
      </div>
    );
  }

  if (!job) {
    return (
      <div className="space-y-4">
        <div
          role="alert"
          className="rounded-2xl border border-rose-400/30 bg-rose-500/15 p-4 text-sm font-medium text-rose-200"
        >
          {errorMsg || 'Proyek video tidak ditemukan.'}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadJobBundle();
            }}
            className="pressable inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white/[0.11] px-4 py-2 text-xs font-semibold text-[#F8FAFC] border border-white/15 hover:bg-white/[0.18]"
          >
            <RefreshIcon className="h-3.5 w-3.5" />
            <span>Muat Ulang</span>
          </button>
          <Link
            href="/"
            className="pressable surface-card inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-[#F8FAFC]"
          >
            <ArrowLeftIcon className="h-3.5 w-3.5" />
            <span>Kembali ke Beranda</span>
          </Link>
        </div>
      </div>
    );
  }

  const statusMeta = JOB_STATUS_META[job.status];
  const stageIdx = getStageProgressIndex(job.status);
  const displayTitle =
    job.title?.trim() ||
    job.hook_text?.trim() ||
    job.input_text?.trim() ||
    'Proyek Video';

  const hasVoiceNoteInput = inputs.some(
    (item) => item.input_type === 'voice_note_audio',
  );

  return (
    <div className="space-y-5">
      <header className="glass-hero space-y-3 rounded-[24px] p-4">
        <div className="flex items-center justify-between gap-2">
          <Link
            href="/"
            prefetch={true}
            className="pressable inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#1A1E29] px-3 text-xs font-semibold text-[#F8FAFC] hover:bg-[#222736]"
          >
            <ArrowLeftIcon className="h-3.5 w-3.5" />
            <span>Beranda</span>
          </Link>
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${statusMeta.badgeClass}`}
          >
            {statusMeta.label}
          </span>
        </div>

        <div className="space-y-1">
          <p className="text-xs font-semibold text-[#A1A9BC]">
            {getModeLabel(job.mode)}
          </p>
          <h1 className="text-xl font-bold tracking-tight text-[#F8FAFC]">
            {displayTitle}
          </h1>
          <p className="tabular-nums text-xs text-[#A1A9BC]">
            Diperbarui {formatShortDateTimeId(job.updated_at || job.created_at)}
          </p>
        </div>

        {stageIdx >= 0 ? (
          <ol
            aria-label="Tahapan produksi"
            className="grid grid-cols-4 gap-1.5 pt-0.5"
          >
            {(
              [
                'Naskah',
                job.mode === 'vlog_affiliate' ? 'Rekaman' : 'Visual',
                'Render',
                'Siap',
              ] as const
            ).map((label, idx) => (
              <li key={label} className="space-y-1">
                <div
                  className={`h-1.5 rounded-full transition-colors duration-200 ${
                    idx <= stageIdx ? 'bg-[#F8FAFC]' : 'bg-white/12'
                  }`}
                />
                <span
                  className={`block text-xs font-medium ${
                    idx === stageIdx
                      ? 'font-semibold text-[#F8FAFC]'
                      : 'text-[#A1A9BC]'
                  }`}
                >
                  {label}
                </span>
              </li>
            ))}
          </ol>
        ) : null}
      </header>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-400/30 bg-rose-500/15 px-3.5 py-2.5 text-xs font-medium text-rose-200"
        >
          {errorMsg}
        </div>
      ) : null}

      {successMsg ? (
        <div
          role="status"
          className="rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-3.5 py-2.5 text-xs font-medium text-emerald-200"
        >
          {successMsg}
        </div>
      ) : null}

      {job.status === 'idea_received' ? (
        <section className="surface-card space-y-3 rounded-[24px] p-5">
          <h2 className="text-base font-bold text-[#F8FAFC]">
            Sedang Menyusun Draf Naskah...
          </h2>
          <p className="text-xs leading-relaxed text-[#A1A9BC]">
            Ide Anda sedang diproses sesuai gaya bahasa kreator. Halaman ini diperbarui otomatis.
          </p>
          <button
            type="button"
            onClick={() => void loadJobBundle()}
            className="pressable inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/15 bg-[#1A1E29] px-4 py-2 text-xs font-semibold text-[#F8FAFC] hover:bg-[#0E1117]"
          >
            <RefreshIcon className="h-3.5 w-3.5" />
            <span>Segarkan Status</span>
          </button>
        </section>
      ) : null}

      {job.status === 'awaiting_script_approval' ? (
        <Gate1ScriptReview
          mode={job.mode}
          audioMode={job.audio_mode}
          job={job}
          onSubmit={handleApproveScript}
          onSaveDraft={handleSaveDraft}
          submitting={submittingGate1}
          savingDraft={savingDraft}
        />
      ) : null}

      {job.status === 'script_ready' ? (
        <div className="space-y-4">
          {isCarouselJob(job.sound_note) ? (
            <CarouselPreviewPanel job={job} scenes={scenes} />
          ) : (
            <VlogTeleprompterPanel
              jobId={job.id}
              talkingPoints={talkingPoints}
              voiceoverScript={job.voiceover_script}
              hookText={job.hook_text}
              soundNote={job.sound_note}
              productLinkNote={job.product_link_note}
              inputs={inputs}
              showUpload={false}
            />
          )}

          <section className="surface-card space-y-3 rounded-[24px] p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#F8FAFC]">
                Caption Siap Salin (1-Tap)
              </h2>
              <button
                type="button"
                onClick={() => void handleCopyScriptCaption()}
                className="pressable inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white/[0.11] px-4 py-2 text-xs font-semibold text-[#F8FAFC] border border-white/15 hover:bg-white/[0.18]"
              >
                {copiedScriptCaption ? (
                  <CheckIcon className="h-3.5 w-3.5" />
                ) : (
                  <CopyIcon className="h-3.5 w-3.5" />
                )}
                <span>{copiedScriptCaption ? 'Tersalin' : 'Salin Caption'}</span>
              </button>
            </div>
            <pre className="whitespace-pre-wrap rounded-[14px] border border-white/[0.07] bg-[#0E1117] p-3.5 font-sans text-xs leading-relaxed text-[#F8FAFC]">
              {cleanCaptionForScriptOnly || 'Belum ada caption.'}
            </pre>
            <button
              type="button"
              disabled={isAdminAssist || publishing}
              onClick={() => void handleMarkPublished()}
              className="pressable inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckIcon className="h-4 w-4" />
              <span>Tandai Sudah Tayang di TikTok</span>
            </button>
            {isAdminAssist ? (
              <p className="text-xs text-amber-200">
                Tombol publish dikunci selama Mode Bantuan Admin aktif.
              </p>
            ) : null}
          </section>
        </div>
      ) : null}

      {job.status === 'awaiting_footage' ? (
        <VlogTeleprompterPanel
          jobId={job.id}
          talkingPoints={talkingPoints}
          voiceoverScript={job.voiceover_script}
          hookText={job.hook_text}
          soundNote={job.sound_note}
          productLinkNote={job.product_link_note}
          inputs={inputs}
          showUpload={true}
          onUploadSuccess={handleVlogUploadSuccess}
        />
      ) : null}

      {job.status === 'generating_visuals' ||
      job.status === 'awaiting_visual_approval' ? (
        <div className="space-y-4">
          {job.mode === 'product_promo' &&
          job.audio_mode === 'creator_voice_note' ? (
            <section className="surface-card space-y-2.5 rounded-[24px] p-4">
              <h2 className="text-sm font-bold text-[#F8FAFC]">
                Voice Note Asli Narator
              </h2>
              <p className="text-xs leading-relaxed text-[#A1A9BC]">
                {hasVoiceNoteInput
                  ? 'Voice note asli sudah terpasang pada proyek ini. Unggah file baru jika ingin menggantinya.'
                  : 'Unggah rekaman suara asli Anda (M4A, MP3, OGG, WebM, maks. 50 MB) sebelum merender video.'}
              </p>
              <input
                type="file"
                aria-label="Unggah Voice Note Asli"
                accept="audio/mp4,audio/m4a,audio/ogg,audio/webm,audio/mpeg,.m4a,.mp3,.ogg,.opus,.webm"
                disabled={uploadingVoiceNote}
                onChange={(e) =>
                  void handleVoiceNoteUpload(e.target.files?.[0])
                }
                className="studio-input block px-3 py-2 text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-white/[0.14] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[#F8FAFC]"
              />
            </section>
          ) : null}

          <SceneStoryboardPanel
            jobId={job.id}
            mode={job.mode}
            jobStatus={job.status}
            scenes={scenes}
            assets={assets}
            onSceneUpdated={(updatedScene) =>
              setScenes((prev) =>
                prev.map((s) => (s.id === updatedScene.id ? updatedScene : s)),
              )
            }
            onStartRender={handleStartFullRender}
            onOpenBilling={() => {
              setBillingReasonMsg(null);
              setPaymentModalOpen(true);
            }}
            startingRender={startingRender}
          />
        </div>
      ) : null}

      <PaymentModal
        open={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        reasonMessage={billingReasonMsg}
        onPaymentSuccess={() => {
          setBillingReasonMsg(null);
          setSuccessMsg('Kredit berhasil ditambahkan! Anda bisa langsung melanjutkan render.');
          if (lastPendingRenderOpts) {
            const retryOpts = lastPendingRenderOpts;
            setLastPendingRenderOpts(null);
            setPaymentModalOpen(false);
            void handleStartFullRender(retryOpts);
          }
        }}
      />

      {job.status === 'rendering_video' ? (
        <section className="surface-card space-y-3 rounded-[24px] border border-sky-400/30/80 p-5">
          <span className="inline-flex rounded-lg border border-sky-400/30 bg-sky-500/15 px-2.5 py-0.5 text-xs font-semibold text-sky-200">
            Merender Video 9:16
          </span>
          <h2 className="text-base font-bold text-[#F8FAFC]">
            Video Anda Sedang Dirakit...
          </h2>
          <p className="text-xs leading-relaxed text-[#A1A9BC]">
            Worker menggabungkan visual, suara, dan subtitle secara paralel. Notifikasi akan dikirim segera setelah video siap.
          </p>
          <button
            type="button"
            onClick={() => void loadJobBundle()}
            className="pressable inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/15 bg-[#1A1E29] px-4 py-2 text-xs font-semibold text-[#F8FAFC] hover:bg-[#0E1117]"
          >
            <RefreshIcon className="h-3.5 w-3.5" />
            <span>Cek Status Render Sekarang</span>
          </button>
        </section>
      ) : null}

      {job.status === 'awaiting_video_approval' ||
      job.status === 'scheduled' ||
      job.status === 'published' ? (
        <VideoPreviewAndSubtitleEditor
          isAdminAssist={isAdminAssist}
          isAigc={job.is_aigc}
          videoUrl={job.final_video_url}
          durationSec={job.duration_sec}
          jobStatus={job.status}
          title={job.title}
          caption={job.caption_text ?? ''}
          hashtags={job.hashtags ?? []}
          soundNote={job.sound_note ?? ''}
          productNote={job.product_link_note ?? ''}
          bufferConnected={Boolean(profile?.buffer_connected)}
          defaultPublishMode={profile?.default_publish_mode ?? 'notify_me'}
          subtitles={subtitles}
          onSaveSubtitles={handleSaveSubtitles}
          onPublish={handlePublish}
          onMarkPublished={handleMarkPublished}
          onSaveStyleSample={handleSaveStyleSample}
          renderingSubtitles={renderingSubtitles}
          publishing={publishing}
          savingStyleSample={savingStyleSample}
          styleSaved={styleSaved}
        />
      ) : null}

      {job.status === 'awaiting_video_approval' ||
      job.status === 'scheduled' ||
      job.status === 'published' ? (
        <MultiPlatformPublishPanel
          jobId={job.id}
          caption={cleanCaptionForScriptOnly || job.caption_text || ''}
          mediaKind={isCarouselJob(job.sound_note) ? 'carousel' : 'video'}
          isAdminAssist={isAdminAssist}
        />
      ) : null}

      {job.status === 'archived' ? (
        <section className="surface-card space-y-3 rounded-[24px] p-5">
          <h2 className="text-base font-bold text-[#F8FAFC]">
            Proyek Diarsipkan
          </h2>
          <p className="text-xs leading-relaxed text-[#A1A9BC]">
            Proyek ini sudah selesai masa simpannya atau diarsipkan. Anda tetap dapat menyalin caption terakhir di bawah.
          </p>
          {cleanCaptionForScriptOnly ? (
            <pre className="whitespace-pre-wrap rounded-[14px] border border-white/[0.07] bg-[#0E1117] p-3 font-sans text-xs text-[#F8FAFC]">
              {cleanCaptionForScriptOnly}
            </pre>
          ) : null}
        </section>
      ) : null}

      {job.status === 'failed' ? (
        <section className="space-y-3 rounded-[24px] border border-rose-400/30 bg-rose-500/15/85 p-5">
          <h2 className="text-base font-bold text-rose-950">
            Proses Terhenti Sementara
          </h2>
          <p className="text-xs leading-relaxed text-rose-200">
            {job.error_message ||
              'Terjadi kendala saat memproses proyek ini. Coba ulangi dari tahap terakhir.'}
          </p>
          {job.last_failed_stage ? (
            <p className="text-xs font-medium text-rose-800">
              Tahap terakhir: {JOB_STATUS_META[job.last_failed_stage as JobDetailDto['status']]?.label ?? job.last_failed_stage}
            </p>
          ) : null}
          <button
            type="button"
            disabled={retrying}
            onClick={() => void handleRetry()}
            className="pressable cta-primary inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-[14px] px-4 py-3 text-sm font-bold text-white disabled:opacity-60"
          >
            <RefreshIcon className="h-4 w-4" />
            <span>{retrying ? 'Memulihkan Proyek...' : 'Coba Lagi'}</span>
          </button>
        </section>
      ) : null}

      <section className="surface-card rounded-[24px] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-[#A1A9BC]">Kelola proyek ini</p>
          {confirmDelete ? (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDelete(false)}
                className="pressable min-h-[44px] rounded-xl border border-white/15 bg-[#1A1E29] px-3 py-2 text-xs font-semibold text-[#A1A9BC]"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleDeleteJob()}
                className="pressable min-h-[44px] rounded-xl bg-rose-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
              >
                {deleting ? 'Menghapus...' : 'Ya, Hapus Permanen'}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="pressable min-h-[44px] rounded-xl border border-white/15 bg-[#1A1E29] px-3.5 py-2 text-xs font-semibold text-[#A1A9BC] hover:border-rose-400/35 hover:text-rose-300"
            >
              Hapus Proyek
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

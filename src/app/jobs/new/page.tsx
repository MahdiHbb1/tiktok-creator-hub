'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronRightIcon,
  DocumentTextIcon,
  MicIcon,
  StopSquareIcon,
} from '@/components/Icons';
import { PrivacyNotice } from '@/components/PrivacyNotice';
import {
  apiFetch,
  ApiUnauthorizedError,
  ASSIST_CHANGED_EVENT,
  AUDIO_MODE_OPTIONS,
  CREATOR_MODE_OPTIONS,
  getAssetTypeLabel,
  MAX_EPHEMERAL_UPLOAD_BYTES,
  resolveBrowserFileMime,
  uploadJobEphemeralInput,
  type AudioModeValue,
  type CreatorAssetDto,
  type CreatorModeValue,
  type CreatorProfileDto,
  type JobDetailDto,
} from '@/lib/ui/creator-labels';

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/ogg',
  'audio/opus',
  'audio/webm',
  'audio/mpeg',
  'audio/mp3',
]);

const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
]);

export default function NewJobPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [assets, setAssets] = useState<CreatorAssetDto[]>([]);
  const [mode, setMode] = useState<CreatorModeValue>('product_promo');
  const [audioMode, setAudioMode] = useState<AudioModeValue>('silent_or_native');
  const [inputText, setInputText] = useState('');
  const [inputReferenceUrl, setInputReferenceUrl] = useState('');
  const [referenceManualNotes, setReferenceManualNotes] = useState('');
  const [highlightManualNotes, setHighlightManualNotes] = useState(false);
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);

  // Voice recording / audio upload
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioInputKey, setAudioInputKey] = useState(0);
  const [productClipFile, setProductClipFile] = useState<File | null>(null);
  const [productClipInputKey, setProductClipInputKey] = useState(0);
  const [recording, setRecording] = useState(false);
  const [supportsRecording, setSupportsRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdDraftJobId, setCreatedDraftJobId] = useState<string | null>(
    null,
  );

  useEffect(() => {
    setSupportsRecording(
      typeof window !== 'undefined' &&
        typeof navigator !== 'undefined' &&
        Boolean(navigator.mediaDevices?.getUserMedia) &&
        typeof MediaRecorder !== 'undefined',
    );
  }, []);

  const loadCreatorContext = useCallback(async () => {
    setErrorMsg(null);
    try {
      const [profileRes, assetsRes] = await Promise.all([
        apiFetch<{ profile: CreatorProfileDto }>('/api/creator/profile'),
        apiFetch<{ assets: CreatorAssetDto[] }>('/api/creator/assets'),
      ]);
      const p = profileRes.profile;
      setMode(p.default_mode);
      setAudioMode(
        !p.onboarding_completed && p.default_mode === 'product_promo'
          ? 'silent_or_native'
          : p.default_mode === 'product_promo'
            ? p.default_audio_mode === 'edge_tts'
              ? 'silent_or_native'
              : p.default_audio_mode
            : p.default_audio_mode,
      );
      setAssets(assetsRes.assets ?? []);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal memuat profil dan galeri aset kreator.',
      );
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    void loadCreatorContext();
  }, [loadCreatorContext]);

  useEffect(() => {
    const onAssistChanged = () => {
      setAssets([]);
      setSelectedAssetIds([]);
      setHighlightManualNotes(false);
      setCreatedDraftJobId(null);
      void loadCreatorContext();
    };
    window.addEventListener(ASSIST_CHANGED_EVENT, onAssistChanged);
    return () => {
      window.removeEventListener(ASSIST_CHANGED_EVENT, onAssistChanged);
    };
  }, [loadCreatorContext]);

  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
    };
  }, []);

  const toggleAsset = (assetId: string) => {
    setSelectedAssetIds((prev) =>
      prev.includes(assetId)
        ? prev.filter((id) => id !== assetId)
        : prev.length < 10
          ? [...prev, assetId]
          : prev,
    );
  };

  const handleAudioFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setErrorMsg(null);
    if (!file) {
      setAudioFile(null);
      return;
    }

    const mime = resolveBrowserFileMime(file, 'audio');
    if (!ALLOWED_AUDIO_MIMES.has(mime)) {
      setErrorMsg(
        'Format file suara harus M4A, MP3, OGG, Opus, atau WebM audio.',
      );
      setAudioInputKey((k) => k + 1);
      return;
    }
    if (file.size <= 0) {
      setErrorMsg('File rekaman suara kosong.');
      setAudioInputKey((k) => k + 1);
      return;
    }
    if (file.size > MAX_EPHEMERAL_UPLOAD_BYTES) {
      setErrorMsg('Ukuran rekaman suara maksimal 50 MB.');
      setAudioInputKey((k) => k + 1);
      return;
    }
    setAudioFile(file);
  };

  const handleProductClipChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setErrorMsg(null);
    if (!file) {
      setProductClipFile(null);
      return;
    }

    const mime = resolveBrowserFileMime(file, 'video');
    if (!ALLOWED_VIDEO_MIMES.has(mime)) {
      setErrorMsg('Format klip video produk harus MP4, MOV, atau WebM.');
      setProductClipInputKey((k) => k + 1);
      return;
    }
    if (file.size <= 0) {
      setErrorMsg('File klip video produk kosong.');
      setProductClipInputKey((k) => k + 1);
      return;
    }
    if (file.size > MAX_EPHEMERAL_UPLOAD_BYTES) {
      setErrorMsg('Ukuran klip video produk maksimal 50 MB.');
      setProductClipInputKey((k) => k + 1);
      return;
    }
    setProductClipFile(file);
  };

  const handleToggleRecording = async () => {
    setErrorMsg(null);
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/ogg')
          ? 'audio/ogg'
          : '';
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const mime = (recorder.mimeType || 'audio/webm').split(';')[0];
        const blob = new Blob(chunksRef.current, { type: mime });
        if (blob.size > MAX_EPHEMERAL_UPLOAD_BYTES) {
          setErrorMsg('Rekaman suara melebihi batas maksimal 50 MB.');
          return;
        }
        if (blob.size > 0) {
          const ext = mime.includes('ogg') ? 'ogg' : 'webm';
          const recordedFile = new File([blob], `voice-note.${ext}`, {
            type: mime,
          });
          setAudioFile(recordedFile);
        }
      };

      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setErrorMsg(
        'Tidak dapat mengakses mikrofon. Pastikan izin mikrofon aktif atau unggah file audio langsung.',
      );
      setRecording(false);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;

    setErrorMsg(null);
    setHighlightManualNotes(false);
    setCreatedDraftJobId(null);

    const trimmedText = inputText.trim();
    const trimmedRef = inputReferenceUrl.trim();
    const trimmedManual = referenceManualNotes.trim();

    if (
      !trimmedText &&
      !trimmedRef &&
      !trimmedManual &&
      selectedAssetIds.length === 0 &&
      !audioFile
    ) {
      setErrorMsg(
        'Isi ide konten, tempel link referensi, rekam suara, atau pilih minimal 1 aset produk.',
      );
      return;
    }

    setSubmitting(true);
    try {
      const effectiveAudioMode: AudioModeValue =
        mode === 'faceless_ai'
          ? 'edge_tts'
          : mode === 'vlog_affiliate'
            ? 'silent_or_native'
            : audioFile && audioMode === 'silent_or_native'
              ? 'creator_voice_note'
              : audioMode;

      let created: { job: JobDetailDto };
      if (audioFile) {
        const form = new FormData();
        form.append('mode', mode);
        form.append('audioMode', effectiveAudioMode);
        form.append('sourceChannel', 'pwa');
        if (trimmedText) {
          form.append('inputText', trimmedText);
        }
        if (trimmedRef) {
          form.append('inputReferenceUrl', trimmedRef);
        }
        if (trimmedManual) {
          form.append('referenceManualNotes', trimmedManual);
        }
        if (selectedAssetIds.length > 0) {
          form.append('selectedAssetIds', JSON.stringify(selectedAssetIds));
        }
        form.append('voiceNote', audioFile);

        created = await apiFetch<{ job: JobDetailDto }>('/api/jobs', {
          method: 'POST',
          body: form,
        });
      } else {
        created = await apiFetch<{ job: JobDetailDto }>('/api/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode,
            audioMode: effectiveAudioMode,
            sourceChannel: 'pwa',
            inputText: trimmedText || undefined,
            inputReferenceUrl: trimmedRef || null,
            referenceManualNotes: trimmedManual || undefined,
            selectedAssetIds,
          }),
        });
      }

      if (mode === 'product_promo' && productClipFile) {
        try {
          await uploadJobEphemeralInput({
            jobId: created.job.id,
            inputType: 'product_clip',
            file: productClipFile,
            allowedMimePrefixes: ['video/'],
          });
        } catch (uploadErr) {
          setCreatedDraftJobId(created.job.id);
          setErrorMsg(
            uploadErr instanceof Error
              ? `Naskah dibuat, namun unggah klip video produk gagal: ${uploadErr.message}`
              : 'Naskah dibuat, namun unggah klip video produk gagal.',
          );
          return;
        }
      }

      router.push(`/jobs/${created.job.id}`);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      const msg =
        err instanceof Error ? err.message : 'Gagal membuat draf video baru.';
      if (/tidak dapat diakses otomatis|referensi/i.test(msg)) {
        setHighlightManualNotes(true);
      }
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-14 animate-pulse rounded-2xl bg-white" />
        <div className="h-64 animate-pulse rounded-2xl bg-white" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-[#18181B]">
            Buat Video Baru
          </h1>
          <p className="text-sm leading-relaxed text-[#57534E]">
            Kirim ide singkat, link referensi TikTok, rekaman suara, atau pilih produk dari galeri Anda.
          </p>
        </div>
        <Link
          href="/"
          className="pressable surface-card inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl px-3 text-xs font-semibold text-[#18181B] hover:bg-[#FAF9F6]"
        >
          <ArrowLeftIcon className="h-3.5 w-3.5" />
          <span>Beranda</span>
        </Link>
      </header>

      <PrivacyNotice compact />

      {errorMsg ? (
        <div
          role="alert"
          className="space-y-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
        >
          <p>{errorMsg}</p>
          {createdDraftJobId ? (
            <Link
              href={`/jobs/${createdDraftJobId}`}
              className="pressable inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl bg-[#18181B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
            >
              <span>Buka Draft Konten</span>
              <ChevronRightIcon className="h-3.5 w-3.5" />
            </Link>
          ) : null}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-5">
        <fieldset className="surface-card space-y-2.5 rounded-[20px] p-4">
          <legend className="px-1 text-sm font-bold text-[#18181B]">
            1. Pilih Jenis Video
          </legend>
          <div className="space-y-2">
            {CREATOR_MODE_OPTIONS.map((opt) => {
              const checked = mode === opt.value;
              return (
                <label
                  key={opt.value}
                  htmlFor={`new-mode-${opt.value}`}
                  className={`pressable flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border p-3 ${
                    checked
                      ? 'border-[#18181B] bg-[#FAF9F6] ring-1 ring-[#18181B]/10'
                      : 'border-[#E7E5E4] bg-white hover:border-[#D6D3D1]'
                  }`}
                >
                  <input
                    id={`new-mode-${opt.value}`}
                    type="radio"
                    name="creator-mode"
                    value={opt.value}
                    checked={checked}
                    onChange={() => {
                      setMode(opt.value);
                      if (opt.value === 'faceless_ai') {
                        setAudioMode('edge_tts');
                      } else {
                        setAudioMode('silent_or_native');
                      }
                      if (opt.value !== 'product_promo') {
                        setProductClipFile(null);
                        setProductClipInputKey((k) => k + 1);
                      }
                    }}
                    className="mt-0.5 h-4 w-4 accent-[#E11D48]"
                  />
                  <span className="space-y-0.5">
                    <span className="block text-sm font-semibold text-[#18181B]">
                      {opt.label}
                    </span>
                    <span className="block text-xs text-[#57534E]">
                      {opt.description}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        {mode === 'product_promo' ? (
          <fieldset className="surface-card space-y-2.5 rounded-[20px] p-4">
            <legend className="px-1 text-sm font-bold text-[#18181B]">
              2. Pilihan Suara Narasi
            </legend>
            <div className="space-y-2">
              {AUDIO_MODE_OPTIONS.map((opt) => {
                const checked = audioMode === opt.value;
                return (
                  <label
                    key={opt.value}
                    htmlFor={`new-audio-${opt.value}`}
                    className={`pressable flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border p-3 ${
                      checked
                        ? 'border-[#18181B] bg-[#FAF9F6] ring-1 ring-[#18181B]/10'
                        : 'border-[#E7E5E4] bg-white hover:border-[#D6D3D1]'
                    }`}
                  >
                    <input
                      id={`new-audio-${opt.value}`}
                      type="radio"
                      name="audio-mode"
                      value={opt.value}
                      checked={checked}
                      onChange={() => setAudioMode(opt.value)}
                      className="mt-0.5 h-4 w-4 accent-[#E11D48]"
                    />
                    <span className="space-y-0.5">
                      <span className="block text-sm font-semibold text-[#18181B]">
                        {opt.label}
                      </span>
                      <span className="block text-xs text-[#57534E]">
                        {opt.description}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ) : null}

        <section className="surface-card space-y-3.5 rounded-[20px] p-4">
          <h2 className="text-sm font-bold text-[#18181B]">
            3. Ide Konten & Referensi TikTok
          </h2>

          <div className="space-y-1.5">
            <label
              htmlFor="new-input-text"
              className="block text-xs font-semibold text-[#18181B]"
            >
              Ceritakan Ide Video Anda
            </label>
            <textarea
              id="new-input-text"
              rows={4}
              maxLength={4000}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="Contoh: Promo serum vitamin C diskon 30% hari ini, jelaskan manfaat untuk kulit kusam dengan gaya santai."
              className="w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm leading-relaxed text-[#18181B]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="new-ref-url"
              className="block text-xs font-semibold text-[#18181B]"
            >
              Link TikTok Referensi (opsional)
            </label>
            <input
              id="new-ref-url"
              type="url"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              maxLength={1000}
              value={inputReferenceUrl}
              onChange={(e) => setInputReferenceUrl(e.target.value)}
              placeholder="https://www.tiktok.com/@akun/video/..."
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2 text-sm text-[#18181B]"
            />
          </div>

          <div
            className={`space-y-1.5 rounded-xl transition-colors duration-150 ${
              highlightManualNotes
                ? 'border border-amber-400 bg-amber-50 p-2.5'
                : 'bg-transparent p-0'
            }`}
          >
            <label
              htmlFor="new-ref-notes"
              className="block text-xs font-semibold text-[#18181B]"
            >
              Catatan / Caption Referensi Manual (opsional)
            </label>
            <textarea
              id="new-ref-notes"
              rows={3}
              maxLength={4000}
              value={referenceManualNotes}
              onChange={(e) => setReferenceManualNotes(e.target.value)}
              placeholder="Jika link TikTok tidak dapat dibuka otomatis, tempel caption atau rangkuman gaya video referensi di sini."
              className="w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-xs leading-relaxed text-[#18181B]"
            />
          </div>
        </section>

        <section className="surface-card space-y-3 rounded-[20px] p-4">
          <h2 className="text-sm font-bold text-[#18181B]">
            4. Rekam Suara atau Unggah Audio (opsional, maks. 50 MB)
          </h2>
          <p className="text-xs leading-relaxed text-[#57534E]">
            Cocok jika Anda ingin langsung menempelkan voice note penjelasan produk atau narasi suara asli.
          </p>

          <div className="flex flex-wrap gap-2">
            {supportsRecording ? (
              <button
                type="button"
                onClick={() => void handleToggleRecording()}
                className={`pressable inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold ${
                  recording
                    ? 'border-[#E11D48] bg-[#E11D48] text-white'
                    : 'border-[#D6D3D1] bg-[#FAF9F6] text-[#18181B]'
                }`}
              >
                {recording ? (
                  <StopSquareIcon className="h-3.5 w-3.5" />
                ) : (
                  <MicIcon className="h-3.5 w-3.5" />
                )}
                <span>{recording ? 'Hentikan Rekaman' : 'Rekam Suara Sekarang'}</span>
              </button>
            ) : null}

            {audioFile ? (
              <button
                type="button"
                onClick={() => {
                  setAudioFile(null);
                  setAudioInputKey((k) => k + 1);
                }}
                className="pressable min-h-[44px] rounded-xl border border-[#E7E5E4] px-3 py-2 text-xs font-semibold text-[#57534E]"
              >
                Hapus Audio ({audioFile.name})
              </button>
            ) : null}
          </div>

          <div className="space-y-1">
            <label
              htmlFor="new-audio-upload"
              className="block text-xs font-medium text-[#57534E]"
            >
              Atau pilih file audio (M4A, MP3, OGG, WebM)
            </label>
            <input
              key={audioInputKey}
              id="new-audio-upload"
              type="file"
              accept="audio/mp4,audio/m4a,audio/ogg,audio/webm,audio/mpeg,.m4a,.mp3,.ogg,.opus,.webm"
              onChange={handleAudioFileChange}
              className="block min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-[#18181B] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
            />
          </div>
        </section>

        {mode === 'product_promo' ? (
          <section className="surface-card space-y-3 rounded-[20px] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="new-product-clip-upload"
                className="text-sm font-bold text-[#18181B]"
              >
                4b. Klip Video Produk (opsional, maks. 50 MB)
              </label>
              {productClipFile ? (
                <button
                  type="button"
                  onClick={() => {
                    setProductClipFile(null);
                    setProductClipInputKey((k) => k + 1);
                  }}
                  className="pressable min-h-[44px] rounded-xl border border-[#E7E5E4] px-3 py-2 text-xs font-semibold text-[#57534E]"
                >
                  Hapus Klip ({productClipFile.name})
                </button>
              ) : null}
            </div>
            <p className="text-xs leading-relaxed text-[#57534E]">
              Unggah video unboxing, demo pemakaian, atau tekstur produk (MP4, MOV, WebM). Audio klip asli akan dipertahankan jika Anda memilih mode Suara Asli / Tanpa Narasi.
            </p>
            <input
              key={productClipInputKey}
              id="new-product-clip-upload"
              type="file"
              accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.m4v"
              onChange={handleProductClipChange}
              className="block min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-[#18181B] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
            />
          </section>
        ) : null}

        <section className="surface-card space-y-3 rounded-[20px] p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="tabular-nums text-sm font-bold text-[#18181B]">
              5. Pilih Aset Produk / Referensi ({selectedAssetIds.length}/10)
            </h2>
            <Link
              href="/assets"
              className="pressable inline-flex min-h-[44px] items-center rounded-lg px-2 text-xs font-semibold text-[#57534E] hover:text-[#18181B]"
            >
              + Galeri
            </Link>
          </div>

          {assets.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#D6D3D1] bg-[#FAF9F6] p-4 text-center text-xs text-[#57534E]">
              Belum ada aset tersimpan di Galeri. Anda bisa tetap lanjut membuat naskah atau menambah foto produk di Galeri Aset.
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {assets.map((asset) => {
                const selected = selectedAssetIds.includes(asset.id);
                return (
                  <li key={asset.id}>
                    <button
                      type="button"
                      onClick={() => toggleAsset(asset.id)}
                      aria-pressed={selected}
                      className={`pressable flex min-h-[60px] w-full items-center gap-3 rounded-xl border p-2.5 text-left ${
                        selected
                          ? 'border-[#18181B] bg-[#FAF9F6] ring-1 ring-[#18181B]/10'
                          : 'border-[#E7E5E4] bg-white hover:border-[#D6D3D1]'
                      }`}
                    >
                      <div className="media-frame h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-[#FAF9F6]">
                        {asset.signedUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={asset.signedUrl}
                            alt={asset.label}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-[10px] text-[#78716C]">
                            Aset
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-bold text-[#18181B]">
                          {asset.label}
                        </p>
                        <p className="text-[11px] text-[#57534E]">
                          {getAssetTypeLabel(asset.asset_type)}
                        </p>
                      </div>
                      <span
                        aria-hidden="true"
                        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                          selected
                            ? 'border-[#E11D48] bg-[#E11D48] text-white'
                            : 'border-[#D6D3D1] bg-white text-transparent'
                        }`}
                      >
                        <CheckIcon className="h-3 w-3" />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <button
          type="submit"
          disabled={submitting}
          className="pressable inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[#E11D48] px-4 py-3.5 text-sm font-bold text-white shadow-[0_6px_18px_-8px_rgba(225,29,72,0.55)] hover:bg-[#BE123C] disabled:opacity-60"
        >
          <DocumentTextIcon className="h-4 w-4" />
          <span>
            {submitting
              ? 'Menyusun Draf Naskah & Adegan...'
              : 'Buat Draf Naskah & Storyboard'}
          </span>
        </button>
      </form>
    </div>
  );
}

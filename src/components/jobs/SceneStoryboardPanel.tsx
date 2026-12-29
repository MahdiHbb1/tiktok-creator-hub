'use client';

import { useEffect, useState } from 'react';
import { FilmIcon, RefreshIcon } from '@/components/Icons';
import {
  apiFetch,
  MOTION_PRESET_OPTIONS,
  MOTION_TEMPLATE_OPTIONS,
  SCENE_TRANSITION_OPTIONS,
  VIDEO_ACCENT_COLOR_PRESETS,
  VIDEO_FONT_OPTIONS,
  VIDEO_SUBTITLE_COLOR_PRESETS,
  VIDEO_TEXT_SIZE_OPTIONS,
  type CreatorAssetDto,
  type CreatorModeValue,
  type JobSceneDto,
  type JobStatusValue,
  type MotionCardTemplateValue,
  type MotionPresetValue,
  type SceneTransitionPresetValue,
  type VideoFontPresetValue,
  type VideoTextSizeValue,
} from '@/lib/ui/creator-labels';

export interface StartRenderOptions {
  transitionPreset: SceneTransitionPresetValue;
  motionTemplate?: MotionCardTemplateValue;
  fontPreset?: VideoFontPresetValue;
  textSize?: VideoTextSizeValue;
  accentColor?: string;
  subtitleColor?: string;
  qualityTier?: 'standard' | 'premium';
}

export interface SceneStoryboardPanelProps {
  jobId: string;
  mode: CreatorModeValue;
  jobStatus: JobStatusValue;
  scenes: JobSceneDto[];
  assets?: CreatorAssetDto[];
  onSceneUpdated?: (scene: JobSceneDto) => void;
  onStartRender?: (opts: StartRenderOptions) => void | Promise<void>;
  onOpenBilling?: () => void;
  startingRender?: boolean;
}

interface SceneDraftState {
  on_screen_text: string;
  visual_prompt: string;
  motion_preset: MotionPresetValue;
}

function getVisualTypeBadge(visualType: JobSceneDto['visual_type']): {
  label: string;
  className: string;
} {
  switch (visualType) {
    case 'locked_product_photo':
      return {
        label: 'Product-Lock · Foto Asli',
        className: 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200',
      };
    case 'user_clip':
      return {
        label: 'Video Klip Anda',
        className: 'border-sky-400/30 bg-sky-500/15 text-sky-200',
      };
    case 'html_motion_card':
      return {
        label: 'Kartu Promo',
        className: 'border-amber-400/25 bg-amber-500/12 text-amber-200',
      };
    case 'ai_image':
      return {
        label: 'Visual AI',
        className: 'border-purple-200 bg-purple-50 text-purple-900',
      };
  }
}

export function SceneStoryboardPanel({
  jobId,
  mode,
  jobStatus,
  scenes,
  assets = [],
  onSceneUpdated,
  onStartRender,
  onOpenBilling,
  startingRender = false,
}: SceneStoryboardPanelProps) {
  const [drafts, setDrafts] = useState<Record<string, SceneDraftState>>({});
  const [savingSceneId, setSavingSceneId] = useState<string | null>(null);
  const [regeneratingSceneId, setRegeneratingSceneId] = useState<string | null>(
    null,
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [transitionPreset, setTransitionPreset] =
    useState<SceneTransitionPresetValue>('fade');
  const [motionTemplate, setMotionTemplate] =
    useState<MotionCardTemplateValue>('kinetic_hook');
  const [fontPreset, setFontPreset] = useState<VideoFontPresetValue>('jakarta');
  const [textSize, setTextSize] = useState<VideoTextSizeValue>('md');
  const [accentColor, setAccentColor] = useState<string>('#E11D48');
  const [subtitleColor, setSubtitleColor] = useState<string>('#FFE500');
  const [qualityTier, setQualityTier] = useState<'standard' | 'premium'>(
    'standard',
  );

  useEffect(() => {
    setDrafts((prev) => {
      const next: Record<string, SceneDraftState> = {};
      for (const s of scenes) {
        next[s.id] = prev[s.id] ?? {
          on_screen_text: s.on_screen_text ?? '',
          visual_prompt: s.visual_prompt ?? '',
          motion_preset: s.motion_preset,
        };
      }
      return next;
    });
  }, [scenes]);

  const assetMap = new Map(assets.map((a) => [a.id, a]));
  const sortedScenes = [...scenes].sort((a, b) => a.scene_index - b.scene_index);

  const updateDraft = (sceneId: string, patch: Partial<SceneDraftState>) => {
    setDrafts((prev) => ({
      ...prev,
      [sceneId]: {
        ...(prev[sceneId] ?? {
          on_screen_text: '',
          visual_prompt: '',
          motion_preset: 'zoom_in',
        }),
        ...patch,
      },
    }));
  };

  const handleSaveScene = async (scene: JobSceneDto) => {
    if (savingSceneId || regeneratingSceneId) return;
    const draft = drafts[scene.id];
    if (!draft) return;

    setErrorMsg(null);
    setStatusMsg(null);
    setSavingSceneId(scene.id);
    try {
      const payload: Record<string, unknown> = {
        on_screen_text: draft.on_screen_text.trim(),
        motion_preset: draft.motion_preset,
        approved: true,
      };
      if (mode === 'faceless_ai' && scene.visual_type === 'ai_image') {
        payload.visual_prompt = draft.visual_prompt.trim();
      }

      const res = await apiFetch<{ scene: JobSceneDto }>(
        `/api/jobs/${encodeURIComponent(jobId)}/scenes/${encodeURIComponent(scene.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      onSceneUpdated?.(res.scene);
      setStatusMsg(`Adegan ${scene.scene_index + 1} berhasil disimpan.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyimpan perubahan adegan.',
      );
    } finally {
      setSavingSceneId(null);
    }
  };

  const handleRegenerateScene = async (scene: JobSceneDto) => {
    if (mode !== 'faceless_ai' || scene.visual_type !== 'ai_image') return;
    if (savingSceneId || regeneratingSceneId) return;

    const draft = drafts[scene.id];
    const promptToUse = (draft?.visual_prompt ?? scene.visual_prompt).trim();

    setErrorMsg(null);
    setStatusMsg(null);
    setRegeneratingSceneId(scene.id);
    try {
      const res = await apiFetch<{ scene: JobSceneDto }>(
        `/api/jobs/${encodeURIComponent(jobId)}/scenes/${encodeURIComponent(scene.id)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            promptToUse ? { visual_prompt: promptToUse } : {},
          ),
        },
      );
      onSceneUpdated?.(res.scene);
      setStatusMsg(
        `Gambar AI untuk Adegan ${scene.scene_index + 1} berhasil dibuat ulang.`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal membuat ulang gambar AI.',
      );
    } finally {
      setRegeneratingSceneId(null);
    }
  };

  const canStartRender =
    jobStatus === 'awaiting_visual_approval' || jobStatus === 'failed';
  const hasMultipleScenes = sortedScenes.length >= 2;
  const hasMotionCardScene = sortedScenes.some(
    (s) => s.visual_type === 'html_motion_card',
  );

  return (
    <section
      aria-label="Storyboard Adegan Gate 2"
      className="surface-card space-y-4 rounded-[24px] p-5"
    >
      <div className="space-y-1">
        <span className="inline-flex rounded-lg border border-amber-400/25 bg-amber-500/12 px-2.5 py-0.5 text-xs font-semibold text-amber-200">
          Tahap 2 · Storyboard & Visual
        </span>
        <h2 className="text-lg font-bold text-[#F8FAFC]">
          Cek Teks Layar & Urutan Adegan
        </h2>
        <p className="text-xs leading-relaxed text-[#A1A9BC]">
          {mode === 'product_promo'
            ? 'Foto produk dikunci dari Galeri Aset asli Anda (Product-Lock) agar tampilan produk tetap akurat.'
            : 'Periksa teks di layar dan gambar tiap adegan sebelum merender video 9:16.'}
        </p>
      </div>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-400/30 bg-rose-500/15 px-3.5 py-2.5 text-xs font-medium text-rose-200"
        >
          {errorMsg}
        </div>
      ) : null}

      {statusMsg ? (
        <div
          role="status"
          className="rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-3.5 py-2.5 text-xs font-medium text-emerald-200"
        >
          {statusMsg}
        </div>
      ) : null}

      {sortedScenes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/15 bg-[#0E1117] p-4 text-center text-xs text-[#A1A9BC]">
          Belum ada adegan terdaftar untuk proyek ini.
        </div>
      ) : (
        <ul className="space-y-3">
          {sortedScenes.map((scene) => {
            const badge = getVisualTypeBadge(scene.visual_type);
            const draft = drafts[scene.id] ?? {
              on_screen_text: scene.on_screen_text ?? '',
              visual_prompt: scene.visual_prompt ?? '',
              motion_preset: scene.motion_preset,
            };
            const linkedAsset = scene.asset_id
              ? assetMap.get(scene.asset_id)
              : undefined;
            const canRegenerateAi =
              mode === 'faceless_ai' && scene.visual_type === 'ai_image';
            const isSaving = savingSceneId === scene.id;
            const isRegenerating = regeneratingSceneId === scene.id;

            return (
              <li
                key={scene.id}
                className="space-y-3 rounded-[18px] border border-white/[0.07] bg-[#0E1117]/85 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="tabular-nums inline-flex h-6 min-w-6 items-center justify-center rounded-lg bg-[#F8FAFC] px-2 text-xs font-bold text-white">
                      {scene.scene_index + 1}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-lg border px-2.5 py-0.5 text-[11px] font-semibold ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <span className="font-mono-nums text-xs font-medium text-[#A1A9BC]">
                    {scene.duration_sec} dtk
                  </span>
                </div>

                {linkedAsset?.signedUrl ? (
                  <div className="flex items-center gap-3 rounded-xl border border-white/[0.07] bg-[#1A1E29] p-2.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={linkedAsset.signedUrl}
                      alt={linkedAsset.label}
                      className="media-frame h-14 w-14 shrink-0 rounded-lg object-cover"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#F8FAFC]">
                        {linkedAsset.label}
                      </p>
                      <p className="text-xs text-[#A1A9BC]">
                        Foto produk terikat ke adegan ini
                      </p>
                    </div>
                  </div>
                ) : null}

                {scene.visual_type === 'ai_image' && scene.generated_media_url ? (
                  <div className="flex items-center gap-3 rounded-xl border border-white/[0.07] bg-[#1A1E29] p-2.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={scene.generated_media_url}
                      alt={`Pratinjau Gambar AI Adegan ${scene.scene_index + 1}`}
                      className="media-frame h-20 w-14 shrink-0 rounded-lg object-cover"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#F8FAFC]">
                        Pratinjau Gambar AI
                      </p>
                      <p className="text-xs text-[#A1A9BC]">
                        Ketuk &ldquo;Buat Ulang Gambar&rdquo; jika ingin variasi lain.
                      </p>
                    </div>
                  </div>
                ) : null}

                {scene.narration_text ? (
                  <p className="text-xs leading-relaxed text-[#A1A9BC]">
                    <strong className="text-[#F8FAFC]">Narasi:</strong>{' '}
                    {scene.narration_text}
                  </p>
                ) : null}

                <div className="space-y-1.5">
                  <label
                    htmlFor={`scene-overlay-${scene.id}`}
                    className="block text-xs font-semibold text-[#F8FAFC]"
                  >
                    Teks di Layar (Overlay)
                  </label>
                  <input
                    id={`scene-overlay-${scene.id}`}
                    type="text"
                    maxLength={300}
                    value={draft.on_screen_text}
                    onChange={(e) =>
                      updateDraft(scene.id, { on_screen_text: e.target.value })
                    }
                    placeholder="Teks singkat yang tampil di video"
                    className="studio-input"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor={`scene-motion-${scene.id}`}
                    className="block text-xs font-semibold text-[#F8FAFC]"
                  >
                    Efek Gerakan Kamera
                  </label>
                  <select
                    id={`scene-motion-${scene.id}`}
                    value={draft.motion_preset}
                    onChange={(e) =>
                      updateDraft(scene.id, {
                        motion_preset: e.target.value as MotionPresetValue,
                      })
                    }
                    className="studio-input"
                  >
                    {MOTION_PRESET_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {canRegenerateAi ? (
                  <div className="space-y-1.5">
                    <label
                      htmlFor={`scene-prompt-${scene.id}`}
                      className="block text-xs font-semibold text-[#F8FAFC]"
                    >
                      Arahan Gambar AI
                    </label>
                    <textarea
                      id={`scene-prompt-${scene.id}`}
                      rows={2}
                      maxLength={1000}
                      value={draft.visual_prompt}
                      onChange={(e) =>
                        updateDraft(scene.id, { visual_prompt: e.target.value })
                      }
                      className="studio-input text-xs leading-relaxed"
                    />
                    <p className="text-xs text-[#A1A9BC]">
                      {scene.generated_media_path
                        ? 'Gambar AI sudah tersedia untuk adegan ini.'
                        : 'Gambar AI belum dibuat untuk adegan ini.'}
                    </p>
                  </div>
                ) : null}

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isSaving || isRegenerating}
                    onClick={() => void handleSaveScene(scene)}
                    className="pressable min-h-[44px] flex-1 rounded-xl border border-white/15 bg-[#1A1E29] px-3.5 py-2 text-xs font-semibold text-[#F8FAFC] hover:bg-slate-50 disabled:opacity-60"
                  >
                    {isSaving ? 'Menyimpan...' : 'Simpan Adegan'}
                  </button>

                  {canRegenerateAi ? (
                    <button
                      type="button"
                      disabled={isSaving || isRegenerating}
                      onClick={() => void handleRegenerateScene(scene)}
                      className="pressable inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/[0.11] px-3.5 py-2 text-xs font-semibold text-[#F8FAFC] border border-white/15 hover:bg-white/[0.18] disabled:opacity-60"
                    >
                      <RefreshIcon className="h-3.5 w-3.5" />
                      <span>
                        {isRegenerating ? 'Membuat Ulang...' : 'Buat Ulang Gambar'}
                      </span>
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {onStartRender ? (
        <div className="space-y-3 pt-1">
          <div className="space-y-3 rounded-[18px] border border-white/[0.07] bg-[#0E1117]/85 p-3.5">
            <p className="text-xs font-bold text-[#F8FAFC]">
              Gaya Video: Font, Ukuran & Warna
            </p>

            {(hasMultipleScenes || hasMotionCardScene) ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {hasMultipleScenes ? (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="render-transition-preset"
                      className="block text-xs font-semibold text-[#F8FAFC]"
                    >
                      Transisi Antar-Adegan
                    </label>
                    <select
                      id="render-transition-preset"
                      value={transitionPreset}
                      onChange={(e) =>
                        setTransitionPreset(
                          e.target.value as SceneTransitionPresetValue,
                        )
                      }
                      className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#1A1E29] px-3 py-2 text-sm text-[#F8FAFC]"
                    >
                      {SCENE_TRANSITION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                {hasMotionCardScene ? (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="render-motion-template"
                      className="block text-xs font-semibold text-[#F8FAFC]"
                    >
                      Gaya Kartu Gerak
                    </label>
                    <select
                      id="render-motion-template"
                      value={motionTemplate}
                      onChange={(e) =>
                        setMotionTemplate(
                          e.target.value as MotionCardTemplateValue,
                        )
                      }
                      className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#1A1E29] px-3 py-2 text-sm text-[#F8FAFC]"
                    >
                      {MOTION_TEMPLATE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="render-font-preset"
                  className="block text-xs font-semibold text-[#F8FAFC]"
                >
                  Pilihan Font Video
                </label>
                <select
                  id="render-font-preset"
                  value={fontPreset}
                  onChange={(e) =>
                    setFontPreset(e.target.value as VideoFontPresetValue)
                  }
                  className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#1A1E29] px-3 py-2 text-sm text-[#F8FAFC]"
                >
                  {VIDEO_FONT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-[#F8FAFC]">
                  Ukuran Teks Video
                </span>
                <div
                  role="group"
                  aria-label="Ukuran Teks Video"
                  className="grid grid-cols-3 gap-1.5"
                >
                  {VIDEO_TEXT_SIZE_OPTIONS.map((opt) => {
                    const active = textSize === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setTextSize(opt.value)}
                        className={`min-h-[44px] rounded-xl border px-2 py-2 text-xs font-bold transition ${
                          active
                            ? 'border-[#F8FAFC] bg-[#F8FAFC] text-[#0B0D12]'
                            : 'border-white/15 bg-[#1A1E29] text-[#F8FAFC] hover:bg-white/[0.07]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F8FAFC]">
                    Warna Aksen Visual
                  </span>
                  <span className="font-mono text-[11px] text-[#A1A9BC]">
                    {accentColor.toUpperCase()}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {VIDEO_ACCENT_COLOR_PRESETS.map((preset) => {
                    const active =
                      accentColor.toUpperCase() === preset.hex.toUpperCase();
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        aria-label={`Aksen ${preset.label}`}
                        aria-pressed={active}
                        onClick={() => setAccentColor(preset.hex)}
                        className={`pressable inline-flex h-11 w-11 items-center justify-center rounded-xl border bg-[#1A1E29] ${
                          active
                            ? 'border-[#F8FAFC] ring-2 ring-white/25'
                            : 'border-white/12 hover:border-black/25'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: preset.hex }}
                          className="h-6 w-6 rounded-full border border-white/15 shadow-xs"
                        />
                      </button>
                    );
                  })}
                  <label className="pressable inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-white/15 bg-[#1A1E29] px-2.5 text-[11px] font-semibold text-[#F8FAFC]">
                    <input
                      type="color"
                      aria-label="Pilih Warna Aksen Kustom"
                      value={accentColor}
                      onChange={(e) => setAccentColor(e.target.value)}
                      className="h-5 w-5 cursor-pointer rounded-full border-0 bg-transparent p-0"
                    />
                    <span>Kustom</span>
                  </label>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F8FAFC]">
                    Warna Teks Subtitle
                  </span>
                  <span className="font-mono text-[11px] text-[#A1A9BC]">
                    {subtitleColor.toUpperCase()}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {VIDEO_SUBTITLE_COLOR_PRESETS.map((preset) => {
                    const active =
                      subtitleColor.toUpperCase() === preset.hex.toUpperCase();
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        aria-label={`Subtitle ${preset.label}`}
                        aria-pressed={active}
                        onClick={() => setSubtitleColor(preset.hex)}
                        className={`pressable inline-flex h-11 w-11 items-center justify-center rounded-xl border bg-[#1A1E29] ${
                          active
                            ? 'border-[#F8FAFC] ring-2 ring-white/25'
                            : 'border-white/12 hover:border-black/25'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: preset.hex }}
                          className="h-6 w-6 rounded-full border border-white/20 shadow-xs"
                        />
                      </button>
                    );
                  })}
                  <label className="pressable inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-white/15 bg-[#1A1E29] px-2.5 text-[11px] font-semibold text-[#F8FAFC]">
                    <input
                      type="color"
                      aria-label="Pilih Warna Subtitle Kustom"
                      value={subtitleColor}
                      onChange={(e) => setSubtitleColor(e.target.value)}
                      className="h-5 w-5 cursor-pointer rounded-full border-0 bg-transparent p-0"
                    />
                    <span>Kustom</span>
                  </label>
                </div>
              </div>
            </div>

            <div
              aria-label="Pratinjau Gaya Teks Video"
              className="rounded-xl border border-white/15 bg-[#141417] p-3 text-white"
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  style={{ backgroundColor: accentColor }}
                  className="inline-block rounded-md px-2 py-0.5 text-[10px] font-bold tracking-wide text-white"
                >
                  PRATINJAU GAYA
                </span>
                <span className="font-mono text-[10px] text-[#A1A9BC]">
                  {VIDEO_FONT_OPTIONS.find((f) => f.value === fontPreset)?.label} ·{' '}
                  {VIDEO_TEXT_SIZE_OPTIONS.find((s) => s.value === textSize)?.label}
                </span>
              </div>
              <p
                style={{
                  fontFamily:
                    VIDEO_FONT_OPTIONS.find((f) => f.value === fontPreset)
                      ?.previewFamily ?? 'sans-serif',
                  fontSize:
                    textSize === 'sm'
                      ? '13px'
                      : textSize === 'lg'
                        ? '18px'
                        : '15px',
                }}
                className="mt-2 font-extrabold leading-snug text-[#FAF9F6]"
              >
                Kerja Fokus Tanpa Bising{' '}
                <span style={{ color: accentColor }}>Hemat 30%</span>
              </p>
              <div
                style={{ backgroundColor: accentColor }}
                className="mt-1.5 h-1 w-10 rounded-full"
              />
              <p
                style={{
                  fontFamily:
                    VIDEO_FONT_OPTIONS.find((f) => f.value === fontPreset)
                      ?.previewFamily ?? 'sans-serif',
                  fontSize:
                    textSize === 'sm'
                      ? '11px'
                      : textSize === 'lg'
                        ? '14px'
                        : '12px',
                  color: subtitleColor,
                  textShadow: '0 1px 3px rgba(0,0,0,0.95)',
                }}
                className="mt-2.5 text-center font-bold"
              >
                Suara luar diredam bersih
              </p>
            </div>
          </div>

          {!canStartRender ? (
            <p className="text-xs text-[#A1A9BC]">
              Visual sedang disiapkan. Tombol render aktif setelah adegan siap diperiksa.
            </p>
          ) : null}

          <div className="space-y-1.5 rounded-[16px] border border-white/[0.07] bg-[#0E1117] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#F8FAFC]">
                Kualitas Suara &amp; AI Render
              </span>
              {onOpenBilling ? (
                <button
                  type="button"
                  onClick={onOpenBilling}
                  className="text-xs font-semibold text-[#E11D48] underline underline-offset-2"
                >
                  Beli Kredit / Pro
                </button>
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                aria-pressed={qualityTier === 'standard'}
                onClick={() => setQualityTier('standard')}
                className={`pressable min-h-[42px] rounded-xl border px-3 py-1.5 text-left text-xs font-semibold ${
                  qualityTier === 'standard'
                    ? 'border-[#F8FAFC] bg-[#F8FAFC] text-[#0B0D12]'
                    : 'border-white/15 bg-[#1A1E29] text-[#F8FAFC]'
                }`}
              >
                <span className="block">Standar Gratis</span>
                <span
                  className={`block text-[11px] font-normal ${
                    qualityTier === 'standard' ? 'text-zinc-300' : 'text-[#A1A9BC]'
                  }`}
                >
                  Rp0 · Edge TTS
                </span>
              </button>
              <button
                type="button"
                aria-pressed={qualityTier === 'premium'}
                onClick={() => setQualityTier('premium')}
                className={`pressable min-h-[42px] rounded-xl border px-3 py-1.5 text-left text-xs font-semibold ${
                  qualityTier === 'premium'
                    ? 'border-[#E11D48] bg-[#E11D48] text-white'
                    : 'border-white/15 bg-[#1A1E29] text-[#F8FAFC]'
                }`}
              >
                <span className="block">AI Premium</span>
                <span
                  className={`block text-[11px] font-normal ${
                    qualityTier === 'premium' ? 'text-rose-100' : 'text-[#A1A9BC]'
                  }`}
                >
                  1 Kredit / BYO Key
                </span>
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={startingRender || !canStartRender}
            onClick={() =>
              void onStartRender({
                transitionPreset,
                ...(hasMotionCardScene ? { motionTemplate } : {}),
                fontPreset,
                textSize,
                accentColor,
                subtitleColor,
                ...(qualityTier === 'premium' ? { qualityTier: 'premium' } : {}),
              })
            }
            className="pressable cta-primary inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-[16px] px-4 py-3 text-sm font-bold text-white disabled:opacity-60"
          >
            <FilmIcon className="h-4 w-4" />
            <span>
              {startingRender
                ? 'Memulai Render Video 9:16...'
                : 'Render Video 9:16'}
            </span>
          </button>
        </div>
      ) : null}
    </section>
  );
}

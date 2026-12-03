'use client';

import { useEffect, useState } from 'react';
import { FilmIcon, RefreshIcon } from '@/components/Icons';
import {
  apiFetch,
  MOTION_PRESET_OPTIONS,
  MOTION_TEMPLATE_OPTIONS,
  SCENE_TRANSITION_OPTIONS,
  type CreatorAssetDto,
  type CreatorModeValue,
  type JobSceneDto,
  type JobStatusValue,
  type MotionCardTemplateValue,
  type MotionPresetValue,
  type SceneTransitionPresetValue,
} from '@/lib/ui/creator-labels';

export interface StartRenderOptions {
  transitionPreset: SceneTransitionPresetValue;
  motionTemplate?: MotionCardTemplateValue;
}

export interface SceneStoryboardPanelProps {
  jobId: string;
  mode: CreatorModeValue;
  jobStatus: JobStatusValue;
  scenes: JobSceneDto[];
  assets?: CreatorAssetDto[];
  onSceneUpdated?: (scene: JobSceneDto) => void;
  onStartRender?: (opts: StartRenderOptions) => void | Promise<void>;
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
        className: 'border-emerald-200 bg-emerald-50 text-emerald-900',
      };
    case 'user_clip':
      return {
        label: 'Video Klip Anda',
        className: 'border-sky-200 bg-sky-50 text-sky-900',
      };
    case 'html_motion_card':
      return {
        label: 'Kartu Promo',
        className: 'border-amber-200 bg-amber-50 text-amber-900',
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
    useState<SceneTransitionPresetValue>('cut');
  const [motionTemplate, setMotionTemplate] =
    useState<MotionCardTemplateValue>('kinetic_hook');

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
      className="surface-card space-y-4 rounded-[20px] p-5"
    >
      <div className="space-y-1">
        <span className="inline-flex rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
          Tahap 2 · Storyboard & Visual
        </span>
        <h2 className="text-lg font-bold text-[#18181B]">
          Cek Teks Layar & Urutan Adegan
        </h2>
        <p className="text-xs leading-relaxed text-[#57534E]">
          {mode === 'product_promo'
            ? 'Semua foto produk dikunci dari Galeri Aset asli Anda (Product-Lock) agar tampilan produk tetap akurat.'
            : 'Periksa teks di layar dan gambar tiap adegan sebelum merender video 9:16.'}
        </p>
      </div>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
        >
          {errorMsg}
        </div>
      ) : null}

      {statusMsg ? (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
        >
          {statusMsg}
        </div>
      ) : null}

      {sortedScenes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#D6D3D1] bg-[#FAF9F6] p-4 text-center text-xs text-[#57534E]">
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
                className="space-y-3 rounded-2xl border border-[#E7E5E4] bg-[#FAF9F6] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="tabular-nums inline-flex h-6 min-w-6 items-center justify-center rounded-lg bg-[#18181B] px-2 text-xs font-bold text-white">
                      {scene.scene_index + 1}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-lg border px-2.5 py-0.5 text-[11px] font-semibold ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <span className="font-mono-nums text-xs font-medium text-[#78716C]">
                    {scene.duration_sec} dtk
                  </span>
                </div>

                {linkedAsset?.signedUrl ? (
                  <div className="flex items-center gap-3 rounded-xl border border-[#E7E5E4] bg-white p-2.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={linkedAsset.signedUrl}
                      alt={linkedAsset.label}
                      className="media-frame h-14 w-14 shrink-0 rounded-lg object-cover"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#18181B]">
                        {linkedAsset.label}
                      </p>
                      <p className="text-[11px] text-[#57534E]">
                        Foto produk terikat ke adegan ini
                      </p>
                    </div>
                  </div>
                ) : null}

                {scene.visual_type === 'ai_image' && scene.generated_media_url ? (
                  <div className="flex items-center gap-3 rounded-xl border border-[#E7E5E4] bg-white p-2.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={scene.generated_media_url}
                      alt={`Pratinjau Gambar AI Adegan ${scene.scene_index + 1}`}
                      className="media-frame h-20 w-14 shrink-0 rounded-lg object-cover"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#18181B]">
                        Pratinjau Gambar AI
                      </p>
                      <p className="text-[11px] text-[#57534E]">
                        Ketuk &ldquo;Buat Ulang Gambar&rdquo; jika ingin variasi lain.
                      </p>
                    </div>
                  </div>
                ) : null}

                {scene.narration_text ? (
                  <p className="text-xs leading-relaxed text-[#57534E]">
                    <strong className="text-[#18181B]">Narasi:</strong>{' '}
                    {scene.narration_text}
                  </p>
                ) : null}

                <div className="space-y-1.5">
                  <label
                    htmlFor={`scene-overlay-${scene.id}`}
                    className="block text-xs font-semibold text-[#18181B]"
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
                    className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-white px-3 py-2 text-sm text-[#18181B]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor={`scene-motion-${scene.id}`}
                    className="block text-xs font-semibold text-[#18181B]"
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
                    className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-white px-3 py-2 text-sm text-[#18181B]"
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
                      className="block text-xs font-semibold text-[#18181B]"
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
                      className="w-full rounded-xl border border-[#D6D3D1] bg-white px-3 py-2 text-xs leading-relaxed text-[#18181B]"
                    />
                    <p className="text-[11px] text-[#78716C]">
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
                    className="pressable min-h-[44px] flex-1 rounded-xl border border-[#D6D3D1] bg-white px-3.5 py-2 text-xs font-semibold text-[#18181B] hover:bg-stone-50 disabled:opacity-60"
                  >
                    {isSaving ? 'Menyimpan...' : 'Simpan Adegan'}
                  </button>

                  {canRegenerateAi ? (
                    <button
                      type="button"
                      disabled={isSaving || isRegenerating}
                      onClick={() => void handleRegenerateScene(scene)}
                      className="pressable inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#18181B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-60"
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
          {hasMultipleScenes || hasMotionCardScene ? (
            <div className="space-y-3 rounded-2xl border border-[#E7E5E4] bg-[#FAF9F6] p-3.5">
              <p className="text-xs font-bold text-[#18181B]">
                Gaya Transisi & Kartu Gerak
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {hasMultipleScenes ? (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="render-transition-preset"
                      className="block text-xs font-semibold text-[#18181B]"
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
                      className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-white px-3 py-2 text-sm text-[#18181B]"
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
                      className="block text-xs font-semibold text-[#18181B]"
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
                      className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-white px-3 py-2 text-sm text-[#18181B]"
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
            </div>
          ) : null}

          {!canStartRender ? (
            <p className="text-xs text-[#57534E]">
              Visual sedang disiapkan. Tombol render aktif setelah adegan siap diperiksa.
            </p>
          ) : null}
          <button
            type="button"
            disabled={startingRender || !canStartRender}
            onClick={() =>
              void onStartRender({
                transitionPreset,
                ...(hasMotionCardScene ? { motionTemplate } : {}),
              })
            }
            className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#E11D48] px-4 py-3 text-sm font-bold text-white hover:bg-[#BE123C] disabled:opacity-60"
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

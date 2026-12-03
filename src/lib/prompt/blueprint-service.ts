import { randomUUID } from 'node:crypto';
import type { AuthContext } from '@/lib/auth/session';
import type { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import {
  BlueprintSchema,
  DailyBriefSchema,
  type Blueprint,
  type DailyBrief,
  type LlmAdapter,
} from '@/lib/adapters/llm/types';
import {
  CreatorValidationError,
  NotFoundError,
  type AudioMode,
  type CreatorMode,
} from '@/lib/creator/dna-service';
import {
  assertValidJobTransition,
  JOB_SAFE_SELECT_COLUMNS,
  JOB_SCENE_SELECT_COLUMNS,
  type ContentJobRow,
  type JobSceneRow,
} from '@/lib/jobs/state-machine';
import {
  buildBlueprintPromptGuidance,
  stripBannedAiCliches,
} from '@/lib/prompt/prompts-catalog';
import type {
  ClaimBasis,
  MarketingAngle,
} from '@/lib/prompt/affiliate-strategy';
import { extractTikTokReference } from '@/lib/prompt/reference-analyzer';

const BRIEF_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface BlueprintCreatorProfile {
  id: string;
  dna_markdown: string;
  default_mode: CreatorMode;
  default_audio_mode: AudioMode;
}

export interface BlueprintAssetRecord {
  id: string;
  creator_id?: string;
  asset_type: 'product_photo' | 'character_ref' | 'brand_logo' | 'style_ref' | string;
  label: string;
  metadata?: Record<string, unknown>;
}

export type BlueprintTrendRecord =
  | string
  | {
      creator_id?: string | null;
      note_text: string;
      active?: boolean;
      expires_at?: string;
    };

export interface CreateJobInput {
  mode?: CreatorMode;
  audioMode?: AudioMode;
  sourceChannel?: 'telegram' | 'pwa' | 'daily_brief';
  inputText?: string;
  inputReferenceUrl?: string | null;
  referenceManualNotes?: string;
  selectedAssetIds?: string[];
  marketingAngle?: MarketingAngle;
  claimBasis?: ClaimBasis;
  voiceNote?: {
    bytes: Uint8Array;
    mimeType: string;
    languageHint?: string;
  };
}

export interface ContentJobWithScenes extends ContentJobRow {
  scenes: JobSceneRow[];
}

export interface BlueprintDeps {
  fetchCreator: (creatorId: string) => Promise<BlueprintCreatorProfile | null>;
  listAssets: (creatorId: string) => Promise<BlueprintAssetRecord[]>;
  listTrends: (creatorId: string) => Promise<BlueprintTrendRecord[]>;
  saveJob: (job: ContentJobWithScenes) => Promise<ContentJobWithScenes>;
  llm: Pick<LlmAdapter, 'generateBlueprint' | 'humanizeIndonesianCopy'> &
    Partial<Pick<LlmAdapter, 'transcribeVoiceNote' | 'analyzeReference'>>;
  extractReference?: typeof extractTikTokReference;
  now?: Date;
}

export type DailyBriefWithId = DailyBrief & { briefId?: string };

export interface BriefDeps {
  fetchCreator: (creatorId: string) => Promise<BlueprintCreatorProfile | null>;
  listAssets: (creatorId: string) => Promise<BlueprintAssetRecord[]>;
  listTrends: (creatorId: string) => Promise<BlueprintTrendRecord[]>;
  getExistingBrief?: (
    creatorId: string,
    briefDate: string,
  ) => Promise<(DailyBrief & { id?: string; briefId?: string }) | null>;
  saveBrief?: (row: {
    creator_id: string;
    brief_date: string;
    ideas_json: DailyBrief['ideas'];
  }) => Promise<{ id?: string; briefId?: string } | void>;
  llm: Pick<LlmAdapter, 'generateDailyBrief' | 'humanizeIndonesianCopy'>;
}

function defaultAudioModeForCreator(mode: CreatorMode): AudioMode {
  if (mode === 'faceless_ai') {
    return 'edge_tts';
  }
  return 'silent_or_native';
}

function normalizeCreatorTrends(
  trends: BlueprintTrendRecord[],
  creatorId: string,
  nowMs: number,
): string[] {
  const out: string[] = [];
  for (const item of trends) {
    if (typeof item === 'string') {
      const clean = item.trim();
      if (clean) out.push(clean);
      continue;
    }
    if (item.creator_id !== undefined && item.creator_id !== null && item.creator_id !== creatorId) {
      continue;
    }
    if (item.active === false) {
      continue;
    }
    if (item.expires_at && new Date(item.expires_at).getTime() <= nowMs) {
      continue;
    }
    const clean = item.note_text.trim();
    if (clean) {
      out.push(clean);
    }
  }
  return out;
}

function filterOwnedAssets(
  assets: BlueprintAssetRecord[],
  creatorId: string,
): BlueprintAssetRecord[] {
  return assets.filter(
    (asset) => asset.creator_id === undefined || asset.creator_id === creatorId,
  );
}

function clampCopy(value: string, maxLength?: number): string {
  const trimmed = value.trim();
  if (!maxLength || trimmed.length <= maxLength) {
    return trimmed;
  }
  return trimmed.slice(0, maxLength).trim();
}

async function safeHumanizeText(
  text: string,
  creatorDnaMarkdown: string,
  llm: Pick<LlmAdapter, 'humanizeIndonesianCopy'>,
  maxLength?: number,
): Promise<string> {
  const trimmed = text.trim();
  if (!trimmed) {
    return '';
  }
  try {
    const revised = await llm.humanizeIndonesianCopy(trimmed, {
      creatorDnaMarkdown,
    });
    const cleanRevised = revised?.trim();
    if (cleanRevised) {
      const stripped = stripBannedAiCliches(cleanRevised);
      const bounded = clampCopy(stripped, maxLength);
      if (bounded) {
        return bounded;
      }
    }
  } catch {
    // Non-blocking fallback when Humanizer hits transient rate limit.
  }
  return clampCopy(stripBannedAiCliches(trimmed), maxLength);
}

function resolveProductLinkNote(
  rawNote: string,
  selectedAssets: BlueprintAssetRecord[],
): string {
  const trimmed = rawNote.trim();
  if (trimmed) {
    return trimmed;
  }
  const keranjangHints = selectedAssets
    .map((a) => {
      const kNote = a.metadata?.keranjang_note;
      return typeof kNote === 'string' && kNote.trim() ? kNote.trim() : null;
    })
    .filter((v): v is string => v !== null);

  return keranjangHints.length > 0
    ? `Tautkan Keranjang Kuning: ${keranjangHints.join(', ')}`
    : '';
}

function mapBlueprintScenesToRows(
  blueprint: Blueprint,
  mode: CreatorMode,
  jobId: string,
  creatorId: string,
  assetsForContext: BlueprintAssetRecord[],
): JobSceneRow[] {
  const productPhotos = assetsForContext.filter(
    (a) => a.asset_type === 'product_photo',
  );

  return blueprint.scenes
    .slice()
    .sort((a, b) => a.scene_index - b.scene_index)
    .map((scene, idx) => {
      // Enforce Product-Lock: product_promo must never replace real products with AI-generated images.
      const visualType =
        mode === 'product_promo' && scene.visual_type === 'ai_image'
          ? 'locked_product_photo'
          : scene.visual_type;

      const boundAsset =
        visualType === 'locked_product_photo' && productPhotos.length > 0
          ? productPhotos[idx % productPhotos.length]
          : null;

      return {
        id: randomUUID(),
        job_id: jobId,
        creator_id: creatorId,
        scene_index: idx,
        duration_sec: scene.duration_sec,
        narration_text: stripBannedAiCliches(scene.narration_text),
        on_screen_text: scene.on_screen_text.trim(),
        visual_type: visualType,
        visual_prompt: scene.visual_prompt.trim(),
        asset_id: boundAsset?.id ?? null,
        job_input_id: null,
        generated_media_path: null,
        motion_preset: scene.motion_preset,
        approved: false,
      };
    });
}

/**
 * Statelessly fetches Creator DNA, assets, and trends strictly for `ctx.effectiveCreatorId`,
 * optionally transcribes voice note / analyzes TikTok reference URL, runs the Blueprint + Humanizer pass,
 * enforces mode invariants (`is_aigc` & Product-Lock), and persists a drafted job awaiting Gate 1 approval.
 */
export async function createJobAndDraftBlueprint(
  ctx: AuthContext,
  input: CreateJobInput,
  deps: BlueprintDeps,
): Promise<ContentJobWithScenes> {
  const creatorId = ctx.effectiveCreatorId;
  if (!creatorId) {
    throw new CreatorValidationError('effectiveCreatorId wajib tersedia.');
  }

  const now = deps.now ?? new Date();
  const creator = await deps.fetchCreator(creatorId);
  if (!creator) {
    throw new NotFoundError('Profil kreator tidak ditemukan.');
  }

  const mode: CreatorMode = input.mode ?? creator.default_mode;
  const audioMode: AudioMode =
    input.audioMode ?? defaultAudioModeForCreator(mode);
  const sourceChannel = input.sourceChannel ?? 'pwa';

  const ownedAssets = filterOwnedAssets(await deps.listAssets(creatorId), creatorId);
  const requestedAssetIds = Array.from(new Set(input.selectedAssetIds ?? []));

  let explicitSelectedAssets: BlueprintAssetRecord[] = [];
  if (requestedAssetIds.length > 0) {
    const ownedMap = new Map(ownedAssets.map((a) => [a.id, a]));
    explicitSelectedAssets = requestedAssetIds.map((assetId) => {
      const found = ownedMap.get(assetId);
      if (!found) {
        throw new NotFoundError('Aset yang dipilih tidak ditemukan.');
      }
      return found;
    });
  }

  const assetsForContext: BlueprintAssetRecord[] =
    requestedAssetIds.length > 0
      ? explicitSelectedAssets
      : mode === 'product_promo'
        ? ownedAssets
        : [];

  const trendNotes = normalizeCreatorTrends(
    await deps.listTrends(creatorId),
    creatorId,
    now.getTime(),
  );

  let voiceTranscript = '';
  if (input.voiceNote && deps.llm.transcribeVoiceNote) {
    voiceTranscript = (
      await deps.llm.transcribeVoiceNote({
        bytes: input.voiceNote.bytes,
        mimeType: input.voiceNote.mimeType,
        languageHint: input.voiceNote.languageHint ?? 'id',
      })
    ).trim();
  }

  const rawRefUrl = input.inputReferenceUrl?.trim() || null;
  const manualNotes = input.referenceManualNotes?.trim() || '';
  let referenceData: {
    title?: string;
    author?: string;
    caption?: string;
    rawNotes?: string;
  } | null = null;
  let referenceBlocked = false;

  if (rawRefUrl) {
    const extractor = deps.extractReference ?? extractTikTokReference;
    const refResult = await extractor(rawRefUrl);
    if (refResult.status === 'ok') {
      referenceData = {
        title: refResult.title,
        author: refResult.author,
        caption: refResult.caption,
        ...(manualNotes ? { rawNotes: manualNotes } : {}),
      };
    } else {
      referenceBlocked = true;
      if (manualNotes) {
        referenceData = { rawNotes: manualNotes };
      }
    }
  } else if (manualNotes) {
    referenceData = { rawNotes: manualNotes };
  }

  const rawInputText = input.inputText?.trim() ?? '';
  const combinedInputText = [rawInputText, voiceTranscript]
    .filter(Boolean)
    .join('\n\n');

  if (rawRefUrl && referenceBlocked && !combinedInputText && !manualNotes) {
    throw new CreatorValidationError(
      'Link referensi TikTok tidak dapat diakses otomatis. Tempel caption referensi atau tulis ide konten secara manual.',
    );
  }

  if (!combinedInputText && !referenceData && requestedAssetIds.length === 0) {
    throw new CreatorValidationError(
      'Ide konten, catatan referensi, atau aset produk wajib diisi.',
    );
  }

  const guidance = buildBlueprintPromptGuidance(mode, audioMode, {
    marketingAngle: input.marketingAngle,
    claimBasis: input.claimBasis,
  });
  const promptInputText = [
    combinedInputText || 'Buat konsep konten terbaik berdasarkan aset dan referensi tersedia.',
    `Panduan Mode:\n${guidance}`,
  ].join('\n\n');

  const rawBlueprint = await deps.llm.generateBlueprint({
    mode,
    audioMode,
    creatorDnaMarkdown: creator.dna_markdown ?? '',
    inputText: promptInputText,
    referenceData,
    assets: assetsForContext.map((a) => ({
      id: a.id,
      asset_type: a.asset_type,
      label: a.label,
      metadata: a.metadata,
    })),
    trendNotes,
  });

  const blueprint = BlueprintSchema.parse(rawBlueprint);

  const [humanizedHook, humanizedScript, humanizedCaption] = await Promise.all([
    safeHumanizeText(blueprint.hook_text, creator.dna_markdown ?? '', deps.llm, 500),
    safeHumanizeText(
      blueprint.voiceover_script,
      creator.dna_markdown ?? '',
      deps.llm,
      5000,
    ),
    safeHumanizeText(blueprint.caption_text, creator.dna_markdown ?? '', deps.llm, 2200),
  ]);

  assertValidJobTransition('idea_received', 'awaiting_script_approval', mode);

  const jobId = randomUUID();
  const nowIso = now.toISOString();
  const scenes = mapBlueprintScenesToRows(
    blueprint,
    mode,
    jobId,
    creatorId,
    assetsForContext,
  );

  const jobToSave: ContentJobWithScenes = {
    id: jobId,
    creator_id: creatorId,
    mode,
    audio_mode: audioMode,
    source_channel: sourceChannel,
    status: 'awaiting_script_approval',
    input_text: combinedInputText || manualNotes,
    input_reference_url: rawRefUrl,
    selected_asset_ids: requestedAssetIds,
    title: blueprint.title.trim(),
    hook_text: humanizedHook || blueprint.hook_text.trim(),
    voiceover_script:
      blueprint.voiceover_script.trim() === ''
        ? ''
        : humanizedScript || blueprint.voiceover_script.trim(),
    talking_points_json: blueprint.talking_points,
    caption_text: humanizedCaption || blueprint.caption_text.trim(),
    hashtags: blueprint.hashtags,
    sound_note: blueprint.sound_note.trim(),
    product_link_note: resolveProductLinkNote(
      blueprint.product_link_note,
      assetsForContext,
    ),
    is_aigc: mode === 'faceless_ai',
    final_video_path: null,
    final_video_url: null,
    duration_sec: null,
    error_message: null,
    last_failed_stage: null,
    created_at: nowIso,
    updated_at: nowIso,
    scenes,
  };

  return deps.saveJob(jobToSave);
}

/**
 * Generates (and optionally persists) a 3-idea Daily Brief strictly scoped to one `creatorId`.
 */
export async function generateDailyBriefForCreator(
  creatorId: string,
  briefDate: string,
  deps: BriefDeps,
): Promise<DailyBriefWithId> {
  if (!creatorId) {
    throw new CreatorValidationError('creatorId wajib diisi.');
  }
  if (!BRIEF_DATE_RE.test(briefDate)) {
    throw new CreatorValidationError('Format briefDate harus YYYY-MM-DD.');
  }

  if (deps.getExistingBrief) {
    const existing = await deps.getExistingBrief(creatorId, briefDate);
    if (existing) {
      const parsed = DailyBriefSchema.parse(existing);
      const existingId = existing.briefId ?? existing.id;
      return existingId ? { ...parsed, briefId: existingId } : parsed;
    }
  }

  const creator = await deps.fetchCreator(creatorId);
  if (!creator) {
    throw new NotFoundError('Profil kreator tidak ditemukan.');
  }

  const ownedAssets = filterOwnedAssets(await deps.listAssets(creatorId), creatorId);
  const trendNotes = normalizeCreatorTrends(
    await deps.listTrends(creatorId),
    creatorId,
    Date.now(),
  );

  const rawBrief = await deps.llm.generateDailyBrief({
    creatorDnaMarkdown: creator.dna_markdown ?? '',
    defaultMode: creator.default_mode,
    trendNotes,
    assetLabels: ownedAssets.map((a) => `${a.label} (${a.asset_type})`),
    briefDate,
  });

  const parsedBrief = DailyBriefSchema.parse(rawBrief);
  const humanizedIdeas = await Promise.all(
    parsedBrief.ideas.map(async (idea) => ({
      ...idea,
      hook:
        (await safeHumanizeText(
          idea.hook,
          creator.dna_markdown ?? '',
          deps.llm,
          300,
        )) || clampCopy(idea.hook, 300),
      angle:
        (await safeHumanizeText(
          idea.angle,
          creator.dna_markdown ?? '',
          deps.llm,
          500,
        )) || clampCopy(idea.angle, 500),
    })),
  );

  const finalBrief = DailyBriefSchema.parse({ ideas: humanizedIdeas });

  let savedBriefId: string | undefined;
  if (deps.saveBrief) {
    const saved = await deps.saveBrief({
      creator_id: creatorId,
      brief_date: briefDate,
      ideas_json: finalBrief.ideas,
    });
    if (saved && typeof saved === 'object') {
      savedBriefId = saved.briefId ?? saved.id;
    }
  }

  return savedBriefId ? { ...finalBrief, briefId: savedBriefId } : finalBrief;
}

/**
 * Creates Postgres-backed `BlueprintDeps` strictly scoped to `creatorId`.
 */
export function createSupabaseBlueprintDeps(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  llm: LlmAdapter,
): BlueprintDeps {
  return {
    llm,
    async fetchCreator(creatorId) {
      const { data, error } = await admin
        .from('creators')
        .select('id, dna_markdown, default_mode, default_audio_mode')
        .eq('id', creatorId)
        .maybeSingle();
      if (error) {
        throw error;
      }
      return (data as BlueprintCreatorProfile | null) ?? null;
    },
    async listAssets(creatorId) {
      const { data, error } = await admin
        .from('creator_assets')
        .select('id, creator_id, asset_type, label, metadata')
        .eq('creator_id', creatorId)
        .order('created_at', { ascending: false });
      if (error) {
        throw error;
      }
      return (data ?? []) as BlueprintAssetRecord[];
    },
    async listTrends(creatorId) {
      const nowIso = new Date().toISOString();
      const { data, error } = await admin
        .from('trend_notes')
        .select('id, creator_id, note_text, active, created_at, expires_at')
        .eq('active', true)
        .gt('expires_at', nowIso)
        .or(`creator_id.is.null,creator_id.eq.${creatorId}`)
        .order('created_at', { ascending: false });
      if (error) {
        throw error;
      }
      return (data ?? []) as BlueprintTrendRecord[];
    },
    async saveJob(job) {
      const { scenes, ...jobRow } = job;
      const { data: insertedJob, error: jobError } = await admin
        .from('content_jobs')
        .insert({
          id: jobRow.id,
          creator_id: jobRow.creator_id,
          mode: jobRow.mode,
          audio_mode: jobRow.audio_mode,
          source_channel: jobRow.source_channel,
          status: jobRow.status,
          input_text: jobRow.input_text,
          input_reference_url: jobRow.input_reference_url,
          selected_asset_ids: jobRow.selected_asset_ids,
          title: jobRow.title,
          hook_text: jobRow.hook_text,
          voiceover_script: jobRow.voiceover_script,
          talking_points_json: jobRow.talking_points_json,
          caption_text: jobRow.caption_text,
          hashtags: jobRow.hashtags,
          sound_note: jobRow.sound_note,
          product_link_note: jobRow.product_link_note,
          is_aigc: jobRow.is_aigc,
        })
        .select(JOB_SAFE_SELECT_COLUMNS)
        .single();

      if (jobError || !insertedJob) {
        throw jobError ?? new Error('Gagal menyimpan draft job.');
      }

      if (scenes.length === 0) {
        return { ...(insertedJob as unknown as ContentJobRow), scenes: [] };
      }

      const { data: insertedScenes, error: scenesError } = await admin
        .from('job_scenes')
        .insert(scenes)
        .select(JOB_SCENE_SELECT_COLUMNS);

      if (scenesError) {
        await admin
          .from('content_jobs')
          .delete()
          .eq('id', jobRow.id)
          .eq('creator_id', jobRow.creator_id);
        throw scenesError;
      }

      return {
        ...(insertedJob as unknown as ContentJobRow),
        scenes: (insertedScenes ?? scenes) as JobSceneRow[],
      };
    },
  };
}

import { z } from 'zod';

export const CreatorModeSchema = z.enum([
  'product_promo',
  'vlog_affiliate',
  'faceless_ai',
]);
export type CreatorMode = z.infer<typeof CreatorModeSchema>;

export const AudioModeSchema = z.enum([
  'silent_or_native',
  'edge_tts',
  'creator_voice_note',
]);
export type AudioMode = z.infer<typeof AudioModeSchema>;

export const VisualTypeSchema = z.enum([
  'locked_product_photo',
  'user_clip',
  'ai_image',
  'html_motion_card',
]);
export type VisualType = z.infer<typeof VisualTypeSchema>;

export const MotionPresetSchema = z.enum([
  'zoom_in',
  'zoom_out',
  'pan_left',
  'pan_right',
  'static_card',
]);
export type MotionPreset = z.infer<typeof MotionPresetSchema>;

export const BlueprintSceneSchema = z.object({
  scene_index: z.number().int().nonnegative(),
  duration_sec: z.number().positive().max(180),
  narration_text: z.string().max(2000),
  on_screen_text: z.string().max(300),
  visual_type: VisualTypeSchema,
  visual_prompt: z.string().max(1000),
  motion_preset: MotionPresetSchema,
});
export type BlueprintScene = z.infer<typeof BlueprintSceneSchema>;

export const BlueprintSchema = z.object({
  title: z.string().trim().min(1).max(200),
  hook_text: z.string().trim().min(1).max(500),
  voiceover_script: z.string().trim().max(5000),
  talking_points: z.array(z.string().trim().min(1)).default([]),
  caption_text: z.string().trim().min(1).max(2200),
  hashtags: z.array(z.string().trim().min(1)).default([]),
  sound_note: z.string().trim().max(500).default(''),
  product_link_note: z.string().trim().max(500).default(''),
  scenes: z.array(BlueprintSceneSchema).min(1).max(20),
});
export type Blueprint = z.infer<typeof BlueprintSchema>;

export const DailyBriefIdeaSchema = z.object({
  title: z.string().trim().min(1).max(160),
  hook: z.string().trim().min(1).max(300),
  angle: z.string().trim().min(1).max(500),
  suggested_mode: CreatorModeSchema,
  sound_note: z.string().trim().max(300).default(''),
});
export type DailyBriefIdea = z.infer<typeof DailyBriefIdeaSchema>;

export const DailyBriefSchema = z.object({
  ideas: z.array(DailyBriefIdeaSchema).length(3),
});
export type DailyBrief = z.infer<typeof DailyBriefSchema>;

export interface LlmAssetSummary {
  id?: string;
  asset_type: string;
  label: string;
  metadata?: Record<string, unknown>;
}

export interface TranscribeVoiceNoteInput {
  bytes: Uint8Array;
  mimeType: string;
  languageHint?: string;
}

export interface DistillVisualDescriptorInput {
  bytes: Uint8Array;
  mimeType: string;
  assetType: 'character_ref' | 'style_ref' | 'product_photo' | 'brand_logo';
  label: string;
}

export interface AnalyzeReferenceInput {
  title?: string;
  author?: string;
  caption?: string;
  rawText?: string;
  media?: {
    bytes: Uint8Array;
    mimeType: string;
  };
}

export interface GenerateBlueprintInput {
  mode: CreatorMode;
  audioMode: AudioMode;
  creatorDnaMarkdown: string;
  inputText: string;
  referenceData?: {
    title?: string;
    author?: string;
    caption?: string;
    rawNotes?: string;
  } | null;
  assets?: LlmAssetSummary[];
  trendNotes?: string[];
}

export interface GenerateDailyBriefInput {
  creatorDnaMarkdown: string;
  defaultMode: CreatorMode;
  trendNotes?: string[];
  assetLabels?: string[];
  briefDate: string;
}

export interface LlmAdapter {
  transcribeVoiceNote(input: TranscribeVoiceNoteInput): Promise<string>;
  distillVisualDescriptor(
    input: DistillVisualDescriptorInput,
  ): Promise<string>;
  analyzeReference(input: AnalyzeReferenceInput): Promise<string>;
  generateBlueprint(input: GenerateBlueprintInput): Promise<Blueprint>;
  humanizeIndonesianCopy(
    text: string,
    opts?: { creatorDnaMarkdown?: string },
  ): Promise<string>;
  generateDailyBrief(input: GenerateDailyBriefInput): Promise<DailyBrief>;
}

export const UNTRUSTED_REFERENCE_OPEN_TAG = '<UNTRUSTED_REFERENCE_DATA>';
export const UNTRUSTED_REFERENCE_CLOSE_TAG = '</UNTRUSTED_REFERENCE_DATA>';

/**
 * Escapes embedded untrusted-data delimiter tags before wrapping external text
 * to defend against delimiter-breakout prompt injection.
 */
export function buildUntrustedReferenceBlock(raw: string): string {
  const sanitized = raw
    .replaceAll('\0', '')
    .replace(
      /<\s*(\/?)\s*untrusted_reference_data/gi,
      '&lt;$1UNTRUSTED_REFERENCE_DATA',
    );
  return `${UNTRUSTED_REFERENCE_OPEN_TAG}\n${sanitized}\n${UNTRUSTED_REFERENCE_CLOSE_TAG}`;
}

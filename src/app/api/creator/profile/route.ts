import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import {
  ForbiddenError,
  resolveAuthContext,
  UnauthorizedError,
} from '@/lib/auth/session';
import {
  appendStyleSampleToDna,
  CREATOR_SAFE_SELECT_COLUMNS,
  createGeminiDnaDistiller,
  CreatorValidationError,
  distillOnboardingDna,
  handleCreatorApiError,
  jsonOk,
  MAX_DNA_MARKDOWN_LENGTH,
  parseJsonBody,
  recordAssistAudit,
  toSafeCreatorProfile,
  type RawCreatorDbRow,
} from '@/lib/creator/dna-service';

function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const StyleSampleSchema = z.union([
  z.string().trim().min(1).max(2000),
  z.object({
    title: z.string().trim().max(160).optional(),
    hook: z.string().trim().max(500).optional(),
    script: z.string().trim().max(2000).optional(),
    caption: z.string().trim().max(2000).optional(),
    note: z.string().trim().max(500).optional(),
  }),
]);

const OnboardingPayloadSchema = z.object({
  niche: z.string().trim().max(160).optional(),
  targetAudience: z.string().trim().max(240).optional(),
  target_audience: z.string().trim().max(240).optional(),
  tone: z.string().trim().max(160).optional(),
  sampleCaptions: z.array(z.string().trim().max(1500)).max(10).optional(),
  sample_captions: z.array(z.string().trim().max(1500)).max(10).optional(),
  rawNotes: z.string().trim().max(2000).optional(),
  raw_notes: z.string().trim().max(2000).optional(),
});

const PatchProfileSchema = z.object({
  display_name: z.string().trim().min(1).max(80).optional(),
  displayName: z.string().trim().min(1).max(80).optional(),
  allow_admin_assist: z.boolean().optional(),
  allowAdminAssist: z.boolean().optional(),
  onboarding_completed: z.boolean().optional(),
  onboardingCompleted: z.boolean().optional(),
  default_mode: z
    .enum(['product_promo', 'vlog_affiliate', 'faceless_ai'])
    .optional(),
  defaultMode: z
    .enum(['product_promo', 'vlog_affiliate', 'faceless_ai'])
    .optional(),
  default_audio_mode: z
    .enum(['silent_or_native', 'edge_tts', 'creator_voice_note'])
    .optional(),
  defaultAudioMode: z
    .enum(['silent_or_native', 'edge_tts', 'creator_voice_note'])
    .optional(),
  default_publish_mode: z.enum(['notify_me', 'auto_publish']).optional(),
  defaultPublishMode: z.enum(['notify_me', 'auto_publish']).optional(),
  daily_brief_time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/)
    .optional(),
  dailyBriefTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/)
    .optional(),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine(isValidTimeZone, 'Zona waktu tidak valid.')
    .optional(),
  dna_markdown: z.string().max(MAX_DNA_MARKDOWN_LENGTH).optional(),
  dnaMarkdown: z.string().max(MAX_DNA_MARKDOWN_LENGTH).optional(),
  voice_id: z.string().trim().min(1).max(80).optional(),
  voiceId: z.string().trim().min(1).max(80).optional(),
  onboarding: OnboardingPayloadSchema.optional(),
  appendSample: StyleSampleSchema.optional(),
  append_sample: StyleSampleSchema.optional(),
});

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const { data, error } = await admin
      .from('creators')
      .select(CREATOR_SAFE_SELECT_COLUMNS)
      .eq('id', ctx.effectiveCreatorId)
      .maybeSingle();

    if (error) {
      throw error;
    }
    if (!data) {
      throw new UnauthorizedError('Profil kreator tidak ditemukan.');
    }

    return jsonOk({
      profile: toSafeCreatorProfile(data as unknown as RawCreatorDbRow),
      assist: {
        isAdminAssist: ctx.isAdminAssist,
        actorId: ctx.actorId,
        effectiveCreatorId: ctx.effectiveCreatorId,
        assistSessionId: ctx.assistSessionId ?? null,
      },
    });
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

export async function PATCH(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const body = await parseJsonBody(
      req,
      PatchProfileSchema,
      'Data pembaruan profil tidak valid.',
    );

    const allowAdminAssist =
      body.allow_admin_assist ?? body.allowAdminAssist;
    if (allowAdminAssist !== undefined && ctx.isAdminAssist) {
      throw new ForbiddenError(
        'Izin Bantuan Admin hanya dapat diubah oleh pemilik akun.',
      );
    }

    const defaultPublishMode =
      body.default_publish_mode ?? body.defaultPublishMode;
    if (defaultPublishMode !== undefined && ctx.isAdminAssist) {
      throw new ForbiddenError(
        'Mode publikasi default hanya dapat diubah oleh pemilik akun.',
      );
    }

    const displayName = body.display_name ?? body.displayName;
    const onboardingCompleted =
      body.onboarding_completed ?? body.onboardingCompleted;
    const defaultMode = body.default_mode ?? body.defaultMode;
    const defaultAudioMode =
      body.default_audio_mode ?? body.defaultAudioMode;
    const dailyBriefTime = body.daily_brief_time ?? body.dailyBriefTime;
    const voiceId = body.voice_id ?? body.voiceId;
    const explicitDna = body.dna_markdown ?? body.dnaMarkdown;
    const appendSample = body.appendSample ?? body.append_sample;

    const patch: Record<string, unknown> = {};
    if (displayName !== undefined) patch.display_name = displayName;
    if (allowAdminAssist !== undefined)
      patch.allow_admin_assist = allowAdminAssist;
    if (onboardingCompleted !== undefined)
      patch.onboarding_completed = onboardingCompleted;
    if (defaultMode !== undefined) patch.default_mode = defaultMode;
    if (defaultAudioMode !== undefined)
      patch.default_audio_mode = defaultAudioMode;
    if (defaultPublishMode !== undefined)
      patch.default_publish_mode = defaultPublishMode;
    if (dailyBriefTime !== undefined) patch.daily_brief_time = dailyBriefTime;
    if (body.timezone !== undefined) patch.timezone = body.timezone;
    if (voiceId !== undefined) patch.voice_id = voiceId;
    if (explicitDna !== undefined) patch.dna_markdown = explicitDna;

    let currentRow: Pick<RawCreatorDbRow, 'display_name' | 'dna_markdown'> | null =
      null;
    const loadCurrent = async () => {
      if (currentRow) return currentRow;
      const { data, error } = await admin
        .from('creators')
        .select('display_name, dna_markdown')
        .eq('id', ctx.effectiveCreatorId)
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        throw new UnauthorizedError('Profil kreator tidak ditemukan.');
      }
      currentRow = data as Pick<RawCreatorDbRow, 'display_name' | 'dna_markdown'>;
      return currentRow;
    };

    if (body.onboarding && explicitDna === undefined) {
      const existing = await loadCurrent();
      patch.dna_markdown = await distillOnboardingDna(
        {
          displayName: displayName ?? existing.display_name ?? 'Kreator',
          niche: body.onboarding.niche,
          targetAudience:
            body.onboarding.targetAudience ?? body.onboarding.target_audience,
          tone: body.onboarding.tone,
          sampleCaptions:
            body.onboarding.sampleCaptions ?? body.onboarding.sample_captions,
          rawNotes: body.onboarding.rawNotes ?? body.onboarding.raw_notes,
        },
        { distillWithLlm: createGeminiDnaDistiller(env.GEMINI_API_KEY) },
      );
    }

    if (appendSample !== undefined) {
      const baseDna =
        typeof patch.dna_markdown === 'string'
          ? patch.dna_markdown
          : (await loadCurrent()).dna_markdown ?? '';
      patch.dna_markdown = appendStyleSampleToDna(baseDna, appendSample);
    }

    if (Object.keys(patch).length === 0) {
      throw new CreatorValidationError(
        'Minimal satu perubahan profil harus disertakan.',
      );
    }

    const { data: updated, error: updateError } = await admin
      .from('creators')
      .update(patch)
      .eq('id', ctx.effectiveCreatorId)
      .select(CREATOR_SAFE_SELECT_COLUMNS)
      .single();

    if (updateError || !updated) {
      throw updateError ?? new Error('Gagal memperbarui profil kreator.');
    }

    await recordAssistAudit(admin, ctx, {
      action: 'creator_profile.update',
      resourceType: 'creator',
      resourceId: ctx.effectiveCreatorId,
      metadata: { fields: Object.keys(patch) },
    });

    return jsonOk({
      profile: toSafeCreatorProfile(updated as unknown as RawCreatorDbRow),
    });
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

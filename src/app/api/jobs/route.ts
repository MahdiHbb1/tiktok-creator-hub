import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import { resolveCreatorApiKey } from '@/lib/byok/byok-service';
import { createGeminiLlmAdapter } from '@/lib/adapters/llm/gemini';
import { AudioModeSchema, CreatorModeSchema } from '@/lib/adapters/llm/types';
import {
  AssetValidationError,
  CreatorValidationError,
  jsonOk,
  parseJsonBody,
  recordAssistAudit,
} from '@/lib/creator/dna-service';
import {
  createJobAndDraftBlueprint,
  createSupabaseBlueprintDeps,
} from '@/lib/prompt/blueprint-service';
import {
  ClaimBasisSchema,
  MarketingAngleSchema,
} from '@/lib/prompt/affiliate-strategy';
import {
  assertJobEphemeralStoragePath,
  extensionForEphemeralMime,
  handleJobApiError,
  INPUTS_EPHEMERAL_BUCKET,
  JOB_INPUT_SELECT_COLUMNS,
  JOB_SAFE_SELECT_COLUMNS,
  JobStatusSchema,
  verifyOwnedAssetIds,
} from '@/lib/jobs/state-machine';
import { validateUploadFile } from '@/lib/security/upload-guard';
import { resolveBrowserFileMime } from '@/lib/ui/creator-labels';

export const maxDuration = 60;

const CreateJobBodySchema = z
  .object({
    mode: CreatorModeSchema.optional(),
    audioMode: AudioModeSchema.optional(),
    audio_mode: AudioModeSchema.optional(),
    sourceChannel: z.enum(['telegram', 'pwa', 'daily_brief']).optional(),
    source_channel: z.enum(['telegram', 'pwa', 'daily_brief']).optional(),
    inputText: z.string().max(4000).optional(),
    input_text: z.string().max(4000).optional(),
    inputReferenceUrl: z.string().trim().max(1000).nullable().optional(),
    input_reference_url: z.string().trim().max(1000).nullable().optional(),
    referenceManualNotes: z.string().max(4000).optional(),
    reference_manual_notes: z.string().max(4000).optional(),
    selectedAssetIds: z.array(z.string().uuid()).max(10).optional(),
    selected_asset_ids: z.array(z.string().uuid()).max(10).optional(),
    marketingAngle: MarketingAngleSchema.optional(),
    marketing_angle: MarketingAngleSchema.optional(),
    claimBasis: ClaimBasisSchema.optional(),
    claim_basis: ClaimBasisSchema.optional(),
  })
  .transform((val) => ({
    mode: val.mode,
    audioMode: val.audioMode ?? val.audio_mode,
    sourceChannel: val.sourceChannel ?? val.source_channel ?? 'pwa',
    inputText: val.inputText ?? val.input_text,
    inputReferenceUrl:
      val.inputReferenceUrl !== undefined
        ? val.inputReferenceUrl
        : val.input_reference_url,
    referenceManualNotes:
      val.referenceManualNotes ?? val.reference_manual_notes,
    selectedAssetIds: val.selectedAssetIds ?? val.selected_asset_ids,
    marketingAngle: val.marketingAngle ?? val.marketing_angle,
    claimBasis: val.claimBasis ?? val.claim_basis,
  }));

type CreateJobBody = z.infer<typeof CreateJobBodySchema>;

interface ParsedVoiceUpload {
  bytes: Uint8Array;
  mimeType: string;
}

function isUploadedFileEntry(value: FormDataEntryValue | null): value is File {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as { arrayBuffer?: unknown }).arrayBuffer === 'function'
  );
}

function readOptionalFormString(
  formData: FormData,
  ...keys: string[]
): string | undefined {
  for (const key of keys) {
    const val = formData.get(key);
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length > 0) {
        return val;
      }
    }
  }
  return undefined;
}

function readFormAssetIds(formData: FormData): string[] | undefined {
  for (const key of ['selectedAssetIds', 'selected_asset_ids'] as const) {
    const values = formData
      .getAll(key)
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (values.length === 0) continue;
    if (values.length === 1 && values[0].startsWith('[')) {
      try {
        const parsed = JSON.parse(values[0]);
        if (Array.isArray(parsed)) {
          return parsed;
        }
      } catch {
        throw new CreatorValidationError('Daftar aset yang dipilih tidak valid.');
      }
    }
    return values;
  }
  return undefined;
}

async function parseCreateJobRequest(req: Request): Promise<{
  body: CreateJobBody;
  voiceUpload: ParsedVoiceUpload | null;
}> {
  const contentType = (req.headers.get('content-type') ?? '').toLowerCase();
  if (!contentType.includes('multipart/form-data')) {
    const body = await parseJsonBody(
      req,
      CreateJobBodySchema,
      'Data pembuatan job tidak valid.',
    );
    return { body, voiceUpload: null };
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    throw new CreatorValidationError('Format unggahan multipart tidak valid.');
  }

  const rawBody = {
    mode: readOptionalFormString(formData, 'mode'),
    audioMode: readOptionalFormString(formData, 'audioMode', 'audio_mode'),
    sourceChannel: readOptionalFormString(
      formData,
      'sourceChannel',
      'source_channel',
    ),
    inputText: readOptionalFormString(formData, 'inputText', 'input_text'),
    inputReferenceUrl: readOptionalFormString(
      formData,
      'inputReferenceUrl',
      'input_reference_url',
    ),
    referenceManualNotes: readOptionalFormString(
      formData,
      'referenceManualNotes',
      'reference_manual_notes',
    ),
    selectedAssetIds: readFormAssetIds(formData),
    marketingAngle: readOptionalFormString(
      formData,
      'marketingAngle',
      'marketing_angle',
    ),
    claimBasis: readOptionalFormString(formData, 'claimBasis', 'claim_basis'),
  };

  const parsed = CreateJobBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new CreatorValidationError('Data pembuatan job tidak valid.');
  }

  const rawVoiceEntry =
    formData.get('voiceNote') ?? formData.get('audio') ?? formData.get('file');
  let voiceUpload: ParsedVoiceUpload | null = null;
  if (isUploadedFileEntry(rawVoiceEntry)) {
    const bytes = new Uint8Array(await rawVoiceEntry.arrayBuffer());
    if (bytes.byteLength <= 0) {
      throw new AssetValidationError(
        'INVALID_ASSET_INPUT',
        'File rekaman suara kosong.',
      );
    }
    const declaredMime = resolveBrowserFileMime(rawVoiceEntry, 'audio');
    const validation = validateUploadFile({
      bytes,
      declaredMime,
      bucket: INPUTS_EPHEMERAL_BUCKET,
      source: 'pwa',
    });
    if (!validation.ok) {
      throw new AssetValidationError(validation.code, validation.messageId);
    }
    if (!validation.detectedMime.startsWith('audio/')) {
      throw new AssetValidationError(
        'INVALID_TYPE',
        'File rekaman suara harus berformat audio M4A, MP3, OGG, Opus, atau WebM.',
      );
    }
    voiceUpload = {
      bytes,
      mimeType: validation.detectedMime,
    };
  }

  return { body: parsed.data, voiceUpload };
}

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const searchParams = new URL(req.url).searchParams;
    const rawStatus = searchParams.get('status');
    const rawMode = searchParams.get('mode');
    const rawLimit = searchParams.get('limit');

    let limit = 20;
    if (rawLimit !== null) {
      const parsedLimit = Number(rawLimit);
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 50) {
        throw new CreatorValidationError('Parameter limit harus antara 1 dan 50.');
      }
      limit = parsedLimit;
    }

    let query = admin
      .from('content_jobs')
      .select(JOB_SAFE_SELECT_COLUMNS)
      .eq('creator_id', ctx.effectiveCreatorId);

    if (rawStatus !== null) {
      const parsedStatus = JobStatusSchema.safeParse(rawStatus);
      if (!parsedStatus.success) {
        throw new CreatorValidationError('Filter status job tidak valid.');
      }
      query = query.eq('status', parsedStatus.data);
    }

    if (rawMode !== null) {
      const parsedMode = CreatorModeSchema.safeParse(rawMode);
      if (!parsedMode.success) {
        throw new CreatorValidationError('Filter mode job tidak valid.');
      }
      query = query.eq('mode', parsedMode.data);
    }

    const { data, error } = await query
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      throw error;
    }

    return jsonOk({ jobs: data ?? [] });
  } catch (err) {
    return handleJobApiError(err);
  }
}

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const { body, voiceUpload } = await parseCreateJobRequest(req);

    if (body.selectedAssetIds && body.selectedAssetIds.length > 0) {
      await verifyOwnedAssetIds(
        admin,
        ctx.effectiveCreatorId,
        body.selectedAssetIds,
      );
    }

    const userGeminiKey = await resolveCreatorApiKey(
      admin,
      ctx.effectiveCreatorId,
      'gemini',
      env.TOKEN_ENCRYPTION_KEY,
    );
    const llm = createGeminiLlmAdapter(
      userGeminiKey?.apiKey ?? env.GEMINI_API_KEY,
      {},
      userGeminiKey?.preferredModel ?? undefined,
    );
    const job = await createJobAndDraftBlueprint(
      ctx,
      {
        ...body,
        ...(voiceUpload
          ? {
              voiceNote: {
                bytes: voiceUpload.bytes,
                mimeType: voiceUpload.mimeType,
                languageHint: 'id',
              },
            }
          : {}),
      },
      createSupabaseBlueprintDeps(admin, llm),
    );

    let voiceInput: unknown = null;
    if (voiceUpload) {
      const inputId = randomUUID();
      const ext = extensionForEphemeralMime(voiceUpload.mimeType);
      const storagePath = assertJobEphemeralStoragePath(
        `${ctx.effectiveCreatorId}/${job.id}/${inputId}.${ext}`,
        ctx,
        job.id,
      );
      let uploadedToStorage = false;
      try {
        const { error: uploadError } = await admin.storage
          .from(INPUTS_EPHEMERAL_BUCKET)
          .upload(storagePath, voiceUpload.bytes, {
            contentType: voiceUpload.mimeType,
            upsert: false,
          });
        if (uploadError) {
          throw uploadError;
        }
        uploadedToStorage = true;

        const { data: createdInput, error: inputError } = await admin
          .from('job_inputs')
          .insert({
            id: inputId,
            job_id: job.id,
            creator_id: ctx.effectiveCreatorId,
            input_type: 'voice_note_audio',
            storage_path: storagePath,
            mime_type: voiceUpload.mimeType,
            file_size_bytes: voiceUpload.bytes.byteLength,
          })
          .select(JOB_INPUT_SELECT_COLUMNS)
          .single();
        if (inputError) {
          throw inputError;
        }
        voiceInput = createdInput;
      } catch (persistErr) {
        if (uploadedToStorage) {
          try {
            await admin.storage
              .from(INPUTS_EPHEMERAL_BUCKET)
              .remove([storagePath]);
          } catch {
            // Best-effort cleanup on rollback
          }
        }
        try {
          await admin
            .from('content_jobs')
            .delete()
            .eq('id', job.id)
            .eq('creator_id', ctx.effectiveCreatorId);
        } catch {
          // Best-effort job rollback on voice persistence failure
        }
        throw persistErr;
      }
    }

    await recordAssistAudit(admin, ctx, {
      action: 'content_job.create',
      resourceType: 'content_job',
      resourceId: job.id,
      metadata: {
        mode: job.mode,
        audio_mode: job.audio_mode,
        source_channel: job.source_channel,
        is_aigc: job.is_aigc,
        has_voice_note: Boolean(voiceInput),
      },
    });

    return jsonOk(
      voiceInput ? { job, voiceInput } : { job },
      201,
    );
  } catch (err) {
    return handleJobApiError(err);
  }
}

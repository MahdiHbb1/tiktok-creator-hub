import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import {
  AssetValidationError,
  CreatorValidationError,
  jsonOk,
  parseJsonBody,
  recordAssistAudit,
} from '@/lib/creator/dna-service';
import {
  assertJobEphemeralStoragePath,
  assertValidJobTransition,
  EPHEMERAL_INPUT_TYPES,
  EPHEMERAL_SIGNED_URL_TTL_SEC,
  EphemeralInputTypeSchema,
  extractJobIdParam,
  fetchOwnedJobOrThrow,
  handleJobApiError,
  INPUTS_EPHEMERAL_BUCKET,
  InvalidJobTransitionError,
  JOB_INPUT_SELECT_COLUMNS,
  MAX_EPHEMERAL_INPUT_BYTES,
  validateEphemeralInputSpec,
  type EphemeralInputType,
  type JobInputRow,
} from '@/lib/jobs/state-machine';

function isCompatibleInputExtension(pathExt: string, expectedExt: string): boolean {
  if (pathExt === expectedExt) {
    return true;
  }
  if (expectedExt === 'm4a' && pathExt === 'mp4') {
    return true;
  }
  if (expectedExt === 'mov' && pathExt === 'mp4') {
    return true;
  }
  return false;
}

const InputsPostBodySchema = z
  .object({
    action: z.enum(['create_upload_url', 'issue_upload_url', 'confirm', 'register']).optional(),
    inputId: z.string().uuid().optional(),
    input_id: z.string().uuid().optional(),
    inputType: z.string().optional(),
    input_type: z.string().optional(),
    mimeType: z.string().min(1).max(160).optional(),
    mime_type: z.string().min(1).max(160).optional(),
    fileSizeBytes: z.number().optional(),
    file_size_bytes: z.number().optional(),
    storagePath: z.string().min(1).max(500).optional(),
    storage_path: z.string().min(1).max(500).optional(),
  })
  .transform((val) => ({
    action: val.action,
    inputId: val.inputId ?? val.input_id,
    inputType: val.inputType ?? val.input_type ?? '',
    mimeType: val.mimeType ?? val.mime_type ?? '',
    fileSizeBytes: val.fileSizeBytes ?? val.file_size_bytes ?? 0,
    storagePath: val.storagePath ?? val.storage_path,
  }));

function isUniqueViolationError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const candidate = err as { code?: unknown; message?: unknown };
  if (candidate.code === '23505') {
    return true;
  }
  if (typeof candidate.message === 'string') {
    return /duplicate key|unique constraint/i.test(candidate.message);
  }
  return false;
}

async function verifyStoredEphemeralObjectSize(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  safePath: string,
): Promise<number> {
  const bucketApi = admin.storage.from(INPUTS_EPHEMERAL_BUCKET) as unknown as {
    info?: (path: string) => Promise<{
      data: {
        size?: number;
        metadata?: { size?: number; contentLength?: number };
      } | null;
      error: unknown;
    }>;
    list: (
      path?: string,
      options?: { limit?: number; search?: string },
    ) => Promise<{
      data: Array<{
        name: string;
        metadata?: { size?: number; contentLength?: number } | null;
      }> | null;
      error: unknown;
    }>;
  };

  let rawSize: number | null = null;
  if (typeof bucketApi.info === 'function') {
    const { data, error } = await bucketApi.info(safePath);
    if (error || !data) {
      throw new CreatorValidationError(
        'File unggahan belum ditemukan di penyimpanan sementara.',
      );
    }
    if (typeof data.size === 'number') {
      rawSize = data.size;
    } else if (typeof data.metadata?.size === 'number') {
      rawSize = data.metadata.size;
    } else if (typeof data.metadata?.contentLength === 'number') {
      rawSize = data.metadata.contentLength;
    }
  } else {
    const lastSlash = safePath.lastIndexOf('/');
    const folder = safePath.slice(0, lastSlash);
    const fileName = safePath.slice(lastSlash + 1);
    const { data, error } = await bucketApi.list(folder, {
      limit: 20,
      search: fileName,
    });
    if (error || !data) {
      throw new CreatorValidationError(
        'File unggahan belum ditemukan di penyimpanan sementara.',
      );
    }
    const found = data.find((entry) => entry.name === fileName);
    if (!found) {
      throw new CreatorValidationError(
        'File unggahan belum ditemukan di penyimpanan sementara.',
      );
    }
    if (typeof found.metadata?.size === 'number') {
      rawSize = found.metadata.size;
    } else if (typeof found.metadata?.contentLength === 'number') {
      rawSize = found.metadata.contentLength;
    }
  }

  if (rawSize === null || !Number.isFinite(rawSize) || rawSize <= 0) {
    throw new AssetValidationError(
      'INVALID_ASSET_INPUT',
      'File unggahan kosong atau metadata ukuran tidak valid.',
    );
  }
  if (rawSize > MAX_EPHEMERAL_INPUT_BYTES) {
    throw new AssetValidationError(
      'SIZE_EXCEEDED',
      'Ukuran file melebihi batas maksimal 50 MB.',
    );
  }
  return Math.trunc(rawSize);
}

function parseInputType(raw: string): EphemeralInputType {
  const parsed = EphemeralInputTypeSchema.safeParse(raw);
  if (!parsed.success) {
    throw new CreatorValidationError(
      `Jenis input harus salah satu dari: ${EPHEMERAL_INPUT_TYPES.join(', ')}.`,
    );
  }
  return parsed.data;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const id = await extractJobIdParam(context);

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    await fetchOwnedJobOrThrow(admin, id, ctx.effectiveCreatorId);

    const { data, error } = await admin
      .from('job_inputs')
      .select(JOB_INPUT_SELECT_COLUMNS)
      .eq('job_id', id)
      .eq('creator_id', ctx.effectiveCreatorId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false });

    if (error) {
      throw error;
    }

    const rows = (data ?? []) as JobInputRow[];
    const inputs = await Promise.all(
      rows.map(async (row) => {
        const safePath = assertJobEphemeralStoragePath(row.storage_path, ctx, id);
        const { data: signed, error: signErr } = await admin.storage
          .from(INPUTS_EPHEMERAL_BUCKET)
          .createSignedUrl(safePath, EPHEMERAL_SIGNED_URL_TTL_SEC);
        if (signErr) {
          throw signErr;
        }
        return {
          ...row,
          signedUrl: signed?.signedUrl ?? null,
          signedUrlExpiresInSec: EPHEMERAL_SIGNED_URL_TTL_SEC,
        };
      }),
    );

    return jsonOk({ inputs });
  } catch (err) {
    return handleJobApiError(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const id = await extractJobIdParam(context);

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const job = await fetchOwnedJobOrThrow(admin, id, ctx.effectiveCreatorId);

    if (job.status === 'published' || job.status === 'archived') {
      throw new InvalidJobTransitionError(
        `Tidak dapat mengunggah input baru pada job berstatus "${job.status}".`,
      );
    }

    const body = await parseJsonBody(
      req,
      InputsPostBodySchema,
      'Data unggah input job tidak valid.',
    );

    const inputType = parseInputType(body.inputType);
    if (inputType === 'vlog_take' && job.mode !== 'vlog_affiliate') {
      throw new CreatorValidationError(
        'Input vlog_take hanya berlaku untuk job mode vlog_affiliate.',
      );
    }
    const { normalizedMime, extension } = validateEphemeralInputSpec({
      mimeType: body.mimeType,
      fileSizeBytes: body.fileSizeBytes,
    });

    const isConfirmAction =
      body.action === 'confirm' ||
      body.action === 'register' ||
      Boolean(body.storagePath);

    if (!isConfirmAction) {
      const inputId = randomUUID();
      const storagePath = assertJobEphemeralStoragePath(
        `${ctx.effectiveCreatorId}/${id}/${inputId}.${extension}`,
        ctx,
        id,
      );

      const { data: signedUpload, error: signError } = await admin.storage
        .from(INPUTS_EPHEMERAL_BUCKET)
        .createSignedUploadUrl(storagePath);

      if (signError || !signedUpload?.signedUrl) {
        throw signError ?? new Error('Gagal membuat URL unggah sementara.');
      }

      await recordAssistAudit(admin, ctx, {
        action: 'job_input.issue_upload_url',
        resourceType: 'content_job',
        resourceId: id,
        metadata: {
          input_type: inputType,
          storage_path: storagePath,
          file_size_bytes: body.fileSizeBytes,
        },
      });

      return jsonOk({
        uploadUrl: signedUpload.signedUrl,
        token: signedUpload.token ?? null,
        storagePath,
        inputId,
        bucket: INPUTS_EPHEMERAL_BUCKET,
        maxBytes: MAX_EPHEMERAL_INPUT_BYTES,
      });
    }

    if (!body.storagePath) {
      throw new CreatorValidationError(
        'storagePath wajib disertakan saat konfirmasi unggahan.',
      );
    }

    let safePath: string;
    try {
      safePath = assertJobEphemeralStoragePath(body.storagePath, ctx, id);
    } catch (err) {
      if (err instanceof CreatorValidationError) {
        throw err;
      }
      throw new CreatorValidationError('Path penyimpanan input tidak valid.');
    }

    const pathExt = safePath.split('.').pop()?.toLowerCase() ?? '';
    if (!isCompatibleInputExtension(pathExt, extension)) {
      throw new CreatorValidationError(
        'Ekstensi file input tidak cocok dengan tipe MIME yang dipilih.',
      );
    }

    const verifiedSizeBytes = await verifyStoredEphemeralObjectSize(
      admin,
      safePath,
    );

    const shouldAdvanceVlog =
      inputType === 'vlog_take' && job.status === 'awaiting_footage';

    if (shouldAdvanceVlog) {
      assertValidJobTransition('awaiting_footage', 'rendering_video', job.mode);
    }

    const inputRowId = body.inputId ?? randomUUID();
    const { data: insertedInput, error: insertError } = await admin
      .from('job_inputs')
      .insert({
        id: inputRowId,
        job_id: id,
        creator_id: ctx.effectiveCreatorId,
        input_type: inputType,
        storage_path: safePath,
        mime_type: normalizedMime,
        file_size_bytes: verifiedSizeBytes,
      })
      .select(JOB_INPUT_SELECT_COLUMNS)
      .single();

    if (insertError) {
      if (isUniqueViolationError(insertError)) {
        throw new InvalidJobTransitionError('Input ini sudah terdaftar pada job.');
      }
      throw insertError;
    }
    if (!insertedInput) {
      throw new Error('Gagal mencatat input job.');
    }

    let nextStatus = job.status;
    if (shouldAdvanceVlog) {
      const { data: updatedJob, error: updateErr } = await admin
        .from('content_jobs')
        .update({ status: 'rendering_video' })
        .eq('id', id)
        .eq('creator_id', ctx.effectiveCreatorId)
        .eq('status', 'awaiting_footage')
        .select('status')
        .maybeSingle();

      if (updateErr || !updatedJob) {
        await admin
          .from('job_inputs')
          .delete()
          .eq('id', inputRowId)
          .eq('creator_id', ctx.effectiveCreatorId);
        if (updateErr) {
          throw updateErr;
        }
        throw new InvalidJobTransitionError(
          'Status job sudah berubah sebelum transisi ke rendering_video.',
        );
      }
      nextStatus = 'rendering_video';
    }

    await recordAssistAudit(admin, ctx, {
      action: 'job_input.confirm',
      resourceType: 'job_input',
      resourceId: inputRowId,
      metadata: {
        job_id: id,
        input_type: inputType,
        storage_path: safePath,
        job_status: nextStatus,
      },
    });

    return jsonOk(
      {
        input: insertedInput,
        jobStatus: nextStatus,
      },
      201,
    );
  } catch (err) {
    return handleJobApiError(err);
  }
}

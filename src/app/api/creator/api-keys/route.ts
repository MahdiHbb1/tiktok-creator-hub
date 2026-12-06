import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { ForbiddenError, resolveAuthContext } from '@/lib/auth/session';
import {
  ByokProviderSchema,
  deleteCreatorApiKey,
  listCreatorApiKeys,
  upsertCreatorApiKey,
} from '@/lib/byok/byok-service';
import {
  CreatorValidationError,
  handleCreatorApiError,
  jsonOk,
  parseJsonBody,
} from '@/lib/creator/dna-service';

const UpsertApiKeySchema = z
  .object({
    provider: ByokProviderSchema,
    apiKey: z.string().trim().min(8).max(512).optional(),
    rawApiKey: z.string().trim().min(8).max(512).optional(),
    preferredModel: z.string().trim().max(100).nullable().optional(),
    preferred_model: z.string().trim().max(100).nullable().optional(),
  })
  .transform((val, ctx) => {
    const rawApiKey = val.rawApiKey ?? val.apiKey;
    if (!rawApiKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'API Key wajib diisi.',
      });
      return z.NEVER;
    }
    return {
      provider: val.provider,
      rawApiKey,
      preferredModel:
        val.preferredModel !== undefined
          ? val.preferredModel
          : val.preferred_model ?? null,
    };
  });

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const keys = await listCreatorApiKeys(admin, ctx.effectiveCreatorId);
    return jsonOk({ keys });
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

export async function PUT(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    if (ctx.isAdminAssist) {
      throw new ForbiddenError(
        'API Key pribadi hanya dapat diubah oleh pemilik akun.',
      );
    }

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const body = await parseJsonBody(
      req,
      UpsertApiKeySchema,
      'Data API Key tidak valid.',
    );

    let saved;
    try {
      saved = await upsertCreatorApiKey(
        admin,
        ctx.effectiveCreatorId,
        body,
        env.TOKEN_ENCRYPTION_KEY,
      );
    } catch (err) {
      throw new CreatorValidationError(
        err instanceof Error ? err.message : 'Gagal menyimpan API Key.',
      );
    }

    return jsonOk({ key: saved });
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

export async function DELETE(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    if (ctx.isAdminAssist) {
      throw new ForbiddenError(
        'API Key pribadi hanya dapat dihapus oleh pemilik akun.',
      );
    }

    const rawProvider = new URL(req.url).searchParams.get('provider')?.trim();
    const parsed = ByokProviderSchema.safeParse(rawProvider);
    if (!parsed.success) {
      throw new CreatorValidationError('Parameter provider API Key tidak valid.');
    }

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    await deleteCreatorApiKey(admin, ctx.effectiveCreatorId, parsed.data);

    return jsonOk({ deleted: true, provider: parsed.data });
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

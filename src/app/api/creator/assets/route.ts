import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import { assertCreatorStoragePath } from '@/lib/security/upload-guard';
import { resolveBrowserFileMime } from '@/lib/ui/creator-labels';

export const maxDuration = 60;
import {
  ASSET_SIGNED_URL_TTL_SEC,
  ASSETS_BUCKET,
  AssetValidationError,
  createCreatorAsset,
  createGeminiVisualDistiller,
  CreatorValidationError,
  extractUuidParam,
  handleCreatorApiError,
  jsonOk,
  MAX_ASSET_BYTES,
  NotFoundError,
  recordAssistAudit,
  type AssetType,
  type CreatorAsset,
} from '@/lib/creator/dna-service';

const AssetTypeSchema = z.enum([
  'product_photo',
  'character_ref',
  'brand_logo',
  'style_ref',
]);

async function createAssetSignedUrl(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  storagePath: string,
  creatorId: string,
): Promise<string | null> {
  const safePath = assertCreatorStoragePath(
    storagePath,
    creatorId,
    ASSETS_BUCKET,
  );
  const { data, error } = await admin.storage
    .from(ASSETS_BUCKET)
    .createSignedUrl(safePath, ASSET_SIGNED_URL_TTL_SEC);
  if (error) {
    throw error;
  }
  return data?.signedUrl ?? null;
}

function parseFormMetadata(formData: FormData): Record<string, unknown> {
  const metadata: Record<string, unknown> = {};
  const rawMeta = formData.get('metadata');
  if (typeof rawMeta === 'string' && rawMeta.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawMeta);
    } catch {
      throw new CreatorValidationError('Format metadata JSON tidak valid.');
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
          metadata[k] = v;
        }
      }
    } else {
      throw new CreatorValidationError('Metadata aset harus berupa objek JSON.');
    }
  }

  for (const key of ['price', 'selling_points', 'keranjang_note'] as const) {
    const val = formData.get(key);
    if (typeof val === 'string' && val.trim()) {
      metadata[key] = val.trim().slice(0, 500);
    }
  }
  return metadata;
}

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const { data, error } = await admin
      .from('creator_assets')
      .select('id, creator_id, asset_type, label, storage_path, metadata, created_at')
      .eq('creator_id', ctx.effectiveCreatorId)
      .order('created_at', { ascending: false });

    if (error) {
      throw error;
    }

    const rows = (data ?? []) as CreatorAsset[];
    const assets = await Promise.all(
      rows.map(async (asset) => ({
        ...asset,
        signedUrl: await createAssetSignedUrl(
          admin,
          asset.storage_path,
          ctx.effectiveCreatorId,
        ),
        signedUrlExpiresInSec: ASSET_SIGNED_URL_TTL_SEC,
      })),
    );

    return jsonOk({ assets });
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      throw new CreatorValidationError(
        'Permintaan unggah harus menggunakan multipart/form-data.',
      );
    }

    const fileEntry = formData.get('file');
    if (
      !fileEntry ||
      typeof fileEntry === 'string' ||
      typeof fileEntry.arrayBuffer !== 'function'
    ) {
      throw new AssetValidationError(
        'INVALID_ASSET_INPUT',
        'File gambar wajib disertakan.',
      );
    }
    if (fileEntry.size > MAX_ASSET_BYTES) {
      throw new AssetValidationError(
        'SIZE_EXCEEDED',
        'Ukuran file melebihi batas maksimal 5 MB.',
      );
    }

    const rawAssetType = formData.get('assetType') ?? formData.get('asset_type');
    const parsedType = AssetTypeSchema.safeParse(rawAssetType);
    if (!parsedType.success) {
      throw new AssetValidationError(
        'INVALID_ASSET_INPUT',
        'Jenis aset tidak valid.',
      );
    }

    const rawLabel = formData.get('label');
    if (typeof rawLabel !== 'string' || !rawLabel.trim()) {
      throw new AssetValidationError(
        'INVALID_ASSET_INPUT',
        'Label aset wajib diisi.',
      );
    }

    const metadata = parseFormMetadata(formData);
    const bytes = new Uint8Array(await fileEntry.arrayBuffer());
    const resolvedMime = resolveBrowserFileMime(
      { type: fileEntry.type, name: fileEntry.name },
      'image',
    );

    const asset = await createCreatorAsset(
      ctx,
      {
        bytes,
        mime: resolvedMime,
        assetType: parsedType.data as AssetType,
        label: rawLabel,
        metadata,
      },
      {
        async uploadPrivate({ bucket, path, bytes: fileBytes, contentType }) {
          const { error } = await admin.storage
            .from(bucket)
            .upload(path, fileBytes, { contentType, upsert: false });
          if (error) {
            throw error;
          }
        },
        async insertAsset(row) {
          const { data, error } = await admin
            .from('creator_assets')
            .insert({
              id: row.id,
              creator_id: row.creator_id,
              asset_type: row.asset_type,
              label: row.label,
              storage_path: row.storage_path,
              metadata: row.metadata,
            })
            .select(
              'id, creator_id, asset_type, label, storage_path, metadata, created_at',
            )
            .single();
          if (error || !data) {
            throw error ?? new Error('Gagal menyimpan metadata aset.');
          }
          return data as CreatorAsset;
        },
        async removePrivate(bucket, paths) {
          await admin.storage.from(bucket).remove(paths);
        },
        distillVisualDescriptor: createGeminiVisualDistiller(env.GEMINI_API_KEY),
      },
    );

    await recordAssistAudit(admin, ctx, {
      action: 'creator_asset.create',
      resourceType: 'creator_asset',
      resourceId: asset.id,
      metadata: {
        asset_type: asset.asset_type,
        label: asset.label,
        storage_path: asset.storage_path,
      },
    });

    const signedUrl = await createAssetSignedUrl(
      admin,
      asset.storage_path,
      ctx.effectiveCreatorId,
    );

    return jsonOk(
      {
        asset: {
          ...asset,
          signedUrl,
          signedUrlExpiresInSec: ASSET_SIGNED_URL_TTL_SEC,
        },
      },
      201,
    );
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

export async function DELETE(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const id = await extractUuidParam(req, 'ID aset tidak valid.');

    const { data: existing, error: lookupError } = await admin
      .from('creator_assets')
      .select('id, creator_id, storage_path')
      .eq('id', id)
      .eq('creator_id', ctx.effectiveCreatorId)
      .maybeSingle();

    if (lookupError) {
      throw lookupError;
    }
    if (!existing) {
      throw new NotFoundError('Aset tidak ditemukan.');
    }

    const safePath = assertCreatorStoragePath(
      existing.storage_path,
      ctx.effectiveCreatorId,
      ASSETS_BUCKET,
    );

    const { error: deleteError } = await admin
      .from('creator_assets')
      .delete()
      .eq('id', id)
      .eq('creator_id', ctx.effectiveCreatorId);

    if (deleteError) {
      throw deleteError;
    }

    try {
      await admin.storage.from(ASSETS_BUCKET).remove([safePath]);
    } catch {
      // Storage cleanup failure should not undo DB deletion; orphan can be cleaned out-of-band.
    }

    await recordAssistAudit(admin, ctx, {
      action: 'creator_asset.delete',
      resourceType: 'creator_asset',
      resourceId: id,
      metadata: { storage_path: safePath },
    });

    return jsonOk({ deleted: true, id });
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

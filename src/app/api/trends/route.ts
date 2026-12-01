import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { ForbiddenError, resolveAuthContext } from '@/lib/auth/session';
import {
  CreatorValidationError,
  extractUuidParam,
  handleCreatorApiError,
  isValidUuid,
  jsonOk,
  listTrendNotesForCreator,
  NotFoundError,
  parseJsonBody,
  recordAssistAudit,
  type TrendNote,
} from '@/lib/creator/dna-service';

const CreateTrendSchema = z
  .object({
    noteText: z.string().trim().min(1).max(500).optional(),
    note_text: z.string().trim().min(1).max(500).optional(),
    scope: z.enum(['private', 'shared']).default('private'),
    expiresInDays: z.number().int().min(1).max(30).default(7),
  })
  .transform((val, ctx) => {
    const noteText = val.noteText ?? val.note_text;
    if (!noteText) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Isi catatan tren wajib diisi.',
      });
      return z.NEVER;
    }
    return {
      noteText,
      scope: val.scope,
      expiresInDays: val.expiresInDays,
    };
  });

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    if (!isValidUuid(ctx.effectiveCreatorId)) {
      throw new CreatorValidationError('ID kreator tidak valid.');
    }

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const trends = await listTrendNotesForCreator(
      ctx.effectiveCreatorId,
      {
        async listActiveTrendsForCreator(creatorId, nowIso) {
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
          return (data ?? []) as TrendNote[];
        },
      },
      new Date(),
    );

    return jsonOk({ trends });
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const body = await parseJsonBody(
      req,
      CreateTrendSchema,
      'Data catatan tren tidak valid.',
    );

    if (body.scope === 'shared' && (ctx.role !== 'admin' || ctx.isAdminAssist)) {
      throw new ForbiddenError(
        'Hanya admin di luar Mode Bantuan Admin yang dapat menambahkan catatan tren bersama.',
      );
    }

    const creatorId =
      body.scope === 'shared' ? null : ctx.effectiveCreatorId;
    const expiresAt = new Date(
      Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000,
    ).toISOString();

    const { data: created, error } = await admin
      .from('trend_notes')
      .insert({
        creator_id: creatorId,
        note_text: body.noteText,
        active: true,
        expires_at: expiresAt,
      })
      .select('id, creator_id, note_text, active, created_at, expires_at')
      .single();

    if (error || !created) {
      throw error ?? new Error('Gagal menyimpan catatan tren.');
    }

    await recordAssistAudit(admin, ctx, {
      action: 'trend_note.create',
      resourceType: 'trend_note',
      resourceId: (created as TrendNote).id,
      metadata: { note_text: body.noteText, scope: body.scope },
    });

    return jsonOk({ trend: created }, 201);
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

export async function DELETE(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const id = await extractUuidParam(req, 'ID catatan tren tidak valid.');

    const { data: existing, error: lookupError } = await admin
      .from('trend_notes')
      .select('id, creator_id, note_text')
      .eq('id', id)
      .maybeSingle();

    if (lookupError) {
      throw lookupError;
    }
    if (!existing) {
      throw new NotFoundError('Catatan tren tidak ditemukan.');
    }

    if (existing.creator_id === null) {
      if (ctx.role !== 'admin' || ctx.isAdminAssist) {
        throw new ForbiddenError(
          'Catatan tren bersama hanya dapat dihapus oleh admin.',
        );
      }
    } else if (existing.creator_id !== ctx.effectiveCreatorId) {
      throw new NotFoundError('Catatan tren tidak ditemukan.');
    }

    const { error: deleteError } = await admin
      .from('trend_notes')
      .delete()
      .eq('id', id);

    if (deleteError) {
      throw deleteError;
    }

    await recordAssistAudit(admin, ctx, {
      action: 'trend_note.delete',
      resourceType: 'trend_note',
      resourceId: id,
      metadata: { note_text: existing.note_text },
    });

    return jsonOk({ deleted: true, id });
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

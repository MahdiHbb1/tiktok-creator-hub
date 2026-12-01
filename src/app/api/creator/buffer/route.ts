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
  CreatorValidationError,
  handleCreatorApiError,
  jsonOk,
  parseJsonBody,
  saveEncryptedBufferConfig,
  type PublishMode,
} from '@/lib/creator/dna-service';

const BufferUpsertSchema = z
  .object({
    rawToken: z.string().trim().max(512).optional(),
    bufferToken: z.string().trim().max(512).optional(),
    channelId: z.string().trim().min(1).max(160).optional(),
    channel_id: z.string().trim().min(1).max(160).optional(),
    defaultPublishMode: z.enum(['notify_me', 'auto_publish']).optional(),
    default_publish_mode: z.enum(['notify_me', 'auto_publish']).optional(),
  })
  .transform((val, ctx) => {
    const channelId = val.channelId ?? val.channel_id;
    if (!channelId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Channel ID Buffer wajib diisi.',
      });
      return z.NEVER;
    }
    const rawToken =
      val.rawToken !== undefined ? val.rawToken : val.bufferToken;
    const defaultPublishMode: PublishMode =
      val.defaultPublishMode ?? val.default_publish_mode ?? 'notify_me';
    return { rawToken, channelId, defaultPublishMode };
  });

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const { data, error } = await admin
      .from('creators')
      .select('buffer_channel_id, buffer_token_enc, default_publish_mode')
      .eq('id', ctx.effectiveCreatorId)
      .maybeSingle();

    if (error) {
      throw error;
    }
    if (!data) {
      throw new UnauthorizedError('Akun kreator tidak ditemukan.');
    }

    return jsonOk({
      connected: Boolean(data.buffer_token_enc),
      channelId: data.buffer_channel_id ?? null,
      defaultPublishMode: data.default_publish_mode ?? 'notify_me',
    });
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

async function handleBufferUpsert(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    if (ctx.isAdminAssist) {
      throw new ForbiddenError(
        'Pengaturan token Buffer hanya dapat diubah oleh pemilik akun.',
      );
    }

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const input = await parseJsonBody(
      req,
      BufferUpsertSchema,
      'Data konfigurasi Buffer tidak valid.',
    );

    if (input.rawToken !== undefined) {
      const saved = await saveEncryptedBufferConfig(
        ctx,
        {
          rawToken: input.rawToken,
          channelId: input.channelId,
          defaultPublishMode: input.defaultPublishMode,
        },
        {
          async updateBuffer(creatorId, data) {
            const { error } = await admin
              .from('creators')
              .update(data)
              .eq('id', creatorId);
            if (error) {
              throw error;
            }
          },
        },
        env.TOKEN_ENCRYPTION_KEY,
      );
      return jsonOk(saved);
    }

    // Allow updating channel/mode without re-entering an already-stored encrypted token.
    const { data: existing, error: lookupError } = await admin
      .from('creators')
      .select('buffer_token_enc')
      .eq('id', ctx.effectiveCreatorId)
      .maybeSingle();

    if (lookupError) {
      throw lookupError;
    }
    if (!existing?.buffer_token_enc) {
      throw new CreatorValidationError('Token Buffer wajib diisi.');
    }

    const { error: updateError } = await admin
      .from('creators')
      .update({
        buffer_channel_id: input.channelId,
        default_publish_mode: input.defaultPublishMode,
      })
      .eq('id', ctx.effectiveCreatorId);

    if (updateError) {
      throw updateError;
    }

    return jsonOk({
      connected: true,
      channelId: input.channelId,
      defaultPublishMode: input.defaultPublishMode,
    });
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

export async function PUT(req: Request): Promise<NextResponse> {
  return handleBufferUpsert(req);
}

export async function POST(req: Request): Promise<NextResponse> {
  return handleBufferUpsert(req);
}

export async function DELETE(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    if (ctx.isAdminAssist) {
      throw new ForbiddenError(
        'Pengaturan token Buffer hanya dapat diubah oleh pemilik akun.',
      );
    }

    const env = getEnv();
    const admin = createSupabaseAdminClient(env);

    const { data, error } = await admin
      .from('creators')
      .update({
        buffer_token_enc: null,
        buffer_channel_id: null,
      })
      .eq('id', ctx.effectiveCreatorId)
      .select('default_publish_mode')
      .single();

    if (error) {
      throw error;
    }

    return jsonOk({
      connected: false,
      channelId: null,
      defaultPublishMode: data?.default_publish_mode ?? 'notify_me',
    });
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

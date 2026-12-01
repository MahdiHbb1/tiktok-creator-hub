import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { hashLookupCode } from '@/lib/security/crypto';
import {
  clearAdminAssistCookie,
  enforceAuthRateLimit,
  extractClientIp,
  jsonError,
  setAuthSessionCookie,
  signSessionCookie,
} from '@/lib/auth/session';

const SignupBodySchema = z
  .object({
    email: z.string().trim().email().max(254),
    password: z.string().min(8).max(128),
    displayName: z.string().trim().min(1).max(80).optional(),
    display_name: z.string().trim().min(1).max(80).optional(),
    inviteCode: z.string().trim().min(1).max(128).optional(),
    invite_code: z.string().trim().min(1).max(128).optional(),
  })
  .transform((val, ctx) => {
    const displayName = val.displayName ?? val.display_name;
    const inviteCode = val.inviteCode ?? val.invite_code;
    if (!displayName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Nama tampilan wajib diisi.',
      });
    }
    if (!inviteCode) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Kode undangan wajib diisi.',
      });
    }
    if (!displayName || !inviteCode) {
      return z.NEVER;
    }
    return {
      email: val.email.toLowerCase(),
      password: val.password,
      displayName,
      inviteCode,
    };
  });

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const env = getEnv();
    const admin = createSupabaseAdminClient(env);
    const ip = extractClientIp(req);

    const rateLimited = await enforceAuthRateLimit(admin, `signup:ip:${ip}`, {
      maxAttempts: 10,
      windowMs: 15 * 60 * 1000,
      message:
        'Terlalu banyak percobaan pendaftaran. Silakan coba lagi beberapa menit lagi.',
    });
    if (rateLimited) {
      return rateLimited;
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return jsonError('Format permintaan tidak valid.', 400);
    }

    const parsed = SignupBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        'Data pendaftaran tidak lengkap atau tidak valid (kata sandi minimal 8 karakter).',
        400,
      );
    }

    const { email, password, displayName, inviteCode } = parsed.data;
    const codeHash = hashLookupCode(inviteCode, env.APP_SIGNING_SECRET);
    const now = new Date();

    const { data: redeemedRows, error: redeemError } = await admin.rpc(
      'redeem_invite_code',
      {
        p_code_hash: codeHash,
        p_now: now.toISOString(),
      },
    );

    if (redeemError) {
      return jsonError(
        'Terjadi kesalahan saat memvalidasi kode undangan.',
        500,
      );
    }

    const redeemed = Array.isArray(redeemedRows)
      ? redeemedRows[0]
      : redeemedRows;
    if (!redeemed) {
      return jsonError('Kode undangan tidak valid atau sudah habis.', 403);
    }

    const releaseInvite = async () => {
      try {
        await admin.rpc('release_invite_code', { p_code_hash: codeHash });
      } catch {
        // Best-effort rollback if user provisioning fails.
      }
    };

    const { data: created, error: createUserError } =
      await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { display_name: displayName },
      });

    if (createUserError || !created?.user) {
      await releaseInvite();
      return jsonError(
        'Pendaftaran tidak dapat diproses. Periksa kembali data Anda.',
        400,
      );
    }

    const userId = created.user.id;
    const { error: creatorInsertError } = await admin.from('creators').insert({
      id: userId,
      display_name: displayName,
      role: 'creator',
      allow_admin_assist: false,
    });

    if (creatorInsertError) {
      try {
        await admin.auth.admin.deleteUser(userId);
      } catch {
        // Best-effort cleanup of auth user on creator row failure.
      }
      await releaseInvite();
      return jsonError(
        'Terjadi kesalahan saat membuat profil kreator. Silakan coba lagi.',
        500,
      );
    }

    const sessionCookie = signSessionCookie(
      { creatorId: userId, role: 'creator', now },
      env.APP_SIGNING_SECRET,
    );

    const res = NextResponse.json(
      {
        user: {
          id: userId,
          displayName,
          role: 'creator',
        },
      },
      {
        status: 201,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
    setAuthSessionCookie(res, sessionCookie);
    clearAdminAssistCookie(res);
    return res;
  } catch {
    return jsonError(
      'Terjadi kesalahan pada server. Silakan coba lagi.',
      500,
    );
  }
}

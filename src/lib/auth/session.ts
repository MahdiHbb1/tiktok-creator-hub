import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { signHmac, verifyHmac } from '@/lib/security/crypto';
import {
  checkRateLimit,
  createPostgresRateLimitStore,
} from '@/lib/security/rate-limit';

export const SESSION_COOKIE_NAME = 'tch_session';
export const ADMIN_ASSIST_COOKIE_NAME = 'admin_assist_session_id';

export const SESSION_TTL_SEC = 7 * 24 * 60 * 60;
export const MAGIC_LINK_TTL_MS = 15 * 60 * 1000;
export const ADMIN_ASSIST_TTL_SEC = 30 * 60;
export const ADMIN_ASSIST_TTL_MS = ADMIN_ASSIST_TTL_SEC * 1000;

export type CreatorRole = 'creator' | 'admin';

export type AuthContext = {
  actorId: string;
  effectiveCreatorId: string;
  role: CreatorRole;
  isAdminAssist: boolean;
  assistSessionId?: string;
};

/**
 * Error thrown when authentication is missing, invalid, replayed, or expired (HTTP 401).
 */
export class UnauthorizedError extends Error {
  readonly statusCode = 401;

  constructor(message = 'Sesi login tidak valid atau telah kedaluwarsa.') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

/**
 * Error thrown when an authenticated actor lacks permission for the operation (HTTP 403).
 */
export class ForbiddenError extends Error {
  readonly statusCode = 403;

  constructor(message = 'Forbidden') {
    super(message);
    this.name = 'ForbiddenError';
  }
}

/**
 * Error thrown when an active Admin Assist session was revoked, expired, or opted out (HTTP 403).
 */
export class AssistSessionTerminatedError extends ForbiddenError {
  constructor(
    message = 'Sesi Bantuan Admin telah berakhir atau dinonaktifkan oleh kreator.',
  ) {
    super(message);
    this.name = 'AssistSessionTerminatedError';
  }
}

const MagicTokenSchema = z.object({
  kind: z.literal('magic'),
  creatorId: z.string().min(1),
  jobId: z.string().min(1),
  jti: z.string().min(1),
  iat: z.number().finite(),
  exp: z.number().finite(),
});

const SessionCookieSchema = z.object({
  kind: z.literal('session'),
  creatorId: z.string().min(1),
  role: z.enum(['creator', 'admin']),
  iat: z.number().finite(),
  exp: z.number().finite(),
});

const AssistCookieSchema = z.object({
  kind: z.literal('assist'),
  assistSessionId: z.string().min(1),
  adminId: z.string().min(1),
  targetCreatorId: z.string().min(1),
  iat: z.number().finite(),
  exp: z.number().finite(),
});

function assertValidDate(date: Date, label: string): void {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ${label} Date`);
  }
}

function encodeSignedPayload(payload: unknown, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url',
  );
  const sig = signHmac(encoded, secret);
  return `${encoded}.${sig}`;
}

function decodeSignedPayload<T>(
  token: string,
  schema: z.ZodType<T>,
  secret: string,
): T | null {
  if (!token || !secret) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return null;
  }
  const [encoded, sig] = parts;
  if (!verifyHmac(encoded, sig, secret)) {
    return null;
  }
  try {
    const json = Buffer.from(encoded, 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as unknown;
    const result = schema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/**
 * Issues a 15-minute HMAC-SHA256 single-use magic-link token for a creator job.
 */
export function issueMagicLinkToken(
  input: { creatorId: string; jobId: string; jti: string; now?: Date },
  secret: string,
): string {
  if (!input.creatorId || !input.jobId || !input.jti) {
    throw new Error('creatorId, jobId, and jti are required for magic link');
  }
  if (!secret) {
    throw new Error('Signing secret must not be empty');
  }
  const now = input.now ?? new Date();
  assertValidDate(now, 'now');

  const iat = now.getTime();
  const exp = iat + MAGIC_LINK_TTL_MS;
  return encodeSignedPayload(
    {
      kind: 'magic',
      creatorId: input.creatorId,
      jobId: input.jobId,
      jti: input.jti,
      iat,
      exp,
    },
    secret,
  );
}

export type NonceConsumeResult =
  | { ok: true }
  | { ok: false; reason: 'not_found' | 'used' | 'expired' | 'creator_mismatch' };

export interface NonceStore {
  recordIssued(jti: string, creatorId: string, expiresAt: Date): Promise<void>;
  consumeAtomic(input: {
    jti: string;
    creatorId: string;
    now: Date;
  }): Promise<NonceConsumeResult>;
}

/**
 * Creates an in-memory NonceStore for isolated unit tests.
 */
export function createInMemoryNonceStore(): NonceStore {
  const nonces = new Map<
    string,
    { jti: string; creatorId: string; expiresAt: Date; usedAt: Date | null }
  >();

  return {
    async recordIssued(jti, creatorId, expiresAt) {
      nonces.set(jti, {
        jti,
        creatorId,
        expiresAt: new Date(expiresAt.getTime()),
        usedAt: null,
      });
    },
    async consumeAtomic({ jti, creatorId, now }) {
      const rec = nonces.get(jti);
      if (!rec) {
        return { ok: false, reason: 'not_found' };
      }
      if (rec.creatorId !== creatorId) {
        return { ok: false, reason: 'creator_mismatch' };
      }
      if (rec.usedAt !== null) {
        return { ok: false, reason: 'used' };
      }
      if (now.getTime() >= rec.expiresAt.getTime()) {
        return { ok: false, reason: 'expired' };
      }
      // Single-threaded JS execution commits usedAt before yielding to concurrent waiters.
      rec.usedAt = new Date(now.getTime());
      return { ok: true };
    },
  };
}

interface NonceRow {
  jti: string;
  creator_id: string;
  expires_at: string;
  used_at: string | null;
}

export interface SupabaseNonceClient {
  from(table: 'magic_link_nonces'): {
    insert(row: {
      jti: string;
      creator_id: string;
      expires_at: string;
    }): PromiseLike<{ error: unknown }>;
    update(patch: { used_at: string }): {
      eq(
        col: string,
        val: string,
      ): {
        eq(
          col: string,
          val: string,
        ): {
          is(
            col: string,
            val: null,
          ): {
            gt(
              col: string,
              val: string,
            ): {
              select(cols: string): {
                maybeSingle(): PromiseLike<{
                  data: NonceRow | null;
                  error: unknown;
                }>;
              };
            };
          };
        };
      };
    };
    select(cols: string): {
      eq(
        col: string,
        val: string,
      ): {
        maybeSingle(): PromiseLike<{
          data: NonceRow | null;
          error: unknown;
        }>;
      };
    };
  };
}

/**
 * Postgres-backed NonceStore performing atomic single-use nonce consumption.
 */
export function createPostgresNonceStore(
  supabase: SupabaseClient | SupabaseNonceClient,
): NonceStore {
  const client = supabase as SupabaseNonceClient;

  return {
    async recordIssued(jti, creatorId, expiresAt) {
      const { error } = await client.from('magic_link_nonces').insert({
        jti,
        creator_id: creatorId,
        expires_at: expiresAt.toISOString(),
      });
      if (error) {
        throw error;
      }
    },
    async consumeAtomic({ jti, creatorId, now }) {
      const nowIso = now.toISOString();
      const { data, error } = await client
        .from('magic_link_nonces')
        .update({ used_at: nowIso })
        .eq('jti', jti)
        .eq('creator_id', creatorId)
        .is('used_at', null)
        .gt('expires_at', nowIso)
        .select('jti, creator_id, expires_at, used_at')
        .maybeSingle();

      if (error) {
        throw error;
      }
      if (data) {
        return { ok: true };
      }

      const { data: existing, error: lookupError } = await client
        .from('magic_link_nonces')
        .select('jti, creator_id, expires_at, used_at')
        .eq('jti', jti)
        .maybeSingle();

      if (lookupError) {
        throw lookupError;
      }
      if (!existing) {
        return { ok: false, reason: 'not_found' };
      }
      if (existing.creator_id !== creatorId) {
        return { ok: false, reason: 'creator_mismatch' };
      }
      if (existing.used_at !== null) {
        return { ok: false, reason: 'used' };
      }
      return { ok: false, reason: 'expired' };
    },
  };
}

/**
 * Verifies signature, expiry, and atomic single-use nonce for a magic-link token.
 */
export async function redeemMagicLinkToken(
  token: string,
  store: NonceStore,
  secret: string,
  now: Date = new Date(),
): Promise<{ creatorId: string; jobId: string }> {
  assertValidDate(now, 'now');
  const payload = decodeSignedPayload(token, MagicTokenSchema, secret);
  if (!payload) {
    throw new UnauthorizedError('Invalid magic link token or signature');
  }

  if (now.getTime() >= payload.exp) {
    throw new UnauthorizedError('Magic link token has expired');
  }

  const consumed = await store.consumeAtomic({
    jti: payload.jti,
    creatorId: payload.creatorId,
    now,
  });

  if (!consumed.ok) {
    if (consumed.reason === 'used') {
      throw new UnauthorizedError(
        'Magic link token has already been used (replay rejected)',
      );
    }
    if (consumed.reason === 'expired') {
      throw new UnauthorizedError('Magic link token has expired');
    }
    throw new UnauthorizedError('Magic link token is invalid');
  }

  return { creatorId: payload.creatorId, jobId: payload.jobId };
}

export interface AdminAssistCreatorRecord {
  id: string;
  allow_admin_assist: boolean;
  role?: CreatorRole;
}

export interface ActiveAssistSessionRecord {
  id: string;
  admin_id: string;
  target_creator_id: string;
  expires_at: Date;
  revoked_at: Date | null;
}

export interface AuditLogRecord {
  actor_id: string;
  target_creator_id: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface AdminAssistStore {
  getCreatorById(creatorId: string): Promise<AdminAssistCreatorRecord | null>;
  createAssistSession(input: {
    adminId: string;
    targetCreatorId: string;
    expiresAt: Date;
  }): Promise<{ assistSessionId: string }>;
  getActiveAssistSession(
    assistSessionId: string,
    adminId: string,
    now: Date,
  ): Promise<ActiveAssistSessionRecord | null>;
  revokeAssistSession(
    assistSessionId: string,
    adminId: string,
    now: Date,
  ): Promise<void>;
  writeAuditLog(entry: Omit<AuditLogRecord, 'created_at'>): Promise<void>;
}

/**
 * In-memory AdminAssistStore for unit tests.
 */
export function createInMemoryAdminAssistStore(
  initialCreators: AdminAssistCreatorRecord[] = [],
): AdminAssistStore & {
  auditLogs: AuditLogRecord[];
  setAllowAdminAssist(creatorId: string, allow: boolean): void;
} {
  const creators = new Map<string, AdminAssistCreatorRecord>(
    initialCreators.map((c) => [c.id, { ...c }]),
  );
  const sessions = new Map<string, ActiveAssistSessionRecord>();
  const auditLogs: AuditLogRecord[] = [];
  let seq = 0;

  return {
    auditLogs,
    setAllowAdminAssist(creatorId: string, allow: boolean) {
      const existing = creators.get(creatorId);
      if (existing) {
        existing.allow_admin_assist = allow;
      }
    },
    async getCreatorById(creatorId) {
      const rec = creators.get(creatorId);
      return rec ? { ...rec } : null;
    },
    async createAssistSession({ adminId, targetCreatorId, expiresAt }) {
      seq += 1;
      const id = `assist-${seq}`;
      sessions.set(id, {
        id,
        admin_id: adminId,
        target_creator_id: targetCreatorId,
        expires_at: new Date(expiresAt.getTime()),
        revoked_at: null,
      });
      return { assistSessionId: id };
    },
    async getActiveAssistSession(assistSessionId, adminId, now) {
      const rec = sessions.get(assistSessionId);
      if (
        !rec ||
        rec.admin_id !== adminId ||
        rec.revoked_at !== null ||
        now.getTime() >= rec.expires_at.getTime()
      ) {
        return null;
      }
      return {
        ...rec,
        expires_at: new Date(rec.expires_at.getTime()),
      };
    },
    async revokeAssistSession(assistSessionId, adminId, now) {
      const rec = sessions.get(assistSessionId);
      if (rec && rec.admin_id === adminId && rec.revoked_at === null) {
        rec.revoked_at = new Date(now.getTime());
      }
    },
    async writeAuditLog(entry) {
      auditLogs.push({
        ...entry,
        created_at: new Date().toISOString(),
      });
    },
  };
}

interface CreatorDbRow {
  id: string;
  role: CreatorRole;
  allow_admin_assist: boolean;
}

interface AssistSessionDbRow {
  id: string;
  admin_id: string;
  target_creator_id: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface SupabaseAssistClient {
  from(table: 'creators'): {
    select(cols: string): {
      eq(
        col: string,
        val: string,
      ): {
        maybeSingle(): PromiseLike<{ data: CreatorDbRow | null; error: unknown }>;
      };
    };
  };
  from(table: 'admin_assist_sessions'): {
    insert(row: {
      admin_id: string;
      target_creator_id: string;
      expires_at: string;
    }): {
      select(cols: string): {
        single(): PromiseLike<{
          data: { id: string } | null;
          error: unknown;
        }>;
      };
    };
    select(cols: string): {
      eq(
        col: string,
        val: string,
      ): {
        eq(
          col: string,
          val: string,
        ): {
          is(
            col: string,
            val: null,
          ): {
            gt(
              col: string,
              val: string,
            ): {
              maybeSingle(): PromiseLike<{
                data: AssistSessionDbRow | null;
                error: unknown;
              }>;
            };
          };
        };
      };
    };
    update(patch: { revoked_at: string }): {
      eq(
        col: string,
        val: string,
      ): {
        eq(
          col: string,
          val: string,
        ): {
          is(
            col: string,
            val: null,
          ): PromiseLike<{ error: unknown }>;
        };
      };
    };
  };
  from(table: 'audit_logs'): {
    insert(row: {
      actor_id: string;
      target_creator_id: string;
      action: string;
      resource_type: string;
      resource_id: string | null;
      metadata: Record<string, unknown>;
    }): PromiseLike<{ error: unknown }>;
  };
}

/**
 * Postgres-backed AdminAssistStore targeting `creators`, `admin_assist_sessions`, and `audit_logs`.
 */
export function createPostgresAdminAssistStore(
  supabase: SupabaseClient | SupabaseAssistClient,
): AdminAssistStore {
  const client = supabase as SupabaseAssistClient;

  return {
    async getCreatorById(creatorId) {
      const { data, error } = await client
        .from('creators')
        .select('id, role, allow_admin_assist')
        .eq('id', creatorId)
        .maybeSingle();
      if (error) {
        throw error;
      }
      return data
        ? {
            id: data.id,
            role: data.role,
            allow_admin_assist: data.allow_admin_assist,
          }
        : null;
    },
    async createAssistSession({ adminId, targetCreatorId, expiresAt }) {
      const { data, error } = await client
        .from('admin_assist_sessions')
        .insert({
          admin_id: adminId,
          target_creator_id: targetCreatorId,
          expires_at: expiresAt.toISOString(),
        })
        .select('id')
        .single();
      if (error || !data) {
        throw error ?? new Error('Failed to create admin assist session');
      }
      return { assistSessionId: data.id };
    },
    async getActiveAssistSession(assistSessionId, adminId, now) {
      const { data, error } = await client
        .from('admin_assist_sessions')
        .select('id, admin_id, target_creator_id, expires_at, revoked_at')
        .eq('id', assistSessionId)
        .eq('admin_id', adminId)
        .is('revoked_at', null)
        .gt('expires_at', now.toISOString())
        .maybeSingle();

      if (error) {
        throw error;
      }
      if (!data) {
        return null;
      }
      return {
        id: data.id,
        admin_id: data.admin_id,
        target_creator_id: data.target_creator_id,
        expires_at: new Date(data.expires_at),
        revoked_at: data.revoked_at ? new Date(data.revoked_at) : null,
      };
    },
    async revokeAssistSession(assistSessionId, adminId, now) {
      const { error } = await client
        .from('admin_assist_sessions')
        .update({ revoked_at: now.toISOString() })
        .eq('id', assistSessionId)
        .eq('admin_id', adminId)
        .is('revoked_at', null);

      if (error) {
        throw error;
      }
    },
    async writeAuditLog(entry) {
      const { error } = await client.from('audit_logs').insert({
        actor_id: entry.actor_id,
        target_creator_id: entry.target_creator_id,
        action: entry.action,
        resource_type: entry.resource_type,
        resource_id: entry.resource_id,
        metadata: entry.metadata,
      });
      if (error) {
        throw error;
      }
    },
  };
}

/**
 * Starts a 30-minute opt-in Admin Assist session and writes an audit log record.
 */
export async function startAdminAssistSession(
  input: {
    actorId: string;
    actorRole: CreatorRole;
    targetCreatorId: string;
  },
  store: AdminAssistStore,
  now: Date = new Date(),
): Promise<{ assistSessionId: string; expiresAt: Date }> {
  assertValidDate(now, 'now');
  if (input.actorRole !== 'admin') {
    throw new ForbiddenError(
      'Forbidden: only admin accounts can start an admin assist session',
    );
  }
  if (!input.actorId || !input.targetCreatorId) {
    throw new ForbiddenError('Forbidden: invalid actor or target creator');
  }
  if (input.actorId === input.targetCreatorId) {
    throw new ForbiddenError(
      'Forbidden: cannot start admin assist session for own account',
    );
  }

  const target = await store.getCreatorById(input.targetCreatorId);
  if (!target || !target.allow_admin_assist) {
    throw new ForbiddenError(
      'Admin assist is not enabled for target creator',
    );
  }

  const expiresAt = new Date(now.getTime() + ADMIN_ASSIST_TTL_MS);
  const { assistSessionId } = await store.createAssistSession({
    adminId: input.actorId,
    targetCreatorId: input.targetCreatorId,
    expiresAt,
  });

  await store.writeAuditLog({
    actor_id: input.actorId,
    target_creator_id: input.targetCreatorId,
    action: 'admin_assist.start',
    resource_type: 'admin_assist_session',
    resource_id: assistSessionId,
    metadata: { expires_at: expiresAt.toISOString() },
  });

  return { assistSessionId, expiresAt };
}

/**
 * Guards publishing endpoints so an admin in Admin Assist mode can never publish on a creator's behalf.
 */
export function assertCanPublish(ctx: AuthContext): void {
  if (ctx.isAdminAssist) {
    throw new ForbiddenError(
      'Forbidden: publish is locked while Admin Assist mode is active',
    );
  }
}

/**
 * Signs a 7-day creator session cookie value.
 */
export function signSessionCookie(
  input: { creatorId: string; role: CreatorRole; now?: Date },
  secret: string,
): string {
  if (!input.creatorId) {
    throw new Error('creatorId is required');
  }
  const now = input.now ?? new Date();
  assertValidDate(now, 'now');
  const iat = now.getTime();
  const exp = iat + SESSION_TTL_SEC * 1000;
  return encodeSignedPayload(
    {
      kind: 'session',
      creatorId: input.creatorId,
      role: input.role,
      iat,
      exp,
    },
    secret,
  );
}

/**
 * Signs a 30-minute Admin Assist session cookie value.
 */
export function signAssistCookie(
  input: {
    assistSessionId: string;
    adminId: string;
    targetCreatorId: string;
    now?: Date;
  },
  secret: string,
): string {
  if (!input.assistSessionId || !input.adminId || !input.targetCreatorId) {
    throw new Error('assistSessionId, adminId, and targetCreatorId are required');
  }
  const now = input.now ?? new Date();
  assertValidDate(now, 'now');
  const iat = now.getTime();
  const exp = iat + ADMIN_ASSIST_TTL_MS;
  return encodeSignedPayload(
    {
      kind: 'assist',
      assistSessionId: input.assistSessionId,
      adminId: input.adminId,
      targetCreatorId: input.targetCreatorId,
      iat,
      exp,
    },
    secret,
  );
}

export function parseCookieHeader(
  cookieHeader: string | null,
): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }
  const parsed: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }
    const name = part.slice(0, eqIdx).trim();
    const rawValue = part.slice(eqIdx + 1).trim();
    if (!name) {
      continue;
    }
    try {
      parsed[name] = decodeURIComponent(rawValue);
    } catch {
      parsed[name] = rawValue;
    }
  }
  return parsed;
}

/**
 * Verifies and parses the signed creator session cookie from an HTTP Cookie header.
 */
export function getSessionFromCookieHeader(
  cookieHeader: string | null,
  secret: string,
  now: Date = new Date(),
): { creatorId: string; role: CreatorRole; issuedAt: Date; expiresAt: Date } | null {
  assertValidDate(now, 'now');
  const jar = parseCookieHeader(cookieHeader);
  const raw = jar[SESSION_COOKIE_NAME];
  if (!raw) {
    return null;
  }
  const payload = decodeSignedPayload(raw, SessionCookieSchema, secret);
  if (!payload || now.getTime() >= payload.exp) {
    return null;
  }
  return {
    creatorId: payload.creatorId,
    role: payload.role,
    issuedAt: new Date(payload.iat),
    expiresAt: new Date(payload.exp),
  };
}

/**
 * Verifies and parses the signed Admin Assist cookie from an HTTP Cookie header.
 */
export function getAssistCookieFromHeader(
  cookieHeader: string | null,
  secret: string,
  now: Date = new Date(),
): {
  assistSessionId: string;
  adminId: string;
  targetCreatorId: string;
  expiresAt: Date;
} | null {
  assertValidDate(now, 'now');
  const jar = parseCookieHeader(cookieHeader);
  const raw = jar[ADMIN_ASSIST_COOKIE_NAME];
  if (!raw) {
    return null;
  }
  const payload = decodeSignedPayload(raw, AssistCookieSchema, secret);
  if (!payload || now.getTime() >= payload.exp) {
    return null;
  }
  return {
    assistSessionId: payload.assistSessionId,
    adminId: payload.adminId,
    targetCreatorId: payload.targetCreatorId,
    expiresAt: new Date(payload.exp),
  };
}

async function readCookieHeaderWithNextFallback(
  req: Request,
): Promise<string | null> {
  const fromHeader = req.headers.get('cookie');
  if (fromHeader) {
    return fromHeader;
  }
  try {
    const cookieStore = await cookies();
    const all = cookieStore.getAll();
    if (all.length > 0) {
      return all.map((c) => `${c.name}=${c.value}`).join('; ');
    }
  } catch {
    // Outside Next.js App Router request context (e.g., direct unit tests).
  }
  return null;
}

export interface ResolveAuthDeps {
  secret: string;
  now?: Date;
  getCreatorById(
    creatorId: string,
  ): Promise<{ id: string; role: CreatorRole; allow_admin_assist: boolean } | null>;
  getActiveAssistSession(
    assistSessionId: string,
    adminId: string,
    now: Date,
  ): Promise<ActiveAssistSessionRecord | null>;
}

/**
 * Resolves verified actor identity (ignoring any client-supplied creator_id) without validating assist cookie.
 */
export async function resolveActorFromRequest(
  req: Request,
  deps: Pick<ResolveAuthDeps, 'secret' | 'now' | 'getCreatorById'>,
): Promise<{
  actorId: string;
  role: CreatorRole;
  cookieHeader: string | null;
}> {
  const now = deps.now ?? new Date();
  assertValidDate(now, 'now');

  const cookieHeader = await readCookieHeaderWithNextFallback(req);
  const session = getSessionFromCookieHeader(cookieHeader, deps.secret, now);
  if (!session) {
    throw new UnauthorizedError('Sesi login tidak ditemukan atau telah kedaluwarsa.');
  }

  const actor = await deps.getCreatorById(session.creatorId);
  if (!actor) {
    throw new UnauthorizedError('Akun kreator tidak ditemukan.');
  }

  return { actorId: actor.id, role: actor.role, cookieHeader };
}

/**
 * Testable core for `resolveAuthContext`, strictly resolving effectiveCreatorId from verified cookies + DB state.
 */
export async function resolveAuthContextWithDeps(
  req: Request,
  deps: ResolveAuthDeps,
): Promise<AuthContext> {
  const now = deps.now ?? new Date();
  const { actorId, role, cookieHeader } = await resolveActorFromRequest(req, deps);
  const jar = parseCookieHeader(cookieHeader);

  if (!jar[ADMIN_ASSIST_COOKIE_NAME]) {
    return {
      actorId,
      effectiveCreatorId: actorId,
      role,
      isAdminAssist: false,
    };
  }

  const assistCookie = getAssistCookieFromHeader(cookieHeader, deps.secret, now);
  if (
    !assistCookie ||
    role !== 'admin' ||
    assistCookie.adminId !== actorId
  ) {
    throw new AssistSessionTerminatedError();
  }

  const activeSession = await deps.getActiveAssistSession(
    assistCookie.assistSessionId,
    actorId,
    now,
  );
  if (
    !activeSession ||
    activeSession.target_creator_id !== assistCookie.targetCreatorId
  ) {
    throw new AssistSessionTerminatedError();
  }

  const target = await deps.getCreatorById(activeSession.target_creator_id);
  if (!target || !target.allow_admin_assist) {
    throw new AssistSessionTerminatedError();
  }

  return {
    actorId,
    effectiveCreatorId: target.id,
    role: 'admin',
    isAdminAssist: true,
    assistSessionId: activeSession.id,
  };
}

/**
 * Resolves the authenticated creator or active opt-in Admin Assist context from server cookies + Postgres.
 * Never trusts client-supplied `creator_id` headers, query params, or request bodies.
 */
export async function resolveAuthContext(req: Request): Promise<AuthContext> {
  const env = getEnv();
  const admin = createSupabaseAdminClient(env);
  const assistStore = createPostgresAdminAssistStore(admin);

  return resolveAuthContextWithDeps(req, {
    secret: env.APP_SIGNING_SECRET,
    async getCreatorById(creatorId) {
      const creator = await assistStore.getCreatorById(creatorId);
      if (!creator) {
        return null;
      }
      return {
        id: creator.id,
        role: creator.role === 'admin' ? 'admin' : 'creator',
        allow_admin_assist: creator.allow_admin_assist,
      };
    },
    getActiveAssistSession: (sid, adminId, now) =>
      assistStore.getActiveAssistSession(sid, adminId, now),
  });
}

const SECURE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax' as const,
  path: '/',
};

export function setAuthSessionCookie(
  res: NextResponse,
  token: string,
): void {
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    ...SECURE_COOKIE_BASE,
    maxAge: SESSION_TTL_SEC,
  });
}

export function clearAuthSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE_NAME, '', {
    ...SECURE_COOKIE_BASE,
    maxAge: 0,
  });
}

export function setAdminAssistCookie(
  res: NextResponse,
  token: string,
): void {
  res.cookies.set(ADMIN_ASSIST_COOKIE_NAME, token, {
    ...SECURE_COOKIE_BASE,
    maxAge: ADMIN_ASSIST_TTL_SEC,
  });
}

export function clearAdminAssistCookie(res: NextResponse): void {
  res.cookies.set(ADMIN_ASSIST_COOKIE_NAME, '', {
    ...SECURE_COOKIE_BASE,
    maxAge: 0,
  });
}

export function extractClientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) {
      return first.slice(0, 64);
    }
  }
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) {
    return realIp.slice(0, 64);
  }
  return 'unknown';
}

export function jsonError(
  message: string,
  status: number,
  headers?: Record<string, string>,
): NextResponse {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: {
        'Cache-Control': 'no-store',
        ...headers,
      },
    },
  );
}

/**
 * Enforces Postgres-backed rate limiting and returns a 429 NextResponse when exceeded, or null when allowed.
 */
export async function enforceAuthRateLimit(
  supabase: SupabaseClient,
  key: string,
  opts?: { maxAttempts?: number; windowMs?: number; message?: string },
): Promise<NextResponse | null> {
  const store = createPostgresRateLimitStore(supabase);
  const decision = await checkRateLimit(store, key, {
    maxAttempts: opts?.maxAttempts ?? 10,
    windowMs: opts?.windowMs ?? 15 * 60 * 1000,
  });
  if (!decision.allowed) {
    return jsonError(
      opts?.message ??
        'Terlalu banyak percobaan. Silakan coba lagi beberapa menit lagi.',
      429,
      {
        'Retry-After': String(decision.retryAfterSec ?? 900),
      },
    );
  }
  return null;
}

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ADMIN_ASSIST_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  signAssistCookie,
  signSessionCookie,
} from '@/lib/auth/session';
import { decryptSecret, encryptSecret, hashLookupCode } from '@/lib/security/crypto';

const TEST_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://demo.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  GEMINI_API_KEY: 'gem-key',
  APP_SIGNING_SECRET: 's'.repeat(32),
  TOKEN_ENCRYPTION_KEY: 'b'.repeat(64),
  RENDER_CALLBACK_SECRET: 'r'.repeat(32),
  TELEGRAM_BOT_TOKEN: 'bot-token',
  TELEGRAM_WEBHOOK_SECRET: 'wh-secret',
  CRON_SECRET: 'cron-secret',
  NEXT_PUBLIC_APP_URL: 'https://app.example.test',
  ENABLE_PAID_PROVIDERS: false,
};

const CREATOR_1 = '11111111-1111-4111-8111-111111111111';
const CREATOR_2 = '22222222-2222-4222-8222-222222222222';
const ADMIN_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ASSIST_SID = '99999999-0000-4000-8000-000000000001';

const VALID_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01,
]);

interface CreatorRow {
  id: string;
  display_name: string;
  role: 'creator' | 'admin';
  allow_admin_assist: boolean;
  onboarding_completed: boolean;
  default_mode: 'product_promo' | 'vlog_affiliate' | 'faceless_ai';
  default_audio_mode: 'silent_or_native' | 'edge_tts' | 'creator_voice_note';
  telegram_user_id: number | null;
  buffer_channel_id: string | null;
  buffer_token_enc: string | null;
  default_publish_mode: 'notify_me' | 'auto_publish';
  daily_brief_time: string;
  timezone: string;
  dna_markdown: string;
  voice_id: string;
  created_at: string;
  updated_at: string;
}

interface AssetRow {
  id: string;
  creator_id: string;
  asset_type: 'product_photo' | 'character_ref' | 'brand_logo' | 'style_ref';
  label: string;
  storage_path: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

interface TrendRow {
  id: string;
  creator_id: string | null;
  note_text: string;
  active: boolean;
  created_at: string;
  expires_at: string;
}

interface FakeState {
  creators: Map<string, CreatorRow>;
  assistSessions: Map<
    string,
    {
      id: string;
      admin_id: string;
      target_creator_id: string;
      expires_at: string;
      revoked_at: string | null;
    }
  >;
  pairingCodes: Array<{
    code_hash: string;
    creator_id: string;
    expires_at: string;
    used_at: string | null;
  }>;
  assets: Map<string, AssetRow>;
  storageObjects: Map<string, { bucket: string; bytes: Uint8Array; contentType: string }>;
  trends: Map<string, TrendRow>;
  auditLogs: Array<Record<string, unknown>>;
  signedUrlCalls: Array<{ bucket: string; path: string; expiresIn: number }>;
  visionCalls: number;
}

let state: FakeState;

function resetState() {
  const nowIso = new Date().toISOString();
  state = {
    creators: new Map([
      [
        CREATOR_1,
        {
          id: CREATOR_1,
          display_name: 'Ibu Sari',
          role: 'creator',
          allow_admin_assist: true,
          onboarding_completed: false,
          default_mode: 'product_promo',
          default_audio_mode: 'edge_tts',
          telegram_user_id: null,
          buffer_channel_id: null,
          buffer_token_enc: null,
          default_publish_mode: 'notify_me',
          daily_brief_time: '07:00:00',
          timezone: 'Asia/Jakarta',
          dna_markdown: '## Profil\nHangat',
          voice_id: 'id-ID-GadisNeural',
          created_at: nowIso,
          updated_at: nowIso,
        },
      ],
      [
        CREATOR_2,
        {
          id: CREATOR_2,
          display_name: 'Kreator Dua',
          role: 'creator',
          allow_admin_assist: false,
          onboarding_completed: true,
          default_mode: 'vlog_affiliate',
          default_audio_mode: 'silent_or_native',
          telegram_user_id: 777002,
          buffer_channel_id: 'ch_2',
          buffer_token_enc: encryptSecret('secret_c2', TEST_ENV.TOKEN_ENCRYPTION_KEY),
          default_publish_mode: 'auto_publish',
          daily_brief_time: '08:00:00',
          timezone: 'Asia/Jakarta',
          dna_markdown: 'Santai',
          voice_id: 'id-ID-ArdiNeural',
          created_at: nowIso,
          updated_at: nowIso,
        },
      ],
      [
        ADMIN_1,
        {
          id: ADMIN_1,
          display_name: 'Admin',
          role: 'admin',
          allow_admin_assist: false,
          onboarding_completed: true,
          default_mode: 'product_promo',
          default_audio_mode: 'edge_tts',
          telegram_user_id: null,
          buffer_channel_id: null,
          buffer_token_enc: null,
          default_publish_mode: 'notify_me',
          daily_brief_time: '07:00:00',
          timezone: 'Asia/Jakarta',
          dna_markdown: '',
          voice_id: 'id-ID-GadisNeural',
          created_at: nowIso,
          updated_at: nowIso,
        },
      ],
    ]),
    assistSessions: new Map([
      [
        ASSIST_SID,
        {
          id: ASSIST_SID,
          admin_id: ADMIN_1,
          target_creator_id: CREATOR_1,
          expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
          revoked_at: null,
        },
      ],
    ]),
    pairingCodes: [],
    assets: new Map(),
    storageObjects: new Map(),
    trends: new Map(),
    auditLogs: [],
    signedUrlCalls: [],
    visionCalls: 0,
  };
}

function createFakeAdminClient() {
  return {
    storage: {
      from(bucket: string) {
        return {
          async upload(
            path: string,
            bytes: Uint8Array,
            opts?: { contentType?: string },
          ) {
            state.storageObjects.set(`${bucket}:${path}`, {
              bucket,
              bytes,
              contentType: opts?.contentType ?? 'application/octet-stream',
            });
            return { data: { path }, error: null };
          },
          async createSignedUrl(path: string, expiresIn: number) {
            state.signedUrlCalls.push({ bucket, path, expiresIn });
            return {
              data: {
                signedUrl: `https://storage.example.test/${bucket}/${path}?exp=${expiresIn}`,
              },
              error: null,
            };
          },
          async remove(paths: string[]) {
            for (const p of paths) {
              state.storageObjects.delete(`${bucket}:${p}`);
            }
            return { data: [], error: null };
          },
        };
      },
    },
    from(table: string) {
      if (table === 'creators') {
        return {
          select() {
            return {
              eq(_col: string, val: string) {
                return {
                  async maybeSingle() {
                    const row = state.creators.get(val);
                    return { data: row ? { ...row } : null, error: null };
                  },
                };
              },
            };
          },
          update(patch: Partial<CreatorRow>) {
            return {
              eq(_col: string, val: string) {
                const existing = state.creators.get(val);
                const updated = existing
                  ? {
                      ...existing,
                      ...patch,
                      updated_at: new Date().toISOString(),
                    }
                  : null;
                if (updated) {
                  state.creators.set(val, updated);
                }
                return {
                  select() {
                    return {
                      async single() {
                        return { data: updated ? { ...updated } : null, error: null };
                      },
                    };
                  },
                  then(resolve: (res: { error: null }) => void) {
                    resolve({ error: null });
                  },
                };
              },
            };
          },
        };
      }

      if (table === 'admin_assist_sessions') {
        return {
          select() {
            let sid = '';
            let adminId = '';
            const chain = {
              eq(col: string, val: string) {
                if (col === 'id') sid = val;
                if (col === 'admin_id') adminId = val;
                return chain;
              },
              is() {
                return chain;
              },
              gt() {
                return chain;
              },
              async maybeSingle() {
                const row = state.assistSessions.get(sid);
                if (
                  row &&
                  row.admin_id === adminId &&
                  row.revoked_at === null &&
                  new Date(row.expires_at).getTime() > Date.now()
                ) {
                  return { data: row, error: null };
                }
                return { data: null, error: null };
              },
            };
            return chain;
          },
        };
      }

      if (table === 'audit_logs') {
        return {
          async insert(row: Record<string, unknown>) {
            state.auditLogs.push(row);
            return { error: null };
          },
        };
      }

      if (table === 'telegram_pairing_codes') {
        return {
          async insert(row: {
            code_hash: string;
            creator_id: string;
            expires_at: string;
          }) {
            state.pairingCodes.push({ ...row, used_at: null });
            return { error: null };
          },
        };
      }

      if (table === 'creator_assets') {
        return {
          select() {
            const filters: Record<string, string> = {};
            const chain = {
              eq(col: string, val: string) {
                filters[col] = val;
                return chain;
              },
              order() {
                const rows = Array.from(state.assets.values()).filter(
                  (r) => !filters.creator_id || r.creator_id === filters.creator_id,
                );
                return Promise.resolve({ data: rows, error: null });
              },
              async maybeSingle() {
                const match = Array.from(state.assets.values()).find(
                  (r) =>
                    (!filters.id || r.id === filters.id) &&
                    (!filters.creator_id || r.creator_id === filters.creator_id),
                );
                return { data: match ?? null, error: null };
              },
            };
            return chain;
          },
          insert(row: AssetRow) {
            state.assets.set(row.id, { ...row });
            return {
              select() {
                return {
                  async single() {
                    return { data: { ...row }, error: null };
                  },
                };
              },
            };
          },
          delete() {
            const filters: Record<string, string> = {};
            const chain = {
              eq(col: string, val: string) {
                filters[col] = val;
                return chain;
              },
              then(resolve: (res: { error: null }) => void) {
                const target = state.assets.get(filters.id);
                if (
                  target &&
                  (!filters.creator_id || target.creator_id === filters.creator_id)
                ) {
                  state.assets.delete(filters.id);
                }
                resolve({ error: null });
              },
            };
            return chain;
          },
        };
      }

      if (table === 'trend_notes') {
        return {
          select() {
            const filters: Record<string, unknown> = {};
            let gtIso = '';
            let orExpr = '';
            const chain = {
              eq(col: string, val: unknown) {
                filters[col] = val;
                return chain;
              },
              gt(_col: string, val: string) {
                gtIso = val;
                return chain;
              },
              or(expr: string) {
                orExpr = expr;
                return chain;
              },
              order() {
                const rows = Array.from(state.trends.values()).filter((r) => {
                  if (filters.active !== undefined && r.active !== filters.active) {
                    return false;
                  }
                  if (gtIso && new Date(r.expires_at).getTime() <= new Date(gtIso).getTime()) {
                    return false;
                  }
                  if (orExpr) {
                    const matchCreator = orExpr.match(/creator_id\.eq\.([^,]+)/)?.[1];
                    if (r.creator_id !== null && r.creator_id !== matchCreator) {
                      return false;
                    }
                  }
                  return true;
                });
                return Promise.resolve({ data: rows, error: null });
              },
              async maybeSingle() {
                const id = String(filters.id ?? '');
                return { data: state.trends.get(id) ?? null, error: null };
              },
            };
            return chain;
          },
          insert(row: {
            creator_id: string | null;
            note_text: string;
            active: boolean;
            expires_at: string;
          }) {
            const id = `77777777-0000-4000-8000-${String(state.trends.size + 1).padStart(12, '0')}`;
            const created: TrendRow = {
              id,
              creator_id: row.creator_id,
              note_text: row.note_text,
              active: row.active,
              created_at: new Date().toISOString(),
              expires_at: row.expires_at,
            };
            state.trends.set(id, created);
            return {
              select() {
                return {
                  async single() {
                    return { data: created, error: null };
                  },
                };
              },
            };
          },
          delete() {
            const filters: Record<string, string> = {};
            const chain = {
              eq(col: string, val: string) {
                filters[col] = val;
                return chain;
              },
              then(resolve: (res: { error: null }) => void) {
                state.trends.delete(filters.id);
                resolve({ error: null });
              },
            };
            return chain;
          },
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

vi.mock('@/lib/env', () => ({
  getEnv: () => TEST_ENV,
}));

vi.mock('@/lib/db/supabase-server', () => ({
  createSupabaseAdminClient: () => createFakeAdminClient(),
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = {
      generateContent: async (args: { contents: unknown }) => {
        state.visionCalls += 1;
        const asText = JSON.stringify(args.contents);
        if (asText.includes('inlineData')) {
          return { text: 'Karakter maskot pastel hangat dengan hoodie krem.' };
        }
        return { text: '## Profil Kreator\nGaya hangat dan ramah.\n\n## Contoh Gaya Disetujui\n- Demo' };
      },
    };
  },
}));

import { GET as profileGet, PATCH as profilePatch } from '@/app/api/creator/profile/route';
import {
  GET as bufferGet,
  PUT as bufferPut,
  POST as bufferPost,
  DELETE as bufferDelete,
} from '@/app/api/creator/buffer/route';
import { POST as pairPost } from '@/app/api/creator/telegram-pair/route';
import {
  GET as assetsGet,
  POST as assetsPost,
  DELETE as assetsDelete,
} from '@/app/api/creator/assets/route';
import {
  GET as trendsGet,
  POST as trendsPost,
  DELETE as trendsDelete,
} from '@/app/api/trends/route';

function cookieForCreator(creatorId: string, role: 'creator' | 'admin' = 'creator'): string {
  const token = signSessionCookie({ creatorId, role }, TEST_ENV.APP_SIGNING_SECRET);
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function cookieForAdminAssist(): string {
  const session = signSessionCookie(
    { creatorId: ADMIN_1, role: 'admin' },
    TEST_ENV.APP_SIGNING_SECRET,
  );
  const assist = signAssistCookie(
    {
      assistSessionId: ASSIST_SID,
      adminId: ADMIN_1,
      targetCreatorId: CREATOR_1,
    },
    TEST_ENV.APP_SIGNING_SECRET,
  );
  return `${SESSION_COOKIE_NAME}=${session}; ${ADMIN_ASSIST_COOKIE_NAME}=${assist}`;
}

describe('creator & trends API routes', () => {
  beforeEach(() => {
    resetState();
  });

  it('rejects unauthenticated requests with 401 across all creator and trends endpoints', async () => {
    expect((await profileGet(new Request('https://app.example.test/api/creator/profile'))).status).toBe(401);
    expect(
      (
        await profilePatch(
          new Request('https://app.example.test/api/creator/profile', {
            method: 'PATCH',
            body: '{}',
          }),
        )
      ).status,
    ).toBe(401);
    expect((await bufferGet(new Request('https://app.example.test/api/creator/buffer'))).status).toBe(401);
    expect(
      (
        await bufferPut(
          new Request('https://app.example.test/api/creator/buffer', {
            method: 'PUT',
            body: '{}',
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await pairPost(
          new Request('https://app.example.test/api/creator/telegram-pair', {
            method: 'POST',
          }),
        )
      ).status,
    ).toBe(401);
    expect((await assetsGet(new Request('https://app.example.test/api/creator/assets'))).status).toBe(401);
    expect((await trendsGet(new Request('https://app.example.test/api/trends'))).status).toBe(401);
  });

  it('scopes profile reads/writes to effectiveCreatorId, never leaks buffer_token_enc, distills onboarding DNA, and appends style samples', async () => {
    const c1Cookie = cookieForCreator(CREATOR_1);

    // Spoofed creator_id in body & query must be ignored
    const patchRes = await profilePatch(
      new Request(`https://app.example.test/api/creator/profile?creator_id=${CREATOR_2}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          creator_id: CREATOR_2,
          role: 'admin',
          display_name: 'Ibu Sari Baru',
          onboarding_completed: true,
          onboarding: {
            niche: 'Kuliner Rumahan',
            targetAudience: 'Ibu muda',
            sampleCaptions: ['Masak cepat 10 menit!'],
          },
        }),
      }),
    );
    expect(patchRes.status).toBe(200);
    const patchBody = await patchRes.json();
    expect(patchBody.profile.id).toBe(CREATOR_1);
    expect(patchBody.profile.role).toBe('creator');
    expect(patchBody.profile.display_name).toBe('Ibu Sari Baru');
    expect(patchBody.profile.onboarding_completed).toBe(true);
    expect(patchBody.profile.dna_markdown).toContain('Profil Kreator');
    expect(state.creators.get(CREATOR_2)?.display_name).toBe('Kreator Dua');

    // "Simpan ke Contoh Gaya" sample append
    const sampleRes = await profilePatch(
      new Request('https://app.example.test/api/creator/profile', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          appendSample: {
            title: 'Video Rendang Laris',
            hook: 'Rahasia bumbu meresap dalam 15 menit!',
            caption: 'Cek keranjang kuning sekarang!',
          },
        }),
      }),
    );
    expect(sampleRes.status).toBe(200);
    const sampleBody = await sampleRes.json();
    expect(sampleBody.profile.dna_markdown).toContain(
      'Rahasia bumbu meresap dalam 15 menit!',
    );

    const getRes = await profileGet(
      new Request('https://app.example.test/api/creator/profile', {
        headers: { cookie: cookieForCreator(CREATOR_2) },
      }),
    );
    expect(getRes.status).toBe(200);
    const getBody = await getRes.json();
    expect(getBody.profile.buffer_connected).toBe(true);
    expect(JSON.stringify(getBody)).not.toContain('secret_c2');
    expect(getBody.profile.buffer_token_enc).toBeUndefined();
  });

  it('allows Admin Assist profile/DNA edits with audit_logs while blocking allow_admin_assist and default_publish_mode changes', async () => {
    const assistCookie = cookieForAdminAssist();

    const toggleAttempt = await profilePatch(
      new Request('https://app.example.test/api/creator/profile', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: assistCookie },
        body: JSON.stringify({ allow_admin_assist: false }),
      }),
    );
    expect(toggleAttempt.status).toBe(403);

    const publishModeSnakeAttempt = await profilePatch(
      new Request('https://app.example.test/api/creator/profile', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: assistCookie },
        body: JSON.stringify({
          default_publish_mode: 'auto_publish',
          display_name: 'Should Not Update',
        }),
      }),
    );
    expect(publishModeSnakeAttempt.status).toBe(403);

    const publishModeCamelAttempt = await profilePatch(
      new Request('https://app.example.test/api/creator/profile', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: assistCookie },
        body: JSON.stringify({ defaultPublishMode: 'auto_publish' }),
      }),
    );
    expect(publishModeCamelAttempt.status).toBe(403);
    expect(state.creators.get(CREATOR_1)?.default_publish_mode).toBe('notify_me');
    expect(state.creators.get(CREATOR_1)?.display_name).toBe('Ibu Sari');
    expect(state.auditLogs).toHaveLength(0);

    const dnaEdit = await profilePatch(
      new Request('https://app.example.test/api/creator/profile', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: assistCookie },
        body: JSON.stringify({ dna_markdown: '## DNA Baru oleh Admin' }),
      }),
    );
    expect(dnaEdit.status).toBe(200);
    expect(state.creators.get(CREATOR_1)?.dna_markdown).toBe('## DNA Baru oleh Admin');
    expect(state.auditLogs).toHaveLength(1);
    expect(state.auditLogs[0]).toMatchObject({
      actor_id: ADMIN_1,
      target_creator_id: CREATOR_1,
      action: 'creator_profile.update',
      resource_type: 'creator',
      resource_id: CREATOR_1,
    });
  });

  it('encrypts Buffer BYOK for owner, redacts token in GET/PUT/POST, and rejects Admin Assist mutations with 403', async () => {
    const ownerCookie = cookieForCreator(CREATOR_1);
    const assistCookie = cookieForAdminAssist();

    // Admin assist blocked on PUT, POST, DELETE
    expect(
      (
        await bufferPut(
          new Request('https://app.example.test/api/creator/buffer', {
            method: 'PUT',
            headers: { 'content-type': 'application/json', cookie: assistCookie },
            body: JSON.stringify({
              rawToken: 'evil_tok',
              channelId: 'ch_x',
              defaultPublishMode: 'auto_publish',
            }),
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await bufferPost(
          new Request('https://app.example.test/api/creator/buffer', {
            method: 'POST',
            headers: { 'content-type': 'application/json', cookie: assistCookie },
            body: JSON.stringify({
              rawToken: 'evil_tok',
              channelId: 'ch_x',
              defaultPublishMode: 'auto_publish',
            }),
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await bufferDelete(
          new Request('https://app.example.test/api/creator/buffer', {
            method: 'DELETE',
            headers: { cookie: assistCookie },
          }),
        )
      ).status,
    ).toBe(403);
    expect(state.creators.get(CREATOR_1)?.buffer_token_enc).toBeNull();

    // Owner PUT saves encrypted secret and redacts response
    const putRes = await bufferPut(
      new Request('https://app.example.test/api/creator/buffer', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: ownerCookie },
        body: JSON.stringify({
          rawToken: 'buf_live_12345',
          channelId: 'ch_sari',
          defaultPublishMode: 'notify_me',
        }),
      }),
    );
    expect(putRes.status).toBe(200);
    const putJson = await putRes.json();
    expect(putJson).toEqual({
      connected: true,
      channelId: 'ch_sari',
      defaultPublishMode: 'notify_me',
    });
    expect(JSON.stringify(putJson)).not.toContain('buf_live_12345');
    const enc = state.creators.get(CREATOR_1)?.buffer_token_enc ?? '';
    expect(decryptSecret(enc, TEST_ENV.TOKEN_ENCRYPTION_KEY)).toBe('buf_live_12345');

    const getRes = await bufferGet(
      new Request('https://app.example.test/api/creator/buffer', {
        headers: { cookie: ownerCookie },
      }),
    );
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    expect(getJson).toEqual({
      connected: true,
      channelId: 'ch_sari',
      defaultPublishMode: 'notify_me',
    });

    // Updating channelId / mode without re-entering rawToken preserves existing encrypted secret
    const patchChannelRes = await bufferPut(
      new Request('https://app.example.test/api/creator/buffer', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: ownerCookie },
        body: JSON.stringify({
          channelId: 'ch_sari_v2',
          defaultPublishMode: 'auto_publish',
        }),
      }),
    );
    expect(patchChannelRes.status).toBe(200);
    expect(await patchChannelRes.json()).toEqual({
      connected: true,
      channelId: 'ch_sari_v2',
      defaultPublishMode: 'auto_publish',
    });
    expect(
      decryptSecret(
        state.creators.get(CREATOR_1)?.buffer_token_enc ?? '',
        TEST_ENV.TOKEN_ENCRYPTION_KEY,
      ),
    ).toBe('buf_live_12345');

    const delRes = await bufferDelete(
      new Request('https://app.example.test/api/creator/buffer', {
        method: 'DELETE',
        headers: { cookie: ownerCookie },
      }),
    );
    expect(delRes.status).toBe(200);
    expect(state.creators.get(CREATOR_1)?.buffer_token_enc).toBeNull();
  });

  it('generates hashed 10-min Telegram pairing code for owner and blocks Admin Assist with 403', async () => {
    const assistRes = await pairPost(
      new Request('https://app.example.test/api/creator/telegram-pair', {
        method: 'POST',
        headers: { cookie: cookieForAdminAssist() },
      }),
    );
    expect(assistRes.status).toBe(403);
    expect(state.pairingCodes).toHaveLength(0);

    const ownerRes = await pairPost(
      new Request('https://app.example.test/api/creator/telegram-pair', {
        method: 'POST',
        headers: { cookie: cookieForCreator(CREATOR_1) },
      }),
    );
    expect(ownerRes.status).toBe(201);
    const body = await ownerRes.json();
    expect(body.code).toMatch(/^[A-Z0-9]{6}$/);
    expect(body.command).toBe(`/link ${body.code}`);
    expect(state.pairingCodes).toHaveLength(1);
    expect(state.pairingCodes[0]?.code_hash).toBe(
      hashLookupCode(body.code, TEST_ENV.APP_SIGNING_SECRET),
    );
  });

  it('uploads private assets with Vision distillation, returns 10-min signed URLs, and enforces cross-creator isolation', async () => {
    const form = new FormData();
    form.append('file', new File([VALID_PNG], 'maskot.png', { type: 'image/png' }));
    form.append('assetType', 'character_ref');
    form.append('label', 'Maskot Sari');
    form.append('creator_id', CREATOR_2); // spoofed creator_id must be ignored

    const createRes = await assetsPost(
      new Request('https://app.example.test/api/creator/assets', {
        method: 'POST',
        headers: { cookie: cookieForAdminAssist() },
        body: form,
      }),
    );
    expect(createRes.status).toBe(201);
    const createdBody = await createRes.json();
    expect(createdBody.asset.creator_id).toBe(CREATOR_1);
    expect(createdBody.asset.storage_path.startsWith(`${CREATOR_1}/`)).toBe(true);
    expect(createdBody.asset.metadata.visual_descriptor).toContain('Karakter maskot');
    expect(createdBody.asset.signedUrl).toContain('assets-permanent');
    expect(createdBody.asset.signedUrlExpiresInSec).toBe(600);
    expect(state.visionCalls).toBe(1);
    expect(state.auditLogs.some((l) => l.action === 'creator_asset.create')).toBe(true);

    // Creator 2 must NOT see Creator 1's asset or delete it
    const c2List = await assetsGet(
      new Request('https://app.example.test/api/creator/assets', {
        headers: { cookie: cookieForCreator(CREATOR_2) },
      }),
    );
    expect(c2List.status).toBe(200);
    expect((await c2List.json()).assets).toHaveLength(0);

    const crossDelete = await assetsDelete(
      new Request(
        `https://app.example.test/api/creator/assets?id=${createdBody.asset.id}`,
        {
          method: 'DELETE',
          headers: { cookie: cookieForCreator(CREATOR_2) },
        },
      ),
    );
    expect(crossDelete.status).toBe(404);
    expect(state.assets.size).toBe(1);

    // Creator 1 sees 10-min signed URL and can delete own asset
    const c1List = await assetsGet(
      new Request('https://app.example.test/api/creator/assets', {
        headers: { cookie: cookieForCreator(CREATOR_1) },
      }),
    );
    expect(c1List.status).toBe(200);
    const c1Assets = (await c1List.json()).assets;
    expect(c1Assets).toHaveLength(1);
    expect(c1Assets[0].signedUrlExpiresInSec).toBe(600);
    expect(state.signedUrlCalls.every((c) => c.bucket === 'assets-permanent' && c.expiresIn === 600)).toBe(true);

    const ownDelete = await assetsDelete(
      new Request(
        `https://app.example.test/api/creator/assets?id=${createdBody.asset.id}`,
        {
          method: 'DELETE',
          headers: { cookie: cookieForCreator(CREATOR_1) },
        },
      ),
    );
    expect(ownDelete.status).toBe(200);
    expect(state.assets.size).toBe(0);
    expect(state.storageObjects.size).toBe(0);
  });

  it('lists and manages shared vs private trend notes with strict tenant isolation and audit logs', async () => {
    const sharedTrendId = '33333333-3333-4333-8333-333333333333';
    const c2TrendId = '44444444-4444-4444-8444-444444444444';
    state.trends.set(sharedTrendId, {
      id: sharedTrendId,
      creator_id: null,
      note_text: 'Sound upbeat 120bpm lagi naik',
      active: true,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 86400_000).toISOString(),
    });
    state.trends.set(c2TrendId, {
      id: c2TrendId,
      creator_id: CREATOR_2,
      note_text: 'Catatan privat C2',
      active: true,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 86400_000).toISOString(),
    });

    // Creator cannot post shared trend
    const forbiddenShared = await trendsPost(
      new Request('https://app.example.test/api/trends', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: cookieForCreator(CREATOR_1),
        },
        body: JSON.stringify({ noteText: 'Shared?', scope: 'shared' }),
      }),
    );
    expect(forbiddenShared.status).toBe(403);

    // Admin Assist cannot post shared trend either
    const assistShared = await trendsPost(
      new Request('https://app.example.test/api/trends', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: cookieForAdminAssist(),
        },
        body: JSON.stringify({ noteText: 'Shared?', scope: 'shared' }),
      }),
    );
    expect(assistShared.status).toBe(403);

    // Non-assisting admin CAN post shared trend
    const adminSharedRes = await trendsPost(
      new Request('https://app.example.test/api/trends', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: cookieForCreator(ADMIN_1, 'admin'),
        },
        body: JSON.stringify({ noteText: 'Sound Ramadan ceria', scope: 'shared' }),
      }),
    );
    expect(adminSharedRes.status).toBe(201);
    const adminSharedTrend = (await adminSharedRes.json()).trend;
    expect(adminSharedTrend.creator_id).toBeNull();

    // Admin Assist creates private trend for target creator + writes audit log
    const createPrivate = await trendsPost(
      new Request('https://app.example.test/api/trends', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: cookieForAdminAssist(),
        },
        body: JSON.stringify({ noteText: 'Fokus promo flash sale Jumat' }),
      }),
    );
    expect(createPrivate.status).toBe(201);
    const createdTrend = (await createPrivate.json()).trend;
    expect(createdTrend.creator_id).toBe(CREATOR_1);
    expect(state.auditLogs.some((l) => l.action === 'trend_note.create')).toBe(true);

    // GET returns shared + own private only (not C2's private)
    const listRes = await trendsGet(
      new Request('https://app.example.test/api/trends', {
        headers: { cookie: cookieForCreator(CREATOR_1) },
      }),
    );
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.trends.map((t: TrendRow) => t.id)).toEqual([
      sharedTrendId,
      adminSharedTrend.id,
      createdTrend.id,
    ]);

    // Invalid UUID returns 400; creator cannot delete shared trend (403) or C2's private trend (404)
    expect(
      (
        await trendsDelete(
          new Request('https://app.example.test/api/trends?id=not-a-uuid', {
            method: 'DELETE',
            headers: { cookie: cookieForCreator(CREATOR_1) },
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await trendsDelete(
          new Request(`https://app.example.test/api/trends?id=${sharedTrendId}`, {
            method: 'DELETE',
            headers: { cookie: cookieForCreator(CREATOR_1) },
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await trendsDelete(
          new Request(`https://app.example.test/api/trends?id=${c2TrendId}`, {
            method: 'DELETE',
            headers: { cookie: cookieForCreator(CREATOR_1) },
          }),
        )
      ).status,
    ).toBe(404);

    // Admin Assist can delete target creator's private trend with audit log; non-assisting admin can delete shared trend
    expect(
      (
        await trendsDelete(
          new Request(`https://app.example.test/api/trends?id=${createdTrend.id}`, {
            method: 'DELETE',
            headers: { cookie: cookieForAdminAssist() },
          }),
        )
      ).status,
    ).toBe(200);
    expect(state.auditLogs.some((l) => l.action === 'trend_note.delete')).toBe(true);

    expect(
      (
        await trendsDelete(
          new Request(`https://app.example.test/api/trends?id=${adminSharedTrend.id}`, {
            method: 'DELETE',
            headers: { cookie: cookieForCreator(ADMIN_1, 'admin') },
          }),
        )
      ).status,
    ).toBe(200);
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ADMIN_ASSIST_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  signAssistCookie,
  signSessionCookie,
} from '@/lib/auth/session';
import type { JobStatus } from '@/lib/jobs/state-machine';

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
  CLOUDFLARE_ACCOUNT_ID: 'cf-acc',
  CLOUDFLARE_API_TOKEN: 'cf-tok',
};

const CREATOR_1 = '11111111-1111-4111-8111-111111111111';
const CREATOR_2 = '22222222-2222-4222-8222-222222222222';
const ADMIN_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ASSIST_SID = '99999999-0000-4000-8000-000000000001';

const JOB_FACELESS = '55555555-5555-4555-8555-555555555551';
const JOB_PROMO = '55555555-5555-4555-8555-555555555552';
const JOB_RENDERING = '55555555-5555-4555-8555-555555555553';
const JOB_C2 = '66666666-6666-4666-8666-666666666661';

const SCENE_AI = '77777777-7777-4777-8777-777777777771';
const SCENE_CARD = '77777777-7777-4777-8777-777777777772';
const SCENE_PROMO_LOCKED = '77777777-7777-4777-8777-777777777773';
const SCENE_RENDERING = '77777777-7777-4777-8777-777777777774';
const SCENE_C2 = '88888888-8888-4888-8888-888888888881';

interface JobRow {
  id: string;
  creator_id: string;
  mode: 'product_promo' | 'vlog_affiliate' | 'faceless_ai';
  audio_mode: 'silent_or_native' | 'edge_tts' | 'creator_voice_note';
  source_channel: 'telegram' | 'pwa' | 'daily_brief';
  status: JobStatus;
  input_text: string;
  input_reference_url: string | null;
  selected_asset_ids: string[];
  title: string | null;
  hook_text: string | null;
  voiceover_script: string | null;
  talking_points_json: unknown;
  caption_text: string | null;
  hashtags: string[];
  sound_note: string | null;
  product_link_note: string | null;
  is_aigc: boolean;
  final_video_path: string | null;
  final_video_url: string | null;
  duration_sec: number | null;
  error_message: string | null;
  last_failed_stage: string | null;
  created_at: string;
  updated_at: string;
}

interface SceneRow {
  id: string;
  job_id: string;
  creator_id: string;
  scene_index: number;
  duration_sec: number;
  narration_text: string;
  on_screen_text: string;
  visual_type: 'locked_product_photo' | 'user_clip' | 'ai_image' | 'html_motion_card';
  visual_prompt: string;
  asset_id: string | null;
  job_input_id: string | null;
  generated_media_path: string | null;
  motion_preset: 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right' | 'static_card';
  approved: boolean;
}

interface FakeState {
  creators: Map<string, { id: string; role: 'creator' | 'admin'; allow_admin_assist: boolean }>;
  assistSessions: Map<
    string,
    { id: string; admin_id: string; target_creator_id: string; expires_at: string; revoked_at: string | null }
  >;
  jobs: Map<string, JobRow>;
  scenes: Map<string, SceneRow>;
  uploads: Array<{ bucket: string; path: string; bytes: Uint8Array; contentType: string }>;
  removed: Array<{ bucket: string; paths: string[] }>;
  auditLogs: Array<Record<string, unknown>>;
}

let state: FakeState;
const mockGenerateFreeKeyframe = vi.fn();

function makeJob(overrides: Partial<JobRow> & { id: string; creator_id: string }): JobRow {
  const nowIso = new Date().toISOString();
  return {
    mode: 'faceless_ai',
    audio_mode: 'edge_tts',
    source_channel: 'pwa',
    status: 'awaiting_visual_approval',
    input_text: 'Fakta kopi',
    input_reference_url: null,
    selected_asset_ids: [],
    title: 'Judul',
    hook_text: 'Hook',
    voiceover_script: 'Script',
    talking_points_json: [],
    caption_text: 'Caption',
    hashtags: ['#kopi'],
    sound_note: null,
    product_link_note: null,
    is_aigc: true,
    final_video_path: null,
    final_video_url: null,
    duration_sec: null,
    error_message: null,
    last_failed_stage: null,
    created_at: nowIso,
    updated_at: nowIso,
    ...overrides,
  };
}

function resetState() {
  state = {
    creators: new Map([
      [CREATOR_1, { id: CREATOR_1, role: 'creator', allow_admin_assist: true }],
      [CREATOR_2, { id: CREATOR_2, role: 'creator', allow_admin_assist: false }],
      [ADMIN_1, { id: ADMIN_1, role: 'admin', allow_admin_assist: false }],
    ]),
    assistSessions: new Map([
      [
        ASSIST_SID,
        {
          id: ASSIST_SID,
          admin_id: ADMIN_1,
          target_creator_id: CREATOR_1,
          expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
          revoked_at: null,
        },
      ],
    ]),
    jobs: new Map([
      [JOB_FACELESS, makeJob({ id: JOB_FACELESS, creator_id: CREATOR_1, mode: 'faceless_ai' })],
      [
        JOB_PROMO,
        makeJob({
          id: JOB_PROMO,
          creator_id: CREATOR_1,
          mode: 'product_promo',
          is_aigc: false,
        }),
      ],
      [
        JOB_RENDERING,
        makeJob({
          id: JOB_RENDERING,
          creator_id: CREATOR_1,
          mode: 'faceless_ai',
          status: 'rendering_video',
        }),
      ],
      [JOB_C2, makeJob({ id: JOB_C2, creator_id: CREATOR_2, mode: 'faceless_ai' })],
    ]),
    scenes: new Map([
      [
        SCENE_AI,
        {
          id: SCENE_AI,
          job_id: JOB_FACELESS,
          creator_id: CREATOR_1,
          scene_index: 0,
          duration_sec: 4,
          narration_text: 'Narasi kopi',
          on_screen_text: 'Fakta Kopi',
          visual_type: 'ai_image',
          visual_prompt: 'steam rising from espresso cup',
          asset_id: null,
          job_input_id: null,
          generated_media_path: null,
          motion_preset: 'zoom_in',
          approved: false,
        },
      ],
      [
        SCENE_CARD,
        {
          id: SCENE_CARD,
          job_id: JOB_FACELESS,
          creator_id: CREATOR_1,
          scene_index: 1,
          duration_sec: 3,
          narration_text: 'CTA',
          on_screen_text: 'Cek Keranjang',
          visual_type: 'html_motion_card',
          visual_prompt: '',
          asset_id: null,
          job_input_id: null,
          generated_media_path: null,
          motion_preset: 'static_card',
          approved: false,
        },
      ],
      [
        SCENE_PROMO_LOCKED,
        {
          id: SCENE_PROMO_LOCKED,
          job_id: JOB_PROMO,
          creator_id: CREATOR_1,
          scene_index: 0,
          duration_sec: 4,
          narration_text: 'Produk asli',
          on_screen_text: 'Kopi Tubruk',
          visual_type: 'locked_product_photo',
          visual_prompt: 'produk kopi',
          asset_id: '33333333-3333-4333-8333-333333333333',
          job_input_id: null,
          generated_media_path: null,
          motion_preset: 'zoom_in',
          approved: false,
        },
      ],
      [
        SCENE_RENDERING,
        {
          id: SCENE_RENDERING,
          job_id: JOB_RENDERING,
          creator_id: CREATOR_1,
          scene_index: 0,
          duration_sec: 4,
          narration_text: 'Sedang render',
          on_screen_text: 'Render',
          visual_type: 'ai_image',
          visual_prompt: 'coffee beans',
          asset_id: null,
          job_input_id: null,
          generated_media_path: null,
          motion_preset: 'zoom_in',
          approved: true,
        },
      ],
      [
        SCENE_C2,
        {
          id: SCENE_C2,
          job_id: JOB_C2,
          creator_id: CREATOR_2,
          scene_index: 0,
          duration_sec: 4,
          narration_text: 'Milik C2',
          on_screen_text: 'C2',
          visual_type: 'ai_image',
          visual_prompt: 'tea cup',
          asset_id: null,
          job_input_id: null,
          generated_media_path: null,
          motion_preset: 'zoom_in',
          approved: false,
        },
      ],
    ]),
    uploads: [],
    removed: [],
    auditLogs: [],
  };
}

function matchesFilters(
  row: Record<string, unknown>,
  filters: Array<{ op: 'eq' | 'is' | 'gt'; col: string; val: unknown }>,
): boolean {
  for (const f of filters) {
    if (f.op === 'eq' && row[f.col] !== f.val) return false;
    if (f.op === 'is' && row[f.col] !== f.val) return false;
    if (f.op === 'gt' && !(String(row[f.col]) > String(f.val))) return false;
  }
  return true;
}

function createFakeAdmin() {
  return {
    storage: {
      from(bucket: string) {
        return {
          async upload(
            path: string,
            bytes: Uint8Array,
            opts: { contentType: string },
          ) {
            state.uploads.push({
              bucket,
              path,
              bytes,
              contentType: opts.contentType,
            });
            return { data: { path }, error: null };
          },
          async remove(paths: string[]) {
            state.removed.push({ bucket, paths });
            return { data: [], error: null };
          },
          async createSignedUrl(path: string) {
            return {
              data: { signedUrl: `https://signed.example.test/${bucket}/${path}` },
              error: null,
            };
          },
        };
      },
    },
    from(table: string) {
      if (table === 'creators') {
        return {
          select() {
            const filters: Array<{ op: 'eq' | 'is' | 'gt'; col: string; val: unknown }> = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              async maybeSingle() {
                const match = Array.from(state.creators.values()).find((r) =>
                  matchesFilters(r as unknown as Record<string, unknown>, filters),
                );
                return { data: match ? { ...match } : null, error: null };
              },
            };
            return chain;
          },
        };
      }

      if (table === 'admin_assist_sessions') {
        return {
          select() {
            const filters: Array<{ op: 'eq' | 'is' | 'gt'; col: string; val: unknown }> = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              is(col: string, val: unknown) {
                filters.push({ op: 'is', col, val });
                return chain;
              },
              gt(col: string, val: unknown) {
                filters.push({ op: 'gt', col, val });
                return chain;
              },
              async maybeSingle() {
                const match = Array.from(state.assistSessions.values()).find((r) =>
                  matchesFilters(r as unknown as Record<string, unknown>, filters),
                );
                return { data: match ? { ...match } : null, error: null };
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

      if (table === 'content_jobs') {
        return {
          select() {
            const filters: Array<{ op: 'eq' | 'is' | 'gt'; col: string; val: unknown }> = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              async maybeSingle() {
                const match = Array.from(state.jobs.values()).find((r) =>
                  matchesFilters(r as unknown as Record<string, unknown>, filters),
                );
                return { data: match ? { ...match } : null, error: null };
              },
            };
            return chain;
          },
        };
      }

      if (table === 'job_scenes') {
        return {
          select() {
            const filters: Array<{ op: 'eq' | 'is' | 'gt'; col: string; val: unknown }> = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              async maybeSingle() {
                const match = Array.from(state.scenes.values()).find((r) =>
                  matchesFilters(r as unknown as Record<string, unknown>, filters),
                );
                return { data: match ? { ...match } : null, error: null };
              },
            };
            return chain;
          },
          update(patch: Partial<SceneRow>) {
            const filters: Array<{ op: 'eq' | 'is' | 'gt'; col: string; val: unknown }> = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              select() {
                return {
                  async maybeSingle() {
                    const match = Array.from(state.scenes.values()).find((r) =>
                      matchesFilters(r as unknown as Record<string, unknown>, filters),
                    );
                    if (!match) {
                      return { data: null, error: null };
                    }
                    const updated: SceneRow = { ...match, ...patch };
                    state.scenes.set(match.id, updated);
                    return { data: { ...updated }, error: null };
                  },
                };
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

let mockCookieMap = new Map<string, string>();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    getAll() {
      return Array.from(mockCookieMap.entries()).map(([name, value]) => ({
        name,
        value,
      }));
    },
    get(name: string) {
      const value = mockCookieMap.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
  }),
}));

vi.mock('@/lib/env', () => ({
  getEnv: () => TEST_ENV,
}));

vi.mock('@/lib/db/supabase-server', () => ({
  createSupabaseAdminClient: () => createFakeAdmin(),
}));

vi.mock('@/lib/adapters/image/free-image-router', () => ({
  generateFreeKeyframe: (...args: unknown[]) => mockGenerateFreeKeyframe(...args),
}));

import { PATCH, POST } from '@/app/api/jobs/[id]/scenes/[sceneId]/route';

function setSessionCookie(creatorId: string, role: 'creator' | 'admin' = 'creator') {
  mockCookieMap = new Map([
    [
      SESSION_COOKIE_NAME,
      signSessionCookie({ creatorId, role }, TEST_ENV.APP_SIGNING_SECRET),
    ],
  ]);
}

function setAdminAssistCookies() {
  mockCookieMap = new Map([
    [
      SESSION_COOKIE_NAME,
      signSessionCookie({ creatorId: ADMIN_1, role: 'admin' }, TEST_ENV.APP_SIGNING_SECRET),
    ],
    [
      ADMIN_ASSIST_COOKIE_NAME,
      signAssistCookie(
        { assistSessionId: ASSIST_SID, adminId: ADMIN_1, targetCreatorId: CREATOR_1 },
        TEST_ENV.APP_SIGNING_SECRET,
      ),
    ],
  ]);
}

beforeEach(() => {
  resetState();
  mockCookieMap = new Map();
  mockGenerateFreeKeyframe.mockReset();
  mockGenerateFreeKeyframe.mockResolvedValue({
    bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
    mime: 'image/jpeg',
    provider: 'pollinations',
    layoutMode: 'native_9_16',
  });
});

describe('/api/jobs/[id]/scenes/[sceneId]', () => {
  it('enforces auth, UUID validation, and strict anti-IDOR ownership', async () => {
    const unauth = await PATCH(
      new Request(`https://app.example.test/api/jobs/${JOB_FACELESS}/scenes/${SCENE_AI}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ on_screen_text: 'Baru' }),
      }),
      { params: Promise.resolve({ id: JOB_FACELESS, sceneId: SCENE_AI }) },
    );
    expect(unauth.status).toBe(401);

    setSessionCookie(CREATOR_1);

    const badSceneId = await PATCH(
      new Request(`https://app.example.test/api/jobs/${JOB_FACELESS}/scenes/not-a-uuid`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ on_screen_text: 'Baru' }),
      }),
      { params: Promise.resolve({ id: JOB_FACELESS, sceneId: 'not-a-uuid' }) },
    );
    expect(badSceneId.status).toBe(400);

    // Cross-tenant job/scene lookup returns 404
    const crossJob = await PATCH(
      new Request(`https://app.example.test/api/jobs/${JOB_C2}/scenes/${SCENE_C2}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ on_screen_text: 'Hack' }),
      }),
      { params: Promise.resolve({ id: JOB_C2, sceneId: SCENE_C2 }) },
    );
    expect(crossJob.status).toBe(404);

    // Scene belonging to CREATOR_2 queried under CREATOR_1's job returns 404
    const crossScene = await PATCH(
      new Request(`https://app.example.test/api/jobs/${JOB_FACELESS}/scenes/${SCENE_C2}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ on_screen_text: 'Hack' }),
      }),
      { params: Promise.resolve({ id: JOB_FACELESS, sceneId: SCENE_C2 }) },
    );
    expect(crossScene.status).toBe(404);
  });

  it('PATCH updates editable scene fields, blocks non-editable job statuses, and logs Admin Assist audit', async () => {
    setSessionCookie(CREATOR_1);

    const lockedRes = await PATCH(
      new Request(`https://app.example.test/api/jobs/${JOB_RENDERING}/scenes/${SCENE_RENDERING}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ on_screen_text: 'Edit' }),
      }),
      { params: Promise.resolve({ id: JOB_RENDERING, sceneId: SCENE_RENDERING }) },
    );
    expect(lockedRes.status).toBe(409);

    setAdminAssistCookies();
    const existingPreviewPath = `${CREATOR_1}/${JOB_FACELESS}/scene-${SCENE_AI}.jpg`;
    state.scenes.set(SCENE_AI, {
      ...state.scenes.get(SCENE_AI)!,
      generated_media_path: existingPreviewPath,
    });
    const okRes = await PATCH(
      new Request(`https://app.example.test/api/jobs/${JOB_FACELESS}/scenes/${SCENE_AI}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          on_screen_text: 'Kopi Pagi Mantap',
          visual_prompt: 'latte art close up morning light',
          motion_preset: 'pan_left',
          approved: true,
        }),
      }),
      { params: Promise.resolve({ id: JOB_FACELESS, sceneId: SCENE_AI }) },
    );
    expect(okRes.status).toBe(200);
    const body = await okRes.json();
    expect(body.scene.on_screen_text).toBe('Kopi Pagi Mantap');
    expect(body.scene.visual_prompt).toBe('latte art close up morning light');
    expect(body.scene.motion_preset).toBe('pan_left');
    expect(body.scene.approved).toBe(true);
    expect(body.scene.generated_media_url).toBe(
      `https://signed.example.test/inputs-ephemeral/${existingPreviewPath}`,
    );
    expect(state.auditLogs).toHaveLength(1);
    expect(state.auditLogs[0].action).toBe('job_scene.update');
    expect(state.auditLogs[0].target_creator_id).toBe(CREATOR_1);
  });

  it('POST regenerates 1 ai_image scene on faceless_ai into private inputs-ephemeral and blocks Product-Lock scenes', async () => {
    setSessionCookie(CREATOR_1);

    // Block product_promo / locked_product_photo (Product-Lock preservation)
    const promoRes = await POST(
      new Request(`https://app.example.test/api/jobs/${JOB_PROMO}/scenes/${SCENE_PROMO_LOCKED}`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: JOB_PROMO, sceneId: SCENE_PROMO_LOCKED }) },
    );
    expect(promoRes.status).toBe(409);
    expect(mockGenerateFreeKeyframe).not.toHaveBeenCalled();

    // Block html_motion_card even on faceless_ai
    const cardRes = await POST(
      new Request(`https://app.example.test/api/jobs/${JOB_FACELESS}/scenes/${SCENE_CARD}`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: JOB_FACELESS, sceneId: SCENE_CARD }) },
    );
    expect(cardRes.status).toBe(409);
    expect(mockGenerateFreeKeyframe).not.toHaveBeenCalled();

    // Allowed: faceless_ai + ai_image under Admin Assist
    setAdminAssistCookies();
    const regenRes = await POST(
      new Request(`https://app.example.test/api/jobs/${JOB_FACELESS}/scenes/${SCENE_AI}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ visual_prompt: 'dramatic iced coffee pour' }),
      }),
      { params: Promise.resolve({ id: JOB_FACELESS, sceneId: SCENE_AI }) },
    );
    expect(regenRes.status).toBe(200);
    const regenJson = await regenRes.json();
    const expectedPath = `${CREATOR_1}/${JOB_FACELESS}/scene-${SCENE_AI}.jpg`;
    expect(regenJson.scene.generated_media_path).toBe(expectedPath);
    expect(regenJson.scene.visual_prompt).toBe('dramatic iced coffee pour');
    expect(mockGenerateFreeKeyframe).toHaveBeenCalledWith(
      expect.stringContaining('dramatic iced coffee pour'),
      expect.any(Object),
    );
    expect(mockGenerateFreeKeyframe.mock.calls[0][0]).toContain('vertical 9:16 composition');
    expect(mockGenerateFreeKeyframe.mock.calls[0][0]).toContain('no watermark');
    expect(regenJson.provider).toBe('pollinations');
    expect(regenJson.layoutMode).toBe('native_9_16');

    expect(state.uploads).toHaveLength(1);
    expect(state.uploads[0].bucket).toBe('inputs-ephemeral');
    expect(state.uploads[0].path).toBe(expectedPath);
    expect(state.uploads[0].contentType).toBe('image/jpeg');

    expect(state.auditLogs).toHaveLength(1);
    expect(state.auditLogs[0].action).toBe('job_scene.regenerate');
    expect(state.auditLogs[0].resource_id).toBe(SCENE_AI);
  });

  it('removes previous generated_media_path from inputs-ephemeral when regeneration changes extension', async () => {
    setSessionCookie(CREATOR_1);
    const prevPath = `${CREATOR_1}/${JOB_FACELESS}/scene-${SCENE_AI}.jpg`;
    state.scenes.set(SCENE_AI, {
      ...state.scenes.get(SCENE_AI)!,
      generated_media_path: prevPath,
    });

    mockGenerateFreeKeyframe.mockResolvedValueOnce({
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      mime: 'image/png',
      provider: 'cloudflare_flux',
      layoutMode: 'blur_backdrop',
    });

    const regenRes = await POST(
      new Request(`https://app.example.test/api/jobs/${JOB_FACELESS}/scenes/${SCENE_AI}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ visual_prompt: 'cozy coffee shop' }),
      }),
      { params: Promise.resolve({ id: JOB_FACELESS, sceneId: SCENE_AI }) },
    );

    expect(regenRes.status).toBe(200);
    const json = await regenRes.json();
    expect(json.scene.generated_media_path).toBe(
      `${CREATOR_1}/${JOB_FACELESS}/scene-${SCENE_AI}.png`,
    );
    expect(state.removed).toEqual([
      { bucket: 'inputs-ephemeral', paths: [prevPath] },
    ]);
  });
});

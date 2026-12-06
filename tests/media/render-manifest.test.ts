import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { signHmac } from '@/lib/security/crypto';
import {
  ADMIN_ASSIST_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  signAssistCookie,
  signSessionCookie,
} from '@/lib/auth/session';
import {
  buildSignedRenderManifest,
  dispatchRenderRun,
  verifyRenderRequestSignature,
} from '@/lib/media/render-dispatch';
import { POST as renderPost } from '@/app/api/jobs/[id]/render/route';
import { GET as manifestGet } from '@/app/api/internal/render-manifest/route';
import { POST as callbackPost } from '@/app/api/internal/render-callback/route';

const TEST_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://demo.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'SUPER_SECRET_SERVICE_ROLE_KEY_NEVER_EXPOSE',
  GEMINI_API_KEY: 'gem-key',
  APP_SIGNING_SECRET: 's'.repeat(32),
  TOKEN_ENCRYPTION_KEY: 'b'.repeat(64),
  RENDER_CALLBACK_SECRET: 'r'.repeat(32),
  TELEGRAM_BOT_TOKEN: 'bot-token',
  TELEGRAM_WEBHOOK_SECRET: 'wh-secret',
  CRON_SECRET: 'cron-secret',
  NEXT_PUBLIC_APP_URL: 'https://app.example.test',
  ENABLE_PAID_PROVIDERS: false,
  GITHUB_TOKEN: 'ghp_test_token',
  GITHUB_REPO: 'owner/tiktok-hub',
};

const SECRET = TEST_ENV.RENDER_CALLBACK_SECRET;

const CREATOR_1 = '11111111-1111-4111-8111-111111111111';
const CREATOR_2 = '22222222-2222-4222-8222-222222222222';
const ADMIN_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ASSIST_SID = '99999999-0000-4000-8000-000000000001';

const JOB_1 = '55555555-5555-4555-8555-555555555551';
const JOB_C2 = '66666666-6666-4666-8666-666666666661';
const RUN_1 = '77777777-7777-4777-8777-777777777771';
const ASSET_1 = '33333333-3333-4333-8333-333333333331';

type JobStatus =
  | 'idea_received'
  | 'awaiting_script_approval'
  | 'script_ready'
  | 'awaiting_footage'
  | 'generating_visuals'
  | 'awaiting_visual_approval'
  | 'rendering_video'
  | 'awaiting_video_approval'
  | 'scheduled'
  | 'published'
  | 'archived'
  | 'failed';

interface FakeJob {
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

interface FakeScene {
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

interface FakeRenderRun {
  id: string;
  job_id: string;
  creator_id: string;
  runner: 'github_actions' | 'local_cli';
  render_kind: 'full' | 'subtitle_only';
  external_run_id: string | null;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  estimated_cost_idr: number;
  logs_excerpt: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

interface FakeState {
  creators: Map<
    string,
    { id: string; role: 'creator' | 'admin'; allow_admin_assist: boolean; voice_id: string }
  >;
  assistSessions: Map<
    string,
    { id: string; admin_id: string; target_creator_id: string; expires_at: string; revoked_at: string | null }
  >;
  assets: Map<string, { id: string; creator_id: string; storage_path: string }>;
  jobs: Map<string, FakeJob>;
  scenes: FakeScene[];
  inputs: Array<{
    id: string;
    job_id: string;
    creator_id: string;
    input_type: 'product_clip' | 'vlog_take' | 'voice_note_audio' | 'ref_screen_recording';
    storage_path: string;
    mime_type: string;
    file_size_bytes: number;
    deleted_at: string | null;
    created_at: string;
  }>;
  subtitles: Array<{
    id: string;
    job_id: string;
    creator_id: string;
    segment_index: number;
    start_ms: number;
    end_ms: number;
    text: string;
    words_json: unknown;
  }>;
  renderRuns: Map<string, FakeRenderRun>;
  auditLogs: Array<Record<string, unknown>>;
  signedUrlCalls: Array<{ bucket: string; path: string; expiresIn?: number; kind: 'dl' | 'up' }>;
  failNextJobUpdate?: boolean;
}

let state: FakeState;
let mockCookieMap = new Map<string, string>();
const mockFetch = vi.fn();

function makeJob(overrides: Partial<FakeJob> & { id: string; creator_id: string }): FakeJob {
  const nowIso = new Date().toISOString();
  return {
    mode: 'product_promo',
    audio_mode: 'silent_or_native',
    source_channel: 'pwa',
    status: 'awaiting_visual_approval',
    input_text: 'Promo Kopi',
    input_reference_url: null,
    selected_asset_ids: [],
    title: 'Promo Kopi Tubruk',
    hook_text: 'Harumnya bikin melek!',
    voiceover_script: 'Cobain kopi tubruk pilihan.',
    talking_points_json: [],
    caption_text: 'Kopi mantap',
    hashtags: ['#kopi'],
    sound_note: 'Beat santai',
    product_link_note: 'Keranjang Kuning Kopi',
    is_aigc: false,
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
      [CREATOR_1, { id: CREATOR_1, role: 'creator', allow_admin_assist: true, voice_id: 'id-ID-GadisNeural' }],
      [CREATOR_2, { id: CREATOR_2, role: 'creator', allow_admin_assist: false, voice_id: 'id-ID-ArdiNeural' }],
      [ADMIN_1, { id: ADMIN_1, role: 'admin', allow_admin_assist: false, voice_id: 'id-ID-GadisNeural' }],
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
    assets: new Map([
      [ASSET_1, { id: ASSET_1, creator_id: CREATOR_1, storage_path: `${CREATOR_1}/product_photo/${ASSET_1}.jpg` }],
    ]),
    jobs: new Map([
      [JOB_1, makeJob({ id: JOB_1, creator_id: CREATOR_1, mode: 'product_promo', status: 'awaiting_visual_approval' })],
      [JOB_C2, makeJob({ id: JOB_C2, creator_id: CREATOR_2, mode: 'faceless_ai', status: 'awaiting_visual_approval', is_aigc: true })],
    ]),
    scenes: [
      {
        id: '88888888-8888-4888-8888-888888888881',
        job_id: JOB_1,
        creator_id: CREATOR_1,
        scene_index: 0,
        duration_sec: 4,
        narration_text: 'Kopi harum.',
        on_screen_text: 'Kopi Tubruk',
        visual_type: 'locked_product_photo',
        visual_prompt: 'kopi tubruk',
        asset_id: ASSET_1,
        job_input_id: null,
        generated_media_path: null,
        motion_preset: 'zoom_in',
        approved: true,
      },
      {
        id: '88888888-8888-4888-8888-888888888882',
        job_id: JOB_C2,
        creator_id: CREATOR_2,
        scene_index: 0,
        duration_sec: 4,
        narration_text: 'Rahasia C2.',
        on_screen_text: 'Secret C2',
        visual_type: 'ai_image',
        visual_prompt: 'tea',
        asset_id: null,
        job_input_id: null,
        generated_media_path: `${CREATOR_2}/${JOB_C2}/scene-1.jpg`,
        motion_preset: 'zoom_in',
        approved: true,
      },
    ],
    inputs: [],
    subtitles: [
      {
        id: 'sub-1',
        job_id: JOB_1,
        creator_id: CREATOR_1,
        segment_index: 0,
        start_ms: 0,
        end_ms: 1500,
        text: 'Kopi harum.',
        words_json: [{ word: 'Kopi', start_ms: 0, end_ms: 700 }, { word: 'harum.', start_ms: 700, end_ms: 1500 }],
      },
    ],
    renderRuns: new Map(),
    auditLogs: [],
    signedUrlCalls: [],
    failNextJobUpdate: false,
  };
}

type Filter = { op: 'eq' | 'in' | 'is' | 'gt'; col: string; val: unknown };

function matchesFilters(row: Record<string, unknown>, filters: Filter[]): boolean {
  for (const f of filters) {
    if (f.op === 'eq' && row[f.col] !== f.val) return false;
    if (f.op === 'is' && row[f.col] !== f.val) return false;
    if (f.op === 'gt' && !(String(row[f.col]) > String(f.val))) return false;
    if (f.op === 'in' && !(f.val as unknown[]).includes(row[f.col])) return false;
  }
  return true;
}

function createFakeAdmin() {
  return {
    storage: {
      from(bucket: string) {
        return {
          async createSignedUrl(path: string, expiresIn: number) {
            state.signedUrlCalls.push({ bucket, path, expiresIn, kind: 'dl' });
            return { data: { signedUrl: `https://storage.test/sign-dl/${bucket}/${path}?exp=${expiresIn}` }, error: null };
          },
          async createSignedUploadUrl(path: string) {
            state.signedUrlCalls.push({ bucket, path, kind: 'up' });
            return { data: { signedUrl: `https://storage.test/sign-up/${bucket}/${path}?token=tok`, token: 'tok', path }, error: null };
          },
          getPublicUrl(path: string) {
            return { data: { publicUrl: `https://demo.supabase.co/storage/v1/object/public/${bucket}/${path}` } };
          },
        };
      },
    },
    from(table: string) {
      if (table === 'creators') {
        return {
          select() {
            const filters: Filter[] = [];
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
            const filters: Filter[] = [];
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
      if (table === 'creator_assets') {
        return {
          select() {
            const filters: Filter[] = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              in(col: string, val: unknown[]) {
                filters.push({ op: 'in', col, val });
                return Promise.resolve({
                  data: Array.from(state.assets.values()).filter((r) =>
                    matchesFilters(r as unknown as Record<string, unknown>, filters),
                  ),
                  error: null,
                });
              },
            };
            return chain;
          },
        };
      }
      if (table === 'content_jobs') {
        return {
          select() {
            const filters: Filter[] = [];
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
          update(patch: Partial<FakeJob>) {
            const filters: Filter[] = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              in(col: string, val: unknown[]) {
                filters.push({ op: 'in', col, val });
                return chain;
              },
              select() {
                return {
                  async maybeSingle() {
                    if (state.failNextJobUpdate) {
                      state.failNextJobUpdate = false;
                      return { data: null, error: new Error('transient DB update failure') };
                    }
                    const match = Array.from(state.jobs.values()).find((r) =>
                      matchesFilters(r as unknown as Record<string, unknown>, filters),
                    );
                    if (!match) return { data: null, error: null };
                    const updated = { ...match, ...patch };
                    state.jobs.set(match.id, updated);
                    return { data: { ...updated }, error: null };
                  },
                };
              },
            };
            return chain;
          },
        };
      }
      if (table === 'job_scenes') {
        return {
          select() {
            const filters: Filter[] = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              order() {
                const rows = state.scenes
                  .filter((r) => matchesFilters(r as unknown as Record<string, unknown>, filters))
                  .sort((a, b) => a.scene_index - b.scene_index);
                return Promise.resolve({ data: rows, error: null });
              },
            };
            return chain;
          },
        };
      }
      if (table === 'job_inputs') {
        return {
          select() {
            const filters: Filter[] = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              is(col: string, val: unknown) {
                filters.push({ op: 'is', col, val });
                return chain;
              },
              limit(n: number) {
                const rows = state.inputs
                  .filter((r) => matchesFilters(r as unknown as Record<string, unknown>, filters))
                  .slice(0, n);
                return Promise.resolve({ data: rows, error: null });
              },
              then(resolve: (val: { data: unknown[]; error: null }) => void) {
                const rows = state.inputs.filter((r) =>
                  matchesFilters(r as unknown as Record<string, unknown>, filters),
                );
                return Promise.resolve({ data: rows, error: null }).then(resolve);
              },
            };
            return chain;
          },
        };
      }
      if (table === 'job_subtitles') {
        return {
          select() {
            const filters: Filter[] = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              order() {
                const rows = state.subtitles
                  .filter((r) => matchesFilters(r as unknown as Record<string, unknown>, filters))
                  .sort((a, b) => a.segment_index - b.segment_index);
                return Promise.resolve({ data: rows, error: null });
              },
            };
            return chain;
          },
          delete() {
            const filters: Filter[] = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              then(resolve: (val: { error: null }) => void) {
                state.subtitles = state.subtitles.filter(
                  (r) => !matchesFilters(r as unknown as Record<string, unknown>, filters),
                );
                return Promise.resolve({ error: null }).then(resolve);
              },
            };
            return chain;
          },
          async insert(rows: Array<Record<string, unknown>>) {
            for (const row of rows) {
              state.subtitles.push({
                id: `sub-${state.subtitles.length + 1}`,
                job_id: String(row.job_id),
                creator_id: String(row.creator_id),
                segment_index: Number(row.segment_index),
                start_ms: Number(row.start_ms),
                end_ms: Number(row.end_ms),
                text: String(row.text),
                words_json: row.words_json ?? [],
              });
            }
            return { error: null };
          },
        };
      }
      if (table === 'render_runs') {
        return {
          select() {
            const filters: Filter[] = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              in(col: string, val: unknown[]) {
                filters.push({ op: 'in', col, val });
                return chain;
              },
              order(_col: string, opts?: { ascending?: boolean }) {
                const asc = opts?.ascending !== false;
                const sorted = Array.from(state.renderRuns.values())
                  .filter((r) => matchesFilters(r as unknown as Record<string, unknown>, filters))
                  .sort((a, b) =>
                    asc
                      ? a.created_at.localeCompare(b.created_at)
                      : b.created_at.localeCompare(a.created_at),
                  );
                return {
                  limit(n: number) {
                    return Promise.resolve({ data: sorted.slice(0, n), error: null });
                  },
                };
              },
              limit(n: number) {
                const rows = Array.from(state.renderRuns.values())
                  .filter((r) => matchesFilters(r as unknown as Record<string, unknown>, filters))
                  .slice(0, n);
                return Promise.resolve({ data: rows, error: null });
              },
              async maybeSingle() {
                const match = Array.from(state.renderRuns.values()).find((r) =>
                  matchesFilters(r as unknown as Record<string, unknown>, filters),
                );
                return { data: match ? { ...match } : null, error: null };
              },
            };
            return chain;
          },
          insert(row: Record<string, unknown>) {
            return {
              select() {
                return {
                  async single() {
                    const id = String(row.id ?? `99999999-1111-4111-8111-${String(state.renderRuns.size + 1).padStart(12, '0')}`);
                    const created: FakeRenderRun = {
                      id,
                      job_id: String(row.job_id),
                      creator_id: String(row.creator_id),
                      runner: (row.runner as 'github_actions' | 'local_cli') ?? 'github_actions',
                      render_kind: (row.render_kind as 'full' | 'subtitle_only') ?? 'full',
                      external_run_id: null,
                      status: (row.status as FakeRenderRun['status']) ?? 'queued',
                      estimated_cost_idr: Number(row.estimated_cost_idr ?? 0),
                      logs_excerpt: null,
                      started_at: null,
                      finished_at: null,
                      created_at: new Date().toISOString(),
                    };
                    state.renderRuns.set(id, created);
                    return { data: { ...created }, error: null };
                  },
                };
              },
            };
          },
          update(patch: Partial<FakeRenderRun>) {
            const filters: Filter[] = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              in(col: string, val: unknown[]) {
                filters.push({ op: 'in', col, val });
                return chain;
              },
              select() {
                return {
                  async maybeSingle() {
                    const match = Array.from(state.renderRuns.values()).find((r) =>
                      matchesFilters(r as unknown as Record<string, unknown>, filters),
                    );
                    if (!match) return { data: null, error: null };
                    const updated = { ...match, ...patch };
                    state.renderRuns.set(match.id, updated);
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

vi.mock('next/headers', () => ({
  cookies: async () => ({
    getAll() {
      return Array.from(mockCookieMap.entries()).map(([name, value]) => ({ name, value }));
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

function setSessionCookie(creatorId: string, role: 'creator' | 'admin' = 'creator') {
  mockCookieMap = new Map([
    [SESSION_COOKIE_NAME, signSessionCookie({ creatorId, role }, TEST_ENV.APP_SIGNING_SECRET)],
  ]);
}

function setAdminAssistCookies() {
  mockCookieMap = new Map([
    [SESSION_COOKIE_NAME, signSessionCookie({ creatorId: ADMIN_1, role: 'admin' }, TEST_ENV.APP_SIGNING_SECRET)],
    [
      ADMIN_ASSIST_COOKIE_NAME,
      signAssistCookie({ assistSessionId: ASSIST_SID, adminId: ADMIN_1, targetCreatorId: CREATOR_1 }, TEST_ENV.APP_SIGNING_SECRET),
    ],
  ]);
}

beforeEach(() => {
  resetState();
  mockCookieMap = new Map();
  mockFetch.mockReset();
  mockFetch.mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', mockFetch);
});

describe('least-privilege render manifest', () => {
  it('rejects unsigned or tampered manifest requests and returns scoped signed URLs only', async () => {
    expect(verifyRenderRequestSignature('job-1:run-1', 'bad', SECRET)).toBe(false);
    expect(verifyRenderRequestSignature('job-1:run-1', '', SECRET)).toBe(false);

    const validSig = signHmac('job-1:run-1', SECRET);
    expect(verifyRenderRequestSignature('job-1:run-1', validSig, SECRET)).toBe(true);
    expect(verifyRenderRequestSignature('job-2:run-1', validSig, SECRET)).toBe(false);

    const manifest = await buildSignedRenderManifest(
      {
        jobId: 'job-1',
        renderRunId: 'run-1',
        creatorId: 'c1',
        mode: 'product_promo',
        audioMode: 'silent_or_native',
        renderKind: 'full',
        scenes: [],
        subtitles: [],
      },
      {
        createSignedDownloadUrl: async (p) => `https://signed.dl/${p}`,
        createSignedUploadUrl: async (p) => `https://signed.up/${p}`,
      },
    );
    expect(manifest.uploadUrl).toContain('c1/job-1/');
    expect(JSON.stringify(manifest)).not.toContain('SERVICE_ROLE');
  });

  it('rejects cross-creator or traversal paths inside buildSignedRenderManifest', async () => {
    await expect(
      buildSignedRenderManifest(
        {
          jobId: 'job-1',
          renderRunId: 'run-1',
          creatorId: 'c1',
          mode: 'product_promo',
          audioMode: 'silent_or_native',
          renderKind: 'full',
          scenes: [
            {
              id: 's1',
              scene_index: 0,
              duration_sec: 4,
              narration_text: 'Hi',
              on_screen_text: 'Hi',
              visual_type: 'locked_product_photo',
              asset_storage_path: 'c2/product_photo/stolen.jpg',
              motion_preset: 'zoom_in',
            },
          ],
          subtitles: [],
        },
        {
          createSignedDownloadUrl: async (p) => `https://signed.dl/${p}`,
          createSignedUploadUrl: async (p) => `https://signed.up/${p}`,
        },
      ),
    ).rejects.toThrow(/creatorId|path/i);

    await expect(
      buildSignedRenderManifest(
        {
          jobId: 'job-1',
          renderRunId: 'run-1',
          creatorId: 'c1',
          mode: 'faceless_ai',
          audioMode: 'edge_tts',
          renderKind: 'full',
          scenes: [
            {
              id: 's1',
              scene_index: 0,
              duration_sec: 4,
              narration_text: 'Hi',
              on_screen_text: 'Hi',
              visual_type: 'ai_image',
              generated_media_path: 'c1/other-job/scene.jpg',
              motion_preset: 'zoom_in',
            },
          ],
          subtitles: [],
        },
        {
          createSignedDownloadUrl: async (p) => `https://signed.dl/${p}`,
          createSignedUploadUrl: async (p) => `https://signed.up/${p}`,
        },
      ),
    ).rejects.toThrow(/job/i);
  });

  it('dispatchRenderRun validates state transitions, creates run, dispatches workflow, and rolls back on failure', async () => {
    const rollbackJobStatus = vi.fn().mockResolvedValue(undefined);
    const markRenderRunFailed = vi.fn().mockResolvedValue(undefined);

    await expect(
      dispatchRenderRun(
        { actorId: CREATOR_1, effectiveCreatorId: CREATOR_1, role: 'creator', isAdminAssist: false },
        JOB_1,
        'full',
        {
          fetchOwnedJob: async () => ({
            id: JOB_1,
            creator_id: CREATOR_1,
            mode: 'product_promo',
            status: 'awaiting_visual_approval',
            final_video_path: null,
          }),
          transitionJobToRendering: async () => true,
          rollbackJobStatus,
          createRenderRun: async () => ({ id: RUN_1 }),
          markRenderRunFailed,
          triggerWorkflowDispatch: async () => {
            throw new Error('GitHub 503');
          },
          appBaseUrl: 'https://app.example.test',
        },
      ),
    ).rejects.toThrow(/GitHub 503/);

    expect(markRenderRunFailed).toHaveBeenCalledWith(RUN_1, JOB_1, CREATOR_1, expect.stringContaining('GitHub 503'));
    expect(rollbackJobStatus).toHaveBeenCalledWith(JOB_1, CREATOR_1, 'awaiting_visual_approval');
  });

  it('POST /api/jobs/[id]/render scopes to effectiveCreatorId, replaces subtitles on subtitle_only, logs Admin Assist audit, and dispatches GitHub Actions', async () => {
    const unauth = await renderPost(
      new Request(`https://app.example.test/api/jobs/${JOB_1}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ renderKind: 'full' }),
      }),
      { params: Promise.resolve({ id: JOB_1 }) },
    );
    expect(unauth.status).toBe(401);

    setSessionCookie(CREATOR_1);
    const crossOwner = await renderPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C2}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ renderKind: 'full' }),
      }),
      { params: Promise.resolve({ id: JOB_C2 }) },
    );
    expect(crossOwner.status).toBe(404);

    // Put JOB_1 in awaiting_video_approval for subtitle_only re-render under Admin Assist
    const job1 = state.jobs.get(JOB_1)!;
    job1.status = 'awaiting_video_approval';
    job1.final_video_path = `${CREATOR_1}/${JOB_1}/prev.mp4`;
    setAdminAssistCookies();

    const okRes = await renderPost(
      new Request(`https://app.example.test/api/jobs/${JOB_1}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          renderKind: 'subtitle_only',
          subtitles: [
            { segment_index: 0, start_ms: 0, end_ms: 1200, text: 'Kopi nikmat!' },
          ],
        }),
      }),
      { params: Promise.resolve({ id: JOB_1 }) },
    );
    expect(okRes.status).toBe(202);
    const json = await okRes.json();
    expect(json.renderRunId).toBeTruthy();
    expect(state.jobs.get(JOB_1)?.status).toBe('rendering_video');
    expect(state.subtitles).toHaveLength(1);
    expect(state.subtitles[0].text).toBe('Kopi nikmat!');
    expect(state.auditLogs).toHaveLength(1);
    expect(state.auditLogs[0].action).toBe('content_job.render');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(String(mockFetch.mock.calls[0][0])).toContain('/actions/workflows/render-video.yml/dispatches');
  });

  it('GET /api/internal/render-manifest verifies X-Render-Signature, returns single-job signed URLs only, and POST /api/internal/render-callback enforces HMAC + path checks + idempotency', async () => {
    const job1 = state.jobs.get(JOB_1)!;
    job1.status = 'rendering_video';
    state.renderRuns.set(RUN_1, {
      id: RUN_1,
      job_id: JOB_1,
      creator_id: CREATOR_1,
      runner: 'github_actions',
      render_kind: 'full',
      external_run_id: null,
      status: 'queued',
      estimated_cost_idr: 0,
      logs_excerpt: null,
      started_at: null,
      finished_at: null,
      created_at: new Date().toISOString(),
    });

    // Reject missing or tampered manifest signature
    const badManifest = await manifestGet(
      new Request(`https://app.example.test/api/internal/render-manifest?job_id=${JOB_1}&render_run_id=${RUN_1}`, {
        headers: { 'x-render-signature': 'deadbeef' },
      }),
    );
    expect(badManifest.status).toBe(401);

    const manifestSig = signHmac(`${JOB_1}:${RUN_1}`, SECRET);
    const okManifest = await manifestGet(
      new Request(`https://app.example.test/api/internal/render-manifest?job_id=${JOB_1}&render_run_id=${RUN_1}`, {
        headers: { 'x-render-signature': manifestSig },
      }),
    );
    expect(okManifest.status).toBe(200);
    const manifestJson = await okManifest.json();
    expect(manifestJson.jobId).toBe(JOB_1);
    expect(manifestJson.creatorId).toBe(CREATOR_1);
    expect(manifestJson.scenes).toHaveLength(1);
    expect(manifestJson.scenes[0].downloadUrl).toContain(`${CREATOR_1}/product_photo/${ASSET_1}.jpg`);
    expect(manifestJson.uploadUrl).toContain(`${CREATOR_1}/${JOB_1}/`);
    expect(JSON.stringify(manifestJson)).not.toContain('SUPER_SECRET_SERVICE_ROLE_KEY');
    expect(JSON.stringify(manifestJson)).not.toContain(JOB_C2);
    expect(state.renderRuns.get(RUN_1)?.status).toBe('running');

    // Reject invalid callback HMAC signature
    const badCallbackBody = JSON.stringify({
      job_id: JOB_1,
      render_run_id: RUN_1,
      status: 'succeeded',
      video_path: `${CREATOR_1}/${JOB_1}/final.mp4`,
    });
    const badCb = await callbackPost(
      new Request('https://app.example.test/api/internal/render-callback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-render-signature': 'bad' },
        body: badCallbackBody,
      }),
    );
    expect(badCb.status).toBe(401);

    // Reject cross-creator video_path even with valid HMAC
    const crossPathBody = JSON.stringify({
      job_id: JOB_1,
      render_run_id: RUN_1,
      status: 'succeeded',
      video_path: `${CREATOR_2}/${JOB_1}/stolen.mp4`,
    });
    const crossPathCb = await callbackPost(
      new Request('https://app.example.test/api/internal/render-callback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-render-signature': signHmac(crossPathBody, SECRET),
        },
        body: crossPathBody,
      }),
    );
    expect(crossPathCb.status).toBe(400);

    // Valid callback updates run, job -> awaiting_video_approval, and subtitles
    const okBody = JSON.stringify({
      job_id: JOB_1,
      render_run_id: RUN_1,
      status: 'succeeded',
      video_path: `${CREATOR_1}/${JOB_1}/abcdef0123456789abcdef0123456789.mp4`,
      duration_sec: 12.5,
      subtitles_json: [
        { segment_index: 0, start_ms: 0, end_ms: 1500, text: 'Kopi mantap!' },
      ],
    });
    const okCb = await callbackPost(
      new Request('https://app.example.test/api/internal/render-callback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-render-signature': signHmac(okBody, SECRET),
        },
        body: okBody,
      }),
    );
    expect(okCb.status).toBe(200);
    expect(state.renderRuns.get(RUN_1)?.status).toBe('succeeded');
    expect(state.jobs.get(JOB_1)?.status).toBe('awaiting_video_approval');
    expect(state.jobs.get(JOB_1)?.final_video_path).toBe(
      `${CREATOR_1}/${JOB_1}/abcdef0123456789abcdef0123456789.mp4`,
    );

    // Idempotent replay on already-completed run leaves state unchanged
    const replayCb = await callbackPost(
      new Request('https://app.example.test/api/internal/render-callback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-render-signature': signHmac(okBody, SECRET),
        },
        body: okBody,
      }),
    );
    expect(replayCb.status).toBe(200);
    expect((await replayCb.json()).idempotent).toBe(true);
  });

  it('workflow .github/workflows/render-video.yml passes ONLY RENDER_CALLBACK_SECRET and never admin keys', () => {
    const yml = readFileSync('.github/workflows/render-video.yml', 'utf8');
    expect(yml).toContain('workflow_dispatch');
    expect(yml).toContain('RENDER_CALLBACK_SECRET');
    expect(yml).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
    expect(yml).not.toContain('TOKEN_ENCRYPTION_KEY');
    expect(yml).not.toContain('GEMINI_API_KEY');
    expect(yml).not.toContain('TELEGRAM_BOT_TOKEN');
    expect(yml).not.toContain('APP_SIGNING_SECRET');
    expect(yml).not.toContain('CRON_SECRET');
  });

  it('guards against duplicate active render runs, invalid subtitle_only state, vlog post-upload dispatch, untrusted callback video_url, and failure callbacks', async () => {
    setSessionCookie(CREATOR_1);

    // 409 when subtitle_only is requested without an existing final_video_path
    const noBaseRes = await renderPost(
      new Request(`https://app.example.test/api/jobs/${JOB_1}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ renderKind: 'subtitle_only' }),
      }),
      { params: Promise.resolve({ id: JOB_1 }) },
    );
    expect(noBaseRes.status).toBe(409);

    // 202 when vlog_affiliate is already in rendering_video post-/inputs upload with no active render_runs row
    const vlogJobId = '55555555-5555-4555-8555-555555555599';
    state.jobs.set(
      vlogJobId,
      makeJob({
        id: vlogJobId,
        creator_id: CREATOR_1,
        mode: 'vlog_affiliate',
        status: 'rendering_video',
      }),
    );
    state.inputs.push({
      id: '99999999-2222-4222-8222-000000000001',
      job_id: vlogJobId,
      creator_id: CREATOR_1,
      input_type: 'vlog_take',
      storage_path: `${CREATOR_1}/${vlogJobId}/vlog.mp4`,
      mime_type: 'video/mp4',
      file_size_bytes: 1024,
      deleted_at: null,
      created_at: new Date().toISOString(),
    });

    const vlogDispatch = await renderPost(
      new Request(`https://app.example.test/api/jobs/${vlogJobId}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ renderKind: 'full' }),
      }),
      { params: Promise.resolve({ id: vlogJobId }) },
    );
    expect(vlogDispatch.status).toBe(202);
    const { renderRunId: vlogRunId } = await vlogDispatch.json();

    // Duplicate dispatch while active run exists is rejected with 409
    const dupDispatch = await renderPost(
      new Request(`https://app.example.test/api/jobs/${vlogJobId}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ renderKind: 'full' }),
      }),
      { params: Promise.resolve({ id: vlogJobId }) },
    );
    expect(dupDispatch.status).toBe(409);

    // Callback rejects external video_url host even when path suffix matches
    const evilUrlBody = JSON.stringify({
      job_id: vlogJobId,
      render_run_id: vlogRunId,
      status: 'succeeded',
      video_path: `${CREATOR_1}/${vlogJobId}/out.mp4`,
      video_url: `https://evil.example.com/${CREATOR_1}/${vlogJobId}/out.mp4`,
    });
    const evilUrlRes = await callbackPost(
      new Request('https://app.example.test/api/internal/render-callback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-render-signature': signHmac(evilUrlBody, SECRET),
        },
        body: evilUrlBody,
      }),
    );
    expect(evilUrlRes.status).toBe(400);

    // Failure callback sets status=failed and last_failed_stage=rendering_video
    const failBody = JSON.stringify({
      job_id: vlogJobId,
      render_run_id: vlogRunId,
      status: 'failed',
      error_message: 'FFmpeg exited with code 1',
    });
    const failRes = await callbackPost(
      new Request('https://app.example.test/api/internal/render-callback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-render-signature': signHmac(failBody, SECRET),
        },
        body: failBody,
      }),
    );
    expect(failRes.status).toBe(200);
    expect(state.renderRuns.get(vlogRunId)?.status).toBe('failed');
    expect(state.jobs.get(vlogJobId)?.status).toBe('failed');
    expect(state.jobs.get(vlogJobId)?.last_failed_stage).toBe('rendering_video');
    expect(state.jobs.get(vlogJobId)?.error_message).toBe('FFmpeg exited with code 1');
  });

  it('does not replace subtitles if transitionJobToRendering fails and restores failure metadata & subtitles on dispatch rollback', async () => {
    const replaceSubtitlesSpy = vi.fn();
    await expect(
      dispatchRenderRun(
        { actorId: CREATOR_1, effectiveCreatorId: CREATOR_1, role: 'creator', isAdminAssist: false },
        JOB_1,
        'subtitle_only',
        {
          fetchOwnedJob: async () => ({
            id: JOB_1,
            creator_id: CREATOR_1,
            mode: 'product_promo',
            status: 'awaiting_video_approval',
            final_video_path: `${CREATOR_1}/${JOB_1}/prev.mp4`,
          }),
          subtitles: [{ segment_index: 0, start_ms: 0, end_ms: 500, text: 'Should not write' }],
          replaceSubtitles: replaceSubtitlesSpy,
          transitionJobToRendering: async () => false,
          createRenderRun: async () => ({ id: RUN_1 }),
          triggerWorkflowDispatch: async () => undefined,
          appBaseUrl: 'https://app.example.test',
        },
      ),
    ).rejects.toThrow(/berubah|konflik|antrean/i);
    expect(replaceSubtitlesSpy).not.toHaveBeenCalled();

    // Rollback from failed status preserves prior last_failed_stage and error_message
    const job1 = state.jobs.get(JOB_1)!;
    job1.status = 'failed';
    job1.last_failed_stage = 'rendering_video';
    job1.error_message = 'Previous FFmpeg OOM';
    const originalSubText = state.subtitles[0].text;
    mockFetch.mockResolvedValueOnce(new Response('gh down', { status: 502 }));
    setSessionCookie(CREATOR_1);

    const retryDispatchRes = await renderPost(
      new Request(`https://app.example.test/api/jobs/${JOB_1}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          renderKind: 'full',
          subtitles: [{ segment_index: 0, start_ms: 0, end_ms: 900, text: 'Should rollback' }],
        }),
      }),
      { params: Promise.resolve({ id: JOB_1 }) },
    );
    expect(retryDispatchRes.status).toBe(500);
    expect(state.jobs.get(JOB_1)?.status).toBe('failed');
    expect(state.jobs.get(JOB_1)?.last_failed_stage).toBe('rendering_video');
    expect(state.jobs.get(JOB_1)?.error_message).toBe('Previous FFmpeg OOM');
    expect(state.subtitles[0].text).toBe(originalSubText);
  });

  it('rejects cross-bucket video_url on same origin and prevents split-brain on callback DB errors', async () => {
    const job1 = state.jobs.get(JOB_1)!;
    const run2Id = '77777777-7777-4777-8777-777777777772';
    job1.status = 'rendering_video';
    state.renderRuns.set(run2Id, {
      id: run2Id,
      job_id: JOB_1,
      creator_id: CREATOR_1,
      runner: 'github_actions',
      render_kind: 'full',
      external_run_id: null,
      status: 'running',
      estimated_cost_idr: 0,
      logs_excerpt: null,
      started_at: new Date().toISOString(),
      finished_at: null,
      created_at: new Date().toISOString(),
    });

    // Cross-bucket video_url on the same Supabase origin must be rejected (400)
    const crossBucketBody = JSON.stringify({
      job_id: JOB_1,
      render_run_id: run2Id,
      status: 'succeeded',
      video_path: `${CREATOR_1}/${JOB_1}/final.mp4`,
      video_url: `https://demo.supabase.co/storage/v1/object/public/other-bucket/${CREATOR_1}/${JOB_1}/final.mp4`,
    });
    const crossBucketRes = await callbackPost(
      new Request('https://app.example.test/api/internal/render-callback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-render-signature': signHmac(crossBucketBody, SECRET),
        },
        body: crossBucketBody,
      }),
    );
    expect(crossBucketRes.status).toBe(400);

    // Split-brain prevention on succeeded callback: DB error on content_jobs leaves render_runs non-terminal
    state.failNextJobUpdate = true;
    const validCbBody = JSON.stringify({
      job_id: JOB_1,
      render_run_id: run2Id,
      status: 'succeeded',
      video_path: `${CREATOR_1}/${JOB_1}/final.mp4`,
      duration_sec: 10,
    });
    const firstAttempt = await callbackPost(
      new Request('https://app.example.test/api/internal/render-callback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-render-signature': signHmac(validCbBody, SECRET),
        },
        body: validCbBody,
      }),
    );
    expect(firstAttempt.status).toBe(500);
    expect(state.renderRuns.get(run2Id)?.status).toBe('running');
    expect(state.jobs.get(JOB_1)?.status).toBe('rendering_video');

    const retryAttempt = await callbackPost(
      new Request('https://app.example.test/api/internal/render-callback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-render-signature': signHmac(validCbBody, SECRET),
        },
        body: validCbBody,
      }),
    );
    expect(retryAttempt.status).toBe(200);
    const retryJson = await retryAttempt.json();
    expect(retryJson.idempotent).toBe(false);
    expect(state.renderRuns.get(run2Id)?.status).toBe('succeeded');
    expect(state.jobs.get(JOB_1)?.status).toBe('awaiting_video_approval');

    // Split-brain prevention on failed callback: DB error on content_jobs leaves render_runs non-terminal
    const run3Id = '77777777-7777-4777-8777-777777777773';
    state.jobs.get(JOB_1)!.status = 'rendering_video';
    state.renderRuns.set(run3Id, {
      id: run3Id,
      job_id: JOB_1,
      creator_id: CREATOR_1,
      runner: 'github_actions',
      render_kind: 'full',
      external_run_id: null,
      status: 'running',
      estimated_cost_idr: 0,
      logs_excerpt: null,
      started_at: new Date().toISOString(),
      finished_at: null,
      created_at: new Date().toISOString(),
    });
    state.failNextJobUpdate = true;
    const failCbBody = JSON.stringify({
      job_id: JOB_1,
      render_run_id: run3Id,
      status: 'failed',
      error_message: 'Encoder crashed',
    });
    const firstFailAttempt = await callbackPost(
      new Request('https://app.example.test/api/internal/render-callback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-render-signature': signHmac(failCbBody, SECRET),
        },
        body: failCbBody,
      }),
    );
    expect(firstFailAttempt.status).toBe(500);
    expect(state.renderRuns.get(run3Id)?.status).toBe('running');
    expect(state.jobs.get(JOB_1)?.status).toBe('rendering_video');

    const retryFailAttempt = await callbackPost(
      new Request('https://app.example.test/api/internal/render-callback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-render-signature': signHmac(failCbBody, SECRET),
        },
        body: failCbBody,
      }),
    );
    expect(retryFailAttempt.status).toBe(200);
    expect((await retryFailAttempt.json()).idempotent).toBe(false);
    expect(state.renderRuns.get(run3Id)?.status).toBe('failed');
    expect(state.jobs.get(JOB_1)?.status).toBe('failed');
    expect(state.jobs.get(JOB_1)?.last_failed_stage).toBe('rendering_video');
  });

  it('marks post-vlog-upload job failed with last_failed_stage=rendering_video when render dispatch fails while previousStatus is rendering_video', async () => {
    setSessionCookie(CREATOR_1);
    const vlogPostUploadJobId = '55555555-5555-4555-8555-555555555595';
    state.jobs.set(
      vlogPostUploadJobId,
      makeJob({
        id: vlogPostUploadJobId,
        creator_id: CREATOR_1,
        mode: 'vlog_affiliate',
        status: 'rendering_video',
      }),
    );
    state.inputs.push({
      id: '99999999-2222-4222-8222-000000000095',
      job_id: vlogPostUploadJobId,
      creator_id: CREATOR_1,
      input_type: 'vlog_take',
      storage_path: `${CREATOR_1}/${vlogPostUploadJobId}/vlog.mp4`,
      mime_type: 'video/mp4',
      file_size_bytes: 4096,
      deleted_at: null,
      created_at: new Date().toISOString(),
    });

    mockFetch.mockResolvedValueOnce(new Response('GitHub 502', { status: 502 }));

    const res = await renderPost(
      new Request(`https://app.example.test/api/jobs/${vlogPostUploadJobId}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ renderKind: 'full' }),
      }),
      { params: Promise.resolve({ id: vlogPostUploadJobId }) },
    );

    expect(res.status).toBe(500);
    expect(state.jobs.get(vlogPostUploadJobId)?.status).toBe('failed');
    expect(state.jobs.get(vlogPostUploadJobId)?.last_failed_stage).toBe('rendering_video');
  });

  it('forwards validated transitionPreset and motionTemplate through /render dispatch into signed render-manifest', async () => {
    setSessionCookie(CREATOR_1);

    // Invalid transitionPreset is rejected with 400
    const badRes = await renderPost(
      new Request(`https://app.example.test/api/jobs/${JOB_1}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          renderKind: 'full',
          transitionPreset: 'explode_3d',
        }),
      }),
      { params: Promise.resolve({ id: JOB_1 }) },
    );
    expect(badRes.status).toBe(400);

    // Valid transitionPreset and motionTemplate are appended to workflow_dispatch manifest_url
    const okRes = await renderPost(
      new Request(`https://app.example.test/api/jobs/${JOB_1}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          renderKind: 'full',
          transitionPreset: 'slideleft',
          motionTemplate: 'promo_price_drop',
        }),
      }),
      { params: Promise.resolve({ id: JOB_1 }) },
    );
    expect(okRes.status).toBe(202);
    const { renderRunId } = await okRes.json();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const dispatchBody = JSON.parse(String(mockFetch.mock.calls[0][1]?.body ?? '{}')) as {
      inputs?: { manifest_url?: string };
    };
    const manifestUrl = dispatchBody.inputs?.manifest_url ?? '';
    expect(manifestUrl).toContain('transition=slideleft');
    expect(manifestUrl).toContain('motion_template=promo_price_drop');

    // GET /api/internal/render-manifest parses them cleanly into the signed manifest
    const sig = signHmac(`${JOB_1}:${renderRunId}`, SECRET);
    const manifestRes = await manifestGet(
      new Request(manifestUrl, {
        headers: { 'x-render-signature': sig },
      }),
    );
    expect(manifestRes.status).toBe(200);
    const manifest = await manifestRes.json();
    expect(manifest.transitionPreset).toBe('slideleft');
    expect(manifest.motionTemplate).toBe('promo_price_drop');

    // Unknown query param values are safely ignored without error
    const ignoredRes = await manifestGet(
      new Request(
        `https://app.example.test/api/internal/render-manifest?job_id=${JOB_1}&render_run_id=${renderRunId}&transition=bogus&motion_template=bogus`,
        {
          headers: { 'x-render-signature': sig },
        },
      ),
    );
    expect(ignoredRes.status).toBe(200);
    const ignoredManifest = await ignoredRes.json();
    expect(ignoredManifest.transitionPreset).toBeUndefined();
    expect(ignoredManifest.motionTemplate).toBeUndefined();
  });

  it('validates and forwards user-selected fontPreset, textSize, accentColor, and subtitleColor via signed manifest URL', async () => {
    setSessionCookie(CREATOR_1);

    const invalidColorRes = await renderPost(
      new Request(`https://app.example.test/api/jobs/${JOB_1}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          renderKind: 'full',
          accentColor: 'javascript:alert(1)',
        }),
      }),
      { params: Promise.resolve({ id: JOB_1 }) },
    );
    expect(invalidColorRes.status).toBe(400);

    const mockFetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', mockFetch);

    const okRes = await renderPost(
      new Request(`https://app.example.test/api/jobs/${JOB_1}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          renderKind: 'full',
          transitionPreset: 'fade',
          motionTemplate: 'editorial_quote',
          fontPreset: 'editorial_serif',
          textSize: 'lg',
          accentColor: '#0EA5E9',
          subtitleColor: '#4ADE80',
        }),
      }),
      { params: Promise.resolve({ id: JOB_1 }) },
    );
    expect(okRes.status).toBe(202);
    const { renderRunId } = await okRes.json();

    const dispatchBody = JSON.parse(String(mockFetch.mock.calls[0][1]?.body ?? '{}')) as {
      inputs?: { manifest_url?: string };
    };
    const manifestUrl = dispatchBody.inputs?.manifest_url ?? '';
    expect(manifestUrl).toContain('font=editorial_serif');
    expect(manifestUrl).toContain('text_size=lg');
    expect(manifestUrl).toContain('accent_color=%230EA5E9');
    expect(manifestUrl).toContain('subtitle_color=%234ADE80');

    const sig = signHmac(`${JOB_1}:${renderRunId}`, SECRET);
    const manifestRes = await manifestGet(
      new Request(manifestUrl, {
        headers: { 'x-render-signature': sig },
      }),
    );
    expect(manifestRes.status).toBe(200);
    const manifest = await manifestRes.json();
    expect(manifest.fontPreset).toBe('editorial_serif');
    expect(manifest.textSize).toBe('lg');
    expect(manifest.accentColor).toBe('#0EA5E9');
    expect(manifest.subtitleColor).toBe('#4ADE80');

    const bogusStyleRes = await manifestGet(
      new Request(
        `https://app.example.test/api/internal/render-manifest?job_id=${JOB_1}&render_run_id=${renderRunId}&font=comic_sans&text_size=huge&accent_color=red`,
        {
          headers: { 'x-render-signature': sig },
        },
      ),
    );
    expect(bogusStyleRes.status).toBe(200);
    const bogusManifest = await bogusStyleRes.json();
    expect(bogusManifest.fontPreset).toBeUndefined();
    expect(bogusManifest.textSize).toBeUndefined();
    expect(bogusManifest.accentColor).toBeUndefined();
  });
});

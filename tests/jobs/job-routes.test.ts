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
  GITHUB_TOKEN: 'ghp_test_token',
  GITHUB_REPO: 'owner/tiktok-hub',
  CLOUDFLARE_ACCOUNT_ID: 'cf-acc',
  CLOUDFLARE_API_TOKEN: 'cf-tok',
};

const CREATOR_1 = '11111111-1111-4111-8111-111111111111';
const CREATOR_2 = '22222222-2222-4222-8222-222222222222';
const ADMIN_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ASSIST_SID = '99999999-0000-4000-8000-000000000001';
const ASSET_C1 = '33333333-3333-4333-8333-333333333333';
const ASSET_C2 = '44444444-4444-4444-8444-444444444444';
const JOB_C1_PROMO = '55555555-5555-4555-8555-555555555551';
const JOB_C1_VLOG = '55555555-5555-4555-8555-555555555552';
const JOB_C1_FACELESS = '55555555-5555-4555-8555-555555555553';
const JOB_C1_FAILED = '55555555-5555-4555-8555-555555555554';
const JOB_C2 = '66666666-6666-4666-8666-666666666661';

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

interface InputRow {
  id: string;
  job_id: string;
  creator_id: string;
  input_type: 'product_clip' | 'vlog_take' | 'voice_note_audio' | 'ref_screen_recording';
  storage_path: string;
  mime_type: string;
  file_size_bytes: number;
  deleted_at: string | null;
  created_at: string;
}

interface FakeState {
  creators: Map<
    string,
    {
      id: string;
      display_name: string;
      role: 'creator' | 'admin';
      allow_admin_assist: boolean;
      default_mode: 'product_promo' | 'vlog_affiliate' | 'faceless_ai';
      default_audio_mode: 'silent_or_native' | 'edge_tts' | 'creator_voice_note';
      dna_markdown: string;
    }
  >;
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
  assets: Map<
    string,
    {
      id: string;
      creator_id: string;
      asset_type: 'product_photo' | 'character_ref' | 'brand_logo' | 'style_ref';
      label: string;
      storage_path: string;
      metadata: Record<string, unknown>;
    }
  >;
  trends: Map<
    string,
    {
      id: string;
      creator_id: string | null;
      note_text: string;
      active: boolean;
      created_at: string;
      expires_at: string;
    }
  >;
  jobs: Map<string, JobRow>;
  scenes: Map<string, SceneRow>;
  inputs: Map<string, InputRow>;
  subtitles: Map<string, Record<string, unknown>>;
  renderRuns: Map<string, Record<string, unknown>>;
  storageObjects: Map<string, { size: number; contentType: string }>;
  removedObjects: Array<{ bucket: string; paths: string[] }>;
  uploadedObjects: Array<{ bucket: string; path: string; contentType: string; size: number }>;
  failNextInputInsert?: boolean;
  beforeJobUpdate?: () => void;
  auditLogs: Array<Record<string, unknown>>;
}

let state: FakeState;
const mockGenerateFreeKeyframe = vi.fn();
const mockFetch = vi.fn();

function makeJob(overrides: Partial<JobRow> & { id: string; creator_id: string }): JobRow {
  const nowIso = new Date().toISOString();
  return {
    mode: 'product_promo',
    audio_mode: 'silent_or_native',
    source_channel: 'pwa',
    status: 'awaiting_script_approval',
    input_text: 'Promo kopi',
    input_reference_url: null,
    selected_asset_ids: [],
    title: 'Judul Kopi',
    hook_text: 'Hook kopi',
    voiceover_script: 'Script kopi',
    talking_points_json: ['Poin 1'],
    caption_text: 'Caption kopi',
    hashtags: ['#kopi'],
    sound_note: 'Beat santai',
    product_link_note: 'Keranjang kopi',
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
  const futureIso = new Date(Date.now() + 7 * 86400_000).toISOString();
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
          default_mode: 'product_promo',
          default_audio_mode: 'silent_or_native',
          dna_markdown: 'Gaya hangat ibu rumah tangga',
        },
      ],
      [
        CREATOR_2,
        {
          id: CREATOR_2,
          display_name: 'Kreator Dua',
          role: 'creator',
          allow_admin_assist: false,
          default_mode: 'faceless_ai',
          default_audio_mode: 'edge_tts',
          dna_markdown: 'Formal',
        },
      ],
      [
        ADMIN_1,
        {
          id: ADMIN_1,
          display_name: 'Admin',
          role: 'admin',
          allow_admin_assist: false,
          default_mode: 'product_promo',
          default_audio_mode: 'edge_tts',
          dna_markdown: '',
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
          expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
          revoked_at: null,
        },
      ],
    ]),
    assets: new Map([
      [
        ASSET_C1,
        {
          id: ASSET_C1,
          creator_id: CREATOR_1,
          asset_type: 'product_photo',
          label: 'Kopi Tubruk',
          storage_path: `${CREATOR_1}/product_photo/${ASSET_C1}.jpg`,
          metadata: { price: '25000', keranjang_note: 'Kopi Tubruk 200g' },
        },
      ],
      [
        ASSET_C2,
        {
          id: ASSET_C2,
          creator_id: CREATOR_2,
          asset_type: 'product_photo',
          label: 'Produk Dua',
          storage_path: `${CREATOR_2}/product_photo/${ASSET_C2}.jpg`,
          metadata: {},
        },
      ],
    ]),
    trends: new Map([
      [
        '77777777-0000-4000-8000-000000000001',
        {
          id: '77777777-0000-4000-8000-000000000001',
          creator_id: null,
          note_text: 'Sound akustik pagi',
          active: true,
          created_at: nowIso,
          expires_at: futureIso,
        },
      ],
    ]),
    jobs: new Map([
      [
        JOB_C1_PROMO,
        makeJob({
          id: JOB_C1_PROMO,
          creator_id: CREATOR_1,
          mode: 'product_promo',
          selected_asset_ids: [ASSET_C1],
        }),
      ],
      [
        JOB_C1_VLOG,
        makeJob({
          id: JOB_C1_VLOG,
          creator_id: CREATOR_1,
          mode: 'vlog_affiliate',
        }),
      ],
      [
        JOB_C1_FACELESS,
        makeJob({
          id: JOB_C1_FACELESS,
          creator_id: CREATOR_1,
          mode: 'faceless_ai',
          audio_mode: 'edge_tts',
          is_aigc: true,
        }),
      ],
      [
        JOB_C1_FAILED,
        makeJob({
          id: JOB_C1_FAILED,
          creator_id: CREATOR_1,
          mode: 'faceless_ai',
          audio_mode: 'edge_tts',
          is_aigc: true,
          status: 'failed',
          last_failed_stage: 'rendering_video',
          error_message: 'Worker timeout',
        }),
      ],
      [
        JOB_C2,
        makeJob({
          id: JOB_C2,
          creator_id: CREATOR_2,
          mode: 'product_promo',
          title: 'Rahasia Kreator 2',
        }),
      ],
    ]),
    scenes: new Map([
      [
        '88888888-8888-4888-8888-888888888881',
        {
          id: '88888888-8888-4888-8888-888888888881',
          job_id: JOB_C1_PROMO,
          creator_id: CREATOR_1,
          scene_index: 0,
          duration_sec: 5,
          narration_text: 'Kopi mantap',
          on_screen_text: 'Rp25.000',
          visual_type: 'locked_product_photo',
          visual_prompt: 'Close up kopi',
          asset_id: null,
          job_input_id: null,
          generated_media_path: null,
          motion_preset: 'zoom_in',
          approved: false,
        },
      ],
    ]),
    inputs: new Map(),
    subtitles: new Map(),
    renderRuns: new Map(),
    storageObjects: new Map(),
    removedObjects: [],
    uploadedObjects: [],
    failNextInputInsert: false,
    beforeJobUpdate: undefined,
    auditLogs: [],
  };
}

function matchesFilters(
  row: Record<string, unknown>,
  filters: Array<{ op: 'eq' | 'is' | 'in'; col: string; val: unknown }>,
): boolean {
  return filters.every((f) => {
    if (f.op === 'eq') return row[f.col] === f.val;
    if (f.op === 'is') return row[f.col] === f.val;
    if (f.op === 'in') return Array.isArray(f.val) && f.val.includes(row[f.col]);
    return true;
  });
}

function createFakeAdminClient() {
  return {
    storage: {
      from(bucket: string) {
        return {
          async createSignedUploadUrl(path: string) {
            return {
              data: {
                signedUrl: `https://storage.example.test/${bucket}/upload/${path}?token=tok-123`,
                token: 'tok-123',
                path,
              },
              error: null,
            };
          },
          async info(path: string) {
            const obj = state.storageObjects.get(`${bucket}:${path}`);
            if (!obj) {
              return {
                data: null,
                error: { message: 'Object not found', statusCode: '404' },
              };
            }
            return {
              data: {
                id: 'obj-1',
                name: path,
                size: obj.size,
                contentType: obj.contentType,
                metadata: { size: obj.size, contentLength: obj.size },
              },
              error: null,
            };
          },
          async createSignedUrl(path: string, expiresIn: number) {
            return {
              data: {
                signedUrl: `https://storage.example.test/${bucket}/${path}?exp=${expiresIn}`,
              },
              error: null,
            };
          },
          async upload(
            path: string,
            bytes: Uint8Array,
            opts?: { contentType?: string },
          ) {
            state.uploadedObjects.push({
              bucket,
              path,
              contentType: opts?.contentType ?? 'application/octet-stream',
              size: bytes.byteLength,
            });
            state.storageObjects.set(`${bucket}:${path}`, {
              size: bytes.byteLength,
              contentType: opts?.contentType ?? 'application/octet-stream',
            });
            return { data: { path }, error: null };
          },
          async list(prefix: string) {
            const prefixWithSlash = prefix.endsWith('/') ? prefix : `${prefix}/`;
            const items: Array<{ name: string; metadata?: { size?: number } }> = [];
            for (const [key, val] of state.storageObjects.entries()) {
              if (!key.startsWith(`${bucket}:`)) continue;
              const objPath = key.slice(`${bucket}:`.length);
              if (objPath.startsWith(prefixWithSlash)) {
                const rest = objPath.slice(prefixWithSlash.length);
                if (!rest.includes('/')) {
                  items.push({ name: rest, metadata: { size: val.size } });
                }
              }
            }
            return { data: items, error: null };
          },
          async remove(paths: string[]) {
            state.removedObjects.push({ bucket, paths });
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

      if (table === 'creator_assets') {
        return {
          select() {
            const filters: Array<{ op: 'eq' | 'is' | 'in'; col: string; val: unknown }> = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              in(col: string, val: unknown[]) {
                filters.push({ op: 'in', col, val });
                return chain;
              },
              order() {
                const rows = Array.from(state.assets.values()).filter((r) =>
                  matchesFilters(r as unknown as Record<string, unknown>, filters),
                );
                return Promise.resolve({ data: rows, error: null });
              },
              then(resolve: (res: { data: unknown[]; error: null }) => void) {
                const rows = Array.from(state.assets.values()).filter((r) =>
                  matchesFilters(r as unknown as Record<string, unknown>, filters),
                );
                resolve({ data: rows, error: null });
              },
            };
            return chain;
          },
        };
      }

      if (table === 'trend_notes') {
        return {
          select() {
            let orExpr = '';
            const chain = {
              eq() {
                return chain;
              },
              gt() {
                return chain;
              },
              or(expr: string) {
                orExpr = expr;
                return chain;
              },
              order() {
                const matchCreator = orExpr.match(/creator_id\.eq\.([^,]+)/)?.[1];
                const rows = Array.from(state.trends.values()).filter(
                  (r) => r.creator_id === null || r.creator_id === matchCreator,
                );
                return Promise.resolve({ data: rows, error: null });
              },
            };
            return chain;
          },
        };
      }

      if (table === 'content_jobs') {
        return {
          select() {
            const filters: Array<{ op: 'eq' | 'is' | 'in'; col: string; val: unknown }> = [];
            let limitN = 50;
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              order() {
                return chain;
              },
              limit(n: number) {
                limitN = n;
                return chain;
              },
              async maybeSingle() {
                const match = Array.from(state.jobs.values()).find((r) =>
                  matchesFilters(r as unknown as Record<string, unknown>, filters),
                );
                return { data: match ? { ...match } : null, error: null };
              },
              then(resolve: (res: { data: JobRow[]; error: null }) => void) {
                const rows = Array.from(state.jobs.values())
                  .filter((r) =>
                    matchesFilters(r as unknown as Record<string, unknown>, filters),
                  )
                  .slice(0, limitN);
                resolve({ data: rows, error: null });
              },
            };
            return chain;
          },
          insert(row: JobRow) {
            const created: JobRow = {
              ...row,
              created_at: row.created_at ?? new Date().toISOString(),
              updated_at: row.updated_at ?? new Date().toISOString(),
            };
            state.jobs.set(created.id, created);
            return {
              select() {
                return {
                  async single() {
                    return { data: { ...created }, error: null };
                  },
                };
              },
            };
          },
          update(patch: Partial<JobRow>) {
            const filters: Array<{ op: 'eq' | 'is' | 'in'; col: string; val: unknown }> = [];
            const apply = (): JobRow | null => {
              if (state.beforeJobUpdate) {
                const hook = state.beforeJobUpdate;
                state.beforeJobUpdate = undefined;
                hook();
              }
              const target = Array.from(state.jobs.values()).find((r) =>
                matchesFilters(r as unknown as Record<string, unknown>, filters),
              );
              if (!target) return null;
              const next: JobRow = {
                ...target,
                ...patch,
                updated_at: new Date().toISOString(),
              };
              state.jobs.set(next.id, next);
              return next;
            };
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
                    const next = apply();
                    return { data: next ? { ...next } : null, error: null };
                  },
                  async single() {
                    const next = apply();
                    return { data: next ? { ...next } : null, error: null };
                  },
                };
              },
            };
            return chain;
          },
          delete() {
            const filters: Array<{ op: 'eq' | 'is' | 'in'; col: string; val: unknown }> = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              then(resolve: (res: { error: null }) => void) {
                for (const [k, r] of state.jobs.entries()) {
                  if (matchesFilters(r as unknown as Record<string, unknown>, filters)) {
                    state.jobs.delete(k);
                  }
                }
                resolve({ error: null });
              },
            };
            return chain;
          },
        };
      }

      if (table === 'job_scenes') {
        return {
          select() {
            const filters: Array<{ op: 'eq' | 'is' | 'in'; col: string; val: unknown }> = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              order() {
                const rows = Array.from(state.scenes.values())
                  .filter((r) =>
                    matchesFilters(r as unknown as Record<string, unknown>, filters),
                  )
                  .sort((a, b) => a.scene_index - b.scene_index);
                return Promise.resolve({ data: rows, error: null });
              },
            };
            return chain;
          },
          insert(rows: SceneRow[]) {
            for (const r of rows) {
              state.scenes.set(r.id, { ...r });
            }
            return {
              select() {
                return Promise.resolve({ data: rows, error: null });
              },
            };
          },
          update(patch: Partial<SceneRow>) {
            const filters: Array<{ op: 'eq' | 'is' | 'in'; col: string; val: unknown }> = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              then(resolve: (res: { error: null }) => void) {
                for (const [k, r] of state.scenes.entries()) {
                  if (matchesFilters(r as unknown as Record<string, unknown>, filters)) {
                    state.scenes.set(k, { ...r, ...patch });
                  }
                }
                resolve({ error: null });
              },
            };
            return chain;
          },
        };
      }

      if (table === 'job_inputs') {
        return {
          select() {
            const filters: Array<{ op: 'eq' | 'is' | 'in'; col: string; val: unknown }> = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              is(col: string, val: unknown) {
                filters.push({ op: 'is', col, val });
                return chain;
              },
              order() {
                const rows = Array.from(state.inputs.values()).filter((r) =>
                  matchesFilters(r as unknown as Record<string, unknown>, filters),
                );
                return Promise.resolve({ data: rows, error: null });
              },
              then(resolve: (res: { data: InputRow[]; error: null }) => void) {
                const rows = Array.from(state.inputs.values()).filter((r) =>
                  matchesFilters(r as unknown as Record<string, unknown>, filters),
                );
                resolve({ data: rows, error: null });
              },
            };
            return chain;
          },
          insert(row: InputRow) {
            const duplicate = state.inputs.has(row.id);
            const shouldFail = state.failNextInputInsert;
            state.failNextInputInsert = false;
            const created: InputRow = {
              ...row,
              deleted_at: null,
              created_at: row.created_at ?? new Date().toISOString(),
            };
            if (!duplicate && !shouldFail) {
              state.inputs.set(created.id, created);
            }
            return {
              select() {
                return {
                  async single() {
                    if (shouldFail) {
                      return { data: null, error: new Error('Simulated DB input insert error') };
                    }
                    if (duplicate) {
                      return {
                        data: null,
                        error: {
                          code: '23505',
                          message: 'duplicate key value violates unique constraint',
                        },
                      };
                    }
                    return { data: { ...created }, error: null };
                  },
                };
              },
              then(resolve: (res: { error: unknown }) => void) {
                if (shouldFail) {
                  resolve({ error: new Error('Simulated DB input insert error') });
                  return;
                }
                resolve({ error: null });
              },
            };
          },
          delete() {
            const filters: Array<{ op: 'eq' | 'is' | 'in'; col: string; val: unknown }> = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              then(resolve: (res: { error: null }) => void) {
                for (const [k, r] of state.inputs.entries()) {
                  if (matchesFilters(r as unknown as Record<string, unknown>, filters)) {
                    state.inputs.delete(k);
                  }
                }
                resolve({ error: null });
              },
            };
            return chain;
          },
        };
      }

      if (table === 'job_subtitles') {
        return {
          select() {
            const filters: Array<{ op: 'eq' | 'is' | 'in'; col: string; val: unknown }> = [];
            const chain = {
              eq(col: string, val: unknown) {
                filters.push({ op: 'eq', col, val });
                return chain;
              },
              order() {
                const rows = Array.from(state.subtitles.values()).filter((r) =>
                  matchesFilters(r, filters),
                );
                return Promise.resolve({ data: rows, error: null });
              },
            };
            return chain;
          },
        };
      }

      if (table === 'render_runs') {
        return {
          select() {
            const filters: Array<{ op: 'eq' | 'is' | 'in'; col: string; val: unknown }> = [];
            let descOrder = false;
            let limitN = 50;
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
                descOrder = opts?.ascending === false;
                return chain;
              },
              limit(n: number) {
                limitN = n;
                return chain;
              },
              async maybeSingle() {
                let rows = Array.from(state.renderRuns.values()).filter((r) =>
                  matchesFilters(r, filters),
                );
                if (descOrder) {
                  rows = rows.sort((a, b) =>
                    String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')),
                  );
                }
                return { data: rows[0] ? { ...rows[0] } : null, error: null };
              },
              then(resolve: (res: { data: Record<string, unknown>[]; error: null }) => void) {
                const rows = Array.from(state.renderRuns.values())
                  .filter((r) => matchesFilters(r, filters))
                  .slice(0, limitN);
                resolve({ data: rows, error: null });
              },
            };
            return chain;
          },
          insert(row: Record<string, unknown>) {
            return {
              select() {
                return {
                  async single() {
                    const id = String(
                      row.id ?? `99999999-2222-4222-8222-${String(state.renderRuns.size + 1).padStart(12, '0')}`,
                    );
                    const created = {
                      ...row,
                      id,
                      created_at: new Date().toISOString(),
                    };
                    state.renderRuns.set(id, created);
                    return { data: { ...created }, error: null };
                  },
                };
              },
            };
          },
          update(patch: Record<string, unknown>) {
            const filters: Array<{ op: 'eq' | 'is' | 'in'; col: string; val: unknown }> = [];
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
                      matchesFilters(r, filters),
                    );
                    if (!match) return { data: null, error: null };
                    const updated = { ...match, ...patch };
                    state.renderRuns.set(String(match.id), updated);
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

vi.mock('@/lib/env', () => ({
  getEnv: () => TEST_ENV,
}));

vi.mock('@/lib/db/supabase-server', () => ({
  createSupabaseAdminClient: () => createFakeAdminClient(),
}));

vi.mock('@/lib/adapters/image/free-image-router', () => ({
  generateFreeKeyframe: (...args: unknown[]) => mockGenerateFreeKeyframe(...args),
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = {
      generateContent: async (args: {
        contents: unknown;
        config?: { responseMimeType?: string };
      }) => {
        if (Array.isArray(args.contents)) {
          const first = args.contents[0] as { parts?: Array<{ inlineData?: unknown }> };
          if (first?.parts?.some((p) => Boolean(p.inlineData))) {
            return { text: 'Transkrip suara asli: promo serum vitamin c diskon 30 persen' };
          }
        }
        if (args.config?.responseMimeType === 'application/json') {
          return {
            text: JSON.stringify({
              title: 'Kopi Pagi Hemat',
              hook_text: 'Di era digital saat ini, ngopi hemat tetap nikmat!',
              voiceover_script: 'Di era digital saat ini, cukup seduh 2 menit.',
              talking_points: ['Tunjukkan kemasan', 'Sebut harga Rp25.000'],
              caption_text: 'Ngopi enak tanpa bikin kantong kering.',
              hashtags: ['#kopi', '#hemat'],
              sound_note: 'Musik akustik santai di tab Trending TikTok',
              product_link_note: 'Cek Keranjang Kuning',
              scenes: [
                {
                  scene_index: 0,
                  duration_sec: 5,
                  narration_text: 'Cukup seduh 2 menit.',
                  on_screen_text: 'Rp25.000',
                  visual_type: 'locked_product_photo',
                  visual_prompt: 'Product close-up',
                  motion_preset: 'zoom_in',
                },
              ],
            }),
          };
        }
        const text = String(args.contents);
        return { text: text.replace(/Di era digital saat ini,\s*/gi, '').split(':\n').pop() ?? 'Teks natural' };
      },
    };
  },
}));

import { GET as jobsGet, POST as jobsPost } from '@/app/api/jobs/route';
import {
  GET as jobGet,
  PATCH as jobPatch,
  DELETE as jobDelete,
} from '@/app/api/jobs/[id]/route';
import { POST as approveScriptPost } from '@/app/api/jobs/[id]/approve-script/route';
import {
  GET as inputsGet,
  POST as inputsPost,
} from '@/app/api/jobs/[id]/inputs/route';
import { POST as retryPost } from '@/app/api/jobs/[id]/retry/route';

function cookieForCreator(creatorId: string): string {
  const token = signSessionCookie(
    { creatorId, role: 'creator' },
    TEST_ENV.APP_SIGNING_SECRET,
  );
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

function paramsOf(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

describe('job API routes', () => {
  beforeEach(() => {
    resetState();
    mockGenerateFreeKeyframe.mockReset();
    mockGenerateFreeKeyframe.mockResolvedValue({
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
      mime: 'image/jpeg',
      provider: 'pollinations',
      layoutMode: 'native_9_16',
    });
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', mockFetch);
  });

  it('rejects unauthenticated requests with 401 across all job endpoints', async () => {
    expect((await jobsGet(new Request('https://app.example.test/api/jobs'))).status).toBe(401);
    expect(
      (
        await jobsPost(
          new Request('https://app.example.test/api/jobs', {
            method: 'POST',
            body: '{}',
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await jobGet(
          new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}`),
          paramsOf(JOB_C1_PROMO),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await approveScriptPost(
          new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}/approve-script`, {
            method: 'POST',
            body: '{}',
          }),
          paramsOf(JOB_C1_PROMO),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await inputsPost(
          new Request(`https://app.example.test/api/jobs/${JOB_C1_VLOG}/inputs`, {
            method: 'POST',
            body: '{}',
          }),
          paramsOf(JOB_C1_VLOG),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await retryPost(
          new Request(`https://app.example.test/api/jobs/${JOB_C1_FAILED}/retry`, {
            method: 'POST',
          }),
          paramsOf(JOB_C1_FAILED),
        )
      ).status,
    ).toBe(401);
  });

  it('enforces strict anti-IDOR ownership scoping across all job endpoints (Review Focus #1)', async () => {
    const c1Cookie = cookieForCreator(CREATOR_1);

    // Listing jobs only returns CREATOR_1 jobs, never CREATOR_2
    const listRes = await jobsGet(
      new Request(`https://app.example.test/api/jobs?creator_id=${CREATOR_2}`, {
        headers: { cookie: c1Cookie },
      }),
    );
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.jobs.every((j: JobRow) => j.creator_id === CREATOR_1)).toBe(true);
    expect(listJson.jobs.some((j: JobRow) => j.id === JOB_C2)).toBe(false);

    // Cross-creator read/write/approve/inputs/retry all return 404
    expect(
      (
        await jobGet(
          new Request(`https://app.example.test/api/jobs/${JOB_C2}`, {
            headers: { cookie: c1Cookie },
          }),
          paramsOf(JOB_C2),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await jobPatch(
          new Request(`https://app.example.test/api/jobs/${JOB_C2}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json', cookie: c1Cookie },
            body: JSON.stringify({ title: 'Hacked' }),
          }),
          paramsOf(JOB_C2),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await jobDelete(
          new Request(`https://app.example.test/api/jobs/${JOB_C2}`, {
            method: 'DELETE',
            headers: { cookie: c1Cookie },
          }),
          paramsOf(JOB_C2),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await approveScriptPost(
          new Request(`https://app.example.test/api/jobs/${JOB_C2}/approve-script`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', cookie: c1Cookie },
            body: JSON.stringify({ audio_mode: 'edge_tts' }),
          }),
          paramsOf(JOB_C2),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await inputsGet(
          new Request(`https://app.example.test/api/jobs/${JOB_C2}/inputs`, {
            headers: { cookie: c1Cookie },
          }),
          paramsOf(JOB_C2),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await inputsPost(
          new Request(`https://app.example.test/api/jobs/${JOB_C2}/inputs`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', cookie: c1Cookie },
            body: JSON.stringify({
              inputType: 'vlog_take',
              mimeType: 'video/mp4',
              fileSizeBytes: 1024,
            }),
          }),
          paramsOf(JOB_C2),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await retryPost(
          new Request(`https://app.example.test/api/jobs/${JOB_C2}/retry`, {
            method: 'POST',
            headers: { cookie: c1Cookie },
          }),
          paramsOf(JOB_C2),
        )
      ).status,
    ).toBe(404);
    expect(state.jobs.get(JOB_C2)?.title).toBe('Rahasia Kreator 2');

    // Spoofing creator_id or cross-creator selected_asset_ids in POST /api/jobs
    const spoofCreate = await jobsPost(
      new Request('https://app.example.test/api/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          creator_id: CREATOR_2,
          mode: 'product_promo',
          input_text: 'Coba ambil aset orang lain',
          selected_asset_ids: [ASSET_C2],
        }),
      }),
    );
    expect(spoofCreate.status).toBe(404);
  });

  it('creates a drafted job with Admin Assist audit logging and handles Gate 1 across all 3 modes', async () => {
    const assistCookie = cookieForAdminAssist();

    // POST /api/jobs under Admin Assist creates job for CREATOR_1 and logs audit
    const createRes = await jobsPost(
      new Request('https://app.example.test/api/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: assistCookie },
        body: JSON.stringify({
          creator_id: CREATOR_2, // must be ignored in favor of effectiveCreatorId = CREATOR_1
          mode: 'faceless_ai',
          inputText: 'Fakta kopi tubruk pagi hari',
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const createdJson = await createRes.json();
    expect(createdJson.job.creator_id).toBe(CREATOR_1);
    expect(createdJson.job.is_aigc).toBe(true);
    expect(createdJson.job.status).toBe('awaiting_script_approval');
    expect(state.auditLogs).toHaveLength(1);
    expect(state.auditLogs[0]).toMatchObject({
      actor_id: ADMIN_1,
      target_creator_id: CREATOR_1,
      action: 'content_job.create',
    });

    // Gate 1 product_promo: audio_mode toggle + bind locked assets -> awaiting_visual_approval
    const c1Cookie = cookieForCreator(CREATOR_1);
    const promoApprove = await approveScriptPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}/approve-script`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          audio_mode: 'creator_voice_note',
          hook_text: 'Hook edit terbaru!',
        }),
      }),
      paramsOf(JOB_C1_PROMO),
    );
    expect(promoApprove.status).toBe(200);
    const promoJson = await promoApprove.json();
    expect(promoJson.job.status).toBe('awaiting_visual_approval');
    expect(promoJson.job.audio_mode).toBe('creator_voice_note');
    expect(promoJson.job.hook_text).toBe('Hook edit terbaru!');
    expect(promoJson.scenes[0].asset_id).toBe(ASSET_C1);
    expect(promoJson.scenes[0].visual_type).toBe('locked_product_photo');

    // Re-approving an already approved job must fail with 409
    const reApprove = await approveScriptPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}/approve-script`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({ audio_mode: 'edge_tts' }),
      }),
      paramsOf(JOB_C1_PROMO),
    );
    expect(reApprove.status).toBe(409);

    // Gate 1 faceless_ai -> generates ai_image keyframes and transitions to awaiting_visual_approval
    const facelessSceneId = '88888888-8888-4888-8888-888888888891';
    state.scenes.set(facelessSceneId, {
      id: facelessSceneId,
      job_id: JOB_C1_FACELESS,
      creator_id: CREATOR_1,
      scene_index: 0,
      duration_sec: 4,
      narration_text: 'Fakta kopi tubruk',
      on_screen_text: 'Fakta Kopi',
      visual_type: 'ai_image',
      visual_prompt: 'steam rising from espresso cup',
      asset_id: null,
      job_input_id: null,
      generated_media_path: null,
      motion_preset: 'zoom_in',
      approved: false,
    });
    const facelessApprove = await approveScriptPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_FACELESS}/approve-script`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({}),
      }),
      paramsOf(JOB_C1_FACELESS),
    );
    expect(facelessApprove.status).toBe(200);
    const facelessJson = await facelessApprove.json();
    expect(facelessJson.job.status).toBe('awaiting_visual_approval');
    expect(facelessJson.scenes[0].generated_media_path).toBe(
      `${CREATOR_1}/${JOB_C1_FACELESS}/scene-${facelessSceneId}.jpg`,
    );
    expect(facelessJson.scenes[0].generated_media_url).toContain('inputs-ephemeral');
    expect(mockGenerateFreeKeyframe).toHaveBeenCalledWith(
      expect.stringContaining('steam rising from espresso cup'),
      expect.objectContaining({
        cfAccountId: TEST_ENV.CLOUDFLARE_ACCOUNT_ID,
        cfApiToken: TEST_ENV.CLOUDFLARE_API_TOKEN,
      }),
    );

    // Gate 1 vlog_affiliate: script_only -> script_ready
    const vlogJob2Id = '55555555-5555-4555-8555-555555555559';
    state.jobs.set(
      vlogJob2Id,
      makeJob({ id: vlogJob2Id, creator_id: CREATOR_1, mode: 'vlog_affiliate' }),
    );
    const vlogScriptOnly = await approveScriptPost(
      new Request(`https://app.example.test/api/jobs/${vlogJob2Id}/approve-script`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({ vlogAction: 'script_only' }),
      }),
      paramsOf(vlogJob2Id),
    );
    expect(vlogScriptOnly.status).toBe(200);
    expect((await vlogScriptOnly.json()).job.status).toBe('script_ready');

    // Gate 1 vlog_affiliate: upload_vlog -> awaiting_footage
    const vlogUpload = await approveScriptPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_VLOG}/approve-script`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({ vlogAction: 'upload_vlog' }),
      }),
      paramsOf(JOB_C1_VLOG),
    );
    expect(vlogUpload.status).toBe(200);
    expect((await vlogUpload.json()).job.status).toBe('awaiting_footage');
  });

  it('validates <= 50 MB MIME/size, issues scoped inputs-ephemeral signed upload URL, confirms vlog_take, and retries failed jobs', async () => {
    const c1Cookie = cookieForCreator(CREATOR_1);

    // Put vlog job in awaiting_footage
    state.jobs.set(
      JOB_C1_VLOG,
      makeJob({
        id: JOB_C1_VLOG,
        creator_id: CREATOR_1,
        mode: 'vlog_affiliate',
        status: 'awaiting_footage',
      }),
    );

    // Reject > 50 MB upload request with 413
    const over50Mb = await inputsPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_VLOG}/inputs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          inputType: 'vlog_take',
          mimeType: 'video/mp4',
          fileSizeBytes: 51 * 1024 * 1024,
        }),
      }),
      paramsOf(JOB_C1_VLOG),
    );
    expect(over50Mb.status).toBe(413);

    // Reject disallowed MIME type with 400
    const badMime = await inputsPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_VLOG}/inputs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          inputType: 'vlog_take',
          mimeType: 'text/html',
          fileSizeBytes: 1024,
        }),
      }),
      paramsOf(JOB_C1_VLOG),
    );
    expect(badMime.status).toBe(400);

    // Issue signed upload URL
    const issueRes = await inputsPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_VLOG}/inputs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          inputType: 'vlog_take',
          mimeType: 'video/mp4',
          fileSizeBytes: 12 * 1024 * 1024,
        }),
      }),
      paramsOf(JOB_C1_VLOG),
    );
    expect(issueRes.status).toBe(200);
    const issueJson = await issueRes.json();
    expect(issueJson.bucket).toBe('inputs-ephemeral');
    expect(issueJson.storagePath.startsWith(`${CREATOR_1}/${JOB_C1_VLOG}/`)).toBe(true);
    expect(issueJson.uploadUrl).toContain('inputs-ephemeral');

    // Reject path traversal / wrong-creator storage path on confirm
    const badPathConfirm = await inputsPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_VLOG}/inputs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          action: 'confirm',
          inputType: 'vlog_take',
          storagePath: `${CREATOR_2}/${JOB_C1_VLOG}/evil.mp4`,
          mimeType: 'video/mp4',
          fileSizeBytes: 12 * 1024 * 1024,
        }),
      }),
      paramsOf(JOB_C1_VLOG),
    );
    expect(badPathConfirm.status).toBe(400);

    // Simulate client uploading object to Storage signed URL before confirming
    state.storageObjects.set(`inputs-ephemeral:${issueJson.storagePath}`, {
      size: 12 * 1024 * 1024,
      contentType: 'video/mp4',
    });

    // Confirm valid vlog_take transitions awaiting_footage -> rendering_video
    const confirmRes = await inputsPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_VLOG}/inputs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          action: 'confirm',
          inputId: issueJson.inputId,
          inputType: 'vlog_take',
          storagePath: issueJson.storagePath,
          mimeType: 'video/mp4',
          fileSizeBytes: 12 * 1024 * 1024,
        }),
      }),
      paramsOf(JOB_C1_VLOG),
    );
    expect(confirmRes.status).toBe(201);
    const confirmJson = await confirmRes.json();
    expect(confirmJson.input.storage_path).toBe(issueJson.storagePath);
    expect(confirmJson.jobStatus).toBe('rendering_video');
    expect(state.jobs.get(JOB_C1_VLOG)?.status).toBe('rendering_video');

    // Retry failed job resumes from last_failed_stage and clears error_message
    const retryRes = await retryPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_FAILED}/retry`, {
        method: 'POST',
        headers: { cookie: c1Cookie },
      }),
      paramsOf(JOB_C1_FAILED),
    );
    expect(retryRes.status).toBe(200);
    const retryJson = await retryRes.json();
    expect(retryJson.resumedFromStage).toBe('rendering_video');
    expect(retryJson.job.status).toBe('rendering_video');
    expect(retryJson.job.error_message).toBeNull();
    expect(retryJson.job.last_failed_stage).toBeNull();

    // Retrying a non-failed job returns 409
    const retryNonFailed = await retryPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_FAILED}/retry`, {
        method: 'POST',
        headers: { cookie: c1Cookie },
      }),
      paramsOf(JOB_C1_FAILED),
    );
    expect(retryNonFailed.status).toBe(409);
  });

  it('supports GET/PATCH/DELETE /api/jobs/[id], GET /inputs, and rejects invalid UUIDs, mismatched extensions, or wrong-mode vlog_take', async () => {
    const c1Cookie = cookieForCreator(CREATOR_1);

    expect(
      (
        await jobGet(
          new Request('https://app.example.test/api/jobs/not-a-uuid', {
            headers: { cookie: c1Cookie },
          }),
          paramsOf('not-a-uuid'),
        )
      ).status,
    ).toBe(400);

    const getRes = await jobGet(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}`, {
        headers: { cookie: c1Cookie },
      }),
      paramsOf(JOB_C1_PROMO),
    );
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    expect(getJson.job.id).toBe(JOB_C1_PROMO);
    expect(getJson.scenes).toHaveLength(1);

    const patchRes = await jobPatch(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          title: 'Kopi Tubruk Spesial',
          audio_mode: 'edge_tts',
        }),
      }),
      paramsOf(JOB_C1_PROMO),
    );
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()).job.title).toBe('Kopi Tubruk Spesial');

    // vlog_take rejected on product_promo job
    const wrongModeInput = await inputsPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}/inputs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          inputType: 'vlog_take',
          mimeType: 'video/mp4',
          fileSizeBytes: 1024,
        }),
      }),
      paramsOf(JOB_C1_PROMO),
    );
    expect(wrongModeInput.status).toBe(400);

    // Mismatched extension rejected on confirm
    const badExt = await inputsPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}/inputs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          action: 'confirm',
          inputType: 'product_clip',
          storagePath: `${CREATOR_1}/${JOB_C1_PROMO}/abc.mp3`,
          mimeType: 'video/mp4',
          fileSizeBytes: 1024,
        }),
      }),
      paramsOf(JOB_C1_PROMO),
    );
    expect(badExt.status).toBe(400);

    // Valid product_clip confirm + GET /inputs
    state.storageObjects.set(
      `inputs-ephemeral:${CREATOR_1}/${JOB_C1_PROMO}/clip1.mp4`,
      { size: 2048, contentType: 'video/mp4' },
    );
    const okClip = await inputsPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}/inputs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          action: 'confirm',
          inputType: 'product_clip',
          storagePath: `${CREATOR_1}/${JOB_C1_PROMO}/clip1.mp4`,
          mimeType: 'video/mp4',
          fileSizeBytes: 2048,
        }),
      }),
      paramsOf(JOB_C1_PROMO),
    );
    expect(okClip.status).toBe(201);

    const listInputs = await inputsGet(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}/inputs`, {
        headers: { cookie: c1Cookie },
      }),
      paramsOf(JOB_C1_PROMO),
    );
    expect(listInputs.status).toBe(200);
    const listInputsJson = await listInputs.json();
    expect(listInputsJson.inputs).toHaveLength(1);
    expect(listInputsJson.inputs[0].signedUrl).toContain('inputs-ephemeral');

    const delRes = await jobDelete(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}`, {
        method: 'DELETE',
        headers: { cookie: c1Cookie },
      }),
      paramsOf(JOB_C1_PROMO),
    );
    expect(delRes.status).toBe(200);
    expect(state.jobs.has(JOB_C1_PROMO)).toBe(false);
  });

  it('guards approve-script scene mutation behind optimistic lock, clears stale job_input_id, and preserves html_motion_card', async () => {
    const c1Cookie = cookieForCreator(CREATOR_1);

    // 1. Concurrent status change before claim update must return 409 and leave job_scenes untouched
    const sceneId = '88888888-8888-4888-8888-888888888881';
    state.scenes.set(sceneId, {
      id: sceneId,
      job_id: JOB_C1_PROMO,
      creator_id: CREATOR_1,
      scene_index: 0,
      duration_sec: 5,
      narration_text: 'Kopi mantap',
      on_screen_text: 'Rp25.000',
      visual_type: 'locked_product_photo',
      visual_prompt: 'Close up kopi',
      asset_id: null,
      job_input_id: '77777777-7777-4777-8777-777777777777',
      generated_media_path: null,
      motion_preset: 'zoom_in',
      approved: false,
    });
    state.beforeJobUpdate = () => {
      const j = state.jobs.get(JOB_C1_PROMO)!;
      state.jobs.set(JOB_C1_PROMO, { ...j, status: 'rendering_video' });
    };

    const racedApprove = await approveScriptPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}/approve-script`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({ audio_mode: 'edge_tts' }),
      }),
      paramsOf(JOB_C1_PROMO),
    );
    expect(racedApprove.status).toBe(409);
    // Scene must NOT have been mutated when optimistic lock failed
    expect(state.scenes.get(sceneId)?.asset_id).toBeNull();
    expect(state.scenes.get(sceneId)?.job_input_id).toBe(
      '77777777-7777-4777-8777-777777777777',
    );

    // 2. Clean product_promo approval clears stale job_input_id when locking locked_product_photo
    state.jobs.set(
      JOB_C1_PROMO,
      makeJob({
        id: JOB_C1_PROMO,
        creator_id: CREATOR_1,
        mode: 'product_promo',
        selected_asset_ids: [ASSET_C1],
      }),
    );
    const okApprove = await approveScriptPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}/approve-script`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({}),
      }),
      paramsOf(JOB_C1_PROMO),
    );
    expect(okApprove.status).toBe(200);
    const okJson = await okApprove.json();
    expect(okJson.job.status).toBe('awaiting_visual_approval');
    expect(okJson.scenes[0].asset_id).toBe(ASSET_C1);
    expect(okJson.scenes[0].job_input_id).toBeNull();

    // 3. Preserve html_motion_card scenes even when productPhotoIds.length === 0 && productClipIds.length > 0
    state.assets.delete(ASSET_C1);
    const clipOnlyJobId = '55555555-5555-4555-8555-555555555577';
    state.jobs.set(
      clipOnlyJobId,
      makeJob({
        id: clipOnlyJobId,
        creator_id: CREATOR_1,
        mode: 'product_promo',
      }),
    );
    const clipInputId = '99999999-9999-4999-8999-999999999977';
    state.inputs.set(clipInputId, {
      id: clipInputId,
      job_id: clipOnlyJobId,
      creator_id: CREATOR_1,
      input_type: 'product_clip',
      storage_path: `${CREATOR_1}/${clipOnlyJobId}/clip.mp4`,
      mime_type: 'video/mp4',
      file_size_bytes: 4096,
      deleted_at: null,
      created_at: new Date().toISOString(),
    });
    const motionSceneId = '88888888-8888-4888-8888-888888888877';
    state.scenes.set(motionSceneId, {
      id: motionSceneId,
      job_id: clipOnlyJobId,
      creator_id: CREATOR_1,
      scene_index: 0,
      duration_sec: 3,
      narration_text: 'Promo!',
      on_screen_text: 'DISKON',
      visual_type: 'html_motion_card',
      visual_prompt: 'CTA card',
      asset_id: null,
      job_input_id: null,
      generated_media_path: null,
      motion_preset: 'static_card',
      approved: false,
    });

    const preserveRes = await approveScriptPost(
      new Request(`https://app.example.test/api/jobs/${clipOnlyJobId}/approve-script`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({}),
      }),
      paramsOf(clipOnlyJobId),
    );
    expect(preserveRes.status).toBe(200);
    const preserveJson = await preserveRes.json();
    expect(preserveJson.scenes[0].visual_type).toBe('html_motion_card');
    expect(preserveJson.scenes[0].job_input_id).toBeNull();
  });

  it('verifies storage object existence & actual size on confirm, maps duplicate inputId to 409, and guards PATCH & vlog transition concurrency', async () => {
    const c1Cookie = cookieForCreator(CREATOR_1);

    state.jobs.set(
      JOB_C1_VLOG,
      makeJob({
        id: JOB_C1_VLOG,
        creator_id: CREATOR_1,
        mode: 'vlog_affiliate',
        status: 'awaiting_footage',
      }),
    );

    // 1. Missing object in Storage rejected on confirm
    const missingObj = await inputsPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_VLOG}/inputs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          action: 'confirm',
          inputType: 'vlog_take',
          storagePath: `${CREATOR_1}/${JOB_C1_VLOG}/not-uploaded.mp4`,
          mimeType: 'video/mp4',
          fileSizeBytes: 1024,
        }),
      }),
      paramsOf(JOB_C1_VLOG),
    );
    expect(missingObj.status).toBe(400);

    // 2. Spoofed fileSizeBytes where actual object in Storage exceeds 50 MB -> 413
    const oversizedPath = `${CREATOR_1}/${JOB_C1_VLOG}/huge.mp4`;
    state.storageObjects.set(`inputs-ephemeral:${oversizedPath}`, {
      size: 55 * 1024 * 1024,
      contentType: 'video/mp4',
    });
    const oversizedConfirm = await inputsPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_VLOG}/inputs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          action: 'confirm',
          inputType: 'vlog_take',
          storagePath: oversizedPath,
          mimeType: 'video/mp4',
          fileSizeBytes: 1024, // client lies about size
        }),
      }),
      paramsOf(JOB_C1_VLOG),
    );
    expect(oversizedConfirm.status).toBe(413);

    // 3. Concurrent status change during awaiting_footage -> rendering_video transition rolls back job_inputs and returns 409
    const racedPath = `${CREATOR_1}/${JOB_C1_VLOG}/raced.mp4`;
    const racedInputId = '12121212-1212-4121-8121-121212121212';
    state.storageObjects.set(`inputs-ephemeral:${racedPath}`, {
      size: 4096,
      contentType: 'video/mp4',
    });
    state.beforeJobUpdate = () => {
      const j = state.jobs.get(JOB_C1_VLOG)!;
      state.jobs.set(JOB_C1_VLOG, { ...j, status: 'archived' });
    };
    const racedConfirm = await inputsPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_VLOG}/inputs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          action: 'confirm',
          inputId: racedInputId,
          inputType: 'vlog_take',
          storagePath: racedPath,
          mimeType: 'video/mp4',
          fileSizeBytes: 4096,
        }),
      }),
      paramsOf(JOB_C1_VLOG),
    );
    expect(racedConfirm.status).toBe(409);
    expect(state.inputs.has(racedInputId)).toBe(false);

    // 4. Duplicate inputId on confirm maps cleanly to 409
    const dupId = '34343434-3434-4343-8343-343434343434';
    const okPath = `${CREATOR_1}/${JOB_C1_PROMO}/clip-dup.mp4`;
    state.storageObjects.set(`inputs-ephemeral:${okPath}`, {
      size: 2048,
      contentType: 'video/mp4',
    });
    const firstInsert = await inputsPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}/inputs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          action: 'confirm',
          inputId: dupId,
          inputType: 'product_clip',
          storagePath: okPath,
          mimeType: 'video/mp4',
          fileSizeBytes: 2048,
        }),
      }),
      paramsOf(JOB_C1_PROMO),
    );
    expect(firstInsert.status).toBe(201);

    const dupConfirm = await inputsPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}/inputs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          action: 'confirm',
          inputId: dupId,
          inputType: 'product_clip',
          storagePath: okPath,
          mimeType: 'video/mp4',
          fileSizeBytes: 2048,
        }),
      }),
      paramsOf(JOB_C1_PROMO),
    );
    expect(dupConfirm.status).toBe(409);

    // 5. PATCH /api/jobs/[id] returns 409 when status concurrently becomes non-editable before .update()
    state.beforeJobUpdate = () => {
      const j = state.jobs.get(JOB_C1_PROMO)!;
      state.jobs.set(JOB_C1_PROMO, { ...j, status: 'rendering_video' });
    };
    const racedPatch = await jobPatch(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_PROMO}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({ title: 'Should Conflict' }),
      }),
      paramsOf(JOB_C1_PROMO),
    );
    expect(racedPatch.status).toBe(409);
    expect(state.jobs.get(JOB_C1_PROMO)?.title).toBe('Judul Kopi');
  });

  it('handles transient faceless_ai keyframe errors gracefully and attaches signed preview URLs safely in GET /api/jobs/[id]', async () => {
    const c1Cookie = cookieForCreator(CREATOR_1);
    const jobFailKfId = '55555555-5555-4555-8555-555555555581';
    const scOkId = '88888888-8888-4888-8888-888888888882';
    const scFailId = '88888888-8888-4888-8888-888888888883';

    state.jobs.set(
      jobFailKfId,
      makeJob({
        id: jobFailKfId,
        creator_id: CREATOR_1,
        mode: 'faceless_ai',
        audio_mode: 'edge_tts',
        is_aigc: true,
        status: 'awaiting_script_approval',
      }),
    );
    state.scenes.set(scOkId, {
      id: scOkId,
      job_id: jobFailKfId,
      creator_id: CREATOR_1,
      scene_index: 0,
      duration_sec: 4,
      narration_text: 'Ok',
      on_screen_text: 'Ok',
      visual_type: 'ai_image',
      visual_prompt: 'prompt ok',
      asset_id: null,
      job_input_id: null,
      generated_media_path: null,
      motion_preset: 'zoom_in',
      approved: false,
    });
    state.scenes.set(scFailId, {
      id: scFailId,
      job_id: jobFailKfId,
      creator_id: CREATOR_1,
      scene_index: 1,
      duration_sec: 4,
      narration_text: 'Fail',
      on_screen_text: 'Fail',
      visual_type: 'ai_image',
      visual_prompt: 'prompt fail',
      asset_id: null,
      job_input_id: null,
      generated_media_path: null,
      motion_preset: 'zoom_out',
      approved: false,
    });

    mockGenerateFreeKeyframe.mockImplementation(async (prompt: string) => {
      if (prompt.startsWith('prompt fail')) {
        throw new Error('Pollinations timeout');
      }
      return {
        bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
        mime: 'image/png',
        provider: 'pollinations',
        layoutMode: 'native_9_16',
      };
    });

    const approveRes = await approveScriptPost(
      new Request(`https://app.example.test/api/jobs/${jobFailKfId}/approve-script`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({}),
      }),
      paramsOf(jobFailKfId),
    );
    expect(approveRes.status).toBe(200);
    const approveJson = await approveRes.json();
    expect(approveJson.job.status).toBe('awaiting_visual_approval');
    expect(approveJson.scenes[0].generated_media_path).toBe(
      `${CREATOR_1}/${jobFailKfId}/scene-${scOkId}.png`,
    );
    expect(approveJson.scenes[1].generated_media_path).toBeNull();

    // Tamper scene 1 path to a cross-creator path; GET /api/jobs/[id] must NOT sign it
    state.scenes.set(scFailId, {
      ...state.scenes.get(scFailId)!,
      generated_media_path: `${CREATOR_2}/${jobFailKfId}/stolen.png`,
    });

    const getRes = await jobGet(
      new Request(`https://app.example.test/api/jobs/${jobFailKfId}`, {
        headers: { cookie: c1Cookie },
      }),
      paramsOf(jobFailKfId),
    );
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    expect(getJson.scenes[0].generated_media_url).toContain(
      `inputs-ephemeral/${CREATOR_1}/${jobFailKfId}/scene-${scOkId}.png`,
    );
    expect(getJson.scenes[1].generated_media_url).toBeNull();
  });

  it('POST /api/jobs/[id]/retry dispatches render_run when resuming rendering_video and rolls back to failed on dispatch error', async () => {
    const c1Cookie = cookieForCreator(CREATOR_1);

    // Seed a failed subtitle_only render_run and final_video_path
    state.jobs.set(
      JOB_C1_FAILED,
      makeJob({
        id: JOB_C1_FAILED,
        creator_id: CREATOR_1,
        mode: 'faceless_ai',
        audio_mode: 'edge_tts',
        is_aigc: true,
        status: 'failed',
        final_video_path: `${CREATOR_1}/${JOB_C1_FAILED}/prev.mp4`,
        last_failed_stage: 'rendering_video',
        error_message: 'Previous render crashed',
      }),
    );
    state.renderRuns.set('77777777-7777-4777-8777-777777777701', {
      id: '77777777-7777-4777-8777-777777777701',
      job_id: JOB_C1_FAILED,
      creator_id: CREATOR_1,
      runner: 'github_actions',
      render_kind: 'subtitle_only',
      status: 'failed',
      created_at: new Date().toISOString(),
    });

    // 1. Dispatch failure rolls job back to failed + last_failed_stage: 'rendering_video'
    mockFetch.mockResolvedValueOnce(new Response('GitHub 502', { status: 502 }));
    const failRetryRes = await retryPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_FAILED}/retry`, {
        method: 'POST',
        headers: { cookie: c1Cookie },
      }),
      paramsOf(JOB_C1_FAILED),
    );
    expect(failRetryRes.status).toBe(500);
    expect(state.jobs.get(JOB_C1_FAILED)?.status).toBe('failed');
    expect(state.jobs.get(JOB_C1_FAILED)?.last_failed_stage).toBe('rendering_video');

    // 2. Successful retry dispatches GitHub workflow with new render_run of same render_kind
    const okRetryRes = await retryPost(
      new Request(`https://app.example.test/api/jobs/${JOB_C1_FAILED}/retry`, {
        method: 'POST',
        headers: { cookie: c1Cookie },
      }),
      paramsOf(JOB_C1_FAILED),
    );
    expect(okRetryRes.status).toBe(200);
    const okJson = await okRetryRes.json();
    expect(okJson.resumedFromStage).toBe('rendering_video');
    expect(okJson.job.status).toBe('rendering_video');
    expect(okJson.renderRunId).toBeTruthy();
    const dispatchedRun = state.renderRuns.get(okJson.renderRunId);
    expect(dispatchedRun?.render_kind).toBe('subtitle_only');
    expect(dispatchedRun?.status).toBe('queued');
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(String(mockFetch.mock.calls[1][0])).toContain(
      '/actions/workflows/render-video.yml/dispatches',
    );
  });

  it('POST /api/jobs accepts multipart FormData voice note, transcribes before blueprint, persists audio atomically, and DELETE cleans all storage buckets', async () => {
    const c1Cookie = cookieForCreator(CREATOR_1);
    const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]);
    const form = new FormData();
    form.append('mode', 'product_promo');
    form.append('audioMode', 'creator_voice_note');
    form.append('sourceChannel', 'pwa');
    form.append('voiceNote', new File([mp3Bytes], 'suara.mp3', { type: '' }));

    const createRes = await jobsPost(
      new Request('https://app.example.test/api/jobs', {
        method: 'POST',
        headers: { cookie: c1Cookie },
        body: form,
      }),
    );
    expect(createRes.status).toBe(201);
    const createJson = await createRes.json();
    const newJobId = createJson.job.id as string;
    expect(createJson.job.audio_mode).toBe('creator_voice_note');
    expect(createJson.job.input_text).toContain('Transkrip suara asli');
    expect(createJson.voiceInput?.input_type).toBe('voice_note_audio');

    const storedInputs = Array.from(state.inputs.values()).filter(
      (i) => i.job_id === newJobId && i.input_type === 'voice_note_audio',
    );
    expect(storedInputs).toHaveLength(1);
    expect(storedInputs[0].mime_type).toBe('audio/mpeg');
    expect(storedInputs[0].storage_path).toMatch(
      new RegExp(`^${CREATOR_1}/${newJobId}/.*\\.mp3$`),
    );

    // Atomic rollback: if job_inputs insert fails, created job + uploaded audio must be removed
    state.failNextInputInsert = true;
    const formFail = new FormData();
    formFail.append('mode', 'product_promo');
    formFail.append('audioMode', 'creator_voice_note');
    formFail.append('voiceNote', new File([mp3Bytes], 'suara2.mp3', { type: 'audio/mpeg' }));
    const jobCountBeforeFail = state.jobs.size;
    const failCreate = await jobsPost(
      new Request('https://app.example.test/api/jobs', {
        method: 'POST',
        headers: { cookie: c1Cookie },
        body: formFail,
      }),
    );
    expect(failCreate.status).toBe(500);
    expect(state.jobs.size).toBe(jobCountBeforeFail);

    // DELETE /api/jobs/[id] cleans inputs-ephemeral (inputs + generated_media_path) AND renders-public (final + base-*.mp4)
    const delJobId = '55555555-5555-4555-8555-555555555592';
    const scenePath = `${CREATOR_1}/${delJobId}/scene-1.jpg`;
    const finalPath = `${CREATOR_1}/${delJobId}/final123.mp4`;
    const basePath = `${CREATOR_1}/${delJobId}/base-run1.mp4`;
    const inputPath = `${CREATOR_1}/${delJobId}/voice.mp3`;

    state.jobs.set(
      delJobId,
      makeJob({
        id: delJobId,
        creator_id: CREATOR_1,
        mode: 'faceless_ai',
        final_video_path: finalPath,
      }),
    );
    state.scenes.set('88888888-8888-4888-8888-888888888892', {
      id: '88888888-8888-4888-8888-888888888892',
      job_id: delJobId,
      creator_id: CREATOR_1,
      scene_index: 0,
      duration_sec: 4,
      narration_text: 'Hi',
      on_screen_text: 'Hi',
      visual_type: 'ai_image',
      visual_prompt: 'p',
      asset_id: null,
      job_input_id: null,
      generated_media_path: scenePath,
      motion_preset: 'zoom_in',
      approved: true,
    });
    state.inputs.set('99999999-3333-4333-8333-000000000001', {
      id: '99999999-3333-4333-8333-000000000001',
      job_id: delJobId,
      creator_id: CREATOR_1,
      input_type: 'voice_note_audio',
      storage_path: inputPath,
      mime_type: 'audio/mpeg',
      file_size_bytes: 1200,
      deleted_at: null,
      created_at: new Date().toISOString(),
    });
    state.storageObjects.set(`inputs-ephemeral:${inputPath}`, { size: 1200, contentType: 'audio/mpeg' });
    state.storageObjects.set(`inputs-ephemeral:${scenePath}`, { size: 500, contentType: 'image/jpeg' });
    state.storageObjects.set(`renders-public:${finalPath}`, { size: 5000, contentType: 'video/mp4' });
    state.storageObjects.set(`renders-public:${basePath}`, { size: 4000, contentType: 'video/mp4' });

    state.removedObjects = [];
    const delRes = await jobDelete(
      new Request(`https://app.example.test/api/jobs/${delJobId}`, {
        method: 'DELETE',
        headers: { cookie: c1Cookie },
      }),
      paramsOf(delJobId),
    );
    expect(delRes.status).toBe(200);
    const removedEphemeral = state.removedObjects
      .filter((r) => r.bucket === 'inputs-ephemeral')
      .flatMap((r) => r.paths);
    const removedRenders = state.removedObjects
      .filter((r) => r.bucket === 'renders-public')
      .flatMap((r) => r.paths);
    expect(removedEphemeral).toEqual(expect.arrayContaining([inputPath, scenePath]));
    expect(removedRenders).toEqual(expect.arrayContaining([finalPath, basePath]));
  });

  it('POST /api/jobs accepts marketingAngle and claimBasis in JSON and FormData while rejecting invalid enum values with 400', async () => {
    const c1Cookie = cookieForCreator(CREATOR_1);

    const badRes = await jobsPost(
      new Request('https://app.example.test/api/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          mode: 'product_promo',
          inputText: 'Promo kopi',
          marketingAngle: 'invalid_angle',
        }),
      }),
    );
    expect(badRes.status).toBe(400);

    const okJsonRes = await jobsPost(
      new Request('https://app.example.test/api/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c1Cookie },
        body: JSON.stringify({
          mode: 'product_promo',
          inputText: 'Promo kopi tubruk 25rb',
          marketingAngle: 'price_value',
          claimBasis: 'research_and_specs',
        }),
      }),
    );
    expect(okJsonRes.status).toBe(201);

    const form = new FormData();
    form.append('mode', 'vlog_affiliate');
    form.append('inputText', 'Review harian kopi tubruk');
    form.append('marketingAngle', 'daily_routine');
    form.append('claimBasis', 'first_hand_experience');

    const okFormRes = await jobsPost(
      new Request('https://app.example.test/api/jobs', {
        method: 'POST',
        headers: { cookie: c1Cookie },
        body: form,
      }),
    );
    expect(okFormRes.status).toBe(201);
  });
});

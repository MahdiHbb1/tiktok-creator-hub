import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import {
  createSupabaseTelegramDeps,
  createTelegramBotApi,
  createTelegramChatAdapter,
} from '@/lib/adapters/chat/telegram';
import { POST as telegramWebhookPost } from '@/app/api/webhooks/telegram/route';
import { POST as renderCallbackPost } from '@/app/api/internal/render-callback/route';
import { CreatorValidationError } from '@/lib/creator/dna-service';
import { signHmac } from '@/lib/security/crypto';

const TEST_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://demo.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
  GEMINI_API_KEY: 'gem-key',
  APP_SIGNING_SECRET: 'a'.repeat(32),
  TOKEN_ENCRYPTION_KEY: 'b'.repeat(64),
  RENDER_CALLBACK_SECRET: 'r'.repeat(32),
  TELEGRAM_BOT_TOKEN: 'bot-token-123',
  TELEGRAM_WEBHOOK_SECRET: 'wh-secret-token-xyz',
  CRON_SECRET: 'cron-secret',
  NEXT_PUBLIC_APP_URL: 'https://app.example.test',
  ENABLE_PAID_PROVIDERS: 'false',
};

const CREATOR_1 = '11111111-1111-4111-8111-111111111111';
const JOB_1 = '55555555-5555-4555-8555-555555555551';
const RUN_1 = '77777777-7777-4777-8777-777777777771';
const BRIEF_1 = '22222222-2222-4222-8222-222222222222';
const SCHED_1 = '33333333-3333-4333-8333-333333333333';

describe('telegram pairing & security', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    Object.assign(process.env, TEST_ENV);
  });

  it('ignores non-command messages from unpaired telegram_user_id and links valid 10-min /link code', async () => {
    const sendMessage = vi.fn();
    const bindTelegram = vi
      .fn()
      .mockResolvedValue({ creatorId: 'c1', displayName: 'Kreator A' });
    const adapter = createTelegramChatAdapter({
      botApi: {
        sendMessage,
        editMessageText: vi.fn(),
        answerCallbackQuery: vi.fn(),
      },
      findCreatorByTelegramId: async () => null,
      consumePairingCode: bindTelegram,
      checkRateLimit: async () => ({ allowed: true, remaining: 9 }),
    } as never);

    await adapter.handleIncomingUpdate({
      message: { chat: { id: 999 }, from: { id: 999 }, text: 'halo' },
    });
    expect(sendMessage).not.toHaveBeenCalled();

    await adapter.handleIncomingUpdate({
      message: { chat: { id: 999 }, from: { id: 999 }, text: '/link ABC123' },
    });
    expect(bindTelegram).toHaveBeenCalledWith('ABC123', 999);
    expect(sendMessage).toHaveBeenCalledWith(
      999,
      expect.stringMatching(/terhubung/i),
    );

    await adapter.handleIncomingUpdate({
      message: { chat: { id: 999 }, from: { id: 999 }, text: '/start link_Z9K2M1' },
    });
    expect(bindTelegram).toHaveBeenCalledWith('Z9K2M1', 999);
  });

  it('ignores unpaired callback_query silently and allows /start instructions without DB writes', async () => {
    const sendMessage = vi.fn();
    const answerCallbackQuery = vi.fn();
    const upsertActiveDraft = vi.fn();
    const adapter = createTelegramChatAdapter({
      botApi: {
        sendMessage,
        editMessageText: vi.fn(),
        answerCallbackQuery,
      },
      findCreatorByTelegramId: async () => null,
      upsertActiveDraft,
    } as never);

    await adapter.handleIncomingUpdate({
      callback_query: {
        id: 'cb1',
        from: { id: 888 },
        data: 'draft:create_script',
      },
    });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(answerCallbackQuery).not.toHaveBeenCalled();
    expect(upsertActiveDraft).not.toHaveBeenCalled();

    await adapter.handleIncomingUpdate({
      message: { chat: { id: 888 }, from: { id: 888 }, text: '/start' },
    });
    expect(sendMessage).toHaveBeenCalledWith(
      888,
      expect.stringMatching(/\/link/i),
    );
    expect(upsertActiveDraft).not.toHaveBeenCalled();
  });

  it('enforces 10/15m rate limit on /link and handles invalid or conflicting pairing codes', async () => {
    const sendMessage = vi.fn();
    const consumePairingCode = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ alreadyPaired: true });

    const checkRateLimit = vi
      .fn()
      .mockResolvedValueOnce({ allowed: true, remaining: 9 })
      .mockResolvedValueOnce({ allowed: true, remaining: 8 })
      .mockResolvedValueOnce({ allowed: false, remaining: 0, retryAfterSec: 600 });

    const adapter = createTelegramChatAdapter({
      botApi: {
        sendMessage,
        editMessageText: vi.fn(),
        answerCallbackQuery: vi.fn(),
      },
      findCreatorByTelegramId: async () => null,
      consumePairingCode,
      checkRateLimit,
    } as never);

    await adapter.handleIncomingUpdate({
      message: { chat: { id: 777 }, from: { id: 777 }, text: '/link bad001' },
    });
    expect(consumePairingCode).toHaveBeenCalledWith('BAD001', 777);
    expect(sendMessage).toHaveBeenLastCalledWith(
      777,
      expect.stringMatching(/tidak valid|kedaluwarsa/i),
    );

    await adapter.handleIncomingUpdate({
      message: { chat: { id: 777 }, from: { id: 777 }, text: '/link XYZ999' },
    });
    expect(sendMessage).toHaveBeenLastCalledWith(
      777,
      expect.stringMatching(/sudah terhubung/i),
    );

    await adapter.handleIncomingUpdate({
      message: { chat: { id: 777 }, from: { id: 777 }, text: '/link NEW111' },
    });
    expect(checkRateLimit).toHaveBeenLastCalledWith('tg_link:777');
    expect(consumePairingCode).toHaveBeenCalledTimes(2);
    expect(sendMessage).toHaveBeenLastCalledWith(
      777,
      expect.stringMatching(/terlalu banyak/i),
    );
  });

  it('saves private 7-day trend note on /trend <note> without adding to draft collector', async () => {
    const sendMessage = vi.fn();
    const addTrendNote = vi.fn().mockResolvedValue(undefined);
    const upsertActiveDraft = vi.fn();

    const adapter = createTelegramChatAdapter({
      botApi: {
        sendMessage,
        editMessageText: vi.fn(),
        answerCallbackQuery: vi.fn(),
      },
      findCreatorByTelegramId: async () => ({
        id: CREATOR_1,
        display_name: 'Rina <Creator>',
        default_mode: 'product_promo',
      }),
      addTrendNote,
      upsertActiveDraft,
    } as never);

    await adapter.handleIncomingUpdate({
      message: {
        chat: { id: 55 },
        from: { id: 55 },
        text: '/trend Sound JJ beat cepat <promo>',
      },
    });

    expect(addTrendNote).toHaveBeenCalledWith(
      CREATOR_1,
      'Sound JJ beat cepat <promo>',
    );
    expect(upsertActiveDraft).not.toHaveBeenCalled();
    expect(sendMessage).toHaveBeenCalledWith(
      55,
      expect.stringContaining('&lt;promo&gt;'),
    );
  });

  it('handles brief:<id>:<0|1|2> and pub:done:<scheduleId> callbacks with HTML escaping and magic link', async () => {
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 90 });
    const editMessageText = vi.fn().mockResolvedValue(undefined);
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const createJobFromBrief = vi.fn().mockResolvedValue({
      id: JOB_1,
      title: 'Tumbler & Kopi',
      mode: 'vlog_affiliate',
      hook_text: 'Hook <1>!',
    });
    const issueJobMagicUrl = vi
      .fn()
      .mockResolvedValue('https://app.example.test/api/auth/magic?token=signed');
    const markPublished = vi.fn().mockResolvedValue({
      schedule: { id: SCHED_1, status: 'published' },
      jobStatus: 'published',
    });

    const adapter = createTelegramChatAdapter({
      botApi: { sendMessage, editMessageText, answerCallbackQuery },
      findCreatorByTelegramId: async () => ({
        id: CREATOR_1,
        display_name: 'Rina',
        default_mode: 'vlog_affiliate',
      }),
      getBriefIdea: async () => ({
        title: 'Tumbler & Kopi',
        hook: 'Hook <1>!',
        angle: 'Review jujur',
        suggested_mode: 'vlog_affiliate',
        sound_note: 'Beat santai',
      }),
      createJobFromBrief,
      issueJobMagicUrl,
      markPublished,
    } as never);

    await adapter.handleIncomingUpdate({
      callback_query: {
        id: 'cb-brief',
        from: { id: 55 },
        message: { chat: { id: 55 }, message_id: 40 },
        data: `brief:${BRIEF_1}:1`,
      },
    });

    expect(createJobFromBrief).toHaveBeenCalledTimes(1);
    expect(issueJobMagicUrl).toHaveBeenCalledWith(CREATOR_1, JOB_1);
    expect(sendMessage).toHaveBeenCalledWith(
      55,
      expect.stringContaining('Tumbler &amp; Kopi'),
      expect.objectContaining({
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: '✏️ Edit di App',
                url: 'https://app.example.test/api/auth/magic?token=signed',
              },
            ],
          ],
        },
      }),
    );

    await adapter.handleIncomingUpdate({
      callback_query: {
        id: 'cb-pub',
        from: { id: 55 },
        message: { chat: { id: 55 }, message_id: 41 },
        data: `pub:done:${SCHED_1}`,
      },
    });

    expect(markPublished).toHaveBeenCalledWith(
      {
        actorId: CREATOR_1,
        effectiveCreatorId: CREATOR_1,
        role: 'creator',
        isAdminAssist: false,
      },
      SCHED_1,
    );
    expect(answerCallbackQuery).toHaveBeenCalledWith(
      'cb-pub',
      expect.objectContaining({ text: expect.stringMatching(/tayang/i) }),
    );
  });

  it('rejects POST /api/webhooks/telegram with 401 when X-Telegram-Bot-Api-Secret-Token is missing or wrong before touching DB', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const missingRes = await telegramWebhookPost(
      new Request('https://app.example.test/api/webhooks/telegram', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ update_id: 1 }),
      }),
    );
    expect(missingRes.status).toBe(401);

    const wrongRes = await telegramWebhookPost(
      new Request('https://app.example.test/api/webhooks/telegram', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-telegram-bot-api-secret-token': 'wrong-secret',
        },
        body: JSON.stringify({ update_id: 1 }),
      }),
    );
    expect(wrongRes.status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('accepts valid secret token on POST /api/webhooks/telegram and wires sendVideoReady into render-callback', async () => {
    const noncesInserted: Array<{ jti: string; creator_id: string }> = [];
    const telegramPosts: Array<{ url: string; body: Record<string, unknown> }> = [];
    let pairedCodeUsed = false;

    const expectedHash = createHash('sha256')
      .update(TEST_ENV.APP_SIGNING_SECRET, 'utf8')
      .digest('hex');
    void expectedHash;

    const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://api.telegram.org/')) {
        telegramPosts.push({
          url,
          body: JSON.parse(String(init?.body ?? '{}')),
        });
        return new Response(
          JSON.stringify({ ok: true, result: { message_id: 101 } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/rpc/consume_auth_rate_limit')) {
        return new Response(
          JSON.stringify([{ allowed: true, remaining: 9, retry_after_sec: null }]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/telegram_pairing_codes')) {
        if (init?.method === 'PATCH') {
          pairedCodeUsed = true;
          return new Response(
            JSON.stringify({ code_hash: 'h', creator_id: CREATOR_1 }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
      }
      if (url.includes('/rest/v1/creators')) {
        if (init?.method === 'PATCH') {
          return new Response(
            JSON.stringify({ id: CREATOR_1, display_name: 'Kreator Hub' }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            id: CREATOR_1,
            display_name: 'Kreator Hub',
            telegram_user_id: 999,
            default_mode: 'product_promo',
            default_audio_mode: 'edge_tts',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/render_runs')) {
        if (init?.method === 'PATCH') {
          return new Response(
            JSON.stringify({ id: RUN_1, status: 'succeeded' }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            id: RUN_1,
            job_id: JOB_1,
            creator_id: CREATOR_1,
            render_kind: 'full',
            status: 'running',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/content_jobs')) {
        if (init?.method === 'PATCH') {
          return new Response(JSON.stringify({ id: JOB_1 }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            id: JOB_1,
            creator_id: CREATOR_1,
            mode: 'product_promo',
            status: 'rendering_video',
            title: 'Promo Kopi <Special>',
            duration_sec: 12,
            final_video_path: null,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/magic_link_nonces')) {
        const payload = JSON.parse(String(init?.body ?? '{}'));
        noncesInserted.push(payload);
        return new Response(JSON.stringify(payload), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fakeFetch);

    const webhookRes = await telegramWebhookPost(
      new Request('https://app.example.test/api/webhooks/telegram', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-telegram-bot-api-secret-token': TEST_ENV.TELEGRAM_WEBHOOK_SECRET,
        },
        body: JSON.stringify({
          update_id: 1,
          message: { chat: { id: 999 }, from: { id: 999 }, text: '/link ABC123' },
        }),
      }),
    );
    expect(webhookRes.status).toBe(200);
    expect(pairedCodeUsed).toBe(true);
    expect(telegramPosts.some((p) => p.url.endsWith('/sendMessage'))).toBe(true);

    const cbBody = JSON.stringify({
      job_id: JOB_1,
      render_run_id: RUN_1,
      status: 'succeeded',
      video_path: `${CREATOR_1}/${JOB_1}/${randomUUID().replace(/-/g, '')}.mp4`,
      duration_sec: 14,
    });
    const cbRes = await renderCallbackPost(
      new Request('https://app.example.test/api/internal/render-callback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-render-signature': signHmac(cbBody, TEST_ENV.RENDER_CALLBACK_SECRET),
        },
        body: cbBody,
      }),
    );
    expect(cbRes.status).toBe(200);
    expect(noncesInserted).toHaveLength(1);
    const readyMsg = telegramPosts.find(
      (p) =>
        p.url.endsWith('/sendMessage') &&
        typeof p.body.text === 'string' &&
        p.body.text.includes('Promo Kopi &lt;Special&gt;'),
    );
    expect(readyMsg).toBeDefined();
    expect(readyMsg?.body.parse_mode).toBe('HTML');
  });

  it('parses Telegram HTTP 400 JSON description so message is not modified does not duplicate draft card', async () => {
    const fakeFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/editMessageText')) {
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: 400,
            description:
              'Bad Request: message is not modified: specified new message content and reply markup are exactly the same',
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: 999 } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const botApi = createTelegramBotApi('bot-token', fakeFetch as typeof fetch);
    const adapter = createTelegramChatAdapter({
      botApi,
      findCreatorByTelegramId: async () => null,
    });

    const msgId = await adapter.upsertDraftCard({
      creatorId: CREATOR_1,
      chatId: 55,
      draft: {
        status_message_id: 400,
        text_notes: ['halo'],
        reference_urls: [],
        voice_file_ids: [],
        media_items: [],
      },
    });

    expect(msgId).toBe(400);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
  });

  it('validates UUID on pub:done, sanitizes unexpected callback errors, and sends Daily Brief & Schedule Reminder', async () => {
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 71 });
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const markPublished = vi.fn();

    const adapter = createTelegramChatAdapter({
      botApi: {
        sendMessage,
        editMessageText: vi.fn(),
        answerCallbackQuery,
      },
      findCreatorByTelegramId: async () => ({
        id: CREATOR_1,
        display_name: 'Rina',
        default_mode: 'product_promo',
      }),
      markPublished,
      getActiveDraft: async () => ({
        id: 'd1',
        status_message_id: 70,
        text_notes: ['ide'],
        reference_urls: [],
        voice_file_ids: [],
        media_items: [],
      }),
      createJobFromDraft: vi
        .fn()
        .mockRejectedValueOnce(new Error('SQLSTATE 42P01 relation "secret_table" failed'))
        .mockRejectedValueOnce(new CreatorValidationError('Catatan ide wajib diisi.')),
      issueJobMagicUrl: async () => 'https://app.example.test/api/auth/magic?token=x',
    } as never);

    // Invalid UUID on pub:done
    await adapter.handleIncomingUpdate({
      callback_query: {
        id: 'cb-bad-uuid',
        from: { id: 55 },
        message: { chat: { id: 55 }, message_id: 70 },
        data: 'pub:done:not-a-uuid',
      },
    });
    expect(markPublished).not.toHaveBeenCalled();
    expect(answerCallbackQuery).toHaveBeenLastCalledWith(
      'cb-bad-uuid',
      expect.objectContaining({
        text: expect.stringMatching(/tidak valid/i),
        show_alert: true,
      }),
    );

    // Raw DB error must be sanitized
    await adapter.handleIncomingUpdate({
      callback_query: {
        id: 'cb-db-err',
        from: { id: 55 },
        message: { chat: { id: 55 }, message_id: 70 },
        data: 'draft:create_script',
      },
    });
    const sanitizedCall = answerCallbackQuery.mock.calls.at(-1);
    expect(sanitizedCall?.[1]?.text).not.toContain('SQLSTATE');
    expect(sanitizedCall?.[1]?.text).toMatch(/kesalahan pada server/i);

    // Domain validation error is surfaced cleanly
    await adapter.handleIncomingUpdate({
      callback_query: {
        id: 'cb-domain-err',
        from: { id: 55 },
        message: { chat: { id: 55 }, message_id: 70 },
        data: 'draft:create_script',
      },
    });
    expect(answerCallbackQuery).toHaveBeenLastCalledWith(
      'cb-domain-err',
      expect.objectContaining({
        text: 'Catatan ide wajib diisi.',
        show_alert: true,
      }),
    );

    // sendDailyBrief & sendScheduleReminder
    await adapter.sendDailyBrief({
      creatorId: CREATOR_1,
      telegramUserId: 55,
      creatorName: 'Rina <Top>',
      briefId: BRIEF_1,
      briefDate: '2026-12-01',
      brief: {
        ideas: [
          { title: 'Ide Satu', hook: 'Hook 1', angle: 'Angle 1', suggested_mode: 'product_promo', sound_note: '' },
          { title: 'Ide Dua', hook: 'Hook 2', angle: 'Angle 2', suggested_mode: 'vlog_affiliate', sound_note: '' },
          { title: 'Ide Tiga', hook: 'Hook 3', angle: 'Angle 3', suggested_mode: 'faceless_ai', sound_note: '' },
        ],
      },
    });
    expect(sendMessage).toHaveBeenLastCalledWith(
      55,
      expect.stringContaining('Rina &lt;Top&gt;'),
      expect.objectContaining({
        reply_markup: {
          inline_keyboard: [
            [{ text: expect.stringContaining('Ide 1'), callback_data: `brief:${BRIEF_1}:0` }],
            [{ text: expect.stringContaining('Ide 2'), callback_data: `brief:${BRIEF_1}:1` }],
            [{ text: expect.stringContaining('Ide 3'), callback_data: `brief:${BRIEF_1}:2` }],
          ],
        },
      }),
    );

    await adapter.sendScheduleReminder({
      scheduleId: SCHED_1,
      jobId: JOB_1,
      creatorId: CREATOR_1,
      telegramUserId: 55,
      title: 'Kopi <Susuku>',
      cleanCaption: 'Enak banget\n\n#kopi',
      soundNote: 'Beat santai',
      productLinkNote: 'Keranjang 1',
      isAigc: false,
      publishMode: 'notify_me',
      provider: 'manual_share',
      scheduledAt: '2026-12-01T12:00:00Z',
      finalVideoUrl: 'https://cdn.test/v.mp4',
      kind: 'due_reminder',
    });
    expect(sendMessage).toHaveBeenLastCalledWith(
      55,
      expect.stringContaining('Kopi &lt;Susuku&gt;'),
      expect.objectContaining({
        reply_markup: {
          inline_keyboard: [[{ text: '✅ Sudah Tayang', callback_data: `pub:done:${SCHED_1}` }]],
        },
      }),
    );
  });

  it('prevents duplicate jobs when createJobFromBrief is double-tapped', async () => {
    let briefRow: {
      id: string;
      creator_id: string;
      selected_index: number | null;
      created_job_id: string | null;
      ideas_json: Array<{
        title: string;
        hook: string;
        angle: string;
        suggested_mode: 'product_promo';
        sound_note: string;
      }>;
    } = {
      id: BRIEF_1,
      creator_id: CREATOR_1,
      selected_index: null,
      created_job_id: null,
      ideas_json: [
        {
          title: 'Ide Kopi',
          hook: 'Coba ini!',
          angle: 'Review',
          suggested_mode: 'product_promo',
          sound_note: 'Beat',
        },
      ],
    };

    const savedJobs = new Map<string, Record<string, unknown>>();
    let geminiCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        geminiCalls += 1;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );
    void geminiCalls;

    const fakeAdmin = {
      from(table: string) {
        if (table === 'daily_briefs') {
          return {
            select() {
              return {
                eq() { return this; },
                async maybeSingle() {
                  return { data: { ...briefRow }, error: null };
                },
              };
            },
            update(patch: Record<string, unknown>) {
              const filters: Record<string, unknown> = {};
              const chain = {
                eq(col: string, val: unknown) {
                  filters[col] = val;
                  return chain;
                },
                is(col: string, val: unknown) {
                  filters[`is:${col}`] = val;
                  return chain;
                },
                select() {
                  return {
                    async maybeSingle() {
                      if (
                        filters['is:created_job_id'] === null &&
                        briefRow.created_job_id !== null
                      ) {
                        return { data: null, error: null };
                      }
                      if (
                        filters['is:selected_index'] === null &&
                        briefRow.selected_index !== null
                      ) {
                        return { data: null, error: null };
                      }
                      briefRow = { ...briefRow, ...patch };
                      return { data: { id: briefRow.id }, error: null };
                    },
                  };
                },
                then(resolve: (v: { error: null }) => void) {
                  briefRow = { ...briefRow, ...patch };
                  resolve({ error: null });
                },
              };
              return chain;
            },
          };
        }
        if (table === 'content_jobs') {
          return {
            select() {
              let targetId = '';
              return {
                eq(col: string, val: unknown) {
                  if (col === 'id') targetId = String(val);
                  return this;
                },
                async maybeSingle() {
                  return { data: savedJobs.get(targetId) ?? null, error: null };
                },
              };
            },
            insert(row: Record<string, unknown>) {
              savedJobs.set(String(row.id), row);
              return {
                select() {
                  return {
                    async single() {
                      return { data: row, error: null };
                    },
                  };
                },
              };
            },
          };
        }
        if (table === 'creators') {
          return {
            select() {
              return {
                eq() { return this; },
                async maybeSingle() {
                  return {
                    data: {
                      id: CREATOR_1,
                      dna_markdown: 'Santai',
                      default_mode: 'product_promo',
                      default_audio_mode: 'edge_tts',
                    },
                    error: null,
                  };
                },
              };
            },
          };
        }
        return {
          select() {
            return {
              eq() { return this; },
              gt() { return this; },
              or() { return this; },
              order() { return Promise.resolve({ data: [], error: null }); },
            };
          },
          insert(rows: unknown[]) {
            return {
              select() {
                return Promise.resolve({ data: rows, error: null });
              },
            };
          },
        };
      },
    };

    // Simulate already-created job on daily_briefs (double tap after first job created)
    savedJobs.set(JOB_1, {
      id: JOB_1,
      creator_id: CREATOR_1,
      title: 'Ide Kopi',
      mode: 'product_promo',
      hook_text: 'Coba ini!',
    });
    briefRow.selected_index = 0;
    briefRow.created_job_id = JOB_1;

    const deps = createSupabaseTelegramDeps(fakeAdmin as never, {
      ...TEST_ENV,
      ENABLE_PAID_PROVIDERS: false,
    });
    const job = await deps.createJobFromBrief!(
      { id: CREATOR_1, display_name: 'Rina', default_mode: 'product_promo' },
      { briefId: BRIEF_1, ideaIndex: 0, idea: briefRow.ideas_json[0] },
    );

    expect(job.id).toBe(JOB_1);
    expect(savedJobs.size).toBe(1);
  });
});

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  createSupabasePublishDeps,
  escapeTelegramHtml,
  formatCleanTikTokCaption,
  formatScheduleChecklistText,
  markSchedulePublished,
  scheduleJobPublish,
  sendTelegramBotMessage,
} from '@/lib/publish/schedule-service';
import {
  BufferPublishError,
  createBufferPublisherAdapter,
} from '@/lib/adapters/publisher/buffer';
import { encryptSecret } from '@/lib/security/crypto';
import {
  ADMIN_ASSIST_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  signAssistCookie,
  signSessionCookie,
} from '@/lib/auth/session';
import { InvalidJobTransitionError } from '@/lib/jobs/state-machine';
import {
  PATCH as publishPatchRoute,
  POST as publishPostRoute,
} from '@/app/api/jobs/[id]/publish/route';

const KEY = 'cd'.repeat(32);

describe('schedule-service', () => {
  it('blocks publish with 403 during Admin Assist without calling Buffer or decrypting token', async () => {
    const bufferCall = vi.fn();
    const fetchJobAndCreator = vi.fn();
    await expect(
      scheduleJobPublish(
        {
          actorId: 'adm',
          effectiveCreatorId: 'c1',
          role: 'admin',
          isAdminAssist: true,
          assistSessionId: 's1',
        },
        {
          jobId: 'j1',
          provider: 'buffer',
          publishMode: 'notify_me',
          scheduledAt: '2026-11-28T09:00:00Z',
        },
        {
          fetchJobAndCreator,
          publisher: { schedulePost: bufferCall },
        } as never,
      ),
    ).rejects.toThrow(/forbidden|locked/i);
    expect(bufferCall).not.toHaveBeenCalled();
    expect(fetchJobAndCreator).not.toHaveBeenCalled();
  });

  it('sends clean caption + hashtags only to Buffer (never internal checklistNote) and sends checklist via ChatAdapter', async () => {
    const schedulePost = vi
      .fn()
      .mockResolvedValue({ externalPostId: 'buf_1', raw: { id: 'buf_1' } });
    const sendChecklist = vi.fn().mockResolvedValue(undefined);
    const markJobScheduled = vi.fn().mockResolvedValue(undefined);

    const schedule = await scheduleJobPublish(
      {
        actorId: 'c1',
        effectiveCreatorId: 'c1',
        role: 'creator',
        isAdminAssist: false,
      },
      {
        jobId: 'j1',
        provider: 'buffer',
        publishMode: 'notify_me',
        scheduledAt: '2026-11-28T09:00:00Z',
      },
      {
        fetchJobAndCreator: async () => ({
          creator: {
            id: 'c1',
            buffer_channel_id: 'ch1',
            buffer_token_enc: encryptSecret('tok', KEY),
            telegram_user_id: 123,
          },
          job: {
            id: 'j1',
            creator_id: 'c1',
            status: 'awaiting_video_approval',
            caption_text: 'Rendang enak!',
            hashtags: ['#kuliner'],
            sound_note: 'Sound ceria',
            product_link_note: 'Keranjang Rendang',
            is_aigc: false,
            final_video_url: 'https://pub/v.mp4',
          },
        }),
        publisher: { schedulePost },
        chat: { sendScheduleReminder: sendChecklist },
        saveSchedule: async (s) => s,
        markJobScheduled,
      },
    );

    expect(schedulePost.mock.calls[0][0].cleanCaption).toBe(
      'Rendang enak!\n\n#kuliner',
    );
    expect(schedulePost.mock.calls[0][0].cleanCaption).not.toContain(
      'Keranjang',
    );
    expect(schedulePost.mock.calls[0][0].cleanCaption).not.toContain(
      'Sound ceria',
    );
    expect(schedulePost.mock.calls[0][0].isAigc).toBe(false);
    expect(schedule.external_post_id).toBe('buf_1');
    expect(markJobScheduled).toHaveBeenCalledWith('j1', 'c1');
    expect(sendChecklist).toHaveBeenCalledTimes(1);
    expect(sendChecklist.mock.calls[0][0]).toMatchObject({
      jobId: 'j1',
      creatorId: 'c1',
      soundNote: 'Sound ceria',
      productLinkNote: 'Keranjang Rendang',
      isAigc: false,
      cleanCaption: 'Rendang enak!\n\n#kuliner',
    });
  });

  it('formats clean caption cleanly when hashtags are empty', () => {
    expect(formatCleanTikTokCaption('  Promo hari ini!  ', [])).toBe(
      'Promo hari ini!',
    );
    expect(formatCleanTikTokCaption('Promo', ['fyp', '#kuliner'])).toBe(
      'Promo\n\n#fyp #kuliner',
    );
  });

  it('rejects job/creator ownership mismatch before decrypting Buffer token or calling publisher', async () => {
    const schedulePost = vi.fn();
    await expect(
      scheduleJobPublish(
        {
          actorId: 'c1',
          effectiveCreatorId: 'c1',
          role: 'creator',
          isAdminAssist: false,
        },
        {
          jobId: 'j1',
          provider: 'buffer',
          publishMode: 'auto_publish',
          scheduledAt: '2026-11-28T09:00:00Z',
        },
        {
          fetchJobAndCreator: async () => ({
            creator: {
              id: 'c2',
              buffer_channel_id: 'ch2',
              buffer_token_enc: encryptSecret('secret-c2', KEY),
              telegram_user_id: 999,
            },
            job: {
              id: 'j1',
              creator_id: 'c2',
              status: 'awaiting_video_approval',
              caption_text: 'Hi',
              hashtags: [],
              sound_note: null,
              product_link_note: null,
              is_aigc: false,
              final_video_url: 'https://pub/v.mp4',
            },
          }),
          publisher: { schedulePost },
          saveSchedule: async (s) => s,
          markJobScheduled: async () => undefined,
        },
      ),
    ).rejects.toThrow(/forbidden|ownership/i);
    expect(schedulePost).not.toHaveBeenCalled();
  });

  it('blocks markSchedulePublished with 403 during Admin Assist and allows owner to mark published', async () => {
    await expect(
      markSchedulePublished(
        {
          actorId: 'adm',
          effectiveCreatorId: 'c1',
          role: 'admin',
          isAdminAssist: true,
          assistSessionId: 's1',
        },
        { scheduleId: 'sched-1' },
        {} as never,
      ),
    ).rejects.toThrow(/forbidden|locked/i);

    const updateSchedulePublished = vi.fn().mockResolvedValue({
      id: 'sched-1',
      job_id: 'j1',
      creator_id: 'c1',
      provider: 'buffer',
      publish_mode: 'notify_me',
      scheduled_at: '2026-11-28T09:00:00Z',
      reminder_sent_at: null,
      external_post_id: 'buf_1',
      status: 'published',
      response_payload: null,
      created_at: '2026-11-28T08:00:00Z',
    });
    const updateJobPublished = vi.fn().mockResolvedValue(undefined);

    const res = await markSchedulePublished(
      {
        actorId: 'c1',
        effectiveCreatorId: 'c1',
        role: 'creator',
        isAdminAssist: false,
      },
      { scheduleId: 'sched-1' },
      {
        fetchScheduleAndJob: async () => ({
          schedule: {
            id: 'sched-1',
            job_id: 'j1',
            creator_id: 'c1',
            provider: 'buffer',
            publish_mode: 'notify_me',
            scheduled_at: '2026-11-28T09:00:00Z',
            reminder_sent_at: null,
            external_post_id: 'buf_1',
            status: 'notified',
            response_payload: null,
            created_at: '2026-11-28T08:00:00Z',
          },
          job: {
            id: 'j1',
            creator_id: 'c1',
            mode: 'product_promo',
            status: 'scheduled',
          },
        }),
        updateSchedulePublished,
        updateJobPublished,
      },
    );

    expect(res.jobStatus).toBe('published');
    expect(res.schedule?.status).toBe('published');
    expect(updateSchedulePublished).toHaveBeenCalledWith('sched-1', 'c1');
    expect(updateJobPublished).toHaveBeenCalledWith('j1', 'c1');
  });
});

describe('buffer BYOK adapter', () => {
  it('decrypts per-creator token only in memory at call time and never leaks plaintext token on error', async () => {
    const rawSecret = 'buf_live_super_secret_token_xyz';
    const encrypted = encryptSecret(rawSecret, KEY);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            createPost: {
              __typename: 'PostActionSuccess',
              post: { id: 'post_987' },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const adapter = createBufferPublisherAdapter(KEY, { fetchFn: fetchMock });
    const result = await adapter.schedulePost({
      channelId: 'ch_abc',
      encryptedToken: encrypted,
      videoUrl: 'https://cdn.example.com/c1/j1/final.mp4',
      cleanCaption: 'Video baru!\n\n#tiktok',
      scheduledAt: '2026-12-01T10:00:00.000Z',
      publishMode: 'auto_publish',
      isAigc: true,
    });

    expect(result.externalPostId).toBe('post_987');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0];
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${rawSecret}`,
    );
    expect(JSON.stringify(result)).not.toContain(rawSecret);

    const failingFetch = vi
      .fn()
      .mockResolvedValue(new Response('Unauthorized', { status: 401 }));
    const failingAdapter = createBufferPublisherAdapter(KEY, {
      fetchFn: failingFetch,
    });

    await expect(
      failingAdapter.schedulePost({
        channelId: 'ch_abc',
        encryptedToken: encrypted,
        videoUrl: 'https://cdn.example.com/c1/j1/final.mp4',
        cleanCaption: 'Test',
        scheduledAt: '2026-12-01T10:00:00.000Z',
        publishMode: 'notify_me',
        isAigc: false,
      }),
    ).rejects.toSatisfy((err: Error) => !err.message.includes(rawSecret));
  });
});

describe('/api/jobs/[id]/publish route & manual_share', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('supports manual_share without Buffer credentials and inherits creator default_publish_mode', async () => {
    const sendChecklist = vi.fn().mockResolvedValue(undefined);
    const schedule = await scheduleJobPublish(
      {
        actorId: 'c1',
        effectiveCreatorId: 'c1',
        role: 'creator',
        isAdminAssist: false,
      },
      {
        jobId: 'j1',
        provider: 'manual_share',
        scheduledAt: '2026-12-01T09:00:00Z',
      },
      {
        fetchJobAndCreator: async () => ({
          creator: {
            id: 'c1',
            buffer_channel_id: null,
            buffer_token_enc: null,
            telegram_user_id: 555,
            default_publish_mode: 'auto_publish',
          },
          job: {
            id: 'j1',
            creator_id: 'c1',
            status: 'awaiting_video_approval',
            caption_text: 'Manual share video',
            hashtags: ['#fyp'],
            sound_note: 'Trending sound',
            product_link_note: null,
            is_aigc: true,
            final_video_url: 'https://pub/v.mp4',
          },
        }),
        chat: { sendScheduleReminder: sendChecklist },
        saveSchedule: async (s) => s,
        markJobScheduled: async () => undefined,
      },
    );

    expect(schedule.provider).toBe('manual_share');
    expect(schedule.publish_mode).toBe('auto_publish');
    expect(schedule.external_post_id).toBeNull();
    expect(sendChecklist).toHaveBeenCalledWith(
      expect.objectContaining({
        isAigc: true,
        provider: 'manual_share',
        publishMode: 'auto_publish',
      }),
    );
  });

  it('rejects POST and PATCH /api/jobs/[id]/publish with 403 when Admin Assist is active', async () => {
    const signingSecret = 'a'.repeat(32);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key');
    vi.stubEnv('GEMINI_API_KEY', 'gemini-key');
    vi.stubEnv('APP_SIGNING_SECRET', signingSecret);
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'ab'.repeat(32));
    vi.stubEnv('RENDER_CALLBACK_SECRET', 'b'.repeat(32));
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'bot-token');
    vi.stubEnv('TELEGRAM_WEBHOOK_SECRET', 'webhook-secret');
    vi.stubEnv('CRON_SECRET', 'cron-secret');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example.com');

    const sessionCookie = signSessionCookie(
      { creatorId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'admin' },
      signingSecret,
    );
    const assistCookie = signAssistCookie(
      {
        assistSessionId: '99999999-0000-4000-8000-000000000001',
        adminId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        targetCreatorId: '11111111-1111-4111-8111-111111111111',
      },
      signingSecret,
    );

    // Mock fetch against Supabase REST so resolveAuthContext sees an active assist session + opted-in creator.
    const futureIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/rest/v1/admin_assist_sessions')) {
        return new Response(
          JSON.stringify({
            id: '99999999-0000-4000-8000-000000000001',
            admin_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            target_creator_id: '11111111-1111-4111-8111-111111111111',
            expires_at: futureIso,
            revoked_at: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/creators')) {
        return new Response(
          JSON.stringify({
            id: '11111111-1111-4111-8111-111111111111',
            role: 'creator',
            allow_admin_assist: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('null', { status: 404 });
    });

    const cookieHeader = `${SESSION_COOKIE_NAME}=${sessionCookie}; ${ADMIN_ASSIST_COOKIE_NAME}=${assistCookie}`;
    const jobId = '55555555-5555-4555-8555-555555555551';

    const postRes = await publishPostRoute(
      new Request(`https://app.example.com/api/jobs/${jobId}/publish`, {
        method: 'POST',
        headers: {
          Cookie: cookieHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ provider: 'buffer' }),
      }),
      { params: Promise.resolve({ id: jobId }) },
    );
    expect(postRes.status).toBe(403);

    const patchRes = await publishPatchRoute(
      new Request(`https://app.example.com/api/jobs/${jobId}/publish`, {
        method: 'PATCH',
        headers: { Cookie: cookieHeader },
      }),
      { params: Promise.resolve({ id: jobId }) },
    );
    expect(patchRes.status).toBe(403);
  });

  it('uses Telegram HTML parse_mode and escapes user/LLM/enum/URL values for manual_share notifications', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const checklistText = formatScheduleChecklistText({
      scheduleId: 'sched-1',
      jobId: 'job-1',
      creatorId: 'c1',
      telegramUserId: 99,
      title: 'Promo <Pedas> & Gurih',
      cleanCaption: 'Cobain <Rendang> & Sambal_enak!\n\n#kuliner_id',
      soundNote: 'Mood <chill> & beat_cepat',
      productLinkNote: 'Keranjang <1> & 2',
      isAigc: true,
      publishMode: 'notify_me',
      provider: 'manual_share',
      scheduledAt: '2026-12-01T09:00:00Z',
      finalVideoUrl: 'https://cdn.example.com/c1/job_1/final.mp4?a=1&b=<2>',
      kind: 'scheduled',
    });

    expect(checklistText).toContain('<b>');
    expect(checklistText).not.toContain('*Jadwal Publish Siap!*');
    expect(checklistText).toContain('Promo &lt;Pedas&gt; &amp; Gurih');
    expect(checklistText).toContain('Cobain &lt;Rendang&gt; &amp; Sambal_enak!');
    expect(checklistText).toContain('https://cdn.example.com/c1/job_1/final.mp4?a=1&amp;b=&lt;2&gt;');
    expect(escapeTelegramHtml('a & b < c > d')).toBe('a &amp; b &lt; c &gt; d');

    await sendTelegramBotMessage('bot-tok', 99, checklistText, undefined, fetchMock);
    const [, init] = fetchMock.mock.calls[0];
    const parsedBody = JSON.parse(String(init?.body));
    expect(parsedBody.parse_mode).toBe('HTML');
  });

  it('rejects markSchedulePublished when schedule.job_id does not match job.id', async () => {
    await expect(
      markSchedulePublished(
        {
          actorId: 'c1',
          effectiveCreatorId: 'c1',
          role: 'creator',
          isAdminAssist: false,
        },
        { scheduleId: 'sched-b', jobId: 'job-a' },
        {
          fetchScheduleAndJob: async () => ({
            schedule: {
              id: 'sched-b',
              job_id: 'job-b',
              creator_id: 'c1',
              provider: 'buffer',
              publish_mode: 'notify_me',
              scheduled_at: '2026-12-01T09:00:00Z',
              reminder_sent_at: null,
              external_post_id: 'buf_b',
              status: 'notified',
              response_payload: null,
              created_at: '2026-12-01T08:00:00Z',
            },
            job: {
              id: 'job-a',
              creator_id: 'c1',
              mode: 'product_promo',
              status: 'scheduled',
            },
          }),
          updateSchedulePublished: vi.fn(),
          updateJobPublished: vi.fn(),
        },
      ),
    ).rejects.toThrow(/cocok|tidak ditemukan/i);
  });

  it('allows markJobScheduled to transition failed -> scheduled clearing failure fields and throws InvalidJobTransitionError on 0 rows', async () => {
    const updatePayloads: unknown[] = [];
    const statusFilters: unknown[] = [];
    let returnRow: { id: string } | null = { id: 'job-1' };

    const fakeAdmin = {
      from: () => ({
        update(patch: unknown) {
          updatePayloads.push(patch);
          return {
            eq() {
              return this;
            },
            in(_col: string, vals: unknown[]) {
              statusFilters.push(vals);
              return this;
            },
            select() {
              return {
                maybeSingle: async () => ({ data: returnRow, error: null }),
              };
            },
          };
        },
      }),
    };

    const deps = createSupabasePublishDeps(fakeAdmin as never, KEY);
    await deps.markJobScheduled('job-1', 'c1');

    expect(statusFilters[0]).toEqual(['awaiting_video_approval', 'failed']);
    expect(updatePayloads[0]).toEqual({
      status: 'scheduled',
      error_message: null,
      last_failed_stage: null,
    });

    returnRow = null;
    await expect(deps.markJobScheduled('job-1', 'c1')).rejects.toBeInstanceOf(
      InvalidJobTransitionError,
    );
  });

  it('maps BufferPublishError statusCode cleanly in POST /api/jobs/[id]/publish instead of 500', async () => {
    const signingSecret = 'a'.repeat(32);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key');
    vi.stubEnv('GEMINI_API_KEY', 'gemini-key');
    vi.stubEnv('APP_SIGNING_SECRET', signingSecret);
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', KEY);
    vi.stubEnv('RENDER_CALLBACK_SECRET', 'b'.repeat(32));
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'bot-token');
    vi.stubEnv('TELEGRAM_WEBHOOK_SECRET', 'webhook-secret');
    vi.stubEnv('CRON_SECRET', 'cron-secret');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example.com');

    const creatorId = '11111111-1111-4111-8111-111111111111';
    const jobId = '55555555-5555-4555-8555-555555555551';
    const sessionCookie = signSessionCookie(
      { creatorId, role: 'creator' },
      signingSecret,
    );
    const encToken = encryptSecret('buf_tok', KEY);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/rest/v1/content_jobs')) {
        return new Response(
          JSON.stringify({
            id: jobId,
            creator_id: creatorId,
            mode: 'product_promo',
            status: 'awaiting_video_approval',
            title: 'Test',
            caption_text: 'Halo',
            hashtags: ['#fyp'],
            sound_note: null,
            product_link_note: null,
            is_aigc: false,
            final_video_url: 'https://cdn.example.com/v.mp4',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/creators')) {
        return new Response(
          JSON.stringify({
            id: creatorId,
            buffer_channel_id: 'ch_1',
            buffer_token_enc: encToken,
            telegram_user_id: null,
            default_publish_mode: 'notify_me',
            timezone: 'Asia/Jakarta',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('api.buffer.com/graphql')) {
        return new Response(
          JSON.stringify({
            data: {
              createPost: {
                __typename: 'MutationError',
                message: 'Invalid Buffer channel',
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('null', { status: 404 });
    });

    const res = await publishPostRoute(
      new Request(`https://app.example.com/api/jobs/${jobId}/publish`, {
        method: 'POST',
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          provider: 'buffer',
          publishMode: 'notify_me',
          scheduledAt: '2026-12-01T12:00:00Z',
        }),
      }),
      { params: Promise.resolve({ id: jobId }) },
    );

    expect(res.status).toBe(400);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const json = (await res.json()) as { error: string };
    expect(json.error).toContain('Invalid Buffer channel');
    expect(new BufferPublishError('x', 502).statusCode).toBe(502);
  });
});

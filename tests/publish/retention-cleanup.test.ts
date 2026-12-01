import { describe, it, expect, vi } from 'vitest';
import {
  createSupabaseDailyBriefCronDeps,
  createSupabaseRetentionDeps,
  formatDailyBriefTelegramText,
  runDailyBriefCron,
  runRetentionCleanup,
  runScheduleReminders,
  verifyCronBearerToken,
} from '@/lib/publish/cron-jobs';
import { POST as dailyBriefCronPost } from '@/app/api/internal/cron/daily-brief/route';
import { POST as remindersCleanupCronPost } from '@/app/api/internal/cron/reminders-and-cleanup/route';

describe('retention-cleanup', () => {
  it('deletes job_inputs > 48h after render and final.mp4 > 14d from scheduled_at, refusing invalid paths', async () => {
    const deleteObj = vi.fn().mockResolvedValue(undefined);
    const onInvalidPath = vi.fn();
    const now = new Date('2026-12-15T00:00:00Z');
    const res = await runRetentionCleanup(now, {
      listExpiredInputs: async () => [
        { id: 'in1', creator_id: 'c1', storage_path: 'c1/j1/raw.mp4' },
        { id: 'in2', creator_id: 'c1', storage_path: 'c2/j9/traversal.mp4' }, // mismatched owner!
      ],
      listExpiredRenders: async () => [
        { id: 'j1', creator_id: 'c1', final_video_path: 'c1/j1/out.mp4' },
      ],
      deleteStorageObject: deleteObj,
      markInputDeleted: async () => undefined,
      markJobArchived: async () => undefined,
      onInvalidPath,
    });
    expect(res).toEqual({ deletedInputs: 1, deletedRenders: 1 });
    expect(deleteObj).toHaveBeenCalledTimes(2);
    expect(deleteObj).toHaveBeenCalledWith('inputs-ephemeral', 'c1/j1/raw.mp4');
    expect(deleteObj).toHaveBeenCalledWith('renders-public', 'c1/j1/out.mp4');
    expect(onInvalidPath).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'input',
        id: 'in2',
        storagePath: 'c2/j9/traversal.mp4',
      }),
    );
  });

  it('cleans up associated base-*.mp4 artifacts with path validation when archiving expired renders', async () => {
    const deleteObj = vi.fn().mockResolvedValue(undefined);
    const markJobArchived = vi.fn().mockResolvedValue(undefined);
    const onInvalidPath = vi.fn();
    const now = new Date('2026-12-15T00:00:00Z');

    const res = await runRetentionCleanup(now, {
      listExpiredInputs: async () => [],
      listExpiredRenders: async () => [
        {
          id: 'j1',
          creator_id: 'c1',
          final_video_path: 'c1/j1/final-abc.mp4',
        },
      ],
      listBaseRenderPaths: async () => [
        'c1/j1/base-r1.mp4',
        'c2/j1/base-hijack.mp4', // invalid creator prefix - must be refused!
        'c1/other-job/base-r2.mp4', // wrong job folder - must be refused!
      ],
      deleteStorageObject: deleteObj,
      markInputDeleted: async () => undefined,
      markJobArchived,
      onInvalidPath,
    });

    expect(res).toEqual({ deletedInputs: 0, deletedRenders: 1 });
    expect(deleteObj).toHaveBeenCalledTimes(2);
    expect(deleteObj).toHaveBeenCalledWith(
      'renders-public',
      'c1/j1/final-abc.mp4',
    );
    expect(deleteObj).toHaveBeenCalledWith(
      'renders-public',
      'c1/j1/base-r1.mp4',
    );
    expect(markJobArchived).toHaveBeenCalledWith('j1', 'c1');
    expect(onInvalidPath).toHaveBeenCalledTimes(2);
  });
});

describe('schedule reminders & cron auth', () => {
  it('sends due schedule reminders and auto-marks schedules published after +7 days', async () => {
    const sendReminder = vi.fn().mockResolvedValue(undefined);
    const markScheduleNotified = vi.fn().mockResolvedValue(undefined);
    const autoMarkPublished = vi.fn().mockResolvedValue(undefined);
    const now = new Date('2026-12-15T09:00:00Z');

    const res = await runScheduleReminders(now, {
      listDueSchedules: async () => [
        {
          scheduleId: 's1',
          jobId: 'j1',
          creatorId: 'c1',
          telegramUserId: 12345,
          title: 'Rendang Promo',
          captionText: 'Rendang mantap',
          hashtags: ['#kuliner'],
          soundNote: 'Trending sound',
          productLinkNote: 'Keranjang 1',
          isAigc: true,
          publishMode: 'notify_me',
          provider: 'buffer',
          scheduledAt: '2026-12-15T08:55:00Z',
          finalVideoUrl: 'https://pub/v.mp4',
        },
      ],
      listStaleSchedules: async () => [
        { scheduleId: 's-old', jobId: 'j-old', creatorId: 'c1' },
      ],
      sendReminder,
      markScheduleNotified,
      autoMarkPublished,
    });

    expect(res).toEqual({ reminded: 1, autoMarkedPublished: 1 });
    expect(sendReminder).toHaveBeenCalledTimes(1);
    expect(sendReminder.mock.calls[0][0]).toMatchObject({
      scheduleId: 's1',
      cleanCaption: 'Rendang mantap\n\n#kuliner',
      isAigc: true,
    });
    expect(markScheduleNotified).toHaveBeenCalledWith(
      's1',
      'c1',
      now.toISOString(),
    );
    expect(autoMarkPublished).toHaveBeenCalledWith('s-old', 'j-old', 'c1');
  });

  it('verifies CRON_SECRET with timing-safe comparison and rejects invalid/missing Bearer tokens with 401', async () => {
    expect(verifyCronBearerToken('Bearer my-secret-123', 'my-secret-123')).toBe(
      true,
    );
    expect(verifyCronBearerToken('Bearer wrong-secret', 'my-secret-123')).toBe(
      false,
    );
    expect(verifyCronBearerToken(null, 'my-secret-123')).toBe(false);
    expect(verifyCronBearerToken('Basic abc', 'my-secret-123')).toBe(false);

    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key');
    vi.stubEnv('GEMINI_API_KEY', 'gemini-key');
    vi.stubEnv('APP_SIGNING_SECRET', 'a'.repeat(32));
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'ab'.repeat(32));
    vi.stubEnv('RENDER_CALLBACK_SECRET', 'b'.repeat(32));
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'bot-token');
    vi.stubEnv('TELEGRAM_WEBHOOK_SECRET', 'webhook-secret');
    vi.stubEnv('CRON_SECRET', 'cron-secret-value');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example.com');

    try {
      const res1 = await dailyBriefCronPost(
        new Request('https://app.example.com/api/internal/cron/daily-brief', {
          method: 'POST',
          headers: { Authorization: 'Bearer wrong' },
        }),
      );
      expect(res1.status).toBe(401);

      const res2 = await remindersCleanupCronPost(
        new Request(
          'https://app.example.com/api/internal/cron/reminders-and-cleanup',
          { method: 'POST' },
        ),
      );
      expect(res2.status).toBe(401);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('runs daily brief cron idempotently in each creator timezone', async () => {
    const generateBrief = vi.fn().mockResolvedValue({
      ideas: [
        {
          title: 'Ide 1',
          suggested_mode: 'product_promo',
          hook: 'Hook 1',
          angle: 'Angle 1',
          sound_note: 'Sound 1',
        },
        {
          title: 'Ide 2',
          suggested_mode: 'vlog_affiliate',
          hook: 'Hook 2',
          angle: 'Angle 2',
          sound_note: 'Sound 2',
        },
        {
          title: 'Ide 3',
          suggested_mode: 'faceless_ai',
          hook: 'Hook 3',
          angle: 'Angle 3',
          sound_note: 'Sound 3',
        },
      ],
    });
    const sendBriefNotification = vi.fn().mockResolvedValue(undefined);
    const markBriefSent = vi.fn().mockResolvedValue(undefined);

    const summary = await runDailyBriefCron(
      new Date('2026-12-01T00:00:00Z'),
      {
        listCreators: async () => [
          {
            id: 'c1',
            display_name: 'Rina',
            telegram_user_id: 101,
            timezone: 'Asia/Jakarta',
            default_mode: 'product_promo',
            default_audio_mode: 'edge_tts',
            dna_markdown: 'Tone ramah',
          },
          {
            id: 'c2',
            display_name: 'Budi',
            telegram_user_id: null,
            timezone: 'Asia/Jakarta',
            default_mode: 'vlog_affiliate',
            default_audio_mode: 'silent_or_native',
            dna_markdown: 'Tone santai',
          },
        ],
        hasSentBrief: async (cid) => cid === 'c2',
        generateBrief,
        sendBriefNotification,
        markBriefSent,
      },
    );

    expect(summary).toEqual({
      processed: 2,
      sent: 1,
      skipped: 1,
      failed: 0,
    });
    expect(generateBrief).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'c1' }),
      '2026-12-01',
    );
    expect(sendBriefNotification).toHaveBeenCalledTimes(1);
    expect(markBriefSent).toHaveBeenCalledWith(
      'c1',
      '2026-12-01',
      '2026-12-01T00:00:00.000Z',
    );
  });

  it('formats Daily Brief Telegram text with valid HTML escaping for modes and user/LLM strings', () => {
    const html = formatDailyBriefTelegramText('Asep & <Co>', '2026-12-01', {
      ideas: [
        {
          title: 'Resep <Kilat> & Hemat',
          suggested_mode: 'product_promo',
          hook: '100% <Asli> & Enak',
          angle: 'Bahas fitur_utama & harga < 50rb',
          sound_note: 'Beat ceria',
        },
        {
          title: 'Vlog Harian',
          suggested_mode: 'vlog_affiliate',
          hook: 'Review jujur > hype',
          angle: 'Pakai sehari-hari',
          sound_note: '',
        },
        {
          title: 'Fakta Unik',
          suggested_mode: 'faceless_ai',
          hook: 'Tahukah & fakta',
          angle: 'Visual motion card',
          sound_note: '',
        },
      ],
    });

    expect(html).toContain('<b>Daily Brief (2026-12-01)</b>');
    expect(html).toContain('Halo Asep &amp; &lt;Co&gt;!');
    expect(html).toContain('<b>Resep &lt;Kilat&gt; &amp; Hemat</b> (product_promo)');
    expect(html).toContain('(vlog_affiliate)');
    expect(html).toContain('(faceless_ai)');
    expect(html).toContain('Review jujur &gt; hype');
    expect(html).toContain('harga &lt; 50rb');
    expect(html).not.toContain('*Daily Brief');
  });

  it('enforces 48h post-render vs 7d failed/archived retention rules and paginates deterministically without limit(200) starvation', async () => {
    const now = new Date('2026-12-15T00:00:00Z');
    const cutoff48h = new Date(now.getTime() - 48 * 3600 * 1000).toISOString();

    // 205 non-expired inputs created first, followed by expired inputs to verify pagination prevents starvation.
    const fillerInputs = Array.from({ length: 205 }, (_, idx) => ({
      id: `in-active-${idx}`,
      job_id: 'j-active',
      creator_id: 'c1',
      storage_path: `c1/j-active/f-${idx}.mp4`,
      created_at: '2026-12-01T00:00:00Z',
    }));

    const inputsDataset = [
      ...fillerInputs,
      // Post-render job whose input is >48h old, BUT latest succeeded render finished only 10h ago -> MUST NOT delete!
      {
        id: 'in-recent-rerender',
        job_id: 'j-recent-render',
        creator_id: 'c1',
        storage_path: 'c1/j-recent-render/raw.mp4',
        created_at: '2026-12-01T00:00:00Z',
      },
      // Post-render job whose latest succeeded render finished 60h ago -> MUST delete!
      {
        id: 'in-old-render',
        job_id: 'j-old-render',
        creator_id: 'c1',
        storage_path: 'c1/j-old-render/raw.mp4',
        created_at: '2026-12-12T00:00:00Z',
      },
      // Failed job updated 3 days ago (< 7d) without succeeded render -> MUST NOT delete!
      {
        id: 'in-failed-3d',
        job_id: 'j-failed-3d',
        creator_id: 'c1',
        storage_path: 'c1/j-failed-3d/raw.mp4',
        created_at: '2026-12-10T00:00:00Z',
      },
      // Failed job updated 8 days ago (>= 7d) -> MUST delete!
      {
        id: 'in-failed-8d',
        job_id: 'j-failed-8d',
        creator_id: 'c1',
        storage_path: 'c1/j-failed-8d/raw.mp4',
        created_at: '2026-12-06T00:00:00Z',
      },
      // Archived job updated 8 days ago (>= 7d) -> MUST delete!
      {
        id: 'in-archived-8d',
        job_id: 'j-archived-8d',
        creator_id: 'c1',
        storage_path: 'c1/j-archived-8d/raw.mp4',
        created_at: '2026-12-06T00:00:00Z',
      },
    ];

    const jobsRows = [
      {
        id: 'j-active',
        creator_id: 'c1',
        status: 'awaiting_visual_approval',
        updated_at: '2026-12-14T20:00:00Z',
      },
      {
        id: 'j-recent-render',
        creator_id: 'c1',
        status: 'awaiting_video_approval',
        updated_at: '2026-12-14T14:00:00Z',
      },
      {
        id: 'j-old-render',
        creator_id: 'c1',
        status: 'scheduled',
        updated_at: '2026-12-12T12:00:00Z',
      },
      {
        id: 'j-failed-3d',
        creator_id: 'c1',
        status: 'failed',
        updated_at: '2026-12-12T00:00:00Z',
      },
      {
        id: 'j-failed-8d',
        creator_id: 'c1',
        status: 'failed',
        updated_at: '2026-12-07T00:00:00Z',
      },
      {
        id: 'j-archived-8d',
        creator_id: 'c1',
        status: 'archived',
        updated_at: '2026-12-07T00:00:00Z',
      },
    ];

    const renderRunRows = [
      // j-recent-render had an old render AND a recent re-render 10h ago; latest succeeded is 10h ago!
      {
        job_id: 'j-recent-render',
        creator_id: 'c1',
        status: 'succeeded',
        finished_at: '2026-12-10T00:00:00Z',
      },
      {
        job_id: 'j-recent-render',
        creator_id: 'c1',
        status: 'succeeded',
        finished_at: '2026-12-14T14:00:00Z',
      },
      {
        job_id: 'j-old-render',
        creator_id: 'c1',
        status: 'succeeded',
        finished_at: '2026-12-12T12:00:00Z',
      },
    ];

    const orderCalls: string[] = [];
    const fakeAdmin = {
      from(table: string) {
        if (table === 'job_inputs') {
          let rangeFrom = 0;
          let rangeTo = 999;
          return {
            select() {
              return this;
            },
            is() {
              return this;
            },
            order(col: string) {
              orderCalls.push(`job_inputs:${col}`);
              return this;
            },
            range(from: number, to: number) {
              rangeFrom = from;
              rangeTo = to;
              return Promise.resolve({
                data: inputsDataset.slice(rangeFrom, rangeTo + 1),
                error: null,
              });
            },
            limit(n: number) {
              return Promise.resolve({
                data: inputsDataset.slice(0, n),
                error: null,
              });
            },
          };
        }
        if (table === 'render_runs') {
          let jobFilter: string[] = [];
          return {
            select() {
              return this;
            },
            in(_col: string, ids: string[]) {
              jobFilter = ids;
              return this;
            },
            eq() {
              return Promise.resolve({
                data: renderRunRows.filter((r) => jobFilter.includes(r.job_id)),
                error: null,
              });
            },
          };
        }
        if (table === 'content_jobs') {
          let jobFilter: string[] = [];
          return {
            select() {
              return this;
            },
            in(_col: string, ids: string[]) {
              jobFilter = ids;
              return Promise.resolve({
                data: jobsRows.filter((j) => jobFilter.includes(j.id)),
                error: null,
              });
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    };

    const retentionDeps = createSupabaseRetentionDeps(fakeAdmin as never);
    const expired = await retentionDeps.listExpiredInputs(cutoff48h, now.toISOString());

    expect(orderCalls).toContain('job_inputs:created_at');
    expect(expired.map((e) => e.id)).toEqual([
      'in-old-render',
      'in-failed-8d',
      'in-archived-8d',
    ]);
  });

  it('ignores empty [] ideas_json in getExistingBrief and sends Telegram Daily Brief inline keyboard buttons with briefId', async () => {
    let storedBriefRow: {
      id: string;
      creator_id: string;
      brief_date: string;
      ideas_json: unknown[];
    } | null = {
      id: 'brief-empty-1',
      creator_id: 'c1',
      brief_date: '2026-12-01',
      ideas_json: [], // empty placeholder row must NOT satisfy getExistingBrief
    };

    const telegramCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input, init) => {
        const url = String(input);
        if (url.includes('api.telegram.org')) {
          telegramCalls.push({
            url,
            body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
          });
          return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), {
            status: 200,
          });
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });

    const fakeAdmin = {
      from(table: string) {
        if (table === 'daily_briefs') {
          return {
            select() {
              return {
                eq() { return this; },
                async maybeSingle() {
                  return { data: storedBriefRow ? { ...storedBriefRow } : null, error: null };
                },
              };
            },
            upsert(row: { creator_id: string; brief_date: string; ideas_json: unknown[] }) {
              storedBriefRow = {
                id: 'brief-uuid-999',
                creator_id: row.creator_id,
                brief_date: row.brief_date,
                ideas_json: row.ideas_json,
              };
              return {
                select() {
                  return {
                    async single() {
                      return { data: { id: 'brief-uuid-999' }, error: null };
                    },
                  };
                },
                then(resolve: (val: { error: null }) => void) {
                  resolve({ error: null });
                },
              };
            },
          };
        }
        if (table === 'creator_assets' || table === 'trend_notes') {
          return {
            select() {
              return {
                eq() { return this; },
                gt() { return this; },
                or() { return Promise.resolve({ data: [], error: null }); },
                then(resolve: (val: { data: unknown[]; error: null }) => void) {
                  resolve({ data: [], error: null });
                },
              };
            },
          };
        }
        return {};
      },
    };

    try {
      const validIdeas = [
        {
          title: 'Ide Satu',
          suggested_mode: 'product_promo' as const,
          hook: 'Hook 1',
          angle: 'Angle 1',
          sound_note: 'Sound 1',
        },
        {
          title: 'Ide Dua',
          suggested_mode: 'vlog_affiliate' as const,
          hook: 'Hook 2',
          angle: 'Angle 2',
          sound_note: 'Sound 2',
        },
        {
          title: 'Ide Tiga',
          suggested_mode: 'faceless_ai' as const,
          hook: 'Hook 3',
          angle: 'Angle 3',
          sound_note: 'Sound 3',
        },
      ];
      const generateDailyBrief = vi.fn().mockResolvedValue({ ideas: validIdeas });

      const cronDeps = createSupabaseDailyBriefCronDeps(
        fakeAdmin as never,
        {
          NEXT_PUBLIC_SUPABASE_URL: 'https://demo.supabase.co',
          NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
          SUPABASE_SERVICE_ROLE_KEY: 'service-key',
          GEMINI_API_KEY: 'gem-key',
          APP_SIGNING_SECRET: 's'.repeat(32),
          TOKEN_ENCRYPTION_KEY: 'b'.repeat(64),
          RENDER_CALLBACK_SECRET: 'r'.repeat(32),
          TELEGRAM_BOT_TOKEN: 'bot-tok-123',
          TELEGRAM_WEBHOOK_SECRET: 'wh-sec',
          CRON_SECRET: 'cron-sec',
          NEXT_PUBLIC_APP_URL: 'https://app.example.test',
          ENABLE_PAID_PROVIDERS: false,
        },
        {
          llm: {
            generateDailyBrief,
            humanizeIndonesianCopy: async (t: string) => t,
          },
        },
      );

      const creator = {
        id: 'c1',
        display_name: 'Sari',
        telegram_user_id: 777123,
        timezone: 'Asia/Jakarta',
        default_mode: 'product_promo' as const,
        default_audio_mode: 'silent_or_native' as const,
        dna_markdown: '',
      };

      // Because storedBriefRow.ideas_json is [], getExistingBrief must return null and regenerate 3 ideas + briefId
      const generatedBrief = await cronDeps.generateBrief(creator, '2026-12-01');
      expect(generateDailyBrief).toHaveBeenCalledTimes(1);
      expect(generatedBrief.briefId).toBe('brief-uuid-999');

      await cronDeps.sendBriefNotification!(creator, '2026-12-01', generatedBrief);

      expect(telegramCalls).toHaveLength(1);
      const markup = telegramCalls[0].body.reply_markup as {
        inline_keyboard?: Array<Array<{ callback_data?: string; text?: string }>>;
      };
      expect(markup?.inline_keyboard).toHaveLength(3);
      expect(markup?.inline_keyboard?.[0]?.[0]?.callback_data).toBe('brief:brief-uuid-999:0');
      expect(markup?.inline_keyboard?.[1]?.[0]?.callback_data).toBe('brief:brief-uuid-999:1');
      expect(markup?.inline_keyboard?.[2]?.[0]?.callback_data).toBe('brief:brief-uuid-999:2');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('cleans up job_scenes.generated_media_path for expired/archived renders with assertCreatorStoragePath validation', async () => {
    const deleteObj = vi.fn().mockResolvedValue(undefined);
    const markJobArchived = vi.fn().mockResolvedValue(undefined);
    const clearSceneMediaPath = vi.fn().mockResolvedValue(undefined);
    const onInvalidPath = vi.fn();
    const now = new Date('2026-12-15T00:00:00Z');

    const res = await runRetentionCleanup(now, {
      listExpiredInputs: async () => [],
      listExpiredRenders: async () => [
        {
          id: 'j1',
          creator_id: 'c1',
          final_video_path: 'c1/j1/final-abc.mp4',
        },
      ],
      listSceneMediaPaths: async () => [
        'c1/j1/scene-s1.jpg',
        'c2/j1/scene-hijack.jpg', // wrong creator - must be rejected!
      ],
      listArchivedSceneMedia: async () => [
        {
          sceneId: 's-arch-1',
          jobId: 'j-arch',
          creatorId: 'c1',
          storagePath: 'c1/j-arch/scene-arch.png',
        },
        {
          sceneId: 's-arch-bad',
          jobId: 'j-arch',
          creatorId: 'c1',
          storagePath: 'c2/j-arch/evil.png',
        },
      ],
      clearSceneMediaPath,
      deleteStorageObject: deleteObj,
      markInputDeleted: async () => undefined,
      markJobArchived,
      onInvalidPath,
    } as never);

    expect(res).toEqual({ deletedInputs: 0, deletedRenders: 1 });
    expect(deleteObj).toHaveBeenCalledWith('renders-public', 'c1/j1/final-abc.mp4');
    expect(deleteObj).toHaveBeenCalledWith('inputs-ephemeral', 'c1/j1/scene-s1.jpg');
    expect(deleteObj).toHaveBeenCalledWith('inputs-ephemeral', 'c1/j-arch/scene-arch.png');
    expect(deleteObj).not.toHaveBeenCalledWith('inputs-ephemeral', 'c2/j1/scene-hijack.jpg');
    expect(deleteObj).not.toHaveBeenCalledWith('inputs-ephemeral', 'c2/j-arch/evil.png');
    expect(clearSceneMediaPath).toHaveBeenCalledWith('s-arch-1', 'c1');
    expect(onInvalidPath).toHaveBeenCalledTimes(2);
  });
});

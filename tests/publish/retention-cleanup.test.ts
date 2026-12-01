import { describe, it, expect, vi } from 'vitest';
import {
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
});

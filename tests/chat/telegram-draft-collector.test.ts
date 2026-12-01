import { describe, it, expect, vi } from 'vitest';
import {
  createSupabaseTelegramDeps,
  createTelegramChatAdapter,
} from '@/lib/adapters/chat/telegram';
import type { ActiveDraftPatch } from '@/lib/adapters/chat/types';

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
  ENABLE_PAID_PROVIDERS: false,
  GITHUB_TOKEN: 'ghp_test',
  GITHUB_REPO: 'owner/repo',
};

const CREATOR_1 = '11111111-1111-4111-8111-111111111111';
const JOB_VLOG = '55555555-5555-4555-8555-555555555552';

describe('telegram active draft collector & vlog disambiguation', () => {
  it('accumulates 3 album photos + voice note into one draft card and shows [Pasang ke Vlog] when awaiting_footage exists', async () => {
    const draftState = {
      media_items: [] as unknown[],
      voice_file_ids: [] as string[],
      text_notes: [] as string[],
      reference_urls: [] as string[],
      status_message_id: null as number | null,
    };
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 501 });
    const editMessageText = vi.fn().mockResolvedValue(undefined);
    const adapter = createTelegramChatAdapter({
      botApi: { sendMessage, editMessageText, answerCallbackQuery: vi.fn() },
      findCreatorByTelegramId: async () => ({
        id: 'c1',
        display_name: 'Kakak',
        default_mode: 'vlog_affiliate',
      }),
      upsertActiveDraft: async (_cid: string, patch: ActiveDraftPatch) => {
        if (patch.mediaItem) draftState.media_items.push(patch.mediaItem);
        if (patch.voiceFileId) draftState.voice_file_ids.push(patch.voiceFileId);
        if (patch.textNote) draftState.text_notes.push(patch.textNote);
        if (patch.referenceUrl) draftState.reference_urls.push(patch.referenceUrl);
        if (patch.statusMessageId) {
          draftState.status_message_id = patch.statusMessageId;
        }
        return draftState;
      },
      findOpenAwaitingFootageJob: async () => ({
        id: 'j-vlog',
        title: 'Review Tumbler',
      }),
      issueJobMagicUrl: async () => 'https://app.test/auth/magic?token=abc',
    } as never);

    for (const fid of ['p1', 'p2', 'p3']) {
      await adapter.handleIncomingUpdate({
        message: {
          chat: { id: 10 },
          from: { id: 10 },
          media_group_id: 'grp1',
          photo: [{ file_id: fid, file_size: 100_000 }],
        },
      });
    }
    await adapter.handleIncomingUpdate({
      message: {
        chat: { id: 10 },
        from: { id: 10 },
        voice: { file_id: 'v1', file_size: 50_000 },
      },
    });
    expect(draftState.media_items).toHaveLength(3);
    expect(draftState.voice_file_ids).toHaveLength(1);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(editMessageText).toHaveBeenCalledTimes(3);

    const lastEditArgs = editMessageText.mock.calls[2];
    expect(JSON.stringify(lastEditArgs[3])).toContain('draft:attach_vlog:j-vlog');
    expect(JSON.stringify(lastEditArgs[3])).toContain('Pasang ke Vlog');
    expect(JSON.stringify(lastEditArgs[3])).toContain('draft:create_script');
    expect(JSON.stringify(lastEditArgs[3])).toContain('draft:save_assets');
    expect(JSON.stringify(lastEditArgs[3])).toContain('draft:discard');

    // Oversized > 20 MB video triggers friendly PWA fallback link
    await adapter.handleIncomingUpdate({
      message: {
        chat: { id: 10 },
        from: { id: 10 },
        video: { file_id: 'big', file_size: 25 * 1024 * 1024 },
      },
    });
    expect(sendMessage).toHaveBeenLastCalledWith(
      10,
      expect.stringMatching(/20 MB|App/i),
      expect.anything(),
    );
  });

  it('rejects > 20 MB video document without downloading and supports draft callbacks (create_script, save_assets, attach_vlog, discard)', async () => {
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 601 });
    const editMessageText = vi.fn().mockResolvedValue(undefined);
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const downloadFile = vi.fn(async (fileId: string) =>
      fileId === 'vid-ok'
        ? { bytes: new Uint8Array([0x00, 0x00, 0x00, 0x18]), mimeType: 'video/mp4' }
        : { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), mimeType: 'image/jpeg' },
    );

    let activeDraft: {
      id: string;
      status_message_id: number | null;
      text_notes: string[];
      reference_urls: string[];
      voice_file_ids: string[];
      media_items: Array<{
        type: 'photo' | 'video';
        fileId: string;
        mimeType?: string;
        fileSize?: number;
      }>;
    } | null = {
      id: 'd1',
      status_message_id: 600,
      text_notes: ['Review serum vitamin C'],
      reference_urls: ['https://www.tiktok.com/@toko/video/123456'],
      voice_file_ids: ['v-note-1'],
      media_items: [{ type: 'photo', fileId: 'photo-1', mimeType: 'image/jpeg' }],
    };

    const createJobFromDraft = vi.fn().mockResolvedValue({
      id: 'job-new-1',
      title: 'Serum Vitamin C',
      mode: 'product_promo',
      hook_text: 'Kulit kusam? Coba ini!',
    });
    const saveCreatorAssetFromTelegram = vi.fn().mockResolvedValue({ id: 'asset-1' });
    const attachVlogToJob = vi.fn().mockResolvedValue({ jobId: 'j-vlog', title: 'Vlog Kopi' });
    const markDraftStatus = vi.fn(async () => {
      activeDraft = null;
    });
    const discardActiveDraft = vi.fn(async () => {
      activeDraft = null;
    });

    const adapter = createTelegramChatAdapter({
      botApi: {
        sendMessage,
        editMessageText,
        answerCallbackQuery,
        downloadFile,
      },
      findCreatorByTelegramId: async () => ({
        id: 'c1',
        display_name: 'Sari',
        default_mode: 'product_promo',
      }),
      getActiveDraft: async () => activeDraft,
      markDraftStatus,
      discardActiveDraft,
      createJobFromDraft,
      saveCreatorAssetFromTelegram,
      attachVlogToJob,
      findOpenAwaitingFootageJob: async () => ({
        id: 'j-vlog',
        title: 'Vlog Kopi',
      }),
      issueJobMagicUrl: async (_cid: string, jid: string) =>
        `https://app.example.test/api/auth/magic?token=${jid}`,
    } as never);

    // Oversized video sent as document > 20 MB
    await adapter.handleIncomingUpdate({
      message: {
        chat: { id: 10 },
        from: { id: 10 },
        document: {
          file_id: 'big-doc',
          file_name: 'raw.mp4',
          mime_type: 'video/mp4',
          file_size: 21 * 1024 * 1024,
        },
      },
    });
    expect(downloadFile).not.toHaveBeenCalled();
    expect(sendMessage).toHaveBeenLastCalledWith(
      10,
      expect.stringMatching(/20 MB/i),
      expect.objectContaining({
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: expect.stringMatching(/App/i),
                url: 'https://app.example.test/api/auth/magic?token=j-vlog',
              },
            ],
          ],
        },
      }),
    );

    // draft:create_script
    await adapter.handleIncomingUpdate({
      callback_query: {
        id: 'cb-1',
        from: { id: 10 },
        message: { chat: { id: 10 }, message_id: 600 },
        data: 'draft:create_script',
      },
    });
    expect(createJobFromDraft).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'c1' }),
      expect.objectContaining({
        inputText: 'Review serum vitamin C',
        inputReferenceUrl: 'https://www.tiktok.com/@toko/video/123456',
        selectedAssetIds: ['asset-1'],
        voiceNote: expect.objectContaining({ languageHint: 'id' }),
      }),
    );
    expect(markDraftStatus).toHaveBeenCalledWith('c1', 'd1', 'submitted');
    expect(sendMessage).toHaveBeenLastCalledWith(
      10,
      expect.stringContaining('Serum Vitamin C'),
      expect.objectContaining({
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: '✏️ Edit di App',
                url: 'https://app.example.test/api/auth/magic?token=job-new-1',
              },
            ],
          ],
        },
      }),
    );

    // draft:save_assets
    activeDraft = {
      id: 'd2',
      status_message_id: 602,
      text_notes: [],
      reference_urls: [],
      voice_file_ids: [],
      media_items: [{ type: 'photo', fileId: 'photo-2', mimeType: 'image/jpeg' }],
    };
    await adapter.handleIncomingUpdate({
      callback_query: {
        id: 'cb-2',
        from: { id: 10 },
        message: { chat: { id: 10 }, message_id: 602 },
        data: 'draft:save_assets',
      },
    });
    expect(saveCreatorAssetFromTelegram).toHaveBeenCalledTimes(2);
    expect(markDraftStatus).toHaveBeenCalledWith('c1', 'd2', 'submitted');

    // draft:attach_vlog:j-vlog
    activeDraft = {
      id: 'd3',
      status_message_id: 603,
      text_notes: [],
      reference_urls: [],
      voice_file_ids: [],
      media_items: [
        {
          type: 'video',
          fileId: 'vid-ok',
          mimeType: 'video/mp4',
          fileSize: 5 * 1024 * 1024,
        },
      ],
    };
    await adapter.handleIncomingUpdate({
      callback_query: {
        id: 'cb-3',
        from: { id: 10 },
        message: { chat: { id: 10 }, message_id: 603 },
        data: 'draft:attach_vlog:j-vlog',
      },
    });
    expect(attachVlogToJob).toHaveBeenCalledWith(
      'c1',
      'j-vlog',
      expect.objectContaining({ mimeType: 'video/mp4' }),
    );
    expect(markDraftStatus).toHaveBeenCalledWith('c1', 'd3', 'submitted');

    // draft:discard
    activeDraft = {
      id: 'd4',
      status_message_id: 604,
      text_notes: ['draft lama'],
      reference_urls: [],
      voice_file_ids: [],
      media_items: [],
    };
    await adapter.handleIncomingUpdate({
      callback_query: {
        id: 'cb-4',
        from: { id: 10 },
        message: { chat: { id: 10 }, message_id: 604 },
        data: 'draft:discard',
      },
    });
    expect(discardActiveDraft).toHaveBeenCalledWith('c1');
    expect(editMessageText).toHaveBeenLastCalledWith(
      10,
      604,
      expect.stringMatching(/dibatalkan/i),
    );
  });

  it('atomically accumulates concurrent Promise.all album items via append_telegram_draft RPC without lost updates or duplicate cards', async () => {
    let draftRow: {
      id: string;
      creator_id: string;
      status_message_id: number | null;
      text_notes: string[];
      reference_urls: string[];
      voice_file_ids: string[];
      media_items: Array<{ type: 'photo' | 'video'; fileId: string }>;
      status: 'collecting' | 'submitted' | 'discarded';
    } | null = null;

    const rpcCalls: string[] = [];
    const fakeAdmin = {
      async rpc(fn: string, params: Record<string, unknown>) {
        rpcCalls.push(fn);
        if (fn !== 'append_telegram_draft') {
          return { data: null, error: new Error(`Unexpected RPC ${fn}`) };
        }
        // Yield microtask to interleave concurrent calls!
        await Promise.resolve();
        if (!draftRow || draftRow.status !== 'collecting') {
          draftRow = {
            id: 'draft-concurrent-1',
            creator_id: String(params.p_creator_id),
            status_message_id: null,
            text_notes: [],
            reference_urls: [],
            voice_file_ids: [],
            media_items: [],
            status: 'collecting',
          };
        }
        if (params.p_text_note) {
          draftRow.text_notes.push(String(params.p_text_note));
        }
        if (params.p_media_item) {
          const item = params.p_media_item as { type: 'photo' | 'video'; fileId: string };
          if (!draftRow.media_items.some((m) => m.fileId === item.fileId)) {
            draftRow.media_items.push(item);
          }
        }
        return {
          data: [
            {
              ...draftRow,
              text_notes: [...draftRow.text_notes],
              media_items: [...draftRow.media_items],
            },
          ],
          error: null,
        };
      },
      from(table: string) {
        if (table === 'telegram_drafts') {
          return {
            select() {
              return {
                eq() { return this; },
                async maybeSingle() {
                  return { data: draftRow ? { ...draftRow } : null, error: null };
                },
              };
            },
            update(patch: Record<string, unknown>) {
              let requireNullStatusMsg = false;
              const chain = {
                eq() { return chain; },
                is(col: string, val: unknown) {
                  if (col === 'status_message_id' && val === null) {
                    requireNullStatusMsg = true;
                  }
                  return chain;
                },
                select() {
                  return {
                    async maybeSingle() {
                      if (!draftRow || draftRow.status !== 'collecting') {
                        return { data: null, error: null };
                      }
                      if (requireNullStatusMsg && draftRow.status_message_id !== null) {
                        return { data: null, error: null };
                      }
                      draftRow = { ...draftRow, ...patch };
                      return { data: { ...draftRow }, error: null };
                    },
                  };
                },
              };
              return chain;
            },
          };
        }
        return {};
      },
    };

    const supabaseDeps = createSupabaseTelegramDeps(fakeAdmin as never, TEST_ENV);
    let sentCounter = 800;
    const sendMessage = vi.fn(async () => ({ message_id: ++sentCounter }));
    const editMessageText = vi.fn().mockResolvedValue(undefined);
    const deleteMessage = vi.fn().mockResolvedValue(undefined);

    const adapter = createTelegramChatAdapter({
      ...supabaseDeps,
      botApi: { sendMessage, editMessageText, deleteMessage, answerCallbackQuery: vi.fn() },
      findCreatorByTelegramId: async () => ({
        id: CREATOR_1,
        display_name: 'Kakak',
        default_mode: 'product_promo',
      }),
      findOpenAwaitingFootageJob: async () => null,
    });

    await Promise.all([
      adapter.handleIncomingUpdate({
        message: { chat: { id: 10 }, from: { id: 10 }, media_group_id: 'g1', photo: [{ file_id: 'f1' }] },
      }),
      adapter.handleIncomingUpdate({
        message: { chat: { id: 10 }, from: { id: 10 }, media_group_id: 'g1', photo: [{ file_id: 'f2' }] },
      }),
      adapter.handleIncomingUpdate({
        message: { chat: { id: 10 }, from: { id: 10 }, media_group_id: 'g1', photo: [{ file_id: 'f3' }] },
      }),
    ]);

    expect(rpcCalls).toEqual([
      'append_telegram_draft',
      'append_telegram_draft',
      'append_telegram_draft',
    ]);
    const finalDraft = await supabaseDeps.getActiveDraft!(CREATOR_1);
    expect(finalDraft?.media_items).toHaveLength(3);
    expect(finalDraft?.status_message_id).toBe(801);
    expect(deleteMessage).toHaveBeenCalled();
  });

  it('atomically claims draft on callback double-tap, rolls back on failure, and avoids hardcoded document MIME', async () => {
    let draftStatus: 'collecting' | 'submitted' | 'discarded' = 'collecting';
    const claimActiveDraft = vi.fn(async () => {
      if (draftStatus !== 'collecting') return null;
      draftStatus = 'submitted';
      return {
        id: 'd-atomic',
        status_message_id: 900,
        text_notes: ['Buat skrip'],
        reference_urls: [],
        voice_file_ids: [],
        media_items: [{ type: 'photo' as const, fileId: 'png-doc-1' }],
      };
    });
    const markDraftStatus = vi.fn(async (_cid: string, _did: string, nextStatus: 'collecting' | 'submitted' | 'discarded') => {
      draftStatus = nextStatus;
    });
    const createJobFromDraft = vi
      .fn()
      .mockRejectedValueOnce(new Error('Gemini timeout'))
      .mockResolvedValueOnce({
        id: 'job-ok',
        title: 'Skrip PNG',
        mode: 'product_promo',
        hook_text: 'Hook!',
      });
    const saveCreatorAssetFromTelegram = vi.fn().mockResolvedValue({ id: 'asset-png' });
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 901 });
    const downloadFile = vi.fn().mockResolvedValue({
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      mimeType: 'image/png',
    });

    const adapter = createTelegramChatAdapter({
      botApi: {
        sendMessage,
        editMessageText: vi.fn(),
        answerCallbackQuery,
        downloadFile,
      },
      findCreatorByTelegramId: async () => ({
        id: CREATOR_1,
        display_name: 'Kakak',
        default_mode: 'product_promo',
      }),
      claimActiveDraft,
      markDraftStatus,
      createJobFromDraft,
      saveCreatorAssetFromTelegram,
      issueJobMagicUrl: async () => 'https://app.example.test/api/auth/magic?token=ok',
    } as never);

    // Document PNG without mime_type must NOT get hardcoded image/jpeg; uses downloaded.mimeType (image/png)
    const upsertActiveDraft = vi.fn().mockResolvedValue({
      id: 'd-doc',
      status_message_id: null,
      text_notes: [],
      reference_urls: [],
      voice_file_ids: [],
      media_items: [{ type: 'photo', fileId: 'png-doc-1' }],
    });
    const docAdapter = createTelegramChatAdapter({
      botApi: { sendMessage, editMessageText: vi.fn(), answerCallbackQuery },
      findCreatorByTelegramId: async () => ({
        id: CREATOR_1,
        display_name: 'Kakak',
        default_mode: 'product_promo',
      }),
      upsertActiveDraft,
    } as never);
    await docAdapter.handleIncomingUpdate({
      message: {
        chat: { id: 10 },
        from: { id: 10 },
        document: { file_id: 'png-doc-1', file_name: 'produk.png', file_size: 2048 },
      },
    });
    expect(upsertActiveDraft).toHaveBeenCalledWith(
      CREATOR_1,
      expect.objectContaining({
        mediaItem: expect.objectContaining({ fileId: 'png-doc-1', mimeType: 'image/png' }),
      }),
    );

    // First click fails in createJobFromDraft -> rolls back to collecting
    await adapter.handleIncomingUpdate({
      callback_query: {
        id: 'cb-fail-1',
        from: { id: 10 },
        message: { chat: { id: 10 }, message_id: 900 },
        data: 'draft:create_script',
      },
    });
    expect(draftStatus).toBe('collecting');
    expect(saveCreatorAssetFromTelegram).toHaveBeenCalledWith(
      CREATOR_1,
      expect.objectContaining({ mimeType: 'image/png' }),
    );

    // Retry succeeds; concurrent second tap gets null from claimActiveDraft and does not create duplicate job
    await Promise.all([
      adapter.handleIncomingUpdate({
        callback_query: {
          id: 'cb-ok-1',
          from: { id: 10 },
          message: { chat: { id: 10 }, message_id: 900 },
          data: 'draft:create_script',
        },
      }),
      adapter.handleIncomingUpdate({
        callback_query: {
          id: 'cb-dup-2',
          from: { id: 10 },
          message: { chat: { id: 10 }, message_id: 900 },
          data: 'draft:create_script',
        },
      }),
    ]);
    expect(createJobFromDraft).toHaveBeenCalledTimes(2);
    expect(draftStatus).toBe('submitted');
  });

  it('marks job failed and notifies user with PWA magic link when attachVlogToJob dispatch fails', async () => {
    const jobRow = {
      id: JOB_VLOG,
      creator_id: CREATOR_1,
      mode: 'vlog_affiliate',
      status: 'awaiting_footage',
      title: 'Vlog Kopi',
      final_video_path: null,
      last_failed_stage: null as string | null,
      error_message: null as string | null,
    };
    const renderRunUpdates: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('api.github.com')) {
          return new Response('GitHub Actions unavailable', { status: 502 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    const fakeAdmin = {
      storage: {
        from() {
          return {
            async upload() { return { error: null }; },
            async remove() { return { error: null }; },
          };
        },
      },
      from(table: string) {
        if (table === 'content_jobs') {
          return {
            select() {
              return {
                eq() { return this; },
                async maybeSingle() {
                  return { data: { ...jobRow }, error: null };
                },
              };
            },
            update(patch: Record<string, unknown>) {
              Object.assign(jobRow, patch);
              return {
                eq() { return this; },
                select() {
                  return {
                    async maybeSingle() {
                      return { data: { id: jobRow.id }, error: null };
                    },
                  };
                },
                then(resolve: (v: { error: null }) => void) {
                  resolve({ error: null });
                },
              };
            },
          };
        }
        if (table === 'job_inputs') {
          return {
            async insert() { return { error: null }; },
            delete() { return { eq() { return this; } }; },
          };
        }
        if (table === 'render_runs') {
          return {
            insert() {
              return {
                select() {
                  return {
                    async single() {
                      return { data: { id: 'run-fail-1' }, error: null };
                    },
                  };
                },
              };
            },
            update(patch: Record<string, unknown>) {
              renderRunUpdates.push(patch);
              return {
                eq() { return this; },
                then(resolve: (v: { error: null }) => void) {
                  resolve({ error: null });
                },
              };
            },
          };
        }
        return {};
      },
    };

    const deps = createSupabaseTelegramDeps(fakeAdmin as never, TEST_ENV);
    const mp4Bytes = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);

    await expect(
      deps.attachVlogToJob!(CREATOR_1, JOB_VLOG, {
        bytes: mp4Bytes,
        mimeType: 'video/mp4',
      }),
    ).rejects.toThrow(/GitHub workflow_dispatch/i);

    expect(jobRow.status).toBe('failed');
    expect(jobRow.last_failed_stage).toBe('rendering_video');
    expect(renderRunUpdates.some((u) => u.status === 'failed')).toBe(true);

    // Reset job to awaiting_footage and exercise callback error notification with PWA magic link
    jobRow.status = 'awaiting_footage';
    jobRow.last_failed_stage = null;
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 950 });
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const adapter = createTelegramChatAdapter({
      ...deps,
      botApi: {
        sendMessage,
        editMessageText: vi.fn(),
        answerCallbackQuery,
        downloadFile: vi.fn().mockResolvedValue({
          bytes: mp4Bytes,
          mimeType: 'video/mp4',
        }),
      },
      findCreatorByTelegramId: async () => ({
        id: CREATOR_1,
        display_name: 'Kakak',
        default_mode: 'vlog_affiliate',
      }),
      claimActiveDraft: async () => ({
        id: 'd-vlog-fail',
        status_message_id: 949,
        text_notes: [],
        reference_urls: [],
        voice_file_ids: [],
        media_items: [{ type: 'video', fileId: 'v-fail', mimeType: 'video/mp4' }],
      }),
      markDraftStatus: vi.fn().mockResolvedValue(undefined),
      issueJobMagicUrl: async () => `https://app.example.test/api/auth/magic?token=${JOB_VLOG}`,
    });

    await adapter.handleIncomingUpdate({
      callback_query: {
        id: 'cb-vlog-dispatch-fail',
        from: { id: 10 },
        message: { chat: { id: 10 }, message_id: 949 },
        data: `draft:attach_vlog:${JOB_VLOG}`,
      },
    });

    expect(sendMessage).toHaveBeenCalledWith(
      10,
      expect.stringMatching(/render gagal dimulai/i),
      expect.objectContaining({
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: expect.stringMatching(/Ulangi Render/i),
                url: `https://app.example.test/api/auth/magic?token=${JOB_VLOG}`,
              },
            ],
          ],
        },
      }),
    );
  });

  it('recovers cleanly when editMessageText fails for a deleted card without deleting the newly sent recovery card', async () => {
    let draftRow = {
      id: 'draft-recover-1',
      creator_id: CREATOR_1,
      status_message_id: 700 as number | null,
      text_notes: ['Catatan awal'],
      reference_urls: [] as string[],
      voice_file_ids: [] as string[],
      media_items: [] as Array<{ type: 'photo' | 'video'; fileId: string }>,
      status: 'collecting' as const,
    };

    const fakeAdmin = {
      async rpc(_fn: string, params: Record<string, unknown>) {
        if (params.p_text_note) {
          draftRow.text_notes.push(String(params.p_text_note));
        }
        return { data: [{ ...draftRow }], error: null };
      },
      from(table: string) {
        if (table !== 'telegram_drafts') return {};
        return {
          select() {
            return {
              eq() { return this; },
              async maybeSingle() {
                return { data: { ...draftRow }, error: null };
              },
            };
          },
          update(patch: Record<string, unknown>) {
            let requireNullStatusMsg = false;
            let expectedStatusMsgId: number | undefined;
            const chain = {
              eq(col: string, val: unknown) {
                if (col === 'status_message_id') {
                  expectedStatusMsgId = Number(val);
                }
                return chain;
              },
              is(col: string, val: unknown) {
                if (col === 'status_message_id' && val === null) {
                  requireNullStatusMsg = true;
                }
                return chain;
              },
              select() {
                return {
                  async maybeSingle() {
                    if (requireNullStatusMsg && draftRow.status_message_id !== null) {
                      return { data: null, error: null };
                    }
                    if (
                      expectedStatusMsgId !== undefined &&
                      draftRow.status_message_id !== expectedStatusMsgId
                    ) {
                      return { data: null, error: null };
                    }
                    draftRow = { ...draftRow, ...patch };
                    return { data: { ...draftRow }, error: null };
                  },
                };
              },
            };
            return chain;
          },
        };
      },
    };

    const supabaseDeps = createSupabaseTelegramDeps(fakeAdmin as never, TEST_ENV);
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 777 });
    const editMessageText = vi
      .fn()
      .mockRejectedValue(
        new Error('Telegram editMessageText failed with status 400: Bad Request: message to edit not found'),
      );
    const deleteMessage = vi.fn().mockResolvedValue(undefined);

    const adapter = createTelegramChatAdapter({
      ...supabaseDeps,
      botApi: {
        sendMessage,
        editMessageText,
        deleteMessage,
        answerCallbackQuery: vi.fn(),
      },
      findCreatorByTelegramId: async () => ({
        id: CREATOR_1,
        display_name: 'Kakak',
        default_mode: 'product_promo',
      }),
      findOpenAwaitingFootageJob: async () => null,
    });

    await adapter.handleIncomingUpdate({
      message: { chat: { id: 10 }, from: { id: 10 }, text: 'Tambahan baru' },
    });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(deleteMessage).not.toHaveBeenCalled();
    expect(draftRow.status_message_id).toBe(777);
  });

  it('persists voice_note_audio + <=20MB product_clip on draft:create_script and issues magic URL to "new" on oversized video when no vlog job awaits', async () => {
    const oggBytes = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]);
    const mp4Bytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32,
    ]);

    const saveJobEphemeralInputFromTelegram = vi.fn().mockResolvedValue({
      id: 'in-saved-1',
    });
    const createJobFromDraft = vi.fn().mockResolvedValue({
      id: '55555555-5555-4555-8555-555555555599',
      title: 'Promo Tas Kulit',
      mode: 'product_promo',
      hook_text: 'Tas awet seharian',
    });
    const issueJobMagicUrl = vi
      .fn()
      .mockImplementation(async (_cid: string, targetJobId: string) =>
        `https://app.example.test/api/auth/magic?job=${targetJobId}`,
      );

    let draft: {
      id: string;
      status_message_id: number | null;
      text_notes: string[];
      reference_urls: string[];
      voice_file_ids: string[];
      media_items: Array<{
        type: 'photo' | 'video';
        fileId: string;
        mimeType?: string;
        fileSize?: number;
      }>;
    } | null = {
      id: 'd-voice-video',
      status_message_id: 901,
      text_notes: ['Demo tas kulit tahan air'],
      reference_urls: [],
      voice_file_ids: ['v-ogg-1'],
      media_items: [
        {
          type: 'video',
          fileId: 'vid-clip-1',
          mimeType: 'video/mp4',
          fileSize: 2 * 1024 * 1024,
        },
        {
          type: 'video',
          fileId: 'vid-too-big',
          mimeType: 'video/mp4',
          fileSize: 25 * 1024 * 1024,
        },
      ],
    };

    const sendMessage = vi.fn().mockResolvedValue({ message_id: 902 });
    const adapter = createTelegramChatAdapter({
      botApi: {
        sendMessage,
        editMessageText: vi.fn().mockResolvedValue(undefined),
        answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
        downloadFile: vi.fn(async (fileId: string) => {
          if (fileId === 'v-ogg-1') {
            return { bytes: oggBytes, mimeType: 'audio/ogg' };
          }
          if (fileId === 'vid-clip-1') {
            return { bytes: mp4Bytes, mimeType: 'video/mp4' };
          }
          throw new Error(`Unexpected download ${fileId}`);
        }),
      },
      findCreatorByTelegramId: async () => ({
        id: CREATOR_1,
        display_name: 'Rina',
        default_mode: 'product_promo',
      }),
      getActiveDraft: async () => draft,
      markDraftStatus: vi.fn(async () => {
        draft = null;
      }),
      createJobFromDraft,
      saveJobEphemeralInputFromTelegram,
      findOpenAwaitingFootageJob: async () => null,
      issueJobMagicUrl,
    } as never);

    await adapter.handleIncomingUpdate({
      callback_query: {
        id: 'cb-create-seam',
        from: { id: 10 },
        message: { chat: { id: 10 }, message_id: 901 },
        data: 'draft:create_script',
      },
    });

    expect(saveJobEphemeralInputFromTelegram).toHaveBeenCalledTimes(2);
    expect(saveJobEphemeralInputFromTelegram).toHaveBeenCalledWith(
      CREATOR_1,
      '55555555-5555-4555-8555-555555555599',
      expect.objectContaining({
        inputType: 'voice_note_audio',
        mimeType: 'audio/ogg',
      }),
    );
    expect(saveJobEphemeralInputFromTelegram).toHaveBeenCalledWith(
      CREATOR_1,
      '55555555-5555-4555-8555-555555555599',
      expect.objectContaining({
        inputType: 'product_clip',
        mimeType: 'video/mp4',
      }),
    );

    // Oversized video when NO awaiting_footage job exists must mint magic link for targetJobId='new'
    await adapter.handleIncomingUpdate({
      message: {
        chat: { id: 10 },
        from: { id: 10 },
        video: { file_id: 'big-vid-no-job', file_size: 25 * 1024 * 1024 },
      },
    });
    expect(issueJobMagicUrl).toHaveBeenCalledWith(CREATOR_1, 'new');
    expect(sendMessage).toHaveBeenLastCalledWith(
      10,
      expect.stringMatching(/20 MB/),
      expect.objectContaining({
        reply_markup: {
          inline_keyboard: [
            [
              expect.objectContaining({
                url: 'https://app.example.test/api/auth/magic?job=new',
              }),
            ],
          ],
        },
      }),
    );

    // Verify Supabase backing helper persists audio & product_clip cleanly in inputs-ephemeral + job_inputs
    const uploadedFiles: Array<{ bucket: string; path: string; contentType?: string }> = [];
    const insertedInputs: Array<Record<string, unknown>> = [];
    const fakeStorageAdmin = {
      storage: {
        from(bucket: string) {
          return {
            async upload(path: string, _bytes: Uint8Array, opts?: { contentType?: string }) {
              uploadedFiles.push({ bucket, path, contentType: opts?.contentType });
              return { error: null };
            },
            async remove() {
              return { error: null };
            },
          };
        },
      },
      from(table: string) {
        if (table === 'job_inputs') {
          return {
            async insert(row: Record<string, unknown>) {
              insertedInputs.push(row);
              return { error: null };
            },
          };
        }
        return {};
      },
    };
    const realTelegramDeps = createSupabaseTelegramDeps(
      fakeStorageAdmin as never,
      TEST_ENV,
    );
    expect(typeof realTelegramDeps.saveJobEphemeralInputFromTelegram).toBe('function');
    await realTelegramDeps.saveJobEphemeralInputFromTelegram!(CREATOR_1, JOB_VLOG, {
      inputType: 'voice_note_audio',
      bytes: oggBytes,
      mimeType: 'audio/ogg',
    });
    await realTelegramDeps.saveJobEphemeralInputFromTelegram!(CREATOR_1, JOB_VLOG, {
      inputType: 'product_clip',
      bytes: mp4Bytes,
      mimeType: 'video/mp4',
    });
    expect(uploadedFiles).toHaveLength(2);
    expect(uploadedFiles[0].path).toMatch(new RegExp(`^${CREATOR_1}/${JOB_VLOG}/.*\\.ogg$`));
    expect(uploadedFiles[1].path).toMatch(new RegExp(`^${CREATOR_1}/${JOB_VLOG}/.*\\.mp4$`));
    expect(insertedInputs.map((r) => r.input_type)).toEqual([
      'voice_note_audio',
      'product_clip',
    ]);
  });
});

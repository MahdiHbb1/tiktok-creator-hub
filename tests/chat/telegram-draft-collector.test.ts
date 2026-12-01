import { describe, it, expect, vi } from 'vitest';
import { createTelegramChatAdapter } from '@/lib/adapters/chat/telegram';
import type { ActiveDraftPatch } from '@/lib/adapters/chat/types';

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
    const downloadFile = vi.fn().mockResolvedValue({
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
      mimeType: 'image/jpeg',
    });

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
});

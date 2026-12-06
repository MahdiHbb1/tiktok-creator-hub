import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { DailyBriefIdea } from '@/lib/adapters/llm/types';
import { createGeminiLlmAdapter } from '@/lib/adapters/llm/gemini';
import { reviewQrisOrderByAdmin } from '@/lib/billing/billing-service';
import {
  createPostgresNonceStore,
  ForbiddenError,
  issueMagicLinkToken,
  MAGIC_LINK_TTL_MS,
  type AuthContext,
} from '@/lib/auth/session';
import {
  AssetValidationError,
  createCreatorAsset,
  createGeminiVisualDistiller,
  CreatorValidationError,
  isValidUuid,
  NotFoundError,
  type CreatorMode,
} from '@/lib/creator/dna-service';
import type { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import type { AppEnv } from '@/lib/env';
import {
  assertValidJobTransition,
  buildFailurePatch,
  extensionForEphemeralMime,
  INPUTS_EPHEMERAL_BUCKET,
  InvalidJobTransitionError,
} from '@/lib/jobs/state-machine';
import {
  assertJobScopedStoragePath,
  dispatchRenderRun,
  triggerGitHubRenderWorkflow,
} from '@/lib/media/render-dispatch';
import {
  createJobAndDraftBlueprint,
  createSupabaseBlueprintDeps,
} from '@/lib/prompt/blueprint-service';
import {
  buildDailyBriefInlineKeyboard,
  formatDailyBriefTelegramText,
} from '@/lib/publish/cron-jobs';
import {
  createSupabasePublishDeps,
  escapeTelegramHtml,
  formatScheduleChecklistText,
  markSchedulePublished,
} from '@/lib/publish/schedule-service';
import { hashLookupCode } from '@/lib/security/crypto';
import {
  checkRateLimit,
  createPostgresRateLimitStore,
  type RateLimitDecision,
} from '@/lib/security/rate-limit';
import { validateUploadFile } from '@/lib/security/upload-guard';
import type {
  ActiveDraftPatch,
  ActiveDraftState,
  AwaitingVlogJobSummary,
  ChatAdapter,
  ChatCreatorProfile,
  DraftMediaItem,
  SendApprovalPromptInput,
  SendDailyBriefInput,
  SendVideoReadyInput,
  TelegramMediaFile,
  TelegramMessage,
  TelegramReplyMarkup,
  TelegramUpdate,
  UpsertDraftCardInput,
} from '@/lib/adapters/chat/types';

export const MAX_TELEGRAM_DOWNLOAD_BYTES = 20 * 1024 * 1024;
const TELEGRAM_LINK_RATE_LIMIT_MAX = 10;
const TELEGRAM_LINK_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const TREND_RETENTION_DAYS = 7;

const TIKTOK_URL_RE = /https?:\/\/(?:[\w-]+\.)?tiktok\.com\/[^\s<>]+/gi;
const VIDEO_FILE_EXT_RE = /\.(mp4|mov|webm|m4v)$/i;
const IMAGE_FILE_EXT_RE = /\.(jpe?g|png|webp)$/i;

export interface TelegramBotApi {
  sendMessage(
    chatId: number,
    text: string,
    opts?: { reply_markup?: TelegramReplyMarkup },
  ): Promise<{ message_id?: number } | void>;
  editMessageText(
    chatId: number,
    messageId: number,
    text: string,
    opts?: { reply_markup?: TelegramReplyMarkup },
  ): Promise<void>;
  answerCallbackQuery(
    callbackQueryId: string,
    opts?: { text?: string; show_alert?: boolean },
  ): Promise<void>;
  deleteMessage?(chatId: number, messageId: number): Promise<void>;
  downloadFile?(fileId: string): Promise<{
    bytes: Uint8Array;
    filePath?: string;
    mimeType?: string;
  }>;
}

export class VlogRenderDispatchError extends CreatorValidationError {
  readonly jobId: string;
  readonly jobTitle: string | null;

  constructor(jobId: string, jobTitle: string | null, message: string) {
    super(message);
    this.name = 'VlogRenderDispatchError';
    this.jobId = jobId;
    this.jobTitle = jobTitle;
  }
}

export type ConsumePairingResult =
  | { creatorId: string; displayName: string }
  | { alreadyPaired: true }
  | null;

export interface BriefJobResult {
  id: string;
  title: string | null;
  mode: CreatorMode;
  hook_text: string | null;
}

export interface TelegramDeps {
  botApi: TelegramBotApi;
  findCreatorByTelegramId: (
    telegramUserId: number,
  ) => Promise<ChatCreatorProfile | null>;
  consumePairingCode?: (
    code: string,
    telegramUserId: number,
  ) => Promise<ConsumePairingResult>;
  checkRateLimit?: (key: string) => Promise<RateLimitDecision>;
  addTrendNote?: (creatorId: string, noteText: string) => Promise<void>;
  upsertActiveDraft?: (
    creatorId: string,
    patch: ActiveDraftPatch,
  ) => Promise<ActiveDraftState>;
  getActiveDraft?: (creatorId: string) => Promise<ActiveDraftState | null>;
  claimActiveDraft?: (creatorId: string) => Promise<ActiveDraftState | null>;
  markDraftStatus?: (
    creatorId: string,
    draftId: string,
    status: 'collecting' | 'submitted' | 'discarded',
  ) => Promise<void>;
  discardActiveDraft?: (creatorId: string) => Promise<void>;
  findOpenAwaitingFootageJob?: (
    creatorId: string,
  ) => Promise<AwaitingVlogJobSummary | null>;
  issueJobMagicUrl?: (creatorId: string, jobId: string) => Promise<string>;
  getBriefIdea?: (
    creatorId: string,
    briefId: string,
    ideaIndex: 0 | 1 | 2,
  ) => Promise<DailyBriefIdea | null>;
  createJobFromBrief?: (
    creator: ChatCreatorProfile,
    input: { briefId: string; ideaIndex: 0 | 1 | 2; idea: DailyBriefIdea },
  ) => Promise<BriefJobResult>;
  createJobFromDraft?: (
    creator: ChatCreatorProfile,
    input: {
      inputText: string;
      inputReferenceUrl: string | null;
      selectedAssetIds: string[];
      voiceNote?: { bytes: Uint8Array; mimeType: string; languageHint?: string };
    },
  ) => Promise<BriefJobResult>;
  saveCreatorAssetFromTelegram?: (
    creatorId: string,
    input: { bytes: Uint8Array; mimeType: string; label: string },
  ) => Promise<{ id: string }>;
  saveJobEphemeralInputFromTelegram?: (
    creatorId: string,
    jobId: string,
    input: {
      inputType: 'voice_note_audio' | 'product_clip';
      bytes: Uint8Array;
      mimeType: string;
    },
  ) => Promise<{ id: string }>;
  attachVlogToJob?: (
    creatorId: string,
    jobId: string,
    input: { bytes: Uint8Array; mimeType: string },
  ) => Promise<{ jobId: string; title: string | null }>;
  markPublished?: (
    ctx: AuthContext,
    scheduleId: string,
  ) => Promise<unknown>;
  reviewBillingOrder?: (input: {
    adminCreatorId: string;
    orderId: string;
    decision: 'approve' | 'reject';
  }) => Promise<{
    status: string;
    creditsGranted?: number;
    alreadyPaid?: boolean;
  }>;
}

/**
 * Constant-time verification of `X-Telegram-Bot-Api-Secret-Token` over SHA-256 digests.
 */
export function verifyTelegramWebhookSecret(
  providedHeader: string | null,
  expectedSecret: string,
): boolean {
  if (!providedHeader || !expectedSecret) {
    return false;
  }
  const provided = providedHeader.trim();
  if (!provided) {
    return false;
  }
  const actualDigest = createHash('sha256').update(provided, 'utf8').digest();
  const expectedDigest = createHash('sha256')
    .update(expectedSecret, 'utf8')
    .digest();
  return timingSafeEqual(actualDigest, expectedDigest);
}

function sanitizeTelegramFilePath(rawPath: string): string {
  const clean = rawPath.trim();
  if (
    !clean ||
    clean.startsWith('/') ||
    clean.includes('..') ||
    clean.includes('\\') ||
    clean.includes('\0')
  ) {
    throw new Error('Unsafe Telegram file_path');
  }
  return clean;
}

function inferMimeFromTelegramPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.oga') || lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.opus')) return 'audio/opus';
  if (lower.endsWith('.m4a')) return 'audio/m4a';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  return 'application/octet-stream';
}

/**
 * Creates a Telegram Bot API HTTP adapter enforcing `parse_mode: 'HTML'` and the 20 MB `getFile` cap.
 */
export function createTelegramBotApi(
  botToken: string,
  fetchFn: typeof fetch = fetch,
): TelegramBotApi {
  if (!botToken.trim()) {
    throw new Error('TELEGRAM_BOT_TOKEN is required');
  }

  const baseApiUrl = `https://api.telegram.org/bot${botToken}`;
  const baseFileUrl = `https://api.telegram.org/file/bot${botToken}`;

  async function callTelegramMethod<T>(
    method: string,
    payload: Record<string, unknown>,
  ): Promise<T> {
    const res = await fetchFn(`${baseApiUrl}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    let json: {
      ok?: boolean;
      result?: T;
      description?: string;
    } | null = null;
    try {
      json = (await res.json()) as {
        ok?: boolean;
        result?: T;
        description?: string;
      };
    } catch {
      json = null;
    }
    if (!res.ok) {
      const desc = json?.description ? `: ${json.description}` : '';
      throw new Error(`Telegram ${method} failed with status ${res.status}${desc}`);
    }
    if (!json || !json.ok) {
      throw new Error(
        `Telegram ${method} rejected: ${json?.description ?? 'unknown error'}`,
      );
    }
    return json.result as T;
  }

  return {
    async sendMessage(chatId, text, opts) {
      return callTelegramMethod<{ message_id?: number }>('sendMessage', {
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        ...(opts?.reply_markup ? { reply_markup: opts.reply_markup } : {}),
      });
    },
    async editMessageText(chatId, messageId, text, opts) {
      await callTelegramMethod('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        ...(opts?.reply_markup ? { reply_markup: opts.reply_markup } : {}),
      });
    },
    async answerCallbackQuery(callbackQueryId, opts) {
      await callTelegramMethod('answerCallbackQuery', {
        callback_query_id: callbackQueryId,
        ...(opts?.text ? { text: opts.text } : {}),
        ...(opts?.show_alert !== undefined ? { show_alert: opts.show_alert } : {}),
      });
    },
    async deleteMessage(chatId, messageId) {
      await callTelegramMethod('deleteMessage', {
        chat_id: chatId,
        message_id: messageId,
      });
    },
    async downloadFile(fileId) {
      const fileMeta = await callTelegramMethod<{
        file_path?: string;
        file_size?: number;
      }>('getFile', { file_id: fileId });

      if (
        typeof fileMeta.file_size === 'number' &&
        fileMeta.file_size > MAX_TELEGRAM_DOWNLOAD_BYTES
      ) {
        throw new Error('Telegram file exceeds 20 MB getFile limit');
      }
      if (!fileMeta.file_path) {
        throw new Error('Telegram getFile returned no file_path');
      }

      const safeFilePath = sanitizeTelegramFilePath(fileMeta.file_path);
      const fileRes = await fetchFn(`${baseFileUrl}/${safeFilePath}`, {
        method: 'GET',
      });
      if (!fileRes.ok) {
        throw new Error(
          `Telegram file download failed with status ${fileRes.status}`,
        );
      }

      const contentLength = Number(fileRes.headers.get('content-length') ?? 0);
      if (
        Number.isFinite(contentLength) &&
        contentLength > MAX_TELEGRAM_DOWNLOAD_BYTES
      ) {
        throw new Error('Telegram file exceeds 20 MB getFile limit');
      }

      const bytes = new Uint8Array(await fileRes.arrayBuffer());
      if (bytes.byteLength > MAX_TELEGRAM_DOWNLOAD_BYTES) {
        throw new Error('Telegram file exceeds 20 MB getFile limit');
      }

      return {
        bytes,
        filePath: safeFilePath,
        mimeType: inferMimeFromTelegramPath(safeFilePath),
      };
    },
  };
}

function truncateLabel(value: string, maxLen: number): string {
  const clean = value.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1))}…`;
}

function formatModeLabel(mode: CreatorMode): string {
  switch (mode) {
    case 'product_promo':
      return 'Promo Produk';
    case 'vlog_affiliate':
      return 'Vlog Affiliate';
    case 'faceless_ai':
      return 'Faceless AI';
  }
}

function isVideoDocument(doc: TelegramMediaFile | undefined): boolean {
  if (!doc) return false;
  const mime = (doc.mime_type ?? '').toLowerCase();
  const name = doc.file_name ?? '';
  return mime.startsWith('video/') || VIDEO_FILE_EXT_RE.test(name);
}

function isImageDocument(doc: TelegramMediaFile | undefined): boolean {
  if (!doc) return false;
  const mime = (doc.mime_type ?? '').toLowerCase();
  const name = doc.file_name ?? '';
  return (
    mime === 'image/jpeg' ||
    mime === 'image/png' ||
    mime === 'image/webp' ||
    IMAGE_FILE_EXT_RE.test(name)
  );
}

function inferMimeFromFileName(fileName?: string): string | undefined {
  if (!fileName) return undefined;
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.webm')) return 'video/webm';
  return undefined;
}

function resolveDownloadedMime(
  downloadedMime: string | undefined,
  itemMime: string | undefined,
  expectedPrefix: 'image/' | 'video/' | 'audio/',
  fallback: string,
): string {
  if (downloadedMime && downloadedMime.startsWith(expectedPrefix)) {
    return downloadedMime;
  }
  if (itemMime && itemMime.startsWith(expectedPrefix)) {
    return itemMime;
  }
  return fallback;
}

function toSafeCallbackErrorMessage(err: unknown): string {
  if (
    err instanceof CreatorValidationError ||
    err instanceof AssetValidationError ||
    err instanceof NotFoundError ||
    err instanceof InvalidJobTransitionError ||
    err instanceof ForbiddenError
  ) {
    return err.message;
  }
  return 'Terjadi kesalahan pada server. Silakan coba lagi.';
}

function extractTextAndTikTokUrl(rawText: string | undefined): {
  textNote?: string;
  referenceUrl?: string;
} {
  const trimmed = (rawText ?? '').trim();
  if (!trimmed) return {};
  const matches = trimmed.match(TIKTOK_URL_RE);
  const referenceUrl = matches?.[0];
  if (!referenceUrl) {
    return { textNote: trimmed };
  }
  const remainder = trimmed.replace(referenceUrl, '').trim();
  return {
    referenceUrl,
    ...(remainder ? { textNote: remainder } : {}),
  };
}

function buildDraftCardContent(
  draft: ActiveDraftState,
  awaitingVlogJob?: AwaitingVlogJobSummary | null,
): { text: string; reply_markup: TelegramReplyMarkup } {
  const photoCount = draft.media_items.filter((m) => m.type === 'photo').length;
  const videoCount = draft.media_items.filter((m) => m.type === 'video').length;
  const voiceCount = draft.voice_file_ids.length;
  const noteCount = draft.text_notes.length;
  const urlCount = draft.reference_urls.length;

  const lines = ['📥 <b>Draft Konten Aktif</b>'];
  const summaryParts: string[] = [];
  if (photoCount > 0) summaryParts.push(`🖼️ ${photoCount} foto`);
  if (videoCount > 0) summaryParts.push(`🎬 ${videoCount} video`);
  if (voiceCount > 0) summaryParts.push(`🎙️ ${voiceCount} voice note`);
  if (noteCount > 0) summaryParts.push(`📝 ${noteCount} catatan`);
  if (urlCount > 0) summaryParts.push(`🔗 ${urlCount} link referensi`);

  lines.push(
    summaryParts.length > 0
      ? summaryParts.join(' • ')
      : 'Belum ada bahan terkumpul.',
  );

  if (draft.text_notes.length > 0) {
    const preview = truncateLabel(
      draft.text_notes[draft.text_notes.length - 1],
      120,
    );
    lines.push(`Catatan terakhir: <i>${escapeTelegramHtml(preview)}</i>`);
  }
  lines.push('', 'Kirim tambahan media/catatan, atau pilih aksi di bawah:');

  const inline_keyboard: TelegramReplyMarkup['inline_keyboard'] = [
    [
      { text: '🚀 Buat Script', callback_data: 'draft:create_script' },
      { text: '💾 Simpan ke Galeri', callback_data: 'draft:save_assets' },
    ],
  ];

  if (awaitingVlogJob) {
    const jobTitle = truncateLabel(
      awaitingVlogJob.title || 'Job Vlog',
      24,
    );
    inline_keyboard.push([
      {
        text: `🎬 Pasang ke Vlog: "${jobTitle}"`,
        callback_data: `draft:attach_vlog:${awaitingVlogJob.id}`,
      },
    ]);
  }

  inline_keyboard.push([{ text: '🗑️ Batal', callback_data: 'draft:discard' }]);

  return {
    text: lines.join('\n'),
    reply_markup: { inline_keyboard },
  };
}

function isMessageNotModifiedError(err: unknown): boolean {
  return (
    err instanceof Error && /message is not modified/i.test(err.message)
  );
}

/**
 * Creates a Telegram implementation of the V2-ready `ChatAdapter` interface.
 */
export function createTelegramChatAdapter(deps: TelegramDeps): ChatAdapter {
  async function sendHtmlText(chatId: number, text: string): Promise<void> {
    await deps.botApi.sendMessage(chatId, text);
  }

  async function safeAnswerCallback(
    callbackQueryId: string,
    text?: string,
    showAlert = false,
  ): Promise<void> {
    try {
      await deps.botApi.answerCallbackQuery(
        callbackQueryId,
        text ? { text, show_alert: showAlert } : undefined,
      );
    } catch {
      // Best-effort callback ack.
    }
  }

  async function upsertDraftCard(
    input: UpsertDraftCardInput,
  ): Promise<number | null> {
    const { text, reply_markup } = buildDraftCardContent(
      input.draft,
      input.awaitingVlogJob,
    );

    const previousStatusMessageId = input.draft.status_message_id;

    if (previousStatusMessageId) {
      try {
        await deps.botApi.editMessageText(
          input.chatId,
          previousStatusMessageId,
          text,
          { reply_markup },
        );
        return previousStatusMessageId;
      } catch (err) {
        if (isMessageNotModifiedError(err)) {
          return previousStatusMessageId;
        }
        // Fallback to sending a fresh card if the previous card was deleted or too old.
      }
    }

    const sent = await deps.botApi.sendMessage(input.chatId, text, {
      reply_markup,
    });
    const newMessageId =
      sent && typeof sent === 'object' && typeof sent.message_id === 'number'
        ? sent.message_id
        : null;

    if (newMessageId && deps.upsertActiveDraft) {
      const claimedDraft = await deps.upsertActiveDraft(input.creatorId, {
        draftId: input.draft.id,
        claimIfNull: !previousStatusMessageId,
        ...(previousStatusMessageId
          ? { replaceStatusMessageId: previousStatusMessageId }
          : {}),
        statusMessageId: newMessageId,
      });
      const winningMessageId = claimedDraft.status_message_id ?? newMessageId;
      if (winningMessageId !== newMessageId) {
        if (deps.botApi.deleteMessage) {
          await Promise.resolve(
            deps.botApi.deleteMessage(input.chatId, newMessageId),
          ).catch(() => undefined);
        }
        const latestContent = buildDraftCardContent(
          claimedDraft,
          input.awaitingVlogJob,
        );
        await Promise.resolve(
          deps.botApi.editMessageText(
            input.chatId,
            winningMessageId,
            latestContent.text,
            { reply_markup: latestContent.reply_markup },
          ),
        ).catch(() => undefined);
        return winningMessageId;
      }
    }
    return newMessageId;
  }

  async function sendDailyBrief(input: SendDailyBriefInput): Promise<void> {
    if (!input.telegramUserId) return;
    const text = formatDailyBriefTelegramText(
      input.creatorName,
      input.briefDate,
      input.brief,
    );
    await deps.botApi.sendMessage(input.telegramUserId, text, {
      reply_markup: buildDailyBriefInlineKeyboard(input.briefId, input.brief),
    });
  }

  async function sendApprovalPrompt(
    input: SendApprovalPromptInput,
  ): Promise<void> {
    if (!input.telegramUserId) return;
    const stageLabel =
      input.stage === 'visual' ? 'Visual Siap Dicek' : 'Draft Naskah Siap';
    const lines = [
      `📝 <b>${stageLabel}</b>`,
      input.title
        ? `Judul: <b>${escapeTelegramHtml(input.title)}</b>`
        : `Job ID: <code>${escapeTelegramHtml(input.jobId)}</code>`,
      `Mode: ${escapeTelegramHtml(formatModeLabel(input.mode))} (<code>${escapeTelegramHtml(input.mode)}</code>)`,
    ];
    if (input.hookText?.trim()) {
      lines.push(`Hook: <i>${escapeTelegramHtml(input.hookText.trim())}</i>`);
    }
    lines.push('', 'Buka aplikasi untuk edit &amp; setujui:');

    await deps.botApi.sendMessage(input.telegramUserId, lines.join('\n'), {
      reply_markup: {
        inline_keyboard: [[{ text: '✏️ Edit di App', url: input.magicUrl }]],
      },
    });
  }

  async function sendVideoReady(input: SendVideoReadyInput): Promise<void> {
    if (!input.telegramUserId) return;
    const lines = ['🎬 <b>Video Selesai Dirender!</b>'];
    if (input.title?.trim()) {
      lines.push(`Judul: <b>${escapeTelegramHtml(input.title.trim())}</b>`);
    }
    if (typeof input.durationSec === 'number' && input.durationSec > 0) {
      lines.push(`Durasi: ${Math.round(input.durationSec)} detik`);
    }
    if (input.videoUrl?.trim()) {
      lines.push(`Video: ${escapeTelegramHtml(input.videoUrl.trim())}`);
    }
    lines.push('', 'Review hasil render dan jadwalkan publish di aplikasi:');

    await deps.botApi.sendMessage(input.telegramUserId, lines.join('\n'), {
      reply_markup: {
        inline_keyboard: [
          [{ text: '🎬 Review & Publish di App', url: input.magicUrl }],
        ],
      },
    });
  }

  async function sendScheduleReminder(
    input: Parameters<ChatAdapter['sendScheduleReminder']>[0],
  ): Promise<void> {
    if (!input.telegramUserId) return;
    const text = formatScheduleChecklistText(input);
    await deps.botApi.sendMessage(input.telegramUserId, text, {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: '✅ Sudah Tayang',
              callback_data: `pub:done:${input.scheduleId}`,
            },
          ],
        ],
      },
    });
  }

  async function handleLinkCommand(
    chatId: number,
    telegramUserId: number,
    rawCode: string | undefined,
  ): Promise<void> {
    if (deps.checkRateLimit) {
      const decision = await deps.checkRateLimit(`tg_link:${telegramUserId}`);
      if (!decision.allowed) {
        await sendHtmlText(
          chatId,
          '⏳ Terlalu banyak percobaan tautan akun. Silakan tunggu beberapa menit sebelum mencoba lagi.',
        );
        return;
      }
    }

    const cleanCode = rawCode?.trim().toUpperCase() ?? '';
    if (!cleanCode) {
      await sendHtmlText(
        chatId,
        'Format perintah: <code>/link KODE</code> (salin kode 6 karakter dari Pengaturan di aplikasi web).',
      );
      return;
    }

    if (!deps.consumePairingCode) {
      return;
    }

    const result = await deps.consumePairingCode(cleanCode, telegramUserId);
    if (!result) {
      await sendHtmlText(
        chatId,
        '❌ Kode pairing tidak valid atau sudah kedaluwarsa. Silakan buat kode baru di aplikasi web.',
      );
      return;
    }

    if ('alreadyPaired' in result) {
      if (result.alreadyPaired) {
        await sendHtmlText(
          chatId,
          '⚠️ Akun Telegram ini sudah terhubung ke akun kreator lain.',
        );
      }
      return;
    }

    const safeName = escapeTelegramHtml(result.displayName || 'Kreator');
    await sendHtmlText(
      chatId,
      `✅ Berhasil terhubung! Halo <b>${safeName}</b>, kamu sekarang bisa mengirim ide, foto produk, voice note, atau link TikTok langsung dari chat ini.`,
    );
  }

  async function handleOversizedVideoFallback(
    chatId: number,
    creatorId: string,
  ): Promise<void> {
    const awaitingJob = deps.findOpenAwaitingFootageJob
      ? await deps.findOpenAwaitingFootageJob(creatorId)
      : null;

    const targetJobId = awaitingJob?.id ?? 'new';
    const magicUrl = deps.issueJobMagicUrl
      ? await deps.issueJobMagicUrl(creatorId, targetJobId)
      : '';

    const text = [
      '📦 <b>Video melebihi batas 20 MB Telegram</b>',
      'Telegram Bot API membatasi unduhan file maksimal 20 MB.',
      'Unggah video langsung lewat Aplikasi Web (mendukung hingga <b>50 MB</b>):',
    ].join('\n');

    if (magicUrl) {
      await deps.botApi.sendMessage(chatId, text, {
        reply_markup: {
          inline_keyboard: [
            [{ text: '📱 Upload via App (≤ 50 MB)', url: magicUrl }],
          ],
        },
      });
    } else {
      await sendHtmlText(chatId, text);
    }
  }

  async function handleIncomingMessage(message: TelegramMessage): Promise<void> {
    const telegramUserId = message.from?.id;
    const chatId = message.chat?.id;
    if (!telegramUserId || !chatId || message.from?.is_bot) {
      return;
    }
    if (message.chat?.type && message.chat.type !== 'private') {
      return;
    }

    const rawText = message.text?.trim() ?? '';
    const linkMatch = /^\/link(?:@\S+)?(?:\s+(\S+))?$/i.exec(rawText);
    if (linkMatch) {
      await handleLinkCommand(chatId, telegramUserId, linkMatch[1]);
      return;
    }

    const startLinkMatch = /^\/start(?:@\S+)?\s+link_([A-Za-z0-9]+)$/i.exec(
      rawText,
    );
    if (startLinkMatch) {
      await handleLinkCommand(chatId, telegramUserId, startLinkMatch[1]);
      return;
    }

    const creator = await deps.findCreatorByTelegramId(telegramUserId);
    const isStartCommand = /^\/start(?:@\S+)?(?:\s+.*)?$/i.test(rawText);

    if (!creator) {
      if (isStartCommand) {
        await sendHtmlText(
          chatId,
          '👋 Selamat datang di <b>TikTok Creator Hub</b>!\n\nUntuk mulai menggunakan bot ini, buka Pengaturan di aplikasi web untuk mendapatkan kode pairing 10 menit lalu kirim:\n<code>/link KODE_KAMU</code>',
        );
      }
      // Security: silently ignore all non-/start, non-/link messages from unpaired users.
      return;
    }

    if (isStartCommand) {
      const safeName = escapeTelegramHtml(creator.display_name || 'Kreator');
      await sendHtmlText(
        chatId,
        `👋 Halo <b>${safeName}</b>! Akun Telegram kamu sudah terhubung.\nKirim foto produk, video, voice note, link TikTok, atau ide konten untuk mulai membuat script.`,
      );
      return;
    }

    const trendMatch = /^\/trend(?:@\S+)?(?:\s+([\s\S]+))?$/i.exec(rawText);
    if (trendMatch) {
      const noteText = trendMatch[1]?.trim() ?? '';
      if (!noteText) {
        await sendHtmlText(
          chatId,
          'Format: <code>/trend catatan tren atau sound yang sedang ramai</code>',
        );
        return;
      }
      if (deps.addTrendNote) {
        await deps.addTrendNote(creator.id, noteText);
      }
      await sendHtmlText(
        chatId,
        `✅ Catatan tren pribadi disimpan (aktif 7 hari):\n<i>${escapeTelegramHtml(noteText)}</i>`,
      );
      return;
    }

    // Check 20 MB Telegram getFile cap BEFORE attempting any download or draft entry.
    const docIsVideo = isVideoDocument(message.document);
    if (
      message.video &&
      typeof message.video.file_size === 'number' &&
      message.video.file_size > MAX_TELEGRAM_DOWNLOAD_BYTES
    ) {
      await handleOversizedVideoFallback(chatId, creator.id);
      return;
    }
    if (
      docIsVideo &&
      message.document &&
      typeof message.document.file_size === 'number' &&
      message.document.file_size > MAX_TELEGRAM_DOWNLOAD_BYTES
    ) {
      await handleOversizedVideoFallback(chatId, creator.id);
      return;
    }

    if (!deps.upsertActiveDraft) {
      return;
    }

    const patch: ActiveDraftPatch = {};
    const { textNote, referenceUrl } = extractTextAndTikTokUrl(
      message.text ?? message.caption,
    );
    if (textNote) patch.textNote = textNote;
    if (referenceUrl) patch.referenceUrl = referenceUrl;

    if (message.photo && message.photo.length > 0) {
      const largest = message.photo[message.photo.length - 1];
      const item: DraftMediaItem = {
        type: 'photo',
        fileId: largest.file_id,
        ...(largest.file_unique_id ? { fileUniqueId: largest.file_unique_id } : {}),
        mimeType: 'image/jpeg',
        ...(largest.file_size ? { fileSize: largest.file_size } : {}),
        ...(message.caption ? { caption: message.caption } : {}),
      };
      patch.mediaItem = item;
    } else if (isImageDocument(message.document) && message.document) {
      const docMime =
        message.document.mime_type ||
        inferMimeFromFileName(message.document.file_name);
      patch.mediaItem = {
        type: 'photo',
        fileId: message.document.file_id,
        ...(message.document.file_unique_id
          ? { fileUniqueId: message.document.file_unique_id }
          : {}),
        ...(docMime ? { mimeType: docMime } : {}),
        ...(message.document.file_size
          ? { fileSize: message.document.file_size }
          : {}),
      };
    } else if (message.video) {
      patch.mediaItem = {
        type: 'video',
        fileId: message.video.file_id,
        ...(message.video.file_unique_id
          ? { fileUniqueId: message.video.file_unique_id }
          : {}),
        ...(message.video.mime_type ? { mimeType: message.video.mime_type } : {}),
        ...(message.video.file_size ? { fileSize: message.video.file_size } : {}),
      };
    } else if (docIsVideo && message.document) {
      const docMime =
        message.document.mime_type ||
        inferMimeFromFileName(message.document.file_name);
      patch.mediaItem = {
        type: 'video',
        fileId: message.document.file_id,
        ...(message.document.file_unique_id
          ? { fileUniqueId: message.document.file_unique_id }
          : {}),
        ...(docMime ? { mimeType: docMime } : {}),
        ...(message.document.file_size
          ? { fileSize: message.document.file_size }
          : {}),
      };
    } else if (message.voice) {
      patch.voiceFileId = message.voice.file_id;
    } else if (message.audio) {
      patch.voiceFileId = message.audio.file_id;
    }

    if (
      !patch.textNote &&
      !patch.referenceUrl &&
      !patch.voiceFileId &&
      !patch.mediaItem
    ) {
      return;
    }

    const updatedDraft = await deps.upsertActiveDraft(creator.id, patch);
    const awaitingVlogJob = deps.findOpenAwaitingFootageJob
      ? await deps.findOpenAwaitingFootageJob(creator.id)
      : null;

    await upsertDraftCard({
      creatorId: creator.id,
      chatId,
      draft: updatedDraft,
      awaitingVlogJob,
    });
  }

  async function handleBriefCallback(
    callbackId: string,
    chatId: number,
    creator: ChatCreatorProfile,
    briefId: string,
    ideaIndex: 0 | 1 | 2,
  ): Promise<void> {
    if (!deps.getBriefIdea || !deps.createJobFromBrief || !deps.issueJobMagicUrl) {
      await safeAnswerCallback(callbackId, 'Fitur Daily Brief belum tersedia.');
      return;
    }

    const idea = await deps.getBriefIdea(creator.id, briefId, ideaIndex);
    if (!idea) {
      await safeAnswerCallback(
        callbackId,
        'Ide Daily Brief tidak ditemukan.',
        true,
      );
      return;
    }

    const job = await deps.createJobFromBrief(creator, {
      briefId,
      ideaIndex,
      idea,
    });
    const magicUrl = await deps.issueJobMagicUrl(creator.id, job.id);

    await sendApprovalPrompt({
      creatorId: creator.id,
      telegramUserId: chatId,
      jobId: job.id,
      title: job.title,
      mode: job.mode,
      hookText: job.hook_text,
      magicUrl,
      stage: 'script',
    });
    await safeAnswerCallback(callbackId, '✅ Draft script siap!');
  }

  async function acquireDraftForSubmission(creatorId: string): Promise<{
    draft: ActiveDraftState | null;
    claimedAtomically: boolean;
  }> {
    if (deps.claimActiveDraft) {
      return {
        draft: await deps.claimActiveDraft(creatorId),
        claimedAtomically: true,
      };
    }
    if (deps.getActiveDraft) {
      return {
        draft: await deps.getActiveDraft(creatorId),
        claimedAtomically: false,
      };
    }
    return { draft: null, claimedAtomically: false };
  }

  async function releaseClaimedDraft(
    creatorId: string,
    draft: ActiveDraftState,
    claimedAtomically: boolean,
  ): Promise<void> {
    if (claimedAtomically && draft.id && deps.markDraftStatus) {
      await deps.markDraftStatus(creatorId, draft.id, 'collecting').catch(() => undefined);
    }
  }

  async function finalizeDraftSubmission(
    creatorId: string,
    draft: ActiveDraftState,
    claimedAtomically: boolean,
  ): Promise<void> {
    if (!claimedAtomically && draft.id && deps.markDraftStatus) {
      await deps.markDraftStatus(creatorId, draft.id, 'submitted');
    }
  }

  async function handleCreateScriptCallback(
    callbackId: string,
    chatId: number,
    creator: ChatCreatorProfile,
  ): Promise<void> {
    if (
      (!deps.claimActiveDraft && !deps.getActiveDraft) ||
      !deps.createJobFromDraft ||
      !deps.issueJobMagicUrl
    ) {
      await safeAnswerCallback(callbackId, 'Fitur draft belum tersedia.');
      return;
    }

    const { draft, claimedAtomically } = await acquireDraftForSubmission(
      creator.id,
    );
    if (!draft) {
      await safeAnswerCallback(
        callbackId,
        'Draft tidak ditemukan atau sudah diproses.',
        true,
      );
      return;
    }

    try {
      const selectedAssetIds: string[] = [];
      if (deps.saveCreatorAssetFromTelegram && deps.botApi.downloadFile) {
        const photos = draft.media_items.filter((m) => m.type === 'photo');
        for (let idx = 0; idx < photos.length; idx++) {
          try {
            const downloaded = await deps.botApi.downloadFile(photos[idx].fileId);
            const saved = await deps.saveCreatorAssetFromTelegram(creator.id, {
              bytes: downloaded.bytes,
              mimeType: resolveDownloadedMime(
                downloaded.mimeType,
                photos[idx].mimeType,
                'image/',
                'image/jpeg',
              ),
              label: `Foto Telegram ${idx + 1}`,
            });
            selectedAssetIds.push(saved.id);
          } catch {
            // Continue with available assets/notes if one photo fails.
          }
        }
      }

      let voiceNote:
        | { bytes: Uint8Array; mimeType: string; languageHint?: string }
        | undefined;
      if (draft.voice_file_ids.length > 0 && deps.botApi.downloadFile) {
        try {
          const downloaded = await deps.botApi.downloadFile(
            draft.voice_file_ids[0],
          );
          voiceNote = {
            bytes: downloaded.bytes,
            mimeType: resolveDownloadedMime(
              downloaded.mimeType,
              undefined,
              'audio/',
              'audio/ogg',
            ),
            languageHint: 'id',
          };
        } catch {
          // Non-blocking fallback if voice file download fails.
        }
      }

      const job = await deps.createJobFromDraft(creator, {
        inputText: draft.text_notes.join('\n\n'),
        inputReferenceUrl: draft.reference_urls[0] ?? null,
        selectedAssetIds,
        voiceNote,
      });

      if (voiceNote && deps.saveJobEphemeralInputFromTelegram) {
        try {
          await deps.saveJobEphemeralInputFromTelegram(creator.id, job.id, {
            inputType: 'voice_note_audio',
            bytes: voiceNote.bytes,
            mimeType: voiceNote.mimeType,
          });
        } catch {
          // Non-blocking fallback if voice file persistence fails.
        }
      }

      if (deps.saveJobEphemeralInputFromTelegram && deps.botApi.downloadFile) {
        const videos = draft.media_items.filter(
          (m) =>
            m.type === 'video' &&
            (!m.fileSize || m.fileSize <= MAX_TELEGRAM_DOWNLOAD_BYTES),
        );
        for (const vid of videos) {
          try {
            const downloaded = await deps.botApi.downloadFile(vid.fileId);
            if (downloaded.bytes.byteLength > MAX_TELEGRAM_DOWNLOAD_BYTES) {
              continue;
            }
            await deps.saveJobEphemeralInputFromTelegram(creator.id, job.id, {
              inputType: 'product_clip',
              bytes: downloaded.bytes,
              mimeType: resolveDownloadedMime(
                downloaded.mimeType,
                vid.mimeType,
                'video/',
                'video/mp4',
              ),
            });
          } catch {
            // Continue with job creation if one video clip download fails.
          }
        }
      }

      await finalizeDraftSubmission(creator.id, draft, claimedAtomically);

      const magicUrl = await deps.issueJobMagicUrl(creator.id, job.id);
      await sendApprovalPrompt({
        creatorId: creator.id,
        telegramUserId: chatId,
        jobId: job.id,
        title: job.title,
        mode: job.mode,
        hookText: job.hook_text,
        magicUrl,
        stage: 'script',
      });
      await safeAnswerCallback(callbackId, '🚀 Script berhasil dibuat!');
    } catch (err) {
      await releaseClaimedDraft(creator.id, draft, claimedAtomically);
      throw err;
    }
  }

  async function handleSaveAssetsCallback(
    callbackId: string,
    chatId: number,
    creator: ChatCreatorProfile,
  ): Promise<void> {
    if (
      (!deps.claimActiveDraft && !deps.getActiveDraft) ||
      !deps.saveCreatorAssetFromTelegram ||
      !deps.botApi.downloadFile
    ) {
      await safeAnswerCallback(callbackId, 'Fitur simpan galeri belum tersedia.');
      return;
    }

    const { draft, claimedAtomically } = await acquireDraftForSubmission(
      creator.id,
    );
    const photos = draft?.media_items.filter((m) => m.type === 'photo') ?? [];
    if (!draft || photos.length === 0) {
      if (draft) {
        await releaseClaimedDraft(creator.id, draft, claimedAtomically);
      }
      await safeAnswerCallback(
        callbackId,
        'Tidak ada foto di draft untuk disimpan ke Galeri.',
        true,
      );
      return;
    }

    try {
      let savedCount = 0;
      for (let idx = 0; idx < photos.length; idx++) {
        const downloaded = await deps.botApi.downloadFile(photos[idx].fileId);
        await deps.saveCreatorAssetFromTelegram(creator.id, {
          bytes: downloaded.bytes,
          mimeType: resolveDownloadedMime(
            downloaded.mimeType,
            photos[idx].mimeType,
            'image/',
            'image/jpeg',
          ),
          label: `Aset Telegram ${idx + 1}`,
        });
        savedCount += 1;
      }

      await finalizeDraftSubmission(creator.id, draft, claimedAtomically);

      await sendHtmlText(
        chatId,
        `💾 <b>${savedCount} foto</b> berhasil disimpan ke Galeri Aset.`,
      );
      await safeAnswerCallback(callbackId, '💾 Disimpan ke Galeri!');
    } catch (err) {
      await releaseClaimedDraft(creator.id, draft, claimedAtomically);
      throw err;
    }
  }

  async function handleAttachVlogCallback(
    callbackId: string,
    chatId: number,
    creator: ChatCreatorProfile,
    jobId: string,
  ): Promise<void> {
    if (
      (!deps.claimActiveDraft && !deps.getActiveDraft) ||
      !deps.attachVlogToJob ||
      !deps.botApi.downloadFile
    ) {
      await safeAnswerCallback(callbackId, 'Fitur pasang vlog belum tersedia.');
      return;
    }

    const { draft, claimedAtomically } = await acquireDraftForSubmission(
      creator.id,
    );
    const video = draft?.media_items.find((m) => m.type === 'video');
    if (!draft || !video) {
      if (draft) {
        await releaseClaimedDraft(creator.id, draft, claimedAtomically);
      }
      await safeAnswerCallback(
        callbackId,
        'Kirim video vlog terlebih dahulu untuk dipasang ke job ini.',
        true,
      );
      return;
    }

    if (
      typeof video.fileSize === 'number' &&
      video.fileSize > MAX_TELEGRAM_DOWNLOAD_BYTES
    ) {
      await releaseClaimedDraft(creator.id, draft, claimedAtomically);
      await handleOversizedVideoFallback(chatId, creator.id);
      await safeAnswerCallback(callbackId, 'Video > 20 MB, unggah via App.');
      return;
    }

    try {
      let downloaded: { bytes: Uint8Array; filePath?: string; mimeType?: string };
      try {
        downloaded = await deps.botApi.downloadFile(video.fileId);
      } catch (err) {
        if (err instanceof Error && /20 MB/i.test(err.message)) {
          await releaseClaimedDraft(creator.id, draft, claimedAtomically);
          await handleOversizedVideoFallback(chatId, creator.id);
          await safeAnswerCallback(callbackId, 'Video > 20 MB, unggah via App.');
          return;
        }
        throw err;
      }

      const attached = await deps.attachVlogToJob(creator.id, jobId, {
        bytes: downloaded.bytes,
        mimeType: resolveDownloadedMime(
          downloaded.mimeType,
          video.mimeType,
          'video/',
          'video/mp4',
        ),
      });

      await finalizeDraftSubmission(creator.id, draft, claimedAtomically);

      const magicUrl = deps.issueJobMagicUrl
        ? await deps.issueJobMagicUrl(creator.id, attached.jobId)
        : '';
      const safeTitle = escapeTelegramHtml(attached.title || attached.jobId);
      const msg = `🎬 Video vlog berhasil dipasang ke <b>${safeTitle}</b> dan sedang disiapkan untuk render.`;
      if (magicUrl) {
        await deps.botApi.sendMessage(chatId, msg, {
          reply_markup: {
            inline_keyboard: [[{ text: '📱 Lihat di App', url: magicUrl }]],
          },
        });
      } else {
        await sendHtmlText(chatId, msg);
      }
      await safeAnswerCallback(callbackId, '🎬 Video vlog terpasang!');
    } catch (err) {
      if (err instanceof VlogRenderDispatchError) {
        await finalizeDraftSubmission(creator.id, draft, claimedAtomically);
        const magicUrl = deps.issueJobMagicUrl
          ? await deps.issueJobMagicUrl(creator.id, err.jobId)
          : '';
        const safeTitle = escapeTelegramHtml(err.jobTitle || err.jobId);
        const msg = `⚠️ Video vlog terpasang ke <b>${safeTitle}</b>, tetapi antrean render gagal dimulai. Buka aplikasi untuk mengulang render.`;
        if (magicUrl) {
          await deps.botApi.sendMessage(chatId, msg, {
            reply_markup: {
              inline_keyboard: [[{ text: '📱 Ulangi Render di App', url: magicUrl }]],
            },
          });
        } else {
          await sendHtmlText(chatId, msg);
        }
        await safeAnswerCallback(
          callbackId,
          'Video terpasang, namun render gagal dimulai.',
          true,
        );
        return;
      }
      await releaseClaimedDraft(creator.id, draft, claimedAtomically);
      throw err;
    }
  }

  async function handleDiscardCallback(
    callbackId: string,
    chatId: number,
    messageId: number | undefined,
    creator: ChatCreatorProfile,
  ): Promise<void> {
    if (deps.discardActiveDraft) {
      await deps.discardActiveDraft(creator.id);
    }
    if (messageId) {
      try {
        await deps.botApi.editMessageText(
          chatId,
          messageId,
          '🗑️ Draft dibatalkan.',
        );
      } catch (err) {
        if (!isMessageNotModifiedError(err)) {
          await sendHtmlText(chatId, '🗑️ Draft dibatalkan.');
        }
      }
    } else {
      await sendHtmlText(chatId, '🗑️ Draft dibatalkan.');
    }
    await safeAnswerCallback(callbackId, 'Draft dibatalkan.');
  }

  async function handlePubDoneCallback(
    callbackId: string,
    chatId: number,
    creator: ChatCreatorProfile,
    scheduleId: string,
  ): Promise<void> {
    if (!isValidUuid(scheduleId)) {
      throw new CreatorValidationError('ID jadwal publish tidak valid.');
    }
    if (!deps.markPublished) {
      await safeAnswerCallback(callbackId, 'Fitur publish belum tersedia.');
      return;
    }

    const ctx: AuthContext = {
      actorId: creator.id,
      effectiveCreatorId: creator.id,
      role: 'creator',
      isAdminAssist: false,
    };

    await deps.markPublished(ctx, scheduleId);
    await sendHtmlText(chatId, '✅ Status diperbarui: Sudah Tayang di TikTok!');
    await safeAnswerCallback(callbackId, '✅ Ditandai sudah tayang!');
  }

  async function handleCallbackQuery(
    query: NonNullable<TelegramUpdate['callback_query']>,
  ): Promise<void> {
    const creator = await deps.findCreatorByTelegramId(query.from.id);
    if (!creator) {
      // Security: ignore callbacks from unpaired users silently.
      return;
    }

    const chatId = query.message?.chat?.id ?? query.from.id;
    const messageId = query.message?.message_id;
    const data = query.data?.trim() ?? '';

    try {
      const briefMatch = /^brief:([^:]+):([012])$/.exec(data);
      if (briefMatch) {
        await handleBriefCallback(
          query.id,
          chatId,
          creator,
          briefMatch[1],
          Number(briefMatch[2]) as 0 | 1 | 2,
        );
        return;
      }

      if (data === 'draft:create_script') {
        await handleCreateScriptCallback(query.id, chatId, creator);
        return;
      }

      if (data === 'draft:save_assets') {
        await handleSaveAssetsCallback(query.id, chatId, creator);
        return;
      }

      if (data === 'draft:discard') {
        await handleDiscardCallback(query.id, chatId, messageId, creator);
        return;
      }

      const attachMatch = /^draft:attach_vlog:([^:]+)$/.exec(data);
      if (attachMatch) {
        await handleAttachVlogCallback(
          query.id,
          chatId,
          creator,
          attachMatch[1],
        );
        return;
      }

      const pubMatch = /^pub:done:([^:]+)$/.exec(data);
      if (pubMatch) {
        await handlePubDoneCallback(query.id, chatId, creator, pubMatch[1]);
        return;
      }

      const billingMatch = /^billing:(approve|reject):([A-Za-z0-9_-]{4,80})$/.exec(
        data,
      );
      if (billingMatch) {
        if (creator.role !== 'admin') {
          await safeAnswerCallback(
            query.id,
            'Hanya admin yang dapat memverifikasi pembayaran.',
            true,
          );
          return;
        }
        if (!deps.reviewBillingOrder) {
          await safeAnswerCallback(
            query.id,
            'Fitur verifikasi billing belum aktif.',
            true,
          );
          return;
        }
        const decision = billingMatch[1] as 'approve' | 'reject';
        const orderId = billingMatch[2];
        const reviewRes = await deps.reviewBillingOrder({
          adminCreatorId: creator.id,
          orderId,
          decision,
        });
        const label =
          decision === 'approve'
            ? reviewRes.alreadyPaid
              ? `Order ${orderId} sudah disetujui sebelumnya.`
              : `Order ${orderId} disetujui (+${reviewRes.creditsGranted ?? 0} kredit).`
            : `Order ${orderId} ditolak.`;
        await safeAnswerCallback(query.id, label);
        if (typeof messageId === 'number') {
          await deps.botApi
            .editMessageText(
              chatId,
              messageId,
              `${escapeTelegramHtml(label)}\nDiproses oleh ${escapeTelegramHtml(creator.display_name || 'Admin')}.`,
            )
            .catch(() => undefined);
        } else {
          await deps.botApi.sendMessage(chatId, escapeTelegramHtml(label));
        }
        return;
      }

      await safeAnswerCallback(query.id, 'Aksi tidak dikenali.');
    } catch (err) {
      const msg = toSafeCallbackErrorMessage(err);
      await safeAnswerCallback(query.id, truncateLabel(msg, 180), true);
    }
  }

  async function handleIncomingUpdate(
    rawUpdate: TelegramUpdate | unknown,
  ): Promise<void> {
    if (!rawUpdate || typeof rawUpdate !== 'object') {
      return;
    }
    const update = rawUpdate as TelegramUpdate;
    if (update.message) {
      await handleIncomingMessage(update.message);
      return;
    }
    if (update.callback_query) {
      await handleCallbackQuery(update.callback_query);
    }
  }

  return {
    sendDailyBrief,
    upsertDraftCard,
    sendApprovalPrompt,
    sendVideoReady,
    sendScheduleReminder,
    handleIncomingUpdate,
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { code?: unknown; message?: unknown };
  if (candidate.code === '23505') return true;
  if (typeof candidate.message === 'string') {
    return /duplicate key|unique constraint/i.test(candidate.message);
  }
  return false;
}

/**
 * Issues a 15-minute single-use magic-link URL for a creator job, persisting `jti` in `magic_link_nonces`.
 */
export async function issueSingleUseMagicUrl(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  env: Pick<AppEnv, 'APP_SIGNING_SECRET' | 'NEXT_PUBLIC_APP_URL'>,
  creatorId: string,
  jobId: string,
  now: Date = new Date(),
): Promise<string> {
  const jti = randomUUID();
  const expiresAt = new Date(now.getTime() + MAGIC_LINK_TTL_MS);
  const token = issueMagicLinkToken(
    { creatorId, jobId, jti, now },
    env.APP_SIGNING_SECRET,
  );
  const nonceStore = createPostgresNonceStore(admin);
  await nonceStore.recordIssued(jti, creatorId, expiresAt);

  const magicUrl = new URL('/api/auth/magic', env.NEXT_PUBLIC_APP_URL);
  magicUrl.searchParams.set('token', token);
  return magicUrl.toString();
}

/**
 * Creates Postgres-backed `TelegramDeps` for webhook updates and outbound notifications.
 */
export function createSupabaseTelegramDeps(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  env: AppEnv,
): TelegramDeps {
  const botApi = createTelegramBotApi(env.TELEGRAM_BOT_TOKEN);
  const rateLimitStore = createPostgresRateLimitStore(admin);
  const llm = createGeminiLlmAdapter(env.GEMINI_API_KEY);
  const distillVisualDescriptor = createGeminiVisualDistiller(env.GEMINI_API_KEY);

  async function fetchCollectingDraft(
    creatorId: string,
  ): Promise<ActiveDraftState | null> {
    const { data, error } = await admin
      .from('telegram_drafts')
      .select(
        'id, creator_id, status_message_id, text_notes, reference_urls, voice_file_ids, media_items, status',
      )
      .eq('creator_id', creatorId)
      .eq('status', 'collecting')
      .maybeSingle();
    if (error) throw error;
    return (data as unknown as ActiveDraftState | null) ?? null;
  }

  async function storeTelegramJobEphemeralInput(params: {
    creatorId: string;
    jobId: string;
    inputType: 'voice_note_audio' | 'product_clip' | 'vlog_take';
    bytes: Uint8Array;
    mimeType: string;
  }): Promise<{ id: string; storagePath: string }> {
    const { creatorId, jobId, inputType, bytes, mimeType } = params;
    const validation = validateUploadFile({
      bytes,
      declaredMime: mimeType,
      bucket: INPUTS_EPHEMERAL_BUCKET,
      source: 'telegram',
    });
    if (!validation.ok) {
      throw new Error(validation.messageId);
    }

    const inputId = randomUUID();
    const ext = extensionForEphemeralMime(validation.detectedMime);
    const storagePath = assertJobScopedStoragePath(
      `${creatorId}/${jobId}/${inputId}.${ext}`,
      creatorId,
      jobId,
      INPUTS_EPHEMERAL_BUCKET,
    );

    const { error: uploadErr } = await admin.storage
      .from(INPUTS_EPHEMERAL_BUCKET)
      .upload(storagePath, bytes, {
        contentType: validation.detectedMime,
        upsert: false,
      });
    if (uploadErr) throw uploadErr;

    const { error: inputInsertErr } = await admin.from('job_inputs').insert({
      id: inputId,
      job_id: jobId,
      creator_id: creatorId,
      input_type: inputType,
      storage_path: storagePath,
      mime_type: validation.detectedMime,
      file_size_bytes: bytes.byteLength,
    });
    if (inputInsertErr) {
      await admin.storage.from(INPUTS_EPHEMERAL_BUCKET).remove([storagePath]);
      throw inputInsertErr;
    }

    return { id: inputId, storagePath };
  }

  return {
    botApi,
    async findCreatorByTelegramId(telegramUserId) {
      const { data, error } = await admin
        .from('creators')
        .select('id, display_name, role, default_mode, default_audio_mode, telegram_user_id')
        .eq('telegram_user_id', telegramUserId)
        .maybeSingle();
      if (error) throw error;
      return (data as unknown as ChatCreatorProfile | null) ?? null;
    },
    async checkRateLimit(key) {
      return checkRateLimit(rateLimitStore, key, {
        maxAttempts: TELEGRAM_LINK_RATE_LIMIT_MAX,
        windowMs: TELEGRAM_LINK_RATE_LIMIT_WINDOW_MS,
      });
    },
    async consumePairingCode(rawCode, telegramUserId) {
      const codeHash = hashLookupCode(
        rawCode.trim().toUpperCase(),
        env.APP_SIGNING_SECRET,
      );
      const nowIso = new Date().toISOString();

      const { data: claimed, error: claimErr } = await admin
        .from('telegram_pairing_codes')
        .update({ used_at: nowIso })
        .eq('code_hash', codeHash)
        .is('used_at', null)
        .gt('expires_at', nowIso)
        .select('code_hash, creator_id')
        .maybeSingle();

      if (claimErr) throw claimErr;
      if (!claimed) return null;

      const claimedRow = claimed as unknown as {
        code_hash: string;
        creator_id: string;
      };

      const { data: updatedCreator, error: bindErr } = await admin
        .from('creators')
        .update({ telegram_user_id: telegramUserId })
        .eq('id', claimedRow.creator_id)
        .select('id, display_name')
        .maybeSingle();

      if (bindErr) {
        if (isUniqueConstraintError(bindErr)) {
          await admin
            .from('telegram_pairing_codes')
            .update({ used_at: null })
            .eq('code_hash', claimedRow.code_hash);
          return { alreadyPaired: true };
        }
        throw bindErr;
      }

      if (!updatedCreator) {
        return null;
      }

      const row = updatedCreator as unknown as {
        id: string;
        display_name: string;
      };
      return { creatorId: row.id, displayName: row.display_name };
    },
    async addTrendNote(creatorId, noteText) {
      const expiresAt = new Date(
        Date.now() + TREND_RETENTION_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString();
      const { error } = await admin.from('trend_notes').insert({
        creator_id: creatorId,
        note_text: noteText,
        active: true,
        expires_at: expiresAt,
      });
      if (error) throw error;
    },
    async upsertActiveDraft(creatorId, patch) {
      const hasContentPatch =
        Boolean(patch.textNote) ||
        Boolean(patch.referenceUrl) ||
        Boolean(patch.voiceFileId) ||
        Boolean(patch.mediaItem);

      let currentDraft: ActiveDraftState | null = null;
      if (hasContentPatch) {
        const { data, error } = await admin.rpc('append_telegram_draft', {
          p_creator_id: creatorId,
          p_text_note: patch.textNote ?? null,
          p_reference_url: patch.referenceUrl ?? null,
          p_voice_file_id: patch.voiceFileId ?? null,
          p_media_item: patch.mediaItem ?? null,
        });
        if (error) throw error;
        const row = Array.isArray(data) ? data[0] : data;
        if (!row) {
          throw new Error('Gagal memperbarui draft Telegram.');
        }
        currentDraft = row as unknown as ActiveDraftState;
      }

      if (patch.statusMessageId !== undefined) {
        const targetDraftId = patch.draftId ?? currentDraft?.id;
        let query = admin
          .from('telegram_drafts')
          .update({ status_message_id: patch.statusMessageId })
          .eq('creator_id', creatorId)
          .eq('status', 'collecting');
        if (targetDraftId) {
          query = query.eq('id', targetDraftId);
        }
        if (
          patch.replaceStatusMessageId !== undefined &&
          patch.replaceStatusMessageId !== null
        ) {
          query = query.eq('status_message_id', patch.replaceStatusMessageId);
        } else if (patch.claimIfNull) {
          query = query.is('status_message_id', null);
        }
        const { data: claimed, error: updateErr } = await query
          .select(
            'id, creator_id, status_message_id, text_notes, reference_urls, voice_file_ids, media_items, status',
          )
          .maybeSingle();

        if (updateErr) throw updateErr;
        if (claimed) {
          return claimed as unknown as ActiveDraftState;
        }
        const latest = await fetchCollectingDraft(creatorId);
        if (latest) {
          return latest;
        }
      }

      if (currentDraft) {
        return currentDraft;
      }

      const existing = await fetchCollectingDraft(creatorId);
      if (!existing) {
        throw new Error('Gagal memuat draft Telegram.');
      }
      return existing;
    },
    getActiveDraft: fetchCollectingDraft,
    async claimActiveDraft(creatorId) {
      const { data, error } = await admin
        .from('telegram_drafts')
        .update({ status: 'submitted' })
        .eq('creator_id', creatorId)
        .eq('status', 'collecting')
        .select(
          'id, creator_id, status_message_id, text_notes, reference_urls, voice_file_ids, media_items, status',
        )
        .maybeSingle();
      if (error) throw error;
      return (data as unknown as ActiveDraftState | null) ?? null;
    },
    async markDraftStatus(creatorId, draftId, status) {
      let query = admin
        .from('telegram_drafts')
        .update({ status })
        .eq('id', draftId)
        .eq('creator_id', creatorId);
      if (status !== 'collecting') {
        query = query.eq('status', 'collecting');
      } else {
        query = query.eq('status', 'submitted');
      }
      const { error } = await query;
      if (error) throw error;
    },
    async discardActiveDraft(creatorId) {
      const { error } = await admin
        .from('telegram_drafts')
        .update({ status: 'discarded' })
        .eq('creator_id', creatorId)
        .eq('status', 'collecting');
      if (error) throw error;
    },
    async findOpenAwaitingFootageJob(creatorId) {
      const { data, error } = await admin
        .from('content_jobs')
        .select('id, title')
        .eq('creator_id', creatorId)
        .eq('mode', 'vlog_affiliate')
        .eq('status', 'awaiting_footage')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return (data as unknown as AwaitingVlogJobSummary | null) ?? null;
    },
    issueJobMagicUrl(creatorId, jobId) {
      return issueSingleUseMagicUrl(admin, env, creatorId, jobId);
    },
    async getBriefIdea(creatorId, briefId, ideaIndex) {
      if (!isValidUuid(briefId)) return null;
      const { data, error } = await admin
        .from('daily_briefs')
        .select('id, creator_id, ideas_json')
        .eq('id', briefId)
        .eq('creator_id', creatorId)
        .maybeSingle();
      if (error) throw error;
      const ideas = (data as { ideas_json?: DailyBriefIdea[] } | null)
        ?.ideas_json;
      return ideas?.[ideaIndex] ?? null;
    },
    async createJobFromBrief(creator, { briefId, ideaIndex, idea }) {
      if (!isValidUuid(briefId)) {
        throw new CreatorValidationError('ID Daily Brief tidak valid.');
      }

      const fetchExistingBriefJob = async (
        jobId: string,
      ): Promise<BriefJobResult | null> => {
        const { data: existingJob, error: jobErr } = await admin
          .from('content_jobs')
          .select('id, title, mode, hook_text')
          .eq('id', jobId)
          .eq('creator_id', creator.id)
          .maybeSingle();
        if (jobErr) throw jobErr;
        return (existingJob as unknown as BriefJobResult | null) ?? null;
      };

      const { data: briefRow, error: briefErr } = await admin
        .from('daily_briefs')
        .select('id, selected_index, created_job_id')
        .eq('id', briefId)
        .eq('creator_id', creator.id)
        .maybeSingle();

      if (briefErr) throw briefErr;
      if (!briefRow) {
        throw new NotFoundError('Daily Brief tidak ditemukan.');
      }

      const typedBrief = briefRow as unknown as {
        id: string;
        selected_index: number | null;
        created_job_id: string | null;
      };

      if (typedBrief.created_job_id) {
        const existing = await fetchExistingBriefJob(typedBrief.created_job_id);
        if (existing) return existing;
      }

      // Atomically claim the brief selection slot so double-taps cannot spawn duplicate jobs.
      const { data: claimedSlot, error: claimErr } = await admin
        .from('daily_briefs')
        .update({ selected_index: ideaIndex })
        .eq('id', briefId)
        .eq('creator_id', creator.id)
        .is('created_job_id', null)
        .is('selected_index', null)
        .select('id')
        .maybeSingle();

      if (claimErr) throw claimErr;
      if (!claimedSlot) {
        const { data: latestBrief, error: latestErr } = await admin
          .from('daily_briefs')
          .select('created_job_id')
          .eq('id', briefId)
          .eq('creator_id', creator.id)
          .maybeSingle();
        if (latestErr) throw latestErr;
        const latestJobId = (latestBrief as { created_job_id?: string | null } | null)
          ?.created_job_id;
        if (latestJobId) {
          const existing = await fetchExistingBriefJob(latestJobId);
          if (existing) return existing;
        }
        throw new CreatorValidationError(
          'Draft dari Daily Brief ini sedang diproses, tunggu sebentar.',
        );
      }

      const ctx: AuthContext = {
        actorId: creator.id,
        effectiveCreatorId: creator.id,
        role: 'creator',
        isAdminAssist: false,
      };
      try {
        const job = await createJobAndDraftBlueprint(
          ctx,
          {
            mode: idea.suggested_mode,
            sourceChannel: 'daily_brief',
            inputText: `${idea.title}\nHook: ${idea.hook}\nAngle: ${idea.angle}`,
          },
          createSupabaseBlueprintDeps(admin, llm),
        );

        await admin
          .from('daily_briefs')
          .update({ selected_index: ideaIndex, created_job_id: job.id })
          .eq('id', briefId)
          .eq('creator_id', creator.id);

        return {
          id: job.id,
          title: job.title,
          mode: job.mode,
          hook_text: job.hook_text,
        };
      } catch (err) {
        await admin
          .from('daily_briefs')
          .update({ selected_index: null })
          .eq('id', briefId)
          .eq('creator_id', creator.id)
          .is('created_job_id', null);
        throw err;
      }
    },
    async createJobFromDraft(creator, input) {
      const ctx: AuthContext = {
        actorId: creator.id,
        effectiveCreatorId: creator.id,
        role: 'creator',
        isAdminAssist: false,
      };
      const job = await createJobAndDraftBlueprint(
        ctx,
        {
          sourceChannel: 'telegram',
          inputText: input.inputText,
          inputReferenceUrl: input.inputReferenceUrl,
          selectedAssetIds: input.selectedAssetIds,
          voiceNote: input.voiceNote,
        },
        createSupabaseBlueprintDeps(admin, llm),
      );
      return {
        id: job.id,
        title: job.title,
        mode: job.mode,
        hook_text: job.hook_text,
      };
    },
    async saveCreatorAssetFromTelegram(creatorId, input) {
      const ctx: AuthContext = {
        actorId: creatorId,
        effectiveCreatorId: creatorId,
        role: 'creator',
        isAdminAssist: false,
      };
      const asset = await createCreatorAsset(
        ctx,
        {
          bytes: input.bytes,
          mime: input.mimeType,
          assetType: 'product_photo',
          label: input.label,
        },
        {
          async uploadPrivate({ bucket, path, bytes, contentType }) {
            const { error } = await admin.storage
              .from(bucket)
              .upload(path, bytes, { contentType, upsert: false });
            if (error) throw error;
          },
          async insertAsset(row) {
            const { data, error } = await admin
              .from('creator_assets')
              .insert(row)
              .select('id, creator_id, asset_type, label, storage_path, metadata, created_at')
              .single();
            if (error || !data) throw error ?? new Error('Gagal menyimpan aset.');
            return data as unknown as typeof row;
          },
          async removePrivate(bucket, paths) {
            await admin.storage.from(bucket).remove(paths);
          },
          distillVisualDescriptor: async ({ bytes, mime, assetType, label }) =>
            distillVisualDescriptor({ bytes, mime, assetType, label }),
        },
      );
      return { id: asset.id };
    },
    async saveJobEphemeralInputFromTelegram(creatorId, jobId, input) {
      if (!isValidUuid(jobId)) {
        throw new Error('ID job tidak valid.');
      }
      const { id } = await storeTelegramJobEphemeralInput({
        creatorId,
        jobId,
        inputType: input.inputType,
        bytes: input.bytes,
        mimeType: input.mimeType,
      });
      return { id };
    },
    async attachVlogToJob(creatorId, jobId, input) {
      if (!isValidUuid(jobId)) {
        throw new Error('ID job vlog tidak valid.');
      }
      const { data: jobData, error: jobErr } = await admin
        .from('content_jobs')
        .select('id, creator_id, mode, status, title, final_video_path')
        .eq('id', jobId)
        .eq('creator_id', creatorId)
        .maybeSingle();

      if (jobErr) throw jobErr;
      const job = jobData as unknown as {
        id: string;
        creator_id: string;
        mode: CreatorMode;
        status: 'awaiting_footage' | string;
        title: string | null;
        final_video_path: string | null;
      } | null;

      if (!job || job.mode !== 'vlog_affiliate' || job.status !== 'awaiting_footage') {
        throw new Error('Job vlog tidak siap menerima video.');
      }

      assertValidJobTransition('awaiting_footage', 'rendering_video', 'vlog_affiliate');

      const { id: inputId, storagePath } = await storeTelegramJobEphemeralInput({
        creatorId,
        jobId,
        inputType: 'vlog_take',
        bytes: input.bytes,
        mimeType: input.mimeType,
      });

      const { data: updatedJob, error: updateErr } = await admin
        .from('content_jobs')
        .update({ status: 'rendering_video' })
        .eq('id', jobId)
        .eq('creator_id', creatorId)
        .eq('status', 'awaiting_footage')
        .select('id')
        .maybeSingle();

      if (updateErr || !updatedJob) {
        await admin
          .from('job_inputs')
          .delete()
          .eq('id', inputId)
          .eq('creator_id', creatorId);
        await admin.storage.from(INPUTS_EPHEMERAL_BUCKET).remove([storagePath]);
        throw updateErr ?? new Error('Status job berubah sebelum video dipasang.');
      }

      if (env.GITHUB_TOKEN && env.GITHUB_REPO) {
        const ctx: AuthContext = {
          actorId: creatorId,
          effectiveCreatorId: creatorId,
          role: 'creator',
          isAdminAssist: false,
        };
        try {
          await dispatchRenderRun(ctx, jobId, 'full', {
            appBaseUrl: env.NEXT_PUBLIC_APP_URL,
            runner: 'github_actions',
            async fetchOwnedJob() {
              return {
                id: jobId,
                creator_id: creatorId,
                mode: 'vlog_affiliate',
                status: 'rendering_video',
                final_video_path: job.final_video_path,
              };
            },
            async transitionJobToRendering() {
              return true;
            },
            async rollbackJobStatus(_jId, _cId, previousStatus) {
              await admin
                .from('content_jobs')
                .update({ status: previousStatus })
                .eq('id', jobId)
                .eq('creator_id', creatorId);
            },
            async createRenderRun(runInput) {
              const { data, error } = await admin
                .from('render_runs')
                .insert({
                  job_id: runInput.jobId,
                  creator_id: runInput.creatorId,
                  runner: runInput.runner,
                  render_kind: runInput.renderKind,
                  status: 'queued',
                  estimated_cost_idr: runInput.estimatedCostIdr,
                })
                .select('id')
                .single();
              if (error || !data) throw error ?? new Error('Gagal membuat render_run.');
              return data as { id: string };
            },
            async markRenderRunFailed(runId, jId, cId, logsExcerpt) {
              await admin
                .from('render_runs')
                .update({
                  status: 'failed',
                  finished_at: new Date().toISOString(),
                  logs_excerpt: logsExcerpt,
                })
                .eq('id', runId)
                .eq('job_id', jId)
                .eq('creator_id', cId);
            },
            async triggerWorkflowDispatch(payload) {
              await triggerGitHubRenderWorkflow({
                githubToken: env.GITHUB_TOKEN!,
                githubRepo: env.GITHUB_REPO!,
                payload,
              });
            },
          });
        } catch (err) {
          const msg =
            err instanceof Error
              ? err.message
              : 'Gagal memicu worker render video.';
          const failurePatch = buildFailurePatch(
            'rendering_video',
            'vlog_affiliate',
            msg,
          );
          await admin
            .from('content_jobs')
            .update(failurePatch)
            .eq('id', jobId)
            .eq('creator_id', creatorId);
          throw new VlogRenderDispatchError(jobId, job.title, msg);
        }
      }

      return { jobId, title: job.title };
    },
    async markPublished(ctx, scheduleId) {
      const publishDeps = createSupabasePublishDeps(
        admin,
        env.TOKEN_ENCRYPTION_KEY,
        env.TELEGRAM_BOT_TOKEN,
      );
      return markSchedulePublished(ctx, { scheduleId }, publishDeps);
    },
    async reviewBillingOrder({ adminCreatorId, orderId, decision }) {
      const res = await reviewQrisOrderByAdmin(admin, adminCreatorId, env, {
        orderId,
        decision,
      });
      return {
        status: res.status,
        creditsGranted: res.creditsGranted,
        alreadyPaid: res.alreadyPaid,
      };
    },
  };
}

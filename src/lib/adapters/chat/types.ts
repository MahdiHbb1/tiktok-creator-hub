import type { DailyBrief } from '@/lib/adapters/llm/types';
import type { AudioMode, CreatorMode } from '@/lib/creator/dna-service';
import type { ScheduleReminderInput } from '@/lib/publish/schedule-service';

export interface TelegramInlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface TelegramReplyMarkup {
  inline_keyboard: TelegramInlineKeyboardButton[][];
}

export interface TelegramPhotoSize {
  file_id: string;
  file_unique_id?: string;
  file_size?: number;
  width?: number;
  height?: number;
}

export interface TelegramMediaFile {
  file_id: string;
  file_unique_id?: string;
  file_size?: number;
  mime_type?: string;
  file_name?: string;
  duration?: number;
}

export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  username?: string;
}

export interface TelegramChat {
  id: number;
  type?: string;
}

export interface TelegramMessage {
  message_id?: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
  caption?: string;
  media_group_id?: string;
  photo?: TelegramPhotoSize[];
  video?: TelegramMediaFile;
  document?: TelegramMediaFile;
  voice?: TelegramMediaFile;
  audio?: TelegramMediaFile;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: {
    message_id?: number;
    chat?: TelegramChat;
    text?: string;
  };
  data?: string;
}

export interface TelegramUpdate {
  update_id?: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface DraftMediaItem {
  type: 'photo' | 'video';
  fileId: string;
  fileUniqueId?: string;
  mimeType?: string;
  fileSize?: number;
  caption?: string;
}

export interface ActiveDraftState {
  id?: string;
  creator_id?: string;
  status_message_id: number | null;
  text_notes: string[];
  reference_urls: string[];
  voice_file_ids: string[];
  media_items: DraftMediaItem[];
  status?: 'collecting' | 'submitted' | 'discarded';
}

export interface ActiveDraftPatch {
  draftId?: string;
  claimIfNull?: boolean;
  replaceStatusMessageId?: number;
  textNote?: string;
  referenceUrl?: string;
  voiceFileId?: string;
  mediaItem?: DraftMediaItem;
  statusMessageId?: number;
}

export interface ChatCreatorProfile {
  id: string;
  display_name: string;
  role?: 'creator' | 'admin';
  default_mode: CreatorMode;
  default_audio_mode?: AudioMode;
  telegram_user_id?: number | null;
}

export interface AwaitingVlogJobSummary {
  id: string;
  title: string | null;
}

export interface SendDailyBriefInput {
  creatorId: string;
  telegramUserId: number | null;
  creatorName: string;
  briefId: string;
  briefDate: string;
  brief: DailyBrief;
}

export interface UpsertDraftCardInput {
  creatorId: string;
  chatId: number;
  draft: ActiveDraftState;
  awaitingVlogJob?: AwaitingVlogJobSummary | null;
}

export interface SendApprovalPromptInput {
  creatorId: string;
  telegramUserId: number | null;
  jobId: string;
  title: string | null;
  mode: CreatorMode;
  hookText?: string | null;
  magicUrl: string;
  stage?: 'script' | 'visual';
}

export interface SendVideoReadyInput {
  creatorId: string;
  telegramUserId: number | null;
  jobId: string;
  title?: string | null;
  videoUrl: string | null;
  durationSec?: number | null;
  magicUrl: string;
}

export interface ChatAdapter {
  sendDailyBrief(input: SendDailyBriefInput): Promise<void>;
  upsertDraftCard(input: UpsertDraftCardInput): Promise<number | null>;
  sendApprovalPrompt(input: SendApprovalPromptInput): Promise<void>;
  sendVideoReady(input: SendVideoReadyInput): Promise<void>;
  sendScheduleReminder(input: ScheduleReminderInput): Promise<void>;
  handleIncomingUpdate(update: TelegramUpdate | unknown): Promise<void>;
}

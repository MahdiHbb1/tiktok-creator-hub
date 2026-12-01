export type PublishMode = 'notify_me' | 'auto_publish';
export type PublishProvider = 'buffer' | 'manual_share';
export type PublishScheduleStatus =
  | 'queued'
  | 'notified'
  | 'published'
  | 'failed';

export interface SchedulePostInput {
  channelId: string;
  encryptedToken: string;
  videoUrl: string;
  cleanCaption: string;
  scheduledAt: string;
  publishMode: PublishMode;
  isAigc: boolean;
}

export interface SchedulePostResult {
  externalPostId: string;
  raw: Record<string, unknown>;
}

export interface PublisherAdapter {
  schedulePost(input: SchedulePostInput): Promise<SchedulePostResult>;
}

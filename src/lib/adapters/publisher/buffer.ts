import { decryptSecret } from '@/lib/security/crypto';
import type {
  PublisherAdapter,
  SchedulePostInput,
  SchedulePostResult,
} from '@/lib/adapters/publisher/types';

const DEFAULT_BUFFER_GRAPHQL_URL = 'https://api.buffer.com/graphql';

const CREATE_POST_MUTATION = `
  mutation CreateTikTokPost($input: CreatePostInput!) {
    createPost(input: $input) {
      __typename
      ... on PostActionSuccess {
        post {
          id
          status
          dueAt
        }
      }
      ... on MutationError {
        message
      }
    }
  }
`;

export interface BufferAdapterDeps {
  fetchFn?: typeof fetch;
  apiUrl?: string;
}

/**
 * Error thrown when Buffer scheduling fails. Never embeds decrypted BYOK tokens.
 */
export class BufferPublishError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'BufferPublishError';
    this.statusCode = statusCode;
  }
}

function validateSchedulePostInput(input: SchedulePostInput): void {
  if (!input.channelId.trim()) {
    throw new BufferPublishError('Buffer channelId is required', 400);
  }
  if (!input.encryptedToken.trim()) {
    throw new BufferPublishError('Buffer encrypted token is required', 400);
  }
  if (!input.videoUrl.trim()) {
    throw new BufferPublishError('Video URL is required for Buffer publish', 400);
  }
  const scheduledDate = new Date(input.scheduledAt);
  if (Number.isNaN(scheduledDate.getTime())) {
    throw new BufferPublishError('Invalid scheduledAt timestamp', 400);
  }
}

function extractPostId(payload: unknown): {
  externalPostId: string;
  raw: Record<string, unknown>;
} {
  if (!payload || typeof payload !== 'object') {
    throw new BufferPublishError('Unexpected empty response from Buffer API');
  }
  const record = payload as Record<string, unknown>;
  const errors = record.errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const firstMsg =
      typeof (errors[0] as { message?: unknown })?.message === 'string'
        ? (errors[0] as { message: string }).message
        : 'Buffer GraphQL error';
    throw new BufferPublishError(firstMsg, 502);
  }

  const data = record.data as Record<string, unknown> | undefined;
  const createPost = data?.createPost as Record<string, unknown> | undefined;
  if (!createPost) {
    throw new BufferPublishError('Buffer response missing createPost payload');
  }

  if (createPost.__typename === 'MutationError') {
    const msg =
      typeof createPost.message === 'string'
        ? createPost.message
        : 'Buffer rejected post scheduling';
    throw new BufferPublishError(msg, 400);
  }

  const post = createPost.post as Record<string, unknown> | undefined;
  const id =
    typeof post?.id === 'string'
      ? post.id
      : typeof createPost.id === 'string'
        ? createPost.id
        : '';
  if (!id) {
    throw new BufferPublishError('Buffer response missing created post ID');
  }

  return {
    externalPostId: id,
    raw: createPost,
  };
}

/**
 * Multi-account encrypted BYOK Buffer adapter.
 * Decrypts the creator's `buffer_token_enc` strictly in memory right before the HTTP call.
 */
export function createBufferPublisherAdapter(
  masterKeyHex: string,
  deps: BufferAdapterDeps = {},
): PublisherAdapter {
  const fetchFn = deps.fetchFn ?? fetch;
  const apiUrl = deps.apiUrl ?? DEFAULT_BUFFER_GRAPHQL_URL;

  return {
    async schedulePost(input: SchedulePostInput): Promise<SchedulePostResult> {
      validateSchedulePostInput(input);

      // Decrypt per-creator BYOK token strictly in-memory for this single request.
      const accessToken = decryptSecret(input.encryptedToken, masterKeyHex);

      const response = await fetchFn(apiUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query: CREATE_POST_MUTATION,
          variables: {
            input: {
              channelId: input.channelId,
              text: input.cleanCaption,
              schedulingType: 'automatic',
              mode: 'customScheduled',
              dueAt: new Date(input.scheduledAt).toISOString(),
              assets: {
                videos: [{ url: input.videoUrl }],
              },
              metadata: {
                tiktok: {
                  isAigc: input.isAigc,
                  publishMode: input.publishMode,
                },
              },
            },
          },
        }),
      });

      if (!response.ok) {
        throw new BufferPublishError(
          `Buffer API request failed with status ${response.status}`,
          response.status >= 400 && response.status < 500 ? 400 : 502,
        );
      }

      const json = (await response.json()) as unknown;
      return extractPostId(json);
    },
  };
}

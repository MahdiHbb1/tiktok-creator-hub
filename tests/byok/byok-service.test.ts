import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { generateFreeKeyframe } from '@/lib/adapters/image/free-image-router';
import {
  listCreatorApiKeys,
  maskApiKeyHint,
  resolveCreatorApiKey,
  upsertCreatorApiKey,
} from '@/lib/byok/byok-service';
import { synthesizeWithPremiumTts } from '../../worker/tts-premium';

const MASTER_KEY_HEX = 'a'.repeat(64);
const TINY_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('Fase 2 BYO API keys & premium provider routing', () => {
  it('masks hints safely, encrypts secrets with AES-256-GCM, and never leaks key_enc in list responses', async () => {
    expect(maskApiKeyHint('AIzaSyDemoKey1234ABCD')).toBe('••••ABCD');
    expect(maskApiKeyHint('short')).toBe('••••');

    let storedRow: Record<string, unknown> | null = null;
    const adminMock = {
      from: () => ({
        upsert: (payload: Record<string, unknown>) => {
          storedRow = {
            ...payload,
            updated_at: '2026-12-06T08:10:00Z',
          };
          return {
            select: () => ({
              single: async () => ({ data: storedRow, error: null }),
            }),
          };
        },
        select: () => ({
          eq: () => {
            const chain = {
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: storedRow, error: null }),
                }),
              }),
              then: (resolve: (val: unknown) => void) =>
                resolve({ data: storedRow ? [storedRow] : [], error: null }),
            };
            return chain;
          },
        }),
      }),
    } as unknown as Parameters<typeof upsertCreatorApiKey>[0];

    const saved = await upsertCreatorApiKey(
      adminMock,
      'creator-1',
      {
        provider: 'gemini',
        rawApiKey: 'AIzaSySecretKey9988',
        preferredModel: 'gemini-3.5-flash-lite',
      },
      MASTER_KEY_HEX,
    );

    expect(saved.connected).toBe(true);
    expect(saved.keyHint).toBe('••••9988');
    expect(String((storedRow as { key_enc?: string } | null)?.key_enc)).toMatch(
      /^v1:/,
    );
    expect(JSON.stringify(saved)).not.toContain('AIzaSySecretKey9988');

    const listed = await listCreatorApiKeys(adminMock, 'creator-1');
    expect(listed.length).toBeGreaterThanOrEqual(6);
    expect(JSON.stringify(listed)).not.toContain('AIzaSySecretKey9988');

    const resolved = await resolveCreatorApiKey(
      adminMock,
      'creator-1',
      'gemini',
      MASTER_KEY_HEX,
    );
    expect(resolved).toEqual({
      provider: 'gemini',
      apiKey: 'AIzaSySecretKey9988',
      preferredModel: 'gemini-3.5-flash-lite',
    });
  });

  it('prefers BYO Fal.ai key over free Pollinations when provided and falls back on error', async () => {
    const falFetch = vi.fn(async (url: string | URL | Request) => {
      const target = typeof url === 'string' ? url : url.toString();
      if (target.startsWith('https://fal.run/')) {
        return new Response(
          JSON.stringify({
            images: [{ url: 'https://v3.fal.media/files/sample-9x16.png' }],
          }),
          { status: 200 },
        );
      }
      if (target === 'https://v3.fal.media/files/sample-9x16.png') {
        return new Response(TINY_PNG, { status: 200 });
      }
      throw new Error(`Unexpected URL ${target}`);
    }) as unknown as typeof fetch;

    const byokImg = await generateFreeKeyframe('studio product backdrop', {
      fetchFn: falFetch,
      byokFalKey: 'fal-key-123',
      byokFalModel: 'fal-ai/flux/schnell',
    });

    expect(byokImg.provider).toBe('fal_flux');
    expect(byokImg.mime).toBe('image/png');

    const fallbackFetch = vi.fn(async (url: string | URL | Request) => {
      const target = typeof url === 'string' ? url : url.toString();
      if (target.startsWith('https://fal.run/')) {
        return new Response('unauthorized', { status: 401 });
      }
      if (target.startsWith('https://image.pollinations.ai/')) {
        return new Response(TINY_PNG, { status: 200 });
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    const freeImg = await generateFreeKeyframe('studio product backdrop', {
      fetchFn: fallbackFetch,
      byokFalKey: 'bad-fal-key',
    });
    expect(freeImg.provider).toBe('pollinations');
  });

  it('synthesizes premium TTS audio via ElevenLabs mock and returns null gracefully on error', async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'tch-tts-'));
    try {
      const mp3Bytes = new Uint8Array(400).fill(0x49);
      const okFetch = vi.fn(async () => new Response(mp3Bytes, { status: 200 })) as unknown as typeof fetch;
      const ffprobeMock = vi.fn(async () => ({ stdout: '2.4\n', stderr: '' }));

      const res = await synthesizeWithPremiumTts(
        'Halo ini suara studio',
        { provider: 'elevenlabs', apiKey: 'sk_test_123' },
        tmp,
        { fetchFn: okFetch, execFileFn: ffprobeMock },
      );

      expect(res).not.toBeNull();
      expect(res!.audioPath.endsWith('tts-premium.mp3')).toBe(true);
      expect(res!.wordTimings.length).toBe(4);
      expect(res!.wordTimings[3].end_ms).toBe(2400);

      const failFetch = vi.fn(async () => new Response('quota exceeded', { status: 429 })) as unknown as typeof fetch;
      const failRes = await synthesizeWithPremiumTts(
        'Halo ini suara studio',
        { provider: 'elevenlabs', apiKey: 'sk_test_123' },
        tmp,
        { fetchFn: failFetch, execFileFn: ffprobeMock },
      );
      expect(failRes).toBeNull();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

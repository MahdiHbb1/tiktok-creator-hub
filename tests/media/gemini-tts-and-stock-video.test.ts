import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildStockSearchKeywords,
  isAllowedStockVideoUrl,
  searchFreeVerticalStockVideo,
} from '@/lib/adapters/video/free-stock-video';
import {
  resolveGeminiVoiceName,
  synthesizeWithGeminiTts,
} from '../../worker/tts-gemini';

describe('Fase A free Gemini Flash TTS & vertical stock video B-roll', () => {
  it('maps creator voices to expressive Gemini prebuilt voice names', () => {
    expect(resolveGeminiVoiceName('id-ID-GadisNeural')).toBe('Kore');
    expect(resolveGeminiVoiceName('id-ID-ArdiNeural')).toBe('Puck');
    expect(resolveGeminiVoiceName('Aoede')).toBe('Aoede');
    expect(resolveGeminiVoiceName(undefined, 'Fenrir')).toBe('Fenrir');
  });

  it('synthesizes Indonesian voiceover via Gemini Flash TTS PCM->MP3 and falls back cleanly on 429', async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'tch-gem-tts-'));
    try {
      const pcmBytes = Buffer.alloc(600, 1);
      const okFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          contents?: Array<{ parts?: Array<{ text?: string }> }>;
        };
        expect(body.contents?.[0]?.parts?.[0]?.text).toMatch(/Bahasa Indonesia/i);
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'audio/L16;codec=pcm;rate=24000',
                        data: pcmBytes.toString('base64'),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch;

      const execMock = vi.fn(async (cmd: string, args: string[]) => {
        if (cmd === 'ffmpeg') {
          const outPath = args[args.length - 1];
          writeFileSync(outPath, Buffer.alloc(512, 0x49));
          return { stdout: '', stderr: '' };
        }
        return { stdout: '3.2\n', stderr: '' };
      });

      const res = await synthesizeWithGeminiTts(
        'Review jujur serum harian ini bikin kulit cerah',
        { apiKey: 'AIzaTestKey', voiceId: 'id-ID-GadisNeural' },
        tmp,
        { fetchFn: okFetch, execFileFn: execMock },
      );

      expect(res).not.toBeNull();
      expect(res!.audioPath.endsWith('tts-gemini.mp3')).toBe(true);
      expect(res!.wordTimings.length).toBe(8);
      expect(res!.wordTimings[7].end_ms).toBe(3200);
      expect(execMock).toHaveBeenCalledWith(
        'ffmpeg',
        expect.arrayContaining(['-f', 's16le', '-ar', '24000']),
        expect.anything(),
      );

      const calledUrls: string[] = [];
      const fallbackLiteFetch = vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        calledUrls.push(target);
        if (target.includes('gemini-3.8-flash-tts')) {
          return new Response('quota exceeded', { status: 429 });
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'audio/L16;codec=pcm;rate=24000',
                        data: pcmBytes.toString('base64'),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch;

      const liteRes = await synthesizeWithGeminiTts(
        'Tes fallback lite',
        { apiKey: 'AIzaTestKey' },
        tmp,
        { fetchFn: fallbackLiteFetch, execFileFn: execMock },
      );
      expect(liteRes).not.toBeNull();
      expect(calledUrls[0]).toContain('gemini-3.8-flash-tts');
      expect(calledUrls[1]).toContain('gemini-3.8-flash-lite-tts');

      const rateLimitedFetch = vi.fn(async () =>
        new Response('quota exceeded', { status: 429 }),
      ) as unknown as typeof fetch;
      const fallbackRes = await synthesizeWithGeminiTts(
        'Tes fallback',
        { apiKey: 'AIzaTestKey' },
        tmp,
        { fetchFn: rateLimitedFetch, execFileFn: execMock },
      );
      expect(fallbackRes).toBeNull();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('selects portrait HD MP4 from Pexels, falls back to Pixabay, and blocks untrusted URLs', async () => {
    expect(
      buildStockSearchKeywords(
        'Cinematic vertical portrait shot of coffee pouring in cafe',
      ),
    ).toBe('coffee pouring cafe');

    expect(
      isAllowedStockVideoUrl('https://videos.pexels.com/video-files/123/hd.mp4'),
    ).toBe(true);
    expect(isAllowedStockVideoUrl('http://videos.pexels.com/insecure.mp4')).toBe(
      false,
    );
    expect(isAllowedStockVideoUrl('https://evil.example.com/payload.mp4')).toBe(
      false,
    );

    const pexelsFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          videos: [
            {
              duration: 7,
              video_files: [
                {
                  file_type: 'video/mp4',
                  width: 1920,
                  height: 1080,
                  link: 'https://videos.pexels.com/landscape.mp4',
                },
                {
                  file_type: 'video/mp4',
                  width: 1080,
                  height: 1920,
                  link: 'https://videos.pexels.com/portrait-1080.mp4',
                },
              ],
            },
          ],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const pexelsClip = await searchFreeVerticalStockVideo('coffee pouring', {
      pexelsApiKey: 'px-key',
      fetchFn: pexelsFetch,
    });
    expect(pexelsClip?.provider).toBe('pexels');
    expect(pexelsClip?.downloadUrl).toBe(
      'https://videos.pexels.com/portrait-1080.mp4',
    );

    const pixabayFallbackFetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('api.pexels.com')) {
        return new Response('rate limit', { status: 429 });
      }
      return new Response(
        JSON.stringify({
          hits: [
            {
              duration: 9,
              videos: {
                medium: {
                  url: 'https://cdn.pixabay.com/video/sample-vertical.mp4',
                  width: 720,
                  height: 1280,
                },
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const pixabayClip = await searchFreeVerticalStockVideo('coffee pouring', {
      pexelsApiKey: 'px-key',
      pixabayApiKey: 'pb-key',
      fetchFn: pixabayFallbackFetch,
    });
    expect(pixabayClip?.provider).toBe('pixabay');
    expect(pixabayClip?.downloadUrl).toBe(
      'https://cdn.pixabay.com/video/sample-vertical.mp4',
    );
  });
});

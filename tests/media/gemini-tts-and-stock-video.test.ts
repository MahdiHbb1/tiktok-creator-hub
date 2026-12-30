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
  GEMINI_TTS_MASTER_STYLE_PROMPT,
  resolveGeminiVoiceName,
  sanitizeTextForSpokenTts,
  synthesizeWithGeminiTts,
} from '../../worker/tts-gemini';

describe('Fase A free Gemini Flash TTS & vertical stock video B-roll', () => {
  it('maps creator voices to expressive Gemini prebuilt voice names and strips spoken meta tags', () => {
    expect(resolveGeminiVoiceName('id-ID-GadisNeural')).toBe('Kore');
    expect(resolveGeminiVoiceName('id-ID-ArdiNeural')).toBe('Puck');
    expect(resolveGeminiVoiceName('Aoede')).toBe('Aoede');
    expect(resolveGeminiVoiceName(undefined, 'Fenrir')).toBe('Fenrir');

    expect(
      sanitizeTextForSpokenTts(
        'Rahasianya ada di hook [jeda singkat] bukan kameranya! [nada turun, lebih pelan]',
      ),
    ).toBe('Rahasianya ada di hook... bukan kameranya!');
  });

  it('sends ONLY verbatim transcript in contents, style in systemInstruction, retries 400 without systemInstruction, and falls back to lite/null', async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'tch-gem-tts-'));
    try {
      const pcmBytes = Buffer.alloc(600, 1);
      const okFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          contents?: Array<{ parts?: Array<{ text?: string }> }>;
          systemInstruction?: { parts?: Array<{ text?: string }> };
        };
        expect(body.contents?.[0]?.parts?.[0]?.text).toBe(
          'Review jujur serum harian ini bikin kulit cerah',
        );
        expect(body.contents?.[0]?.parts?.[0]?.text).not.toMatch(/Bacakan naskah/i);
        expect(body.systemInstruction?.parts?.[0]?.text).toBe(
          GEMINI_TTS_MASTER_STYLE_PROMPT,
        );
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

      const retry400Bodies: Array<Record<string, unknown>> = [];
      const rejectSysInstrFetch = vi.fn(
        async (_url: string | URL | Request, init?: RequestInit) => {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          retry400Bodies.push(parsed);
          if (parsed.systemInstruction) {
            return new Response('systemInstruction unsupported', { status: 400 });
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
        },
      ) as unknown as typeof fetch;

      const retryRes = await synthesizeWithGeminiTts(
        'Tes retry tanpa instruksi',
        { apiKey: 'AIzaTestKey' },
        tmp,
        { fetchFn: rejectSysInstrFetch, execFileFn: execMock },
      );
      expect(retryRes).not.toBeNull();
      expect(retry400Bodies.length).toBe(2);
      expect(retry400Bodies[0].systemInstruction).toBeDefined();
      expect(retry400Bodies[1].systemInstruction).toBeUndefined();
      expect(
        (retry400Bodies[1].contents as Array<{ parts: Array<{ text: string }> }>)[0]
          .parts[0].text,
      ).toBe('Tes retry tanpa instruksi');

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

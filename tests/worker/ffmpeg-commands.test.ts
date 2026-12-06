import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import {
  buildConcatAudioTracksArgs,
  buildFrameSequenceToMp4Args,
  buildProductPromoArgs,
  buildVlogAutoTrimArgs,
  buildSubtitleOnlyArgs,
  computeKeepSegmentsFromSilence,
} from '../../worker/ffmpeg-commands';
import {
  parseEdgeTtsSubtitles,
  synthesizeWithEdgeTts,
} from '../../worker/tts-edge';
import { executeRenderJob } from '../../worker/render';
import { RenderCallbackBodySchema } from '@/lib/media/render-dispatch';
import { verifyHmac } from '@/lib/security/crypto';

describe('ffmpeg-commands', () => {
  it('produces 1080x1920 H.264 CRF 23 args without -loop 1 for zoompan and with -loop 1 for blurBackdrop/static_card', () => {
    const zoomArgs = buildProductPromoArgs({
      imagePaths: ['/tmp/img1.jpg'],
      durationsSec: [4],
      audioMode: 'silent_or_native',
      outputPath: '/tmp/out.mp4',
    });
    expect(zoomArgs).toContain('libx264');
    expect(zoomArgs).toContain('23');
    expect(zoomArgs.join(' ')).toContain('1080');
    expect(zoomArgs.join(' ')).toContain('1920');
    expect(zoomArgs.join(' ')).toContain('anullsrc');
    // zoompan uses d=frames on a single image input; -loop 1 would multiply duration ~100x
    expect(zoomArgs).not.toContain('-loop');

    const staticArgs = buildProductPromoArgs({
      imagePaths: ['/tmp/card.png', '/tmp/photo.jpg'],
      durationsSec: [3, 4],
      motionPresets: ['static_card', 'zoom_in'],
      audioMode: 'silent_or_native',
      outputPath: '/tmp/out.mp4',
    });
    const loopCount = staticArgs.filter((a) => a === '-loop').length;
    expect(loopCount).toBe(1);
    expect(staticArgs.slice(0, 8)).toContain('-loop');
  });

  it('produces loudnorm + 9:16 crop + ass subtitle args for vlog_affiliate and fast subtitle_only re-render', () => {
    const vlog = buildVlogAutoTrimArgs({
      inputPath: '/tmp/vlog.mp4',
      assPath: '/tmp/sub.ass',
      keepSegments: [{ start: 0.2, end: 12.4 }],
      outputPath: '/tmp/out.mp4',
    });
    expect(vlog.join(' ')).toContain('loudnorm');
    expect(vlog.join(' ')).toContain('ass=');
    expect(vlog.join(' ')).toContain('1080');
    expect(vlog.join(' ')).toContain('1920');

    const fast = buildSubtitleOnlyArgs({
      baseVideoPath: '/tmp/base.mp4',
      assPath: '/tmp/sub.ass',
      outputPath: '/tmp/out.mp4',
    });
    expect(fast).toContain('-c:a');
    expect(fast).toContain('copy');
    expect(fast.join(' ')).toContain('ass=');
  });

  it('adds blurred vertical canvas filter when blurBackdropFlags is true and rejects newline injection in file paths', () => {
    const args = buildProductPromoArgs({
      imagePaths: ['/tmp/cf-square.png'],
      durationsSec: [3],
      blurBackdropFlags: [true],
      audioMode: 'edge_tts',
      audioPath: '/tmp/vo.mp3',
      outputPath: '/tmp/out.mp4',
    });
    expect(args).toContain('-loop');
    expect(args).toContain('-t');
    expect(args.join(' ')).toContain('boxblur');
    expect(args.join(' ')).toContain('eq=brightness=');
    expect(args.join(' ')).toContain('scale=1000:1240:force_original_aspect_ratio=decrease');
    expect(args.join(' ')).toContain('overlay=(W-w)/2:(H-h-180)/2');
    expect(args.join(' ')).not.toContain('anullsrc');

    expect(() =>
      buildSubtitleOnlyArgs({
        baseVideoPath: '/tmp/base.mp4\nrm -rf /',
        assPath: '/tmp/sub.ass',
        outputPath: '/tmp/out.mp4',
      }),
    ).toThrow(/Invalid/i);
  });

  it('builds shell-safe per-scene audio concatenation args with slot padding, silence slots, aformat, and loudnorm', () => {
    const args = buildConcatAudioTracksArgs(
      [
        { path: '/tmp/tts-0.mp3', slotDurationSec: 2.5 },
        { path: null, slotDurationSec: 2.0 },
        { path: '/tmp/tts-2.mp3', slotDurationSec: 3.35 },
      ],
      '/tmp/voiceover-synced.m4a',
    );
    expect(args).toContain('/tmp/tts-0.mp3');
    expect(args).toContain('/tmp/tts-2.mp3');
    expect(args[args.length - 1]).toBe('/tmp/voiceover-synced.m4a');

    const fc = args[args.indexOf('-filter_complex') + 1];
    expect(fc).toContain('[0:a]apad,atrim=start=0:end=2.5');
    expect(fc).toContain('anullsrc=channel_layout=stereo:sample_rate=44100,atrim=start=0:end=2');
    expect(fc).toContain('[1:a]apad,atrim=start=0:end=3.35');
    expect(fc).toContain('concat=n=3:v=0:a=1');
    expect(fc).toContain('loudnorm=I=-14:TP=-1.5:LRA=11');

    expect(() =>
      buildConcatAudioTracksArgs(
        [{ path: '/tmp/bad\nfile.mp3', slotDurationSec: 2 }],
        '/tmp/out.m4a',
      ),
    ).toThrow(/Invalid/i);
  });

  it('computes keep segments by removing long silence pauses from FFmpeg silencedetect output', () => {
    const stderr = [
      '[silencedetect @ 0x1] silence_start: 0.0',
      '[silencedetect @ 0x1] silence_end: 1.5 | silence_duration: 1.5',
      '[silencedetect @ 0x1] silence_start: 4.0',
      '[silencedetect @ 0x1] silence_end: 6.0 | silence_duration: 2.0',
    ].join('\n');

    const segments = computeKeepSegmentsFromSilence(stderr, 10.0);
    expect(segments.length).toBe(2);
    expect(segments[0].start).toBeGreaterThanOrEqual(1.3);
    expect(segments[0].end).toBeLessThanOrEqual(4.2);
    expect(segments[1].start).toBeGreaterThanOrEqual(5.8);
    expect(segments[1].end).toBe(10.0);
  });

  it('chains FFmpeg xfade transitions across multiple scenes with clamped duration, synced acrossfade audio, and builds frame-sequence MP4 args', () => {
    const xfadeArgs = buildProductPromoArgs({
      imagePaths: ['/tmp/s1.jpg', '/tmp/s2.jpg', '/tmp/s3.jpg'],
      durationsSec: [4, 3, 5],
      transitionPreset: 'slideleft',
      transitionDurationSec: 0.5,
      audioMode: 'silent_or_native',
      outputPath: '/tmp/out.mp4',
    });
    const fc = xfadeArgs[xfadeArgs.indexOf('-filter_complex') + 1];
    expect(fc).toContain('xfade=transition=slideleft:duration=0.5:offset=3.5');
    expect(fc).toContain('xfade=transition=slideleft:duration=0.5:offset=6');
    expect(fc).not.toContain('concat=n=3:v=1');

    // Short scene durations clamp xfade transition cleanly so offset never goes negative
    const shortArgs = buildProductPromoArgs({
      imagePaths: ['/tmp/a.jpg', '/tmp/b.jpg'],
      durationsSec: [0.8, 0.8],
      transitionPreset: 'fade',
      transitionDurationSec: 1.5,
      audioMode: 'silent_or_native',
      outputPath: '/tmp/short.mp4',
    });
    const shortFc = shortArgs[shortArgs.indexOf('-filter_complex') + 1];
    expect(shortFc).toMatch(/xfade=transition=fade:duration=0\.32:offset=0\.48/);

    // Native clip audio uses acrossfade matching xfade duration
    const nativeXfadeArgs = buildProductPromoArgs({
      imagePaths: [],
      durationsSec: [],
      sceneInputs: [
        { path: '/tmp/clip1.mp4', kind: 'video', durationSec: 4, hasAudio: true },
        { path: '/tmp/photo2.jpg', kind: 'image', durationSec: 3 },
      ],
      transitionPreset: 'wipeleft',
      transitionDurationSec: 0.4,
      audioMode: 'silent_or_native',
      outputPath: '/tmp/native-xfade.mp4',
    });
    const nativeFc = nativeXfadeArgs[nativeXfadeArgs.indexOf('-filter_complex') + 1];
    expect(nativeFc).toContain('xfade=transition=wipeleft:duration=0.4:offset=3.6');
    expect(nativeFc).toContain('acrossfade=d=0.4');
    expect(nativeFc).toContain('loudnorm');

    // Frame sequence encoder builds shell-safe 1080x1920 H.264 args
    const seqArgs = buildFrameSequenceToMp4Args({
      framesPattern: '/tmp/frames/frame-%04d.png',
      fps: 24,
      outputPath: '/tmp/card-anim.mp4',
    });
    expect(seqArgs).toContain('-framerate');
    expect(seqArgs).toContain('24');
    expect(seqArgs).toContain('/tmp/frames/frame-%04d.png');
    expect(seqArgs).toContain('libx264');
    expect(seqArgs).toContain('ultrafast');
    expect(seqArgs).toContain('yuv420p');
    expect(seqArgs[seqArgs.length - 1]).toBe('/tmp/card-anim.mp4');

    expect(nativeXfadeArgs).toContain('veryfast');
    const vlogArgs = buildVlogAutoTrimArgs({
      inputPath: '/tmp/vlog.mp4',
      keepSegments: [{ start: 0, end: 3 }],
      outputPath: '/tmp/vlog-out.mp4',
    });
    expect(vlogArgs).toContain('veryfast');

    const workflowYml = readFileSync('.github/workflows/render-video.yml', 'utf8');
    expect(workflowYml).toContain('/tmp/render-venv');
    expect(workflowYml).toContain('/tmp/pw-runner');
    expect(workflowYml).toContain('NODE_PATH: /tmp/pw-runner/node_modules');
  });

  it('mixes subtle copyright-free ambient BGM pad for edge_tts/creator_voice_note by default and respects enableAmbientBgm: false', () => {
    const bgmArgs = buildProductPromoArgs({
      imagePaths: ['/tmp/s1.jpg'],
      durationsSec: [4],
      audioMode: 'edge_tts',
      audioPath: '/tmp/vo.m4a',
      outputPath: '/tmp/out-bgm.mp4',
    });
    const bgmFc = bgmArgs[bgmArgs.indexOf('-filter_complex') + 1];
    expect(bgmFc).toContain('sine=frequency=220');
    expect(bgmFc).toContain('lowpass=f=420');
    expect(bgmFc).toContain('amix=inputs=2:duration=first:dropout_transition=0:normalize=0');
    expect(bgmFc).toContain('apad[aout]');

    const noBgmArgs = buildProductPromoArgs({
      imagePaths: ['/tmp/s1.jpg'],
      durationsSec: [4],
      audioMode: 'edge_tts',
      audioPath: '/tmp/vo.m4a',
      enableAmbientBgm: false,
      outputPath: '/tmp/out-nobgm.mp4',
    });
    const noBgmFc = noBgmArgs[noBgmArgs.indexOf('-filter_complex') + 1];
    expect(noBgmFc).not.toContain('sine=');
    expect(noBgmFc).not.toContain('amix=');
  });
});

describe('tts-edge', () => {
  it('parses VTT/SRT subtitles into WordTiming[] and runs edge-tts with shell: false, falling back gracefully on error', async () => {
    const parsed = parseEdgeTtsSubtitles(
      'WEBVTT\n\n00:00:00.000 --> 00:00:00.600\nHalo dunia\n',
    );
    expect(parsed).toEqual([
      { word: 'Halo', start_ms: 0, end_ms: 300 },
      { word: 'dunia', start_ms: 300, end_ms: 600 },
    ]);

    const workDir = mkdtempSync(path.join(tmpdir(), 'tts-test-'));
    try {
      const execOk = vi.fn().mockImplementation(async (_cmd: string, args: string[], opts: { shell?: boolean }) => {
        expect(opts.shell).toBe(false);
        const mediaIdx = args.indexOf('--write-media');
        const subsIdx = args.indexOf('--write-subtitles');
        writeFileSync(args[mediaIdx + 1], Buffer.from('ID3fake'));
        writeFileSync(args[subsIdx + 1], 'WEBVTT\n\n00:00:00.000 --> 00:00:00.400\nKopi\n');
        return { stdout: '', stderr: '' };
      });

      const okRes = await synthesizeWithEdgeTts('Kopi', 'id-ID-GadisNeural', workDir, { execFileFn: execOk });
      expect('audioPath' in okRes).toBe(true);
      expect(execOk).toHaveBeenCalledTimes(1);
      expect(execOk.mock.calls[0][1]).toContain('--rate=+8%');
      if ('audioPath' in okRes) {
        expect(okRes.wordTimings).toHaveLength(1);
        expect(okRes.wordTimings[0].word).toBe('Kopi');
      }

      await synthesizeWithEdgeTts('Kopi', 'id-ID-GadisNeural', workDir, {
        execFileFn: execOk,
        rate: '+15%',
      });
      expect(execOk.mock.calls[1][1]).toContain('--rate=+15%');

      const failRes = await synthesizeWithEdgeTts('Kopi', 'id-ID-GadisNeural', workDir, {
        execFileFn: async () => {
          throw new Error('edge-tts endpoint 403');
        },
      });
      expect(failRes).toEqual({ fallbackCaptionOnly: true });
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});

describe('worker/render sandbox & least-privilege execution', () => {
  it('aborts all Playwright network requests before setContent, uses shell:false for FFmpeg, uploads MP4, and sends HMAC callback', async () => {
    const secret = 'r'.repeat(32);
    const routeCallbacks: Array<(route: { abort: () => Promise<void> }) => unknown> = [];
    const aborted = vi.fn().mockResolvedValue(undefined);
    const setContentMock = vi.fn().mockImplementation(async () => {
      // Simulate triggering route interceptor
      for (const cb of routeCallbacks) {
        await cb({ abort: aborted });
      }
    });

    const manifestPayload = {
      jobId: 'job-1',
      renderRunId: 'run-1',
      creatorId: 'c1',
      mode: 'faceless_ai' as const,
      audioMode: 'edge_tts' as const,
      renderKind: 'full' as const,
      voiceId: 'id-ID-GadisNeural',
      title: 'Fakta Kopi',
      hookText: 'Hook Kopi',
      voiceoverScript: 'Kopi enak.',
      isAigc: true,
      uploadPath: 'c1/job-1/deadbeef000011112222333344445555.mp4',
      uploadUrl: 'https://storage.test/upload/final.mp4',
      baseUploadPath: 'c1/job-1/base-run-1.mp4',
      baseUploadUrl: 'https://storage.test/upload/base.mp4',
      scenes: [
        {
          id: 'sc-1',
          scene_index: 0,
          duration_sec: 3,
          narration_text: 'Kopi enak.',
          on_screen_text: 'Fakta Kopi',
          visual_type: 'html_motion_card' as const,
          motion_preset: 'static_card' as const,
          downloadUrl: null,
        },
      ],
      inputs: [],
      subtitles: [],
      expiresInSec: 900,
    };

    const fetchCalls: Array<{ url: string; method: string; headers: Record<string, string>; bodyText?: string }> = [];
    const fakeFetch = vi.fn().mockImplementation(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (url.includes('/api/internal/render-manifest')) {
        fetchCalls.push({ url, method, headers });
        return new Response(JSON.stringify(manifestPayload), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.startsWith('https://storage.test/upload/')) {
        fetchCalls.push({ url, method, headers });
        return new Response(null, { status: 200 });
      }
      if (url.includes('/api/internal/render-callback')) {
        fetchCalls.push({ url, method, headers, bodyText: String(init?.body ?? '') });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const execCalls: Array<{ cmd: string; args: string[]; shell?: boolean }> = [];
    const fakeExecFile = vi.fn().mockImplementation(async (cmd: string, args: string[], opts: { shell?: boolean }) => {
      execCalls.push({ cmd, args, shell: opts?.shell });
      if (cmd === 'ffmpeg') {
        const outPath = args[args.length - 1];
        if (outPath && outPath !== '-') {
          writeFileSync(outPath, Buffer.from('FAKE_MP4'));
        }
      }
      return { stdout: '3.0\n', stderr: '' };
    });

    await executeRenderJob(
      {
        jobId: 'job-1',
        renderRunId: 'run-1',
        manifestUrl: 'https://app.example.test/api/internal/render-manifest?job_id=job-1&render_run_id=run-1',
        callbackUrl: 'https://app.example.test/api/internal/render-callback',
        renderCallbackSecret: secret,
      },
      {
        fetchFn: fakeFetch as unknown as typeof fetch,
        execFileFn: fakeExecFile,
        synthesizeTtsFn: async () => ({ fallbackCaptionOnly: true }),
        launchBrowserFn: async () => ({
          newPage: async () => ({
            route: async (pattern: string, handler: (route: { abort: () => Promise<void> }) => unknown) => {
              expect(pattern).toBe('**/*');
              routeCallbacks.push(handler);
            },
            setContent: setContentMock,
            screenshot: async ({ path: outPath }: { path: string }) => {
              const buf = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
              writeFileSync(outPath, buf);
              return buf;
            },
          }),
          close: async () => undefined,
        }),
      },
    );

    expect(aborted).toHaveBeenCalled();
    expect(setContentMock).toHaveBeenCalled();
    expect(execCalls.some((c) => c.cmd === 'ffmpeg')).toBe(true);
    for (const c of execCalls) {
      expect(c.shell).toBe(false);
    }
    const cbCall = fetchCalls.find((c) => c.url.includes('/api/internal/render-callback'));
    expect(cbCall).toBeDefined();
    expect(verifyHmac(cbCall!.bodyText!, cbCall!.headers['X-Render-Signature'], secret)).toBe(true);
    expect(JSON.parse(cbCall!.bodyText!)).toMatchObject({
      job_id: 'job-1',
      render_run_id: 'run-1',
      status: 'succeeded',
      video_path: 'c1/job-1/deadbeef000011112222333344445555.mp4',
    });
  });

  it('handles subtitle_only re-render and posts HMAC-signed failure callback when render errors', async () => {
    const secret = 'r'.repeat(32);
    const subManifest = {
      jobId: 'job-2',
      renderRunId: 'run-2',
      creatorId: 'c1',
      mode: 'vlog_affiliate' as const,
      audioMode: 'silent_or_native' as const,
      renderKind: 'subtitle_only' as const,
      voiceId: 'id-ID-GadisNeural',
      title: 'Vlog',
      hookText: 'Hook',
      voiceoverScript: '',
      isAigc: false,
      uploadPath: 'c1/job-2/newhex.mp4',
      uploadUrl: 'https://storage.test/upload/new.mp4',
      baseUploadPath: null,
      baseUploadUrl: null,
      baseVideoDownloadUrl: 'https://storage.test/download/base.mp4',
      scenes: [],
      inputs: [],
      subtitles: [{ segment_index: 0, start_ms: 0, end_ms: 1000, text: 'Revisi teks' }],
      expiresInSec: 900,
    };

    const callbackBodies: Array<{ body: string; sig: string }> = [];
    const fakeFetch = vi.fn().mockImplementation(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/internal/render-manifest')) {
        return new Response(JSON.stringify(subManifest), { status: 200 });
      }
      if (url.includes('/download/base.mp4')) {
        return new Response(new Uint8Array([0x00, 0x00, 0x00, 0x18]), { status: 200 });
      }
      if (url.includes('/upload/new.mp4')) {
        return new Response(null, { status: 200 });
      }
      if (url.includes('/api/internal/render-callback')) {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        callbackBodies.push({ body: String(init?.body ?? ''), sig: headers['X-Render-Signature'] });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const ffmpegCalls: string[][] = [];
    const fakeExec = vi.fn().mockImplementation(async (cmd: string, args: string[], opts: { shell: boolean }) => {
      expect(opts.shell).toBe(false);
      if (cmd === 'ffmpeg') {
        ffmpegCalls.push(args);
        const outPath = args[args.length - 1];
        writeFileSync(outPath, Buffer.from('SUB_MP4'));
      }
      return { stdout: '{"format":{"duration":"8.5"},"streams":[{"codec_type":"audio"}]}', stderr: '' };
    });

    const res = await executeRenderJob(
      {
        jobId: 'job-2',
        renderRunId: 'run-2',
        manifestUrl: 'https://app.example.test/api/internal/render-manifest?job_id=job-2&render_run_id=run-2',
        callbackUrl: 'https://app.example.test/api/internal/render-callback',
        renderCallbackSecret: secret,
      },
      { fetchFn: fakeFetch as unknown as typeof fetch, execFileFn: fakeExec },
    );

    expect(res.status).toBe('succeeded');
    expect(ffmpegCalls).toHaveLength(1);
    expect(ffmpegCalls[0]).toContain('-c:a');
    expect(ffmpegCalls[0]).toContain('copy');
    expect(verifyHmac(callbackBodies[0].body, callbackBodies[0].sig, secret)).toBe(true);

    // Failure path sends signed status=failed callback
    callbackBodies.length = 0;
    await expect(
      executeRenderJob(
        {
          jobId: 'job-2',
          renderRunId: 'run-2',
          manifestUrl: 'https://app.example.test/api/internal/render-manifest?job_id=job-2&render_run_id=run-2',
          callbackUrl: 'https://app.example.test/api/internal/render-callback',
          renderCallbackSecret: secret,
        },
        {
          fetchFn: fakeFetch as unknown as typeof fetch,
          execFileFn: async () => {
            throw new Error('ffmpeg crashed');
          },
        },
      ),
    ).rejects.toThrow(/ffmpeg crashed/);

    expect(callbackBodies).toHaveLength(1);
    expect(verifyHmac(callbackBodies[0].body, callbackBodies[0].sig, secret)).toBe(true);
    expect(JSON.parse(callbackBodies[0].body)).toMatchObject({
      job_id: 'job-2',
      render_run_id: 'run-2',
      status: 'failed',
    });
  });

  it('preserves native audio for user_clip with inline per-scene anullsrc and aformat normalization across multiple photos', async () => {
    const clipArgs = buildProductPromoArgs({
      imagePaths: [],
      durationsSec: [],
      sceneInputs: [
        { path: '/tmp/clip.mp4', kind: 'video', durationSec: 5, hasAudio: true },
        { path: '/tmp/photo1.jpg', kind: 'image', durationSec: 3 },
        { path: '/tmp/photo2.jpg', kind: 'image', durationSec: 2 },
      ],
      audioMode: 'silent_or_native',
      outputPath: '/tmp/out.mp4',
    });
    const filterComplex = clipArgs[clipArgs.indexOf('-filter_complex') + 1];
    expect(clipArgs).not.toContain('lavfi');
    expect(filterComplex).toContain('[0:a]atrim');
    expect(filterComplex).not.toContain('[3:a]');
    expect(filterComplex.match(/anullsrc=channel_layout=stereo:sample_rate=44100/g)).toHaveLength(2);
    expect(
      filterComplex.match(/aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo/g),
    ).toHaveLength(3);
    expect(filterComplex).toContain('loudnorm');

    const secret = 'r'.repeat(32);
    const vlogManifest = {
      jobId: 'job-vlog',
      renderRunId: 'run-vlog',
      creatorId: 'c1',
      mode: 'vlog_affiliate' as const,
      audioMode: 'silent_or_native' as const,
      renderKind: 'full' as const,
      voiceId: 'id-ID-GadisNeural',
      title: 'Vlog Tumbler',
      hookText: 'Tumbler awet',
      voiceoverScript: '',
      isAigc: false,
      uploadPath: 'c1/job-vlog/finalhex.mp4',
      uploadUrl: 'https://storage.test/upload/vlog-final.mp4',
      baseUploadPath: 'c1/job-vlog/base-run-vlog.mp4',
      baseUploadUrl: 'https://storage.test/upload/vlog-base.mp4',
      baseVideoDownloadUrl: null,
      scenes: [],
      inputs: [
        {
          id: 'in-1',
          input_type: 'vlog_take' as const,
          mime_type: 'video/mp4',
          downloadUrl: 'https://storage.test/download/vlog.mp4',
        },
      ],
      subtitles: [],
      expiresInSec: 900,
    };

    const commandsRun: Array<{ cmd: string; args: string[]; shell: boolean }> = [];
    const fakeFetch = vi.fn().mockImplementation(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/api/internal/render-manifest')) {
        return new Response(JSON.stringify(vlogManifest), { status: 200 });
      }
      if (url.includes('/download/vlog.mp4')) {
        return new Response(new Uint8Array([0x00, 0x00, 0x00, 0x18]), { status: 200 });
      }
      if (url.includes('/upload/')) {
        return new Response(null, { status: 200 });
      }
      if (url.includes('/api/internal/render-callback')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const fakeExec = vi.fn().mockImplementation(async (cmd: string, args: string[], opts: { shell: boolean }) => {
      commandsRun.push({ cmd, args, shell: opts.shell });
      if (cmd === 'ffprobe') {
        return { stdout: '{"format":{"duration":"10.0"},"streams":[{"codec_type":"audio"}]}', stderr: '' };
      }
      if (cmd === 'ffmpeg' && args.includes('silencedetect=noise=-32dB:d=0.6')) {
        return {
          stdout: '',
          stderr: '[silencedetect] silence_start: 0.0\n[silencedetect] silence_end: 1.5\n',
        };
      }
      if (cmd === 'python3') {
        const outJsonPath = args[args.length - 1];
        writeFileSync(
          outJsonPath,
          JSON.stringify([
            {
              segment_index: 0,
              start_ms: 100,
              end_ms: 1200,
              text: 'Halo vlog',
              words_json: [{ word: 'Halo', start_ms: 100, end_ms: 600 }],
            },
          ]),
        );
        return { stdout: '', stderr: '' };
      }
      if (cmd === 'ffmpeg') {
        const outPath = args[args.length - 1];
        if (outPath && outPath !== '-') {
          writeFileSync(outPath, Buffer.from('MP4'));
        }
      }
      return { stdout: '', stderr: '' };
    });

    const res = await executeRenderJob(
      {
        jobId: 'job-vlog',
        renderRunId: 'run-vlog',
        manifestUrl: 'https://app.example.test/api/internal/render-manifest?job_id=job-vlog&render_run_id=run-vlog',
        callbackUrl: 'https://app.example.test/api/internal/render-callback',
        renderCallbackSecret: secret,
      },
      { fetchFn: fakeFetch as unknown as typeof fetch, execFileFn: fakeExec },
    );

    expect(res.subtitlesCount).toBe(1);
    expect(commandsRun.some((c) => c.cmd === 'python3')).toBe(true);
    for (const c of commandsRun) {
      expect(c.shell).toBe(false);
    }
  });

  it('derives real file extensions for downloaded images/audio (no .img/.audio) and clamps Whisper subtitles to RenderCallbackBodySchema', async () => {
    const secret = 'r'.repeat(32);
    const callbackBodies: Array<Record<string, unknown>> = [];
    const ffmpegFileArgs: string[][] = [];
    const whisperMediaPaths: string[] = [];

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const oggBytes = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]);

    const manifest = {
      jobId: '55555555-5555-4555-8555-555555555571',
      renderRunId: '77777777-7777-4777-8777-777777777771',
      creatorId: '11111111-1111-4111-8111-111111111111',
      mode: 'product_promo' as const,
      audioMode: 'creator_voice_note' as const,
      renderKind: 'full' as const,
      voiceId: 'id-ID-GadisNeural',
      title: 'Tes Ekstensi',
      hookText: 'Cek!',
      voiceoverScript: 'Halo semua',
      isAigc: false,
      uploadPath: 'c1/j1/final.mp4',
      uploadUrl: 'https://storage.test/upload/final.mp4',
      baseUploadPath: 'c1/j1/base.mp4',
      baseUploadUrl: 'https://storage.test/upload/base.mp4',
      baseVideoDownloadUrl: null,
      scenes: [
        {
          id: 'sc-img',
          scene_index: 0,
          duration_sec: 4,
          narration_text: 'Halo',
          on_screen_text: 'Halo',
          visual_type: 'locked_product_photo' as const,
          motion_preset: 'zoom_in' as const,
          downloadUrl: 'https://storage.test/download/photo',
        },
      ],
      inputs: [
        {
          id: 'in-audio',
          input_type: 'voice_note_audio' as const,
          mime_type: 'audio/ogg',
          downloadUrl: 'https://storage.test/download/voice',
        },
      ],
      subtitles: [],
      expiresInSec: 900,
    };

    const fakeFetch = vi.fn().mockImplementation(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/internal/render-manifest')) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (url.includes('/download/photo')) {
        return new Response(pngBytes, {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      if (url.includes('/download/voice')) {
        return new Response(oggBytes, {
          status: 200,
          headers: { 'content-type': 'audio/ogg' },
        });
      }
      if (url.includes('/upload/')) {
        return new Response(null, { status: 200 });
      }
      if (url.includes('/api/internal/render-callback')) {
        callbackBodies.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const fakeExec = vi.fn().mockImplementation(async (cmd: string, args: string[], opts: { shell: boolean }) => {
      expect(opts.shell).toBe(false);
      if (cmd === 'ffprobe') {
        return {
          stdout: '{"format":{"duration":"4.0"},"streams":[{"codec_type":"video","width":1080,"height":1920}]}',
          stderr: '',
        };
      }
      if (cmd === 'python3') {
        whisperMediaPaths.push(args[2]);
        const outJsonPath = args[3];
        writeFileSync(
          outJsonPath,
          JSON.stringify([
            // Invalid empty text segment that must be dropped
            { segment_index: 0, start_ms: -50, end_ms: 100, text: '   ', words_json: [] },
            // Out-of-bounds timings and overly long text & word that must be clamped
            {
              segment_index: 5,
              start_ms: -20.4,
              end_ms: -5,
              text: 'A'.repeat(1200),
              words_json: [
                { word: 'W'.repeat(150), start_ms: -10, end_ms: -30 },
              ],
            },
          ]),
        );
        return { stdout: '', stderr: '' };
      }
      if (cmd === 'ffmpeg') {
        ffmpegFileArgs.push(args);
        const outPath = args[args.length - 1];
        if (outPath && outPath !== '-') {
          writeFileSync(outPath, Buffer.from('MP4'));
        }
      }
      return { stdout: '', stderr: '' };
    });

    const res = await executeRenderJob(
      {
        jobId: manifest.jobId,
        renderRunId: manifest.renderRunId,
        manifestUrl: `https://app.example.test/api/internal/render-manifest?job_id=${manifest.jobId}&render_run_id=${manifest.renderRunId}`,
        callbackUrl: 'https://app.example.test/api/internal/render-callback',
        renderCallbackSecret: secret,
      },
      { fetchFn: fakeFetch as unknown as typeof fetch, execFileFn: fakeExec },
    );

    expect(res.subtitlesCount).toBe(1);
    expect(whisperMediaPaths[0]).toMatch(/voice-note\.ogg$/);
    expect(ffmpegFileArgs[0].some((arg) => /scene-0\.png$/.test(arg))).toBe(true);
    expect(ffmpegFileArgs[0].some((arg) => arg.endsWith('.img') || arg.endsWith('.audio'))).toBe(false);

    expect(callbackBodies).toHaveLength(1);
    const parsed = RenderCallbackBodySchema.safeParse(callbackBodies[0]);
    expect(parsed.success).toBe(true);
    const subs = callbackBodies[0].subtitles_json as Array<{
      segment_index: number;
      start_ms: number;
      end_ms: number;
      text: string;
      words_json: Array<{ word: string; start_ms: number; end_ms: number }>;
    }>;
    expect(subs).toHaveLength(1);
    expect(subs[0].segment_index).toBe(0);
    expect(subs[0].start_ms).toBe(0);
    expect(subs[0].end_ms).toBe(0);
    expect(subs[0].text.length).toBe(1000);
    expect(subs[0].words_json[0].word.length).toBe(120);
    expect(subs[0].words_json[0].start_ms).toBe(0);
    expect(subs[0].words_json[0].end_ms).toBe(0);
  });

  it('captures deterministic multi-frame kinetic motion cards via page.evaluate, closes pages, and passes manifest transitionPreset into FFmpeg xfade', async () => {
    const secret = 'r'.repeat(32);
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const manifest = {
      jobId: '55555555-5555-4555-8555-555555555588',
      renderRunId: '77777777-7777-4777-8777-777777777788',
      creatorId: '11111111-1111-4111-8111-111111111111',
      mode: 'product_promo' as const,
      audioMode: 'silent_or_native' as const,
      renderKind: 'full' as const,
      voiceId: 'id-ID-GadisNeural',
      title: 'Promo Kinetic',
      hookText: 'Hemat 50% Hari Ini',
      voiceoverScript: 'Cek keranjang sekarang.',
      isAigc: false,
      uploadPath: 'c1/j88/final.mp4',
      uploadUrl: 'https://storage.test/upload/final.mp4',
      baseUploadPath: 'c1/j88/base.mp4',
      baseUploadUrl: 'https://storage.test/upload/base.mp4',
      baseVideoDownloadUrl: null,
      transitionPreset: 'slideleft' as const,
      motionTemplate: 'promo_price_drop' as const,
      scenes: [
        {
          id: 'sc-card',
          scene_index: 0,
          duration_sec: 2,
          narration_text: 'Hemat 50% hari ini.',
          on_screen_text: 'DISKON 50%',
          visual_type: 'html_motion_card' as const,
          motion_preset: 'static_card' as const,
          downloadUrl: null,
        },
        {
          id: 'sc-photo',
          scene_index: 1,
          duration_sec: 3,
          narration_text: 'Lihat detail bahannya.',
          on_screen_text: 'Detail Produk',
          visual_type: 'locked_product_photo' as const,
          motion_preset: 'zoom_in' as const,
          downloadUrl: 'https://storage.test/download/product.png',
        },
      ],
      inputs: [],
      subtitles: [],
      expiresInSec: 900,
    };

    const progressValues: number[] = [];
    const capturedHtml: string[] = [];
    const pageCloseMock = vi.fn().mockResolvedValue(undefined);
    const ffmpegCalls: string[][] = [];

    const fakeFetch = vi.fn().mockImplementation(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/api/internal/render-manifest')) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (url.includes('/download/product.png')) {
        return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      if (url.includes('/upload/')) {
        return new Response(null, { status: 200 });
      }
      if (url.includes('/api/internal/render-callback')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const fakeExec = vi.fn().mockImplementation(async (cmd: string, args: string[], opts: { shell: boolean }) => {
      expect(opts.shell).toBe(false);
      if (cmd === 'ffprobe') {
        return {
          stdout: '{"format":{"duration":"5.0"},"streams":[{"codec_type":"video","width":1080,"height":1920}]}',
          stderr: '',
        };
      }
      if (cmd === 'ffmpeg') {
        ffmpegCalls.push(args);
        const outPath = args[args.length - 1];
        if (outPath && outPath !== '-') {
          writeFileSync(outPath, Buffer.from('FAKE_MP4'));
        }
      }
      return { stdout: '', stderr: '' };
    });

    const res = await executeRenderJob(
      {
        jobId: manifest.jobId,
        renderRunId: manifest.renderRunId,
        manifestUrl: `https://app.example.test/api/internal/render-manifest?job_id=${manifest.jobId}&render_run_id=${manifest.renderRunId}`,
        callbackUrl: 'https://app.example.test/api/internal/render-callback',
        renderCallbackSecret: secret,
      },
      {
        fetchFn: fakeFetch as unknown as typeof fetch,
        execFileFn: fakeExec,
        launchBrowserFn: async () => ({
          newPage: async () => ({
            route: async () => undefined,
            setContent: async (html: string) => {
              capturedHtml.push(html);
            },
            evaluate: async <T,>(_fn: (arg: T) => void, arg: T) => {
              if (typeof arg === 'number') {
                progressValues.push(arg);
              }
            },
            screenshot: async ({ path: outPath }: { path: string }) => {
              const buf = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
              writeFileSync(outPath, buf);
              return buf;
            },
            close: pageCloseMock,
          }),
          close: async () => undefined,
        }),
      },
    );

    expect(res.status).toBe('succeeded');
    expect(capturedHtml).toHaveLength(2);
    expect(capturedHtml[0]).toContain('data-template="promo_price_drop"');
    expect(capturedHtml[1]).toContain('data-layout="cinematic_fullbleed"');
    expect(capturedHtml[0]).not.toContain('<script>');
    expect(progressValues.length).toBeGreaterThanOrEqual(48);
    expect(progressValues[0]).toBe(0);
    expect(progressValues[progressValues.length - 1]).toBe(1);
    expect(pageCloseMock).toHaveBeenCalledTimes(2);

    // First FFmpeg call encodes the captured 24fps JPEG frame sequence into an MP4 clip
    const frameEncodeCall = ffmpegCalls.find((a) => a.includes('-framerate'));
    expect(frameEncodeCall).toBeDefined();
    expect(frameEncodeCall!.some((a) => a.includes('frame-%04d.jpg'))).toBe(true);

    // Final FFmpeg call stitches scenes using xfade=transition=slideleft
    const stitchCall = ffmpegCalls.find((a) => a.includes('-filter_complex'));
    expect(stitchCall).toBeDefined();
    const fc = stitchCall![stitchCall!.indexOf('-filter_complex') + 1];
    expect(fc).toContain('xfade=transition=slideleft');
  });

  it('prevents side-cropping on non-vertical locked_product_photo and locks per-scene edge_tts audio, xfade offsets, and short-chunk subtitles to exact scene boundaries', async () => {
    const secret = 'r'.repeat(32);
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const manifest = {
      jobId: '55555555-5555-4555-8555-555555555599',
      renderRunId: '77777777-7777-4777-8777-777777777799',
      creatorId: '11111111-1111-4111-8111-111111111111',
      mode: 'product_promo' as const,
      audioMode: 'edge_tts' as const,
      renderKind: 'full' as const,
      voiceId: 'id-ID-GadisNeural',
      title: 'Promo Airboom Pro',
      hookText: 'Fokus kerja buyar?',
      voiceoverScript: 'Naskah lama yang tidak dipakai saat per-scene tersedia.',
      isAigc: false,
      uploadPath: 'c1/j99/final.mp4',
      uploadUrl: 'https://storage.test/upload/final.mp4',
      baseUploadPath: 'c1/j99/base.mp4',
      baseUploadUrl: 'https://storage.test/upload/base.mp4',
      baseVideoDownloadUrl: null,
      transitionPreset: 'fade' as const,
      motionTemplate: 'kinetic_hook' as const,
      scenes: [
        {
          id: 'sc-0',
          scene_index: 0,
          duration_sec: 5,
          narration_text: 'Susah fokus gara-gara sekitar berisik?',
          on_screen_text: 'Fokus kerja buyar?',
          visual_type: 'html_motion_card' as const,
          motion_preset: 'static_card' as const,
          downloadUrl: null,
        },
        {
          id: 'sc-1',
          scene_index: 1,
          duration_sec: 6,
          narration_text: 'Pakai Airboom Pro biar kerja tenang.',
          on_screen_text: '4 in 1 Touch Sensor',
          visual_type: 'locked_product_photo' as const,
          motion_preset: 'zoom_in' as const,
          downloadUrl: 'https://storage.test/download/square-product.png',
        },
      ],
      inputs: [],
      subtitles: [],
      expiresInSec: 900,
    };

    const ttsCalls: Array<{ text: string; outDir: string }> = [];
    const callbackBodies: Array<Record<string, unknown>> = [];
    const ffmpegCalls: string[][] = [];
    const capturedHtml: string[] = [];

    const fakeFetch = vi.fn().mockImplementation(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/internal/render-manifest')) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (url.includes('/download/square-product.png')) {
        return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      if (url.includes('/upload/')) {
        return new Response(null, { status: 200 });
      }
      if (url.includes('/api/internal/render-callback')) {
        callbackBodies.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const fakeExec = vi.fn().mockImplementation(async (cmd: string, args: string[], opts: { shell: boolean }) => {
      expect(opts.shell).toBe(false);
      if (cmd === 'ffprobe') {
        const target = args[args.length - 1] ?? '';
        if (target.includes('tts-scene-0')) {
          return { stdout: '{"format":{"duration":"2.20"},"streams":[{"codec_type":"audio"}]}', stderr: '' };
        }
        if (target.includes('tts-scene-1')) {
          return { stdout: '{"format":{"duration":"3.10"},"streams":[{"codec_type":"audio"}]}', stderr: '' };
        }
        if (target.includes('scene-1.png')) {
          // 1:1 square product photo with specs text on left/right edges
          return { stdout: '{"format":{"duration":"0"},"streams":[{"codec_type":"video","width":1000,"height":1000}]}', stderr: '' };
        }
        return { stdout: '{"format":{"duration":"5.85"},"streams":[{"codec_type":"video","width":1080,"height":1920},{"codec_type":"audio"}]}', stderr: '' };
      }
      if (cmd === 'ffmpeg') {
        ffmpegCalls.push(args);
        const outPath = args[args.length - 1];
        if (outPath && outPath !== '-') {
          writeFileSync(outPath, Buffer.from('FAKE_MEDIA'));
        }
      }
      return { stdout: '', stderr: '' };
    });

    const fakeSynthesizeTts = vi.fn().mockImplementation(async (text: string, _voiceId: string, outDir: string) => {
      ttsCalls.push({ text, outDir });
      const audioPath = path.join(outDir, 'voiceover.mp3');
      if (outDir.includes('tts-scene-0')) {
        return {
          audioPath,
          wordTimings: [
            { word: 'Susah', start_ms: 0, end_ms: 400 },
            { word: 'fokus', start_ms: 400, end_ms: 800 },
            { word: 'gara-gara', start_ms: 800, end_ms: 1300 },
            { word: 'sekitar', start_ms: 1300, end_ms: 1700 },
            { word: 'berisik?', start_ms: 1700, end_ms: 2200 },
          ],
        };
      }
      return {
        audioPath,
        wordTimings: [
          { word: 'Pakai', start_ms: 0, end_ms: 500 },
          { word: 'Airboom', start_ms: 500, end_ms: 1100 },
          { word: 'Pro', start_ms: 1100, end_ms: 1600 },
          { word: 'biar', start_ms: 1600, end_ms: 2100 },
          { word: 'kerja', start_ms: 2100, end_ms: 2600 },
          { word: 'tenang.', start_ms: 2600, end_ms: 3100 },
        ],
      };
    });

    const res = await executeRenderJob(
      {
        jobId: manifest.jobId,
        renderRunId: manifest.renderRunId,
        manifestUrl: `https://app.example.test/api/internal/render-manifest?job_id=${manifest.jobId}&render_run_id=${manifest.renderRunId}`,
        callbackUrl: 'https://app.example.test/api/internal/render-callback',
        renderCallbackSecret: secret,
      },
      {
        fetchFn: fakeFetch as unknown as typeof fetch,
        execFileFn: fakeExec,
        synthesizeTtsFn: fakeSynthesizeTts,
        launchBrowserFn: async () => ({
          newPage: async () => ({
            route: async () => undefined,
            setContent: async (html: string) => {
              capturedHtml.push(html);
            },
            evaluate: async () => undefined,
            screenshot: async ({ path: outPath }: { path: string }) => {
              const buf = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
              writeFileSync(outPath, buf);
              return buf;
            },
            close: async () => undefined,
          }),
          close: async () => undefined,
        }),
      },
    );

    expect(res.status).toBe('succeeded');
    // Per-scene TTS invoked once per scene with isolated directories
    expect(ttsCalls).toHaveLength(2);
    expect(ttsCalls[0].text).toBe('Susah fokus gara-gara sekitar berisik?');
    expect(ttsCalls[1].text).toBe('Pakai Airboom Pro biar kerja tenang.');
    expect(ttsCalls[0].outDir).not.toBe(ttsCalls[1].outDir);

    // Motion card omits duplicate spoken narration body, AND square photo renders via Studio Product Spotlight
    expect(capturedHtml).toHaveLength(2);
    expect(capturedHtml[0]).not.toContain('Susah fokus gara-gara sekitar berisik?');
    expect(capturedHtml[1]).toContain('data-layout="product_spotlight"');
    expect(capturedHtml[1]).toContain('object-fit: contain');
    expect(capturedHtml[1]).toContain('4 in 1 Touch Sensor');
    expect(capturedHtml[1]).toContain('Cek Keranjang Kuning');

    // Audio concat FFmpeg call normalizes & pads slots (2.2+0.3=2.5s and 3.1+0.25=3.35s)
    const audioConcatCall = ffmpegCalls.find((a) =>
      a.some((arg) => arg.includes('voiceover-synced.m4a')),
    );
    expect(audioConcatCall).toBeDefined();
    const audioFc = audioConcatCall![audioConcatCall!.indexOf('-filter_complex') + 1];
    expect(audioFc).toContain('atrim=start=0:end=2.5');
    expect(audioFc).toContain('atrim=start=0:end=3.35');

    // Main video stitch uses xfade offset 2.5s and includes subtle ambient BGM mix
    const videoStitchCall = ffmpegCalls.find((a) =>
      a.some((arg) => arg.includes('xfade=transition=fade')),
    );
    expect(videoStitchCall).toBeDefined();
    const videoFc = videoStitchCall![videoStitchCall!.indexOf('-filter_complex') + 1];
    expect(videoFc).toContain('xfade=transition=fade:duration=0.4:offset=2.5');
    expect(videoFc).toContain('amix=inputs=2');

    // Subtitles are chunked into <=3 words AND Scene 1 subtitles start at exact 2500ms cut boundary
    const subs = callbackBodies[0].subtitles_json as Array<{
      start_ms: number;
      end_ms: number;
      text: string;
    }>;
    expect(subs.length).toBeGreaterThanOrEqual(4);
    for (const s of subs) {
      expect(s.text.split(/\s+/).length).toBeLessThanOrEqual(3);
    }
    const scene1FirstSub = subs.find((s) => s.text.startsWith('Pakai'));
    expect(scene1FirstSub).toBeDefined();
    expect(scene1FirstSub!.start_ms).toBe(2500);
  });

  it('falls back gracefully to FFmpeg anti-crop blurBackdrop when Playwright browser launch fails for photo scenes', async () => {
    const secret = 'r'.repeat(32);
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const manifest = {
      jobId: '55555555-5555-4555-8555-555555555577',
      renderRunId: '77777777-7777-4777-8777-777777777777',
      creatorId: '11111111-1111-4111-8111-111111111111',
      mode: 'product_promo' as const,
      audioMode: 'silent_or_native' as const,
      renderKind: 'full' as const,
      voiceId: 'id-ID-GadisNeural',
      title: 'Fallback Foto',
      hookText: 'Hook',
      voiceoverScript: '',
      isAigc: false,
      uploadPath: 'c1/j77/final.mp4',
      uploadUrl: 'https://storage.test/upload/final.mp4',
      baseUploadPath: null,
      baseUploadUrl: null,
      baseVideoDownloadUrl: null,
      scenes: [
        {
          id: 'sc-square',
          scene_index: 0,
          duration_sec: 4,
          narration_text: '',
          on_screen_text: 'Produk',
          visual_type: 'locked_product_photo' as const,
          motion_preset: 'zoom_in' as const,
          downloadUrl: 'https://storage.test/download/square.png',
        },
      ],
      inputs: [],
      subtitles: [],
      expiresInSec: 900,
    };

    const ffmpegCalls: string[][] = [];
    const fakeFetch = vi.fn().mockImplementation(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/api/internal/render-manifest')) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (url.includes('/download/square.png')) {
        return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const fakeExec = vi.fn().mockImplementation(async (cmd: string, args: string[]) => {
      if (cmd === 'ffprobe') {
        return { stdout: '{"format":{"duration":"4.0"},"streams":[{"codec_type":"video","width":1000,"height":1000}]}', stderr: '' };
      }
      if (cmd === 'ffmpeg') {
        ffmpegCalls.push(args);
        const outPath = args[args.length - 1];
        if (outPath && outPath !== '-') writeFileSync(outPath, Buffer.from('MP4'));
      }
      return { stdout: '', stderr: '' };
    });

    const res = await executeRenderJob(
      {
        jobId: manifest.jobId,
        renderRunId: manifest.renderRunId,
        manifestUrl: 'https://app.example.test/api/internal/render-manifest?job_id=j&render_run_id=r',
        callbackUrl: 'https://app.example.test/api/internal/render-callback',
        renderCallbackSecret: secret,
      },
      {
        fetchFn: fakeFetch as unknown as typeof fetch,
        execFileFn: fakeExec,
        launchBrowserFn: async () => {
          throw new Error('Playwright unavailable');
        },
      },
    );

    expect(res.status).toBe('succeeded');
    const fc = ffmpegCalls[0][ffmpegCalls[0].indexOf('-filter_complex') + 1];
    expect(fc).toContain('boxblur=');
    expect(fc).toContain('scale=1000:1240:force_original_aspect_ratio=decrease');
  });

  it('forwards fontPreset, textSize, accentColor, and subtitleColor into Playwright HTML frames and ASS subtitles', async () => {
    const secret = 'r'.repeat(32);
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const styledManifest = {
      jobId: '55555555-5555-4555-8555-555555555588',
      renderRunId: '77777777-7777-4777-8777-777777777788',
      creatorId: '11111111-1111-4111-8111-111111111111',
      mode: 'product_promo' as const,
      audioMode: 'silent_or_native' as const,
      renderKind: 'full' as const,
      voiceId: 'id-ID-GadisNeural',
      title: 'Kopi Custom',
      hookText: 'Kopi Tubruk',
      voiceoverScript: '',
      isAigc: false,
      uploadPath: 'c1/j88/final.mp4',
      uploadUrl: 'https://storage.test/upload/final.mp4',
      baseUploadPath: null,
      baseUploadUrl: null,
      baseVideoDownloadUrl: null,
      fontPreset: 'editorial_serif' as const,
      textSize: 'lg' as const,
      accentColor: '#0EA5E9',
      subtitleColor: '#4ADE80',
      motionTemplate: 'kinetic_hook' as const,
      scenes: [
        {
          id: 'sc-card',
          scene_index: 0,
          duration_sec: 1.5,
          narration_text: 'Nikmat pagi hari.',
          on_screen_text: 'Kopi Tubruk',
          visual_type: 'html_motion_card' as const,
          motion_preset: 'static_card' as const,
          downloadUrl: null,
        },
      ],
      inputs: [],
      subtitles: [
        {
          segment_index: 0,
          start_ms: 0,
          end_ms: 1400,
          text: 'Nikmat pagi hari.',
          words_json: [],
        },
      ],
      expiresInSec: 900,
    };

    const capturedHtmls: string[] = [];
    let capturedAssContent = '';
    const fakeBrowser = {
      async newPage() {
        return {
          async setViewportSize() {},
          async route() {},
          async setContent(html: string) {
            capturedHtmls.push(html);
          },
          async evaluate() {},
          async screenshot({ path: out }: { path: string }) {
            const buf = Buffer.from(pngBytes);
            writeFileSync(out, buf);
            return buf;
          },
          async close() {},
        };
      },
      async close() {},
    };

    const fakeFetch = vi.fn().mockImplementation(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/api/internal/render-manifest')) {
        return new Response(JSON.stringify(styledManifest), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const fakeExec = vi.fn().mockImplementation(async (cmd: string, args: string[]) => {
      if (cmd === 'ffmpeg') {
        const assIdx = args.indexOf('-vf');
        if (assIdx >= 0 && args[assIdx + 1]?.startsWith('ass=')) {
          const assPath = args[assIdx + 1]
            .slice(4)
            .replace(/^'+|'+$/g, '')
            .replace(/\\:/g, ':');
          if (assPath && !capturedAssContent) {
            capturedAssContent = (await import('node:fs')).readFileSync(assPath, 'utf8');
          }
        }
        const outPath = args[args.length - 1];
        if (outPath && outPath !== '-') writeFileSync(outPath, Buffer.from('MP4'));
      }
      if (cmd === 'ffprobe') {
        return { stdout: '{"format":{"duration":"1.5"},"streams":[{"codec_type":"video"}]}', stderr: '' };
      }
      return { stdout: '', stderr: '' };
    });

    const res = await executeRenderJob(
      {
        jobId: styledManifest.jobId,
        renderRunId: styledManifest.renderRunId,
        manifestUrl: 'https://app.example.test/api/internal/render-manifest?job_id=j&render_run_id=r',
        callbackUrl: 'https://app.example.test/api/internal/render-callback',
        renderCallbackSecret: secret,
      },
      {
        fetchFn: fakeFetch as unknown as typeof fetch,
        execFileFn: fakeExec,
        launchBrowserFn: async () => fakeBrowser,
      },
    );

    expect(res.status).toBe('succeeded');
    expect(capturedHtmls.length).toBeGreaterThanOrEqual(1);
    expect(capturedHtmls[0]).toContain('data-font="editorial_serif"');
    expect(capturedHtmls[0]).toContain('data-size="lg"');
    expect(capturedHtmls[0]).toContain('#0EA5E9');

    expect(capturedAssContent).toContain(',DejaVu Serif,63,&H0080DE4A,');
  });
});

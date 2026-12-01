import { execFile } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  buildTikTokAssSubtitle,
  type SubtitleSegment,
} from '../src/lib/media/ass-subtitle';
import { renderSafeMotionCardHtml } from '../src/lib/media/motion-card-html';
import type {
  SignedManifestScene,
  SignedRenderManifest,
} from '../src/lib/media/render-dispatch';
import { signHmac } from '../src/lib/security/crypto';
import {
  buildProductPromoArgs,
  buildSilenceDetectArgs,
  buildSubtitleOnlyArgs,
  buildVlogAutoTrimArgs,
  computeKeepSegmentsFromSilence,
  type ProductSceneInput,
} from './ffmpeg-commands';
import {
  synthesizeWithEdgeTts,
  type ExecFileFn,
  type WordTiming,
} from './tts-edge';

const execFileAsync = promisify(execFile);

const WHISPER_PYTHON_SCRIPT = [
  'import json, sys',
  'from faster_whisper import WhisperModel',
  'model = WhisperModel("tiny", device="cpu", compute_type="int8")',
  'segments, _ = model.transcribe(sys.argv[1], language="id", word_timestamps=True)',
  'out = []',
  'for idx, seg in enumerate(segments):',
  '    words = []',
  '    for w in (seg.words or []):',
  '        words.append({"word": w.word.strip(), "start_ms": int(round(w.start * 1000)), "end_ms": int(round(w.end * 1000))})',
  '    out.append({"segment_index": idx, "start_ms": int(round(seg.start * 1000)), "end_ms": int(round(seg.end * 1000)), "text": seg.text.strip(), "words_json": words})',
  'with open(sys.argv[2], "w", encoding="utf-8") as f:',
  '    json.dump(out, f)',
].join('\n');

export interface PlaywrightPageLike {
  route(
    urlPattern: string,
    handler: (route: { abort: () => Promise<void> }) => Promise<void> | void,
  ): Promise<void>;
  setContent(
    html: string,
    options?: { waitUntil?: 'load' | 'domcontentloaded' | 'networkidle' },
  ): Promise<void>;
  screenshot(options: { path: string; type?: 'png' | 'jpeg' }): Promise<Buffer>;
}

export interface PlaywrightBrowserLike {
  newPage(options?: {
    viewport?: { width: number; height: number };
  }): Promise<PlaywrightPageLike>;
  close(): Promise<void>;
}

export interface WorkerConfig {
  jobId: string;
  renderRunId: string;
  manifestUrl: string;
  callbackUrl: string;
  renderCallbackSecret: string;
}

export interface WorkerDeps {
  fetchFn?: typeof fetch;
  execFileFn?: ExecFileFn;
  synthesizeTtsFn?: typeof synthesizeWithEdgeTts;
  launchBrowserFn?: () => Promise<PlaywrightBrowserLike>;
}

export interface WorkerRenderResult {
  status: 'succeeded';
  videoPath: string;
  durationSec: number;
  subtitlesCount: number;
}

function defaultExecFile(
  cmd: string,
  args: string[],
  opts: { shell: boolean; timeout?: number; maxBuffer?: number },
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(cmd, args, {
    shell: false,
    timeout: opts.timeout ?? 300_000,
    maxBuffer: opts.maxBuffer ?? 32 * 1024 * 1024,
    encoding: 'utf8',
  });
}

async function defaultLaunchBrowser(): Promise<PlaywrightBrowserLike> {
  const pkgName = 'playwright';
  const pw = (await import(pkgName)) as {
    chromium: {
      launch: (opts: {
        headless: boolean;
        args: string[];
      }) => Promise<PlaywrightBrowserLike>;
    };
  };
  return pw.chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });
}

function assertAllowedWorkerEndpointUrl(rawUrl: string, label: string): string {
  const parsed = new URL(rawUrl);
  const isLocalHost =
    parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalHost)) {
    throw new Error(`${label} must use https (or localhost http in dev)`);
  }
  return parsed.toString();
}

async function downloadSignedFile(
  url: string,
  destPath: string,
  fetchFn: typeof fetch,
): Promise<void> {
  const res = await fetchFn(url, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Failed to download signed asset (${res.status})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(destPath, buf);
}

async function uploadToSignedUrl(
  url: string,
  filePath: string,
  fetchFn: typeof fetch,
): Promise<void> {
  const bytes = readFileSync(filePath);
  const res = await fetchFn(url, {
    method: 'PUT',
    headers: {
      'Content-Type': 'video/mp4',
      'x-upsert': 'true',
    },
    body: bytes,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Failed to upload rendered MP4 (${res.status}): ${detail.slice(0, 200)}`);
  }
}

async function probeVideoMeta(
  filePath: string,
  execFn: ExecFileFn,
): Promise<{
  durationSec: number;
  hasAudio: boolean;
  width: number;
  height: number;
}> {
  try {
    const { stdout } = await execFn(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration:stream=codec_type,width,height',
        '-of',
        'json',
        filePath,
      ],
      { shell: false, timeout: 30_000 },
    );
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
    };
    const dur = Number(parsed.format?.duration ?? 0);
    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const hasAudio = streams.some((s) => s.codec_type === 'audio');
    const videoStream = streams.find((s) => s.codec_type === 'video');
    return {
      durationSec: Number.isFinite(dur) && dur > 0 ? Number(dur.toFixed(2)) : 0,
      hasAudio,
      width: Number(videoStream?.width ?? 0) || 0,
      height: Number(videoStream?.height ?? 0) || 0,
    };
  } catch {
    return { durationSec: 0, hasAudio: true, width: 0, height: 0 };
  }
}

async function runFasterWhisperSubtitles(
  mediaPath: string,
  workDir: string,
  execFn: ExecFileFn,
): Promise<SubtitleSegment[]> {
  const outJsonPath = path.join(workDir, 'whisper-subtitles.json');
  try {
    await execFn(
      'python3',
      ['-c', WHISPER_PYTHON_SCRIPT, mediaPath, outJsonPath],
      { shell: false, timeout: 180_000, maxBuffer: 16 * 1024 * 1024 },
    );
    if (!existsSync(outJsonPath)) {
      return [];
    }
    const raw = JSON.parse(readFileSync(outJsonPath, 'utf8')) as unknown;
    if (!Array.isArray(raw)) {
      return [];
    }
    return raw.filter(
      (item): item is SubtitleSegment =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as SubtitleSegment).text === 'string' &&
        typeof (item as SubtitleSegment).start_ms === 'number' &&
        typeof (item as SubtitleSegment).end_ms === 'number',
    );
  } catch {
    return [];
  }
}

function groupWordTimingsIntoSegments(
  words: WordTiming[],
  maxWordsPerSegment = 5,
): SubtitleSegment[] {
  if (words.length === 0) {
    return [];
  }
  const segments: SubtitleSegment[] = [];
  for (let i = 0; i < words.length; i += maxWordsPerSegment) {
    const chunk = words.slice(i, i + maxWordsPerSegment);
    segments.push({
      segment_index: segments.length,
      start_ms: chunk[0].start_ms,
      end_ms: Math.max(chunk[0].start_ms + 50, chunk[chunk.length - 1].end_ms),
      text: chunk.map((w) => w.word).join(' '),
      words_json: chunk,
    });
  }
  return segments;
}

function buildFallbackSceneSubtitles(
  scenes: SignedManifestScene[],
): SubtitleSegment[] {
  const segments: SubtitleSegment[] = [];
  let cursorMs = 0;
  for (const scene of scenes) {
    const durationMs = Math.max(500, Math.round(scene.duration_sec * 1000));
    const text = (scene.narration_text || scene.on_screen_text || '').trim();
    if (text) {
      segments.push({
        segment_index: segments.length,
        start_ms: cursorMs,
        end_ms: cursorMs + durationMs,
        text,
        words_json: [],
      });
    }
    cursorMs += durationMs;
  }
  return segments;
}

async function renderMotionCardPng(
  scene: SignedManifestScene,
  manifestTitle: string | null,
  outPngPath: string,
  browser: PlaywrightBrowserLike,
): Promise<void> {
  const html = renderSafeMotionCardHtml({
    headline: scene.on_screen_text || manifestTitle || 'TikTok Creator Hub',
    body: scene.narration_text || undefined,
  });
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  // Hard sandbox: block 100% of external network requests inside headless capture
  await page.route('**/*', (route) => route.abort());
  await page.setContent(html, { waitUntil: 'load' });
  await page.screenshot({ path: outPngPath, type: 'png' });
}

async function finalizeBaseWithSubtitles(params: {
  basePath: string;
  finalPath: string;
  workDir: string;
  subtitles: SubtitleSegment[];
  baseUploadUrl: string | null;
  fetchFn: typeof fetch;
  execFn: ExecFileFn;
}): Promise<void> {
  if (params.baseUploadUrl && existsSync(params.basePath)) {
    await uploadToSignedUrl(
      params.baseUploadUrl,
      params.basePath,
      params.fetchFn,
    ).catch(() => undefined);
  }

  if (params.subtitles.length > 0) {
    const assPath = path.join(params.workDir, 'subtitles.ass');
    writeFileSync(assPath, buildTikTokAssSubtitle(params.subtitles), 'utf8');
    await params.execFn(
      'ffmpeg',
      buildSubtitleOnlyArgs({
        baseVideoPath: params.basePath,
        assPath,
        outputPath: params.finalPath,
      }),
      { shell: false },
    );
  } else {
    copyFileSync(params.basePath, params.finalPath);
  }
}

async function postSignedCallback(
  callbackUrl: string,
  payload: Record<string, unknown>,
  secret: string,
  fetchFn: typeof fetch,
): Promise<void> {
  const rawBody = JSON.stringify(payload);
  const signature = signHmac(rawBody, secret);
  const res = await fetchFn(callbackUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Render-Signature': signature,
    },
    body: rawBody,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Callback failed (${res.status}): ${text.slice(0, 200)}`);
  }
}

/**
 * Executes a single least-privilege render run from manifest fetch to signed MP4 upload
 * and HMAC-signed callback, never invoking a shell or holding Supabase admin credentials.
 */
export async function executeRenderJob(
  config: WorkerConfig,
  deps?: WorkerDeps,
): Promise<WorkerRenderResult> {
  const fetchFn = deps?.fetchFn ?? fetch;
  const execFn = deps?.execFileFn ?? defaultExecFile;
  const synthesizeTts = deps?.synthesizeTtsFn ?? synthesizeWithEdgeTts;
  const launchBrowser = deps?.launchBrowserFn ?? defaultLaunchBrowser;

  const manifestUrl = assertAllowedWorkerEndpointUrl(
    config.manifestUrl,
    'MANIFEST_URL',
  );
  const callbackUrl = assertAllowedWorkerEndpointUrl(
    config.callbackUrl,
    'CALLBACK_URL',
  );

  const workDir = mkdtempSync(path.join(tmpdir(), 'tch-render-'));
  let browser: PlaywrightBrowserLike | null = null;

  try {
    const manifestSig = signHmac(
      `${config.jobId}:${config.renderRunId}`,
      config.renderCallbackSecret,
    );
    const manifestRes = await fetchFn(manifestUrl, {
      method: 'GET',
      headers: {
        'X-Render-Signature': manifestSig,
      },
    });
    if (!manifestRes.ok) {
      throw new Error(`Manifest request failed (${manifestRes.status})`);
    }
    const manifest = (await manifestRes.json()) as SignedRenderManifest;

    const finalPath = path.join(workDir, 'final.mp4');
    const basePath = path.join(workDir, 'base.mp4');
    let finalSubtitles: SubtitleSegment[] = manifest.subtitles ?? [];

    if (manifest.renderKind === 'subtitle_only') {
      if (!manifest.baseVideoDownloadUrl) {
        throw new Error('Missing baseVideoDownloadUrl for subtitle_only render');
      }
      const downloadedBasePath = path.join(workDir, 'base-input.mp4');
      await downloadSignedFile(
        manifest.baseVideoDownloadUrl,
        downloadedBasePath,
        fetchFn,
      );
      const assPath = path.join(workDir, 'subtitles.ass');
      writeFileSync(assPath, buildTikTokAssSubtitle(finalSubtitles), 'utf8');

      const args = buildSubtitleOnlyArgs({
        baseVideoPath: downloadedBasePath,
        assPath,
        outputPath: finalPath,
      });
      await execFn('ffmpeg', args, { shell: false });
    } else if (manifest.mode === 'vlog_affiliate') {
      const vlogInput = manifest.inputs.find((i) => i.input_type === 'vlog_take');
      if (!vlogInput) {
        throw new Error('Missing vlog_take input in manifest');
      }
      const vlogPath = path.join(workDir, 'vlog-input.mp4');
      await downloadSignedFile(vlogInput.downloadUrl, vlogPath, fetchFn);

      const meta = await probeVideoMeta(vlogPath, execFn);
      let silenceStderr = '';
      try {
        const res = await execFn(
          'ffmpeg',
          buildSilenceDetectArgs(vlogPath),
          { shell: false, timeout: 120_000 },
        );
        silenceStderr = res.stderr;
      } catch (err) {
        silenceStderr =
          err && typeof err === 'object' && 'stderr' in err
            ? String((err as { stderr?: unknown }).stderr ?? '')
            : '';
      }

      const keepSegments = computeKeepSegmentsFromSilence(
        silenceStderr,
        meta.durationSec || 30,
      );

      await execFn(
        'ffmpeg',
        buildVlogAutoTrimArgs({
          inputPath: vlogPath,
          assPath: null,
          keepSegments,
          hasAudio: meta.hasAudio,
          outputPath: basePath,
        }),
        { shell: false },
      );

      if (finalSubtitles.length === 0) {
        const whisperSubs = await runFasterWhisperSubtitles(
          basePath,
          workDir,
          execFn,
        );
        if (whisperSubs.length > 0) {
          finalSubtitles = whisperSubs;
        }
      }

      await finalizeBaseWithSubtitles({
        basePath,
        finalPath,
        workDir,
        subtitles: finalSubtitles,
        baseUploadUrl: manifest.baseUploadUrl,
        fetchFn,
        execFn,
      });
    } else {
      const sceneInputs: ProductSceneInput[] = [];

      for (let i = 0; i < manifest.scenes.length; i++) {
        const scene = manifest.scenes[i];
        const needsMotionCard =
          scene.visual_type === 'html_motion_card' || !scene.downloadUrl;

        if (needsMotionCard) {
          if (!browser) {
            browser = await launchBrowser();
          }
          const cardPath = path.join(workDir, `scene-${i}.png`);
          await renderMotionCardPng(scene, manifest.title, cardPath, browser);
          sceneInputs.push({
            path: cardPath,
            kind: 'image',
            durationSec: scene.duration_sec,
            motionPreset: 'static_card',
          });
        } else if (scene.visual_type === 'user_clip') {
          const clipPath = path.join(workDir, `scene-${i}.mp4`);
          await downloadSignedFile(scene.downloadUrl!, clipPath, fetchFn);
          const clipMeta = await probeVideoMeta(clipPath, execFn);
          sceneInputs.push({
            path: clipPath,
            kind: 'video',
            durationSec: scene.duration_sec,
            motionPreset: scene.motion_preset,
            hasAudio: clipMeta.hasAudio,
          });
        } else {
          const imgPath = path.join(workDir, `scene-${i}.img`);
          await downloadSignedFile(scene.downloadUrl!, imgPath, fetchFn);
          const imgMeta = await probeVideoMeta(imgPath, execFn);
          const isNonVerticalSquare =
            imgMeta.width > 0 &&
            imgMeta.height > 0 &&
            imgMeta.width / imgMeta.height > 0.75;
          sceneInputs.push({
            path: imgPath,
            kind: 'image',
            durationSec: scene.duration_sec,
            motionPreset: scene.motion_preset,
            blurBackdrop:
              scene.visual_type === 'ai_image' && isNonVerticalSquare,
          });
        }
      }

      if (sceneInputs.length === 0) {
        if (!browser) {
          browser = await launchBrowser();
        }
        const fallbackCardPath = path.join(workDir, 'scene-fallback.png');
        await renderMotionCardPng(
          {
            id: 'fallback',
            scene_index: 0,
            duration_sec: 4,
            narration_text: manifest.voiceoverScript ?? '',
            on_screen_text: manifest.hookText ?? manifest.title ?? 'Promo',
            visual_type: 'html_motion_card',
            motion_preset: 'static_card',
            downloadUrl: null,
          },
          manifest.title,
          fallbackCardPath,
          browser,
        );
        sceneInputs.push({
          path: fallbackCardPath,
          kind: 'image',
          durationSec: 4,
          motionPreset: 'static_card',
        });
      }

      let audioPath: string | null = null;
      if (manifest.audioMode === 'edge_tts') {
        const narrationText =
          manifest.voiceoverScript?.trim() ||
          manifest.scenes
            .map((s) => s.narration_text.trim())
            .filter(Boolean)
            .join(' ');
        const ttsResult = await synthesizeTts(
          narrationText,
          manifest.voiceId,
          workDir,
          { execFileFn: execFn },
        );
        if ('audioPath' in ttsResult) {
          audioPath = ttsResult.audioPath;
          if (finalSubtitles.length === 0 && ttsResult.wordTimings.length > 0) {
            finalSubtitles = groupWordTimingsIntoSegments(ttsResult.wordTimings);
          }
        }
      } else if (manifest.audioMode === 'creator_voice_note') {
        const voiceInput = manifest.inputs.find(
          (i) => i.input_type === 'voice_note_audio',
        );
        if (voiceInput) {
          audioPath = path.join(workDir, 'voice-note.audio');
          await downloadSignedFile(voiceInput.downloadUrl, audioPath, fetchFn);
          if (finalSubtitles.length === 0) {
            const whisperSubs = await runFasterWhisperSubtitles(
              audioPath,
              workDir,
              execFn,
            );
            if (whisperSubs.length > 0) {
              finalSubtitles = whisperSubs;
            }
          }
        }
      }

      if (finalSubtitles.length === 0) {
        finalSubtitles = buildFallbackSceneSubtitles(manifest.scenes);
      }

      await execFn(
        'ffmpeg',
        buildProductPromoArgs({
          imagePaths: sceneInputs.map((s) => s.path),
          durationsSec: sceneInputs.map((s) => s.durationSec),
          sceneInputs,
          audioMode: manifest.audioMode,
          audioPath,
          assPath: null,
          outputPath: basePath,
        }),
        { shell: false },
      );

      await finalizeBaseWithSubtitles({
        basePath,
        finalPath,
        workDir,
        subtitles: finalSubtitles,
        baseUploadUrl: manifest.baseUploadUrl,
        fetchFn,
        execFn,
      });
    }

    await uploadToSignedUrl(manifest.uploadUrl, finalPath, fetchFn);
    const finalMeta = await probeVideoMeta(finalPath, execFn);
    const totalSceneDuration = manifest.scenes.reduce(
      (sum, s) => sum + (Number.isFinite(s.duration_sec) ? s.duration_sec : 0),
      0,
    );
    const durationSec =
      finalMeta.durationSec > 0
        ? finalMeta.durationSec
        : Math.max(1, Number(totalSceneDuration.toFixed(2)) || 1);

    await postSignedCallback(
      callbackUrl,
      {
        job_id: manifest.jobId,
        render_run_id: manifest.renderRunId,
        status: 'succeeded',
        video_path: manifest.uploadPath,
        duration_sec: durationSec,
        subtitles_json: finalSubtitles,
      },
      config.renderCallbackSecret,
      fetchFn,
    );

    return {
      status: 'succeeded',
      videoPath: manifest.uploadPath,
      durationSec,
      subtitlesCount: finalSubtitles.length,
    };
  } catch (err) {
    const errMsg =
      err instanceof Error ? err.message : 'Unknown worker render error';
    await postSignedCallback(
      callbackUrl,
      {
        job_id: config.jobId,
        render_run_id: config.renderRunId,
        status: 'failed',
        error_message: errMsg.slice(0, 1000),
      },
      config.renderCallbackSecret,
      fetchFn,
    ).catch(() => undefined);
    throw err;
  } finally {
    if (browser) {
      await browser.close().catch(() => undefined);
    }
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function runWorkerFromEnv(): Promise<void> {
  const jobId = process.env.JOB_ID?.trim() ?? '';
  const renderRunId = process.env.RENDER_RUN_ID?.trim() ?? '';
  const manifestUrl = process.env.MANIFEST_URL?.trim() ?? '';
  const callbackUrl = process.env.CALLBACK_URL?.trim() ?? '';
  const renderCallbackSecret = process.env.RENDER_CALLBACK_SECRET?.trim() ?? '';

  if (
    !jobId ||
    !renderRunId ||
    !manifestUrl ||
    !callbackUrl ||
    !renderCallbackSecret
  ) {
    console.error(
      'Missing required worker env vars: JOB_ID, RENDER_RUN_ID, MANIFEST_URL, CALLBACK_URL, RENDER_CALLBACK_SECRET',
    );
    process.exit(1);
  }

  try {
    const result = await executeRenderJob({
      jobId,
      renderRunId,
      manifestUrl,
      callbackUrl,
      renderCallbackSecret,
    });
    console.log(
      `Render succeeded for job=${jobId} run=${renderRunId} duration=${result.durationSec}s`,
    );
  } catch (err) {
    console.error(
      'Render worker failed:',
      err instanceof Error ? err.message : String(err),
    );
    process.exit(1);
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const currentPath = fileURLToPath(import.meta.url);
const isDirectEntry =
  process.platform === 'win32'
    ? invokedPath.toLowerCase() === currentPath.toLowerCase()
    : invokedPath === currentPath;

if (isDirectEntry) {
  void runWorkerFromEnv();
}

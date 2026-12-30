import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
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
  chunkPlainTextIntoTimedSegments,
  chunkWordTimingsForTikTok,
  type SubtitleSegment,
} from '../src/lib/media/ass-subtitle';
import {
  renderSafeMotionCardHtml,
  renderStudioMediaSceneHtml,
  type MotionCardTemplate,
  type VideoFontPreset,
  type VideoTextSize,
} from '../src/lib/media/motion-card-html';
import type {
  SignedManifestScene,
  SignedRenderManifest,
} from '../src/lib/media/render-dispatch';
import { signHmac } from '../src/lib/security/crypto';
import {
  buildConcatAudioTracksArgs,
  buildFrameSequenceToMp4Args,
  buildProductPromoArgs,
  buildSilenceDetectArgs,
  buildSubtitleOnlyArgs,
  buildVlogAutoTrimArgs,
  computeKeepSegmentsFromSilence,
  computeSafeTransitionDuration,
  type ProductSceneInput,
  type SyncedAudioTrackInput,
} from './ffmpeg-commands';
import {
  synthesizeWithEdgeTts,
  type ExecFileFn,
  type WordTiming,
} from './tts-edge';
import { synthesizeWithPremiumTts } from './tts-premium';
import { synthesizeWithGeminiTts } from './tts-gemini';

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
  evaluate?: <T>(fn: (arg: T) => void, arg: T) => Promise<void>;
  screenshot(options: {
    path: string;
    type?: 'png' | 'jpeg';
    quality?: number;
  }): Promise<Buffer>;
  close?: () => Promise<void>;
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

export interface PlaywrightModuleLike {
  chromium: {
    launch: (opts: {
      headless: boolean;
      args: string[];
    }) => Promise<PlaywrightBrowserLike>;
  };
}

/**
 * Resolves Playwright across `PLAYWRIGHT_MODULE_PATH`, `NODE_PATH` (which Node ESM `import()` ignores),
 * and standard module resolution via `createRequire`.
 */
export async function resolvePlaywrightModule(
  env: Record<string, string | undefined> = process.env,
): Promise<PlaywrightModuleLike> {
  const requireFn = createRequire(import.meta.url);
  const candidates: string[] = [];

  const explicitPath = env.PLAYWRIGHT_MODULE_PATH?.trim();
  if (explicitPath) {
    candidates.push(explicitPath);
  }

  const rawNodePath = env.NODE_PATH?.trim();
  if (rawNodePath) {
    for (const dir of rawNodePath.split(path.delimiter)) {
      const cleanDir = dir.trim();
      if (cleanDir) {
        candidates.push(path.join(cleanDir, 'playwright'));
      }
    }
  }

  candidates.push('playwright');

  const searched: string[] = [];
  for (const candidate of candidates) {
    searched.push(candidate);
    if (candidate !== 'playwright' && !existsSync(candidate)) {
      continue;
    }
    try {
      const mod = requireFn(candidate) as Partial<PlaywrightModuleLike> & {
        default?: Partial<PlaywrightModuleLike>;
      };
      const resolved = mod?.chromium ? mod : mod?.default;
      if (resolved?.chromium && typeof resolved.chromium.launch === 'function') {
        return resolved as PlaywrightModuleLike;
      }
    } catch {
      // Try next candidate
    }
  }

  try {
    const pkgName = 'playwright';
    const mod = (await import(pkgName)) as Partial<PlaywrightModuleLike> & {
      default?: Partial<PlaywrightModuleLike>;
    };
    const resolved = mod?.chromium ? mod : mod?.default;
    if (resolved?.chromium && typeof resolved.chromium.launch === 'function') {
      return resolved as PlaywrightModuleLike;
    }
  } catch {
    // Fall through to descriptive error below
  }

  throw new Error(
    `Playwright module not found. Searched: ${searched.join(', ')}. Install playwright or set PLAYWRIGHT_MODULE_PATH.`,
  );
}

async function defaultLaunchBrowser(): Promise<PlaywrightBrowserLike> {
  const pw = await resolvePlaywrightModule();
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

function detectMimeExtension(mimeRaw: string | null | undefined): string | null {
  if (!mimeRaw) return null;
  const mime = mimeRaw.split(';')[0].trim().toLowerCase();
  switch (mime) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg';
    case 'image/webp':
      return 'webp';
    case 'audio/ogg':
      return 'ogg';
    case 'audio/opus':
      return 'opus';
    case 'audio/mpeg':
    case 'audio/mp3':
      return 'mp3';
    case 'audio/mp4':
    case 'audio/m4a':
    case 'audio/x-m4a':
      return 'm4a';
    case 'audio/webm':
    case 'video/webm':
      return 'webm';
    case 'video/quicktime':
      return 'mov';
    case 'video/mp4':
      return 'mp4';
    default:
      return null;
  }
}

function detectAssetExtension(
  bytes: Buffer,
  contentTypeHeader: string | null,
  declaredMime?: string | null,
  fallbackExt = 'bin',
): string {
  const mimeHint =
    detectMimeExtension(contentTypeHeader) ?? detectMimeExtension(declaredMime);
  const normalizedDeclared = (declaredMime ?? contentTypeHeader ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  // Check magic bytes first to avoid mislabeling files via generic headers
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'png';
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'jpg';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  ) {
    return mimeHint === 'opus' ? 'opus' : 'ogg';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return 'webm';
  }
  if (
    (bytes.length >= 3 &&
      bytes[0] === 0x49 &&
      bytes[1] === 0x44 &&
      bytes[2] === 0x33) ||
    (bytes.length >= 2 &&
      bytes[0] === 0xff &&
      (bytes[1] === 0xfb || bytes[1] === 0xf3 || bytes[1] === 0xf2))
  ) {
    return 'mp3';
  }
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    if (mimeHint === 'm4a' || normalizedDeclared.startsWith('audio/')) {
      return 'm4a';
    }
    if (mimeHint === 'mov') {
      return 'mov';
    }
    return 'mp4';
  }

  return mimeHint ?? fallbackExt;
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

async function downloadSignedAssetWithDetectedExt(
  url: string,
  destDir: string,
  baseName: string,
  fetchFn: typeof fetch,
  opts: { declaredMime?: string | null; fallbackExt: string },
): Promise<string> {
  const res = await fetchFn(url, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Failed to download signed asset (${res.status})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const ext = detectAssetExtension(
    buf,
    res.headers.get('content-type'),
    opts.declaredMime,
    opts.fallbackExt,
  );
  const destPath = path.join(destDir, `${baseName}.${ext}`);
  writeFileSync(destPath, buf);
  return destPath;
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

function sanitizeSubtitleSegments(raw: unknown): SubtitleSegment[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const valid: SubtitleSegment[] = [];
  for (const entry of raw) {
    if (valid.length >= 2000) break;
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Partial<SubtitleSegment>;
    if (typeof item.text !== 'string') continue;

    const cleanText = item.text.trim().slice(0, 1000);
    if (!cleanText) continue;

    const rawStart = Number(item.start_ms);
    const rawEnd = Number(item.end_ms);
    const startMs = Number.isFinite(rawStart)
      ? Math.max(0, Math.round(rawStart))
      : 0;
    const endMs = Number.isFinite(rawEnd)
      ? Math.max(startMs, Math.round(rawEnd))
      : startMs;

    const wordsRaw = Array.isArray(item.words_json) ? item.words_json : [];
    const wordsJson: WordTiming[] = [];
    for (const wEntry of wordsRaw) {
      if (wordsJson.length >= 200) break;
      if (!wEntry || typeof wEntry !== 'object') continue;
      const wObj = wEntry as Partial<WordTiming>;
      if (typeof wObj.word !== 'string') continue;
      const cleanWord = wObj.word.trim().slice(0, 120);
      if (!cleanWord) continue;
      const wRawStart = Number(wObj.start_ms);
      const wRawEnd = Number(wObj.end_ms);
      const wStart = Number.isFinite(wRawStart)
        ? Math.max(0, Math.round(wRawStart))
        : startMs;
      const wEnd = Number.isFinite(wRawEnd)
        ? Math.max(wStart, Math.round(wRawEnd))
        : wStart;
      wordsJson.push({
        word: cleanWord,
        start_ms: wStart,
        end_ms: wEnd,
      });
    }

    valid.push({
      segment_index: valid.length,
      start_ms: startMs,
      end_ms: endMs,
      text: cleanText,
      words_json: wordsJson,
    });
  }
  return valid;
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
    return sanitizeSubtitleSegments(raw);
  } catch {
    return [];
  }
}

function groupWordTimingsIntoSegments(
  words: WordTiming[],
  opts?: { maxWords?: number; maxChars?: number; startIndex?: number },
): SubtitleSegment[] {
  return chunkWordTimingsForTikTok(words, opts);
}

function buildFallbackSceneSubtitles(
  scenes: SignedManifestScene[],
  slotDurationsSec?: number[],
): SubtitleSegment[] {
  const segments: SubtitleSegment[] = [];
  let cursorMs = 0;
  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const slotSec = slotDurationsSec?.[i] ?? scene.duration_sec;
    const durationMs = Math.max(500, Math.round(slotSec * 1000));
    const text = (scene.narration_text || scene.on_screen_text || '').trim();
    if (text) {
      segments.push(
        ...chunkPlainTextIntoTimedSegments(text, cursorMs, cursorMs + durationMs, {
          startIndex: segments.length,
        }),
      );
    }
    cursorMs += durationMs;
  }
  return segments;
}

function buildImageDataUri(imgPath: string): string {
  const bytes = readFileSync(imgPath);
  const rawExt = path.extname(imgPath).replace('.', '').toLowerCase();
  const detected = detectAssetExtension(bytes, null, null, rawExt || 'jpg');
  const mime =
    detected === 'png'
      ? 'image/png'
      : detected === 'webp'
        ? 'image/webp'
        : 'image/jpeg';
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < items.length) {
        const current = nextIdx++;
        results[current] = await fn(items[current], current);
      }
    }),
  );

  return results;
}

async function renderHtmlFramesSceneToClip(params: {
  buildHtml: (opts: { progress: number; durationSec: number }) => string;
  durationSec: number;
  sceneKey: string;
  workDir: string;
  browser: PlaywrightBrowserLike;
  execFn: ExecFileFn;
}): Promise<ProductSceneInput> {
  const { buildHtml, durationSec, sceneKey, workDir, browser, execFn } = params;
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  const canAnimate = typeof page.evaluate === 'function';

  if (canAnimate) {
    const framesDir = path.join(workDir, `frames-${sceneKey}`);
    mkdirSync(framesDir, { recursive: true });
    const clipMp4Path = path.join(workDir, `scene-${sceneKey}.mp4`);

    const safeDur = Math.max(
      1,
      Math.min(12, Number.isFinite(durationSec) ? durationSec : 3),
    );
    // Cap capture at 12-15 FPS (~40% faster Playwright loop) and let FFmpeg xfade smoothly output 24fps.
    const effectiveFps = Math.max(12, Math.min(15, Math.floor(90 / safeDur)));
    const totalFrames = Math.max(15, Math.round(safeDur * effectiveFps));

    try {
      const html = buildHtml({ progress: 0, durationSec: safeDur });
      // Hard sandbox: block 100% of external network requests inside headless capture
      await page.route('**/*', (route) => route.abort());
      await page.setContent(html, { waitUntil: 'load' });

      for (let f = 0; f < totalFrames; f++) {
        const progress =
          totalFrames <= 1 ? 1 : Number((f / (totalFrames - 1)).toFixed(4));
        await page.evaluate!((p: number) => {
          document.documentElement.style.setProperty('--p', String(p));
        }, progress);
        const framePath = path.join(
          framesDir,
          `frame-${String(f + 1).padStart(4, '0')}.jpg`,
        );
        await page.screenshot({ path: framePath, type: 'jpeg', quality: 82 });
      }
    } finally {
      await page.close?.().catch(() => undefined);
    }

    try {
      await execFn(
        'ffmpeg',
        buildFrameSequenceToMp4Args({
          framesPattern: path.join(framesDir, 'frame-%04d.jpg'),
          fps: effectiveFps,
          outputPath: clipMp4Path,
        }),
        { shell: false },
      );
    } finally {
      rmSync(framesDir, { recursive: true, force: true });
    }

    return {
      path: clipMp4Path,
      kind: 'video',
      durationSec,
      motionPreset: 'static_card',
      hasAudio: false,
    };
  }

  const cardPngPath = path.join(workDir, `scene-${sceneKey}.png`);
  try {
    const html = buildHtml({ progress: 1, durationSec });
    // Hard sandbox: block 100% of external network requests inside headless capture
    await page.route('**/*', (route) => route.abort());
    await page.setContent(html, { waitUntil: 'load' });
    await page.screenshot({ path: cardPngPath, type: 'png' });
  } finally {
    await page.close?.().catch(() => undefined);
  }

  return {
    path: cardPngPath,
    kind: 'image',
    durationSec,
    motionPreset: 'static_card',
  };
}

async function renderMotionCardScene(params: {
  scene: SignedManifestScene;
  durationSec?: number;
  sceneKey: string;
  stepIndex: number;
  totalSteps: number;
  manifestTitle: string | null;
  motionTemplate?: MotionCardTemplate;
  fontPreset?: VideoFontPreset;
  textSize?: VideoTextSize;
  accentHex?: string;
  workDir: string;
  browser: PlaywrightBrowserLike;
  execFn: ExecFileFn;
}): Promise<ProductSceneInput> {
  const {
    scene,
    durationSec,
    sceneKey,
    stepIndex,
    totalSteps,
    manifestTitle,
    motionTemplate,
    fontPreset,
    textSize,
    accentHex,
    workDir,
    browser,
    execFn,
  } = params;

  const effectiveDurationSec =
    typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0
      ? durationSec
      : scene.duration_sec;

  // Avoid duplicating spoken subtitles inside the motion card body unless rendering a structured checklist.
  const cardBody =
    motionTemplate === 'step_list_reveal'
      ? scene.narration_text || undefined
      : undefined;
  const headlineText = scene.on_screen_text || manifestTitle || 'TikTok Creator Hub';
  const promoBadgeText =
    motionTemplate === 'promo_price_drop' &&
    manifestTitle &&
    manifestTitle.trim().length > 0 &&
    manifestTitle.trim().toLowerCase() !== headlineText.trim().toLowerCase()
      ? manifestTitle.trim().slice(0, 32)
      : undefined;
  const isLastScene = stepIndex === totalSteps - 1;

  return renderHtmlFramesSceneToClip({
    durationSec: effectiveDurationSec,
    sceneKey,
    workDir,
    browser,
    execFn,
    buildHtml: ({ progress, durationSec: clipDur }) =>
      renderSafeMotionCardHtml({
        headline: headlineText,
        body: cardBody,
        badgeText: promoBadgeText,
        template: motionTemplate,
        fontPreset,
        textSize,
        accentHex,
        progress,
        durationSec: clipDur,
        stepIndex,
        totalSteps,
        isLastScene,
      }),
  });
}

async function renderStudioMediaScene(params: {
  scene: SignedManifestScene;
  imgPath: string;
  isNonVertical: boolean;
  durationSec: number;
  sceneKey: string;
  stepIndex: number;
  totalSteps: number;
  manifestTitle: string | null;
  fontPreset?: VideoFontPreset;
  textSize?: VideoTextSize;
  accentHex?: string;
  workDir: string;
  browser: PlaywrightBrowserLike;
  execFn: ExecFileFn;
}): Promise<ProductSceneInput> {
  const {
    scene,
    imgPath,
    isNonVertical,
    durationSec,
    sceneKey,
    stepIndex,
    totalSteps,
    manifestTitle,
    fontPreset,
    textSize,
    accentHex,
    workDir,
    browser,
    execFn,
  } = params;

  const imageDataUri = buildImageDataUri(imgPath);
  const headline = scene.on_screen_text.trim() || undefined;
  const badgeText =
    scene.visual_type === 'locked_product_photo' && manifestTitle?.trim()
      ? manifestTitle.trim().slice(0, 32)
      : undefined;
  const isLastScene = stepIndex === totalSteps - 1;

  return renderHtmlFramesSceneToClip({
    durationSec,
    sceneKey,
    workDir,
    browser,
    execFn,
    buildHtml: ({ progress, durationSec: clipDur }) =>
      renderStudioMediaSceneHtml({
        imageDataUri,
        isNonVertical,
        headline,
        badgeText,
        motionPreset: scene.motion_preset,
        fontPreset,
        textSize,
        accentHex,
        progress,
        durationSec: clipDur,
        stepIndex,
        totalSteps,
        isLastScene,
      }),
  });
}

async function finalizeBaseWithSubtitles(params: {
  basePath: string;
  finalPath: string;
  workDir: string;
  subtitles: SubtitleSegment[];
  subtitleStyle?: {
    fontPreset?: VideoFontPreset;
    textSize?: VideoTextSize;
    highlightColorHex?: string;
  };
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
    writeFileSync(
      assPath,
      buildTikTokAssSubtitle(params.subtitles, params.subtitleStyle),
      'utf8',
    );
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
  let browserLaunchFailed = false;
  const tryEnsureBrowser = async (): Promise<PlaywrightBrowserLike | null> => {
    if (browser) return browser;
    if (browserLaunchFailed) return null;
    try {
      browser = await launchBrowser();
      return browser;
    } catch {
      browserLaunchFailed = true;
      return null;
    }
  };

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
    const subtitleStyle = {
      fontPreset: manifest.fontPreset,
      textSize: manifest.textSize,
      highlightColorHex: manifest.subtitleColor,
    };
    let finalSubtitles: SubtitleSegment[] = sanitizeSubtitleSegments(
      manifest.subtitles ?? [],
    );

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
      writeFileSync(
        assPath,
        buildTikTokAssSubtitle(finalSubtitles, subtitleStyle),
        'utf8',
      );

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
      const vlogPath = await downloadSignedAssetWithDetectedExt(
        vlogInput.downloadUrl,
        workDir,
        'vlog-input',
        fetchFn,
        { declaredMime: vlogInput.mime_type, fallbackExt: 'mp4' },
      );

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
        subtitleStyle,
        baseUploadUrl: manifest.baseUploadUrl,
        fetchFn,
        execFn,
      });
    } else {
      let audioPath: string | null = null;
      let syncedVisualDurationsSec: number[] | null = null;
      let syncedSlotDurationsSec: number[] | null = null;

      // Synthesize per-scene edge_tts BEFORE rendering scenes so motion cards, xfade offsets,
      // and karaoke subtitles lock to exact spoken scene durations with zero timeline drift.
      if (manifest.audioMode === 'edge_tts') {
        const hasSceneNarrations =
          manifest.scenes.length > 0 &&
          manifest.scenes.some((s) => s.narration_text.trim().length > 0);

        if (hasSceneNarrations) {
          const perSceneTracks = await mapWithConcurrency(
            manifest.scenes,
            3,
            async (scene, i) => {
              const sceneText = scene.narration_text.trim();
              const fallbackDur = Math.max(
                1.8,
                Number(
                  (Number.isFinite(scene.duration_sec) && scene.duration_sec > 0
                    ? scene.duration_sec
                    : 3
                  ).toFixed(2),
                ),
              );

              if (!sceneText) {
                return {
                  path: null as string | null,
                  slotDurationSec: fallbackDur,
                  wordTimings: [] as WordTiming[],
                  succeeded: false,
                };
              }

              const sceneTtsDir = path.join(workDir, `tts-scene-${i}`);
              mkdirSync(sceneTtsDir, { recursive: true });
              const premiumRes = manifest.ttsProvider
                ? await synthesizeWithPremiumTts(
                    sceneText,
                    manifest.ttsProvider,
                    sceneTtsDir,
                    { fetchFn, execFileFn: execFn },
                  )
                : null;
              const geminiRes =
                !premiumRes && manifest.geminiTts
                  ? await synthesizeWithGeminiTts(
                      sceneText,
                      {
                        apiKey: manifest.geminiTts.apiKey,
                        model: manifest.geminiTts.model,
                        voiceId: manifest.voiceId,
                        voiceName: manifest.geminiTts.voiceName,
                      },
                      sceneTtsDir,
                      { fetchFn, execFileFn: execFn },
                    )
                  : null;
              const ttsRes =
                premiumRes ??
                geminiRes ??
                (await synthesizeTts(sceneText, manifest.voiceId, sceneTtsDir, {
                  execFileFn: execFn,
                }));
              if ('audioPath' in ttsRes) {
                const audioMeta = await probeVideoMeta(ttsRes.audioPath, execFn);
                const maxWordSec =
                  ttsRes.wordTimings.length > 0
                    ? Math.max(...ttsRes.wordTimings.map((w) => w.end_ms)) / 1000
                    : 0;
                const spokenSec =
                  audioMeta.durationSec > 0
                    ? audioMeta.durationSec
                    : maxWordSec > 0
                      ? maxWordSec
                      : fallbackDur;
                const breathPad = i < manifest.scenes.length - 1 ? 0.3 : 0.25;
                const slotDurationSec = Math.max(
                  1.8,
                  Number((spokenSec + breathPad).toFixed(2)),
                );
                return {
                  path: ttsRes.audioPath,
                  slotDurationSec,
                  wordTimings: ttsRes.wordTimings,
                  succeeded: true,
                };
              }
              return {
                path: null as string | null,
                slotDurationSec: fallbackDur,
                wordTimings: [] as WordTiming[],
                succeeded: false,
              };
            },
          );
          const anySceneTtsSucceeded = perSceneTracks.some((t) => t.succeeded);

          if (anySceneTtsSucceeded) {
            const slotDurs = perSceneTracks.map((t) => t.slotDurationSec);
            const xfadeDur = computeSafeTransitionDuration(
              slotDurs,
              manifest.transitionPreset,
            );
            syncedSlotDurationsSec = slotDurs;
            syncedVisualDurationsSec = slotDurs.map((slotDur, idx) =>
              Number(
                (
                  slotDur + (idx < slotDurs.length - 1 ? xfadeDur : 0)
                ).toFixed(2),
              ),
            );

            const syncedAudioPath = path.join(workDir, 'voiceover-synced.m4a');
            const concatInputs: SyncedAudioTrackInput[] = perSceneTracks.map(
              (t) => ({
                path: t.path,
                slotDurationSec: t.slotDurationSec,
              }),
            );
            await execFn(
              'ffmpeg',
              buildConcatAudioTracksArgs(concatInputs, syncedAudioPath),
              { shell: false },
            );
            audioPath = syncedAudioPath;

            if (finalSubtitles.length === 0) {
              const syncedSubs: SubtitleSegment[] = [];
              let cursorMs = 0;
              for (let i = 0; i < manifest.scenes.length; i++) {
                const track = perSceneTracks[i];
                const slotMs = Math.round(track.slotDurationSec * 1000);
                if (track.wordTimings.length > 0) {
                  const shiftedWords: WordTiming[] = track.wordTimings.map((w) => ({
                    word: w.word,
                    start_ms: cursorMs + w.start_ms,
                    end_ms: cursorMs + w.end_ms,
                  }));
                  syncedSubs.push(
                    ...groupWordTimingsIntoSegments(shiftedWords, {
                      startIndex: syncedSubs.length,
                    }),
                  );
                } else {
                  const sceneText = manifest.scenes[i].narration_text.trim();
                  if (sceneText) {
                    syncedSubs.push(
                      ...chunkPlainTextIntoTimedSegments(
                        sceneText,
                        cursorMs,
                        cursorMs + Math.max(400, slotMs - 200),
                        { startIndex: syncedSubs.length },
                      ),
                    );
                  }
                }
                cursorMs += slotMs;
              }
              if (syncedSubs.length > 0) {
                finalSubtitles = syncedSubs;
              }
            }
          }
        } else if (manifest.voiceoverScript?.trim()) {
          const scriptText = manifest.voiceoverScript.trim();
          const premiumResult = manifest.ttsProvider
            ? await synthesizeWithPremiumTts(
                scriptText,
                manifest.ttsProvider,
                workDir,
                { fetchFn, execFileFn: execFn },
              )
            : null;
          const geminiResult =
            !premiumResult && manifest.geminiTts
              ? await synthesizeWithGeminiTts(
                  scriptText,
                  {
                    apiKey: manifest.geminiTts.apiKey,
                    model: manifest.geminiTts.model,
                    voiceId: manifest.voiceId,
                    voiceName: manifest.geminiTts.voiceName,
                  },
                  workDir,
                  { fetchFn, execFileFn: execFn },
                )
              : null;
          const ttsResult =
            premiumResult ??
            geminiResult ??
            (await synthesizeTts(scriptText, manifest.voiceId, workDir, {
              execFileFn: execFn,
            }));
          if ('audioPath' in ttsResult) {
            audioPath = ttsResult.audioPath;
            if (finalSubtitles.length === 0 && ttsResult.wordTimings.length > 0) {
              finalSubtitles = groupWordTimingsIntoSegments(ttsResult.wordTimings);
            }
          }
        }
      }

      // Pre-launch Playwright once before concurrent scene processing to avoid double launches.
      const hasMandatoryMotionCard = manifest.scenes.some(
        (s) => s.visual_type === 'html_motion_card' || !s.downloadUrl,
      );
      const hasImageStudioScene = manifest.scenes.some(
        (s) =>
          s.visual_type !== 'user_clip' &&
          s.visual_type !== 'html_motion_card' &&
          Boolean(s.downloadUrl),
      );
      if (hasMandatoryMotionCard && !browser) {
        browser = await launchBrowser();
      } else if (hasImageStudioScene) {
        await tryEnsureBrowser();
      }

      const sceneInputs: ProductSceneInput[] = await mapWithConcurrency(
        manifest.scenes,
        2,
        async (scene, i) => {
          const effectiveDurationSec =
            syncedVisualDurationsSec?.[i] ?? scene.duration_sec;
          const needsMotionCard =
            scene.visual_type === 'html_motion_card' || !scene.downloadUrl;

          if (needsMotionCard) {
            return renderMotionCardScene({
              scene,
              durationSec: effectiveDurationSec,
              sceneKey: String(i),
              stepIndex: i,
              totalSteps: manifest.scenes.length,
              manifestTitle: manifest.title,
              motionTemplate: manifest.motionTemplate,
              fontPreset: manifest.fontPreset,
              textSize: manifest.textSize,
              accentHex: manifest.accentColor,
              workDir,
              browser: browser!,
              execFn,
            });
          }

          if (scene.visual_type === 'user_clip') {
            const clipPath = await downloadSignedAssetWithDetectedExt(
              scene.downloadUrl!,
              workDir,
              `scene-${i}`,
              fetchFn,
              { fallbackExt: 'mp4' },
            );
            const clipMeta = await probeVideoMeta(clipPath, execFn);
            return {
              path: clipPath,
              kind: 'video',
              durationSec: effectiveDurationSec,
              motionPreset: scene.motion_preset,
              hasAudio: clipMeta.hasAudio,
            };
          }

          const imgPath = await downloadSignedAssetWithDetectedExt(
            scene.downloadUrl!,
            workDir,
            `scene-${i}`,
            fetchFn,
            { fallbackExt: 'jpg' },
          );
          const imgMeta = await probeVideoMeta(imgPath, execFn);
          // Frame ANY non-vertical image (4:5, 1:1, 4:3, 16:9) inside a blurred studio backdrop
          // so product packaging and text specs are never side-cropped on 9:16 TikTok screens.
          const isNonVertical =
            imgMeta.width > 0 &&
            imgMeta.height > 0 &&
            imgMeta.width / imgMeta.height > 0.65;
          if (browser) {
            return renderStudioMediaScene({
              scene,
              imgPath,
              isNonVertical,
              durationSec: effectiveDurationSec,
              sceneKey: String(i),
              stepIndex: i,
              totalSteps: manifest.scenes.length,
              manifestTitle: manifest.title,
              fontPreset: manifest.fontPreset,
              textSize: manifest.textSize,
              accentHex: manifest.accentColor,
              workDir,
              browser,
              execFn,
            });
          }
          return {
            path: imgPath,
            kind: 'image',
            durationSec: effectiveDurationSec,
            motionPreset: scene.motion_preset,
            blurBackdrop: isNonVertical,
          };
        },
      );

      if (sceneInputs.length === 0) {
        if (!browser) {
          browser = await launchBrowser();
        }
        const fallbackCard = await renderMotionCardScene({
          scene: {
            id: 'fallback',
            scene_index: 0,
            duration_sec: 4,
            narration_text: manifest.voiceoverScript ?? '',
            on_screen_text: manifest.hookText ?? manifest.title ?? 'Promo',
            visual_type: 'html_motion_card',
            motion_preset: 'static_card',
            downloadUrl: null,
          },
          sceneKey: 'fallback',
          stepIndex: 0,
          totalSteps: 1,
          manifestTitle: manifest.title,
          motionTemplate: manifest.motionTemplate,
          fontPreset: manifest.fontPreset,
          textSize: manifest.textSize,
          accentHex: manifest.accentColor,
          workDir,
          browser,
          execFn,
        });
        sceneInputs.push(fallbackCard);
      }

      if (manifest.audioMode === 'creator_voice_note') {
        const voiceInput = manifest.inputs.find(
          (i) => i.input_type === 'voice_note_audio',
        );
        if (voiceInput) {
          audioPath = await downloadSignedAssetWithDetectedExt(
            voiceInput.downloadUrl,
            workDir,
            'voice-note',
            fetchFn,
            { declaredMime: voiceInput.mime_type, fallbackExt: 'm4a' },
          );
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
        finalSubtitles = buildFallbackSceneSubtitles(
          manifest.scenes,
          syncedSlotDurationsSec ?? undefined,
        );
      }
      finalSubtitles = sanitizeSubtitleSegments(finalSubtitles);

      await execFn(
        'ffmpeg',
        buildProductPromoArgs({
          imagePaths: sceneInputs.map((s) => s.path),
          durationsSec: sceneInputs.map((s) => s.durationSec),
          sceneInputs,
          transitionPreset: manifest.transitionPreset,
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
        subtitleStyle,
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

    finalSubtitles = sanitizeSubtitleSegments(finalSubtitles);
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

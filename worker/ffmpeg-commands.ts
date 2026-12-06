export type ProductAudioMode =
  | 'silent_or_native'
  | 'edge_tts'
  | 'creator_voice_note';

export type SceneMotionPreset =
  | 'zoom_in'
  | 'zoom_out'
  | 'pan_left'
  | 'pan_right'
  | 'static_card';

export const SCENE_TRANSITION_PRESETS = [
  'cut',
  'fade',
  'slideleft',
  'wipeleft',
] as const;

export type SceneTransitionPreset = (typeof SCENE_TRANSITION_PRESETS)[number];

export interface ProductSceneInput {
  path: string;
  kind?: 'image' | 'video';
  durationSec: number;
  motionPreset?: SceneMotionPreset;
  blurBackdrop?: boolean;
  hasAudio?: boolean;
}

export interface ProductRenderOpts {
  imagePaths: string[];
  durationsSec: number[];
  sceneInputs?: ProductSceneInput[];
  motionPresets?: SceneMotionPreset[];
  blurBackdropFlags?: boolean[];
  transitionPreset?: SceneTransitionPreset;
  transitionDurationSec?: number;
  audioMode: ProductAudioMode;
  audioPath?: string | null;
  assPath?: string | null;
  enableAmbientBgm?: boolean;
  outputPath: string;
  fps?: number;
}

export interface KeepSegment {
  start: number;
  end: number;
}

export interface VlogRenderOpts {
  inputPath: string;
  assPath?: string | null;
  keepSegments: KeepSegment[];
  outputPath: string;
  hasAudio?: boolean;
  fps?: number;
}

export interface SubtitleOnlyOpts {
  baseVideoPath: string;
  assPath: string;
  outputPath: string;
}

export interface SyncedAudioTrackInput {
  path: string | null;
  slotDurationSec: number;
}

/**
 * Computes the safe FFmpeg `xfade` transition duration for a sequence of scene durations,
 * returning `0` when transitions are disabled (`cut` or fewer than 2 scenes).
 */
export function computeSafeTransitionDuration(
  durationsSec: number[],
  transitionPreset?: SceneTransitionPreset,
  transitionDurationSec?: number,
): number {
  const requested = transitionPreset ?? 'cut';
  const useXfade =
    durationsSec.length >= 2 &&
    requested !== 'cut' &&
    (SCENE_TRANSITION_PRESETS as readonly string[]).includes(requested);
  if (!useXfade) {
    return 0;
  }

  const rawTransitionDur =
    typeof transitionDurationSec === 'number' &&
    Number.isFinite(transitionDurationSec) &&
    transitionDurationSec > 0
      ? transitionDurationSec
      : 0.4;

  const minSceneDuration = Math.min(...durationsSec);
  return Number(
    Math.min(rawTransitionDur, Math.max(0.15, minSceneDuration * 0.4)).toFixed(3),
  );
}

const WIDTH = 1080;
const HEIGHT = 1920;
const DEFAULT_FPS = 30;

function assertSafeFilePath(filePath: string, label: string): string {
  const trimmed = typeof filePath === 'string' ? filePath.trim() : '';
  if (!trimmed || /[\0\r\n]/.test(trimmed)) {
    throw new Error(`Invalid ${label} file path`);
  }
  return trimmed;
}

function assertPositiveDuration(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${label} duration: ${value}`);
  }
  return Math.max(0.5, Number(value.toFixed(3)));
}

/**
 * Escapes a filesystem path for safe embedding inside FFmpeg filtergraph options (e.g. `ass=...`).
 */
export function escapeFfmpegFilterPath(filePath: string): string {
  const safe = assertSafeFilePath(filePath, 'filter');
  return safe
    .replaceAll('\\', '/')
    .replaceAll(':', '\\:')
    .replaceAll("'", "\\'")
    .replaceAll(',', '\\,')
    .replaceAll(';', '\\;')
    .replaceAll('[', '\\[')
    .replaceAll(']', '\\]');
}

function buildZoompanFilter(
  preset: SceneMotionPreset,
  frames: number,
  fps: number,
): string {
  const maxFrames = Math.max(1, frames);
  switch (preset) {
    case 'static_card':
      return `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,crop=${WIDTH}:${HEIGHT},setsar=1,fps=${fps},format=yuv420p`;
    case 'zoom_out':
      return `scale=${WIDTH * 2}:${HEIGHT * 2}:force_original_aspect_ratio=increase,crop=${WIDTH * 2}:${HEIGHT * 2},zoompan=z='max(1.0,1.12-0.001*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${maxFrames}:s=${WIDTH}x${HEIGHT}:fps=${fps},setsar=1,format=yuv420p`;
    case 'pan_left':
      return `scale=${WIDTH * 2}:${HEIGHT * 2}:force_original_aspect_ratio=increase,crop=${WIDTH * 2}:${HEIGHT * 2},zoompan=z='1.10':x='max(0,(iw-iw/zoom)*(1-on/${maxFrames}))':y='ih/2-(ih/zoom/2)':d=${maxFrames}:s=${WIDTH}x${HEIGHT}:fps=${fps},setsar=1,format=yuv420p`;
    case 'pan_right':
      return `scale=${WIDTH * 2}:${HEIGHT * 2}:force_original_aspect_ratio=increase,crop=${WIDTH * 2}:${HEIGHT * 2},zoompan=z='1.10':x='min(iw-iw/zoom,(iw-iw/zoom)*(on/${maxFrames}))':y='ih/2-(ih/zoom/2)':d=${maxFrames}:s=${WIDTH}x${HEIGHT}:fps=${fps},setsar=1,format=yuv420p`;
    case 'zoom_in':
    default:
      return `scale=${WIDTH * 2}:${HEIGHT * 2}:force_original_aspect_ratio=increase,crop=${WIDTH * 2}:${HEIGHT * 2},zoompan=z='min(1.12,1.0+0.001*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${maxFrames}:s=${WIDTH}x${HEIGHT}:fps=${fps},setsar=1,format=yuv420p`;
  }
}

function normalizeProductSceneInputs(
  opts: ProductRenderOpts,
): ProductSceneInput[] {
  if (opts.sceneInputs && opts.sceneInputs.length > 0) {
    return opts.sceneInputs.map((item) => ({
      path: assertSafeFilePath(item.path, 'scene'),
      kind: item.kind ?? 'image',
      durationSec: assertPositiveDuration(item.durationSec, 'scene'),
      motionPreset: item.motionPreset ?? 'zoom_in',
      blurBackdrop: Boolean(item.blurBackdrop),
      hasAudio: Boolean(item.hasAudio),
    }));
  }

  if (opts.imagePaths.length === 0) {
    throw new Error('At least one visual scene input is required');
  }
  if (opts.imagePaths.length !== opts.durationsSec.length) {
    throw new Error('imagePaths and durationsSec lengths must match');
  }

  return opts.imagePaths.map((imgPath, i) => ({
    path: assertSafeFilePath(imgPath, `image[${i}]`),
    kind: 'image' as const,
    durationSec: assertPositiveDuration(opts.durationsSec[i], `duration[${i}]`),
    motionPreset: opts.motionPresets?.[i] ?? 'zoom_in',
    blurBackdrop: Boolean(opts.blurBackdropFlags?.[i]),
    hasAudio: false,
  }));
}

/**
 * Builds shell-safe `ffmpeg` argument arrays for `product_promo` and `faceless_ai`
 * 1080x1920 H.264 CRF 23 renders with Ken Burns motion, optional blurred 9:16 backdrop,
 * optional voiceover/loudnorm, native clip audio or silent `anullsrc` fallback, and optional `.ass` karaoke burn-in.
 */
export function buildProductPromoArgs(opts: ProductRenderOpts): string[] {
  const scenes = normalizeProductSceneInputs(opts);
  const outputPath = assertSafeFilePath(opts.outputPath, 'output');
  const fps =
    typeof opts.fps === 'number' && Number.isFinite(opts.fps) && opts.fps > 0
      ? Math.round(opts.fps)
      : DEFAULT_FPS;
  const safeAudioPath = opts.audioPath
    ? assertSafeFilePath(opts.audioPath, 'audio')
    : null;
  const safeAssPath = opts.assPath
    ? escapeFfmpegFilterPath(opts.assPath)
    : null;

  const preserveNativeClipAudio =
    opts.audioMode === 'silent_or_native' &&
    !safeAudioPath &&
    scenes.some((s) => s.kind === 'video' && s.hasAudio);

  const args: string[] = ['-y'];
  const filterSteps: string[] = [];
  const concatLabels: string[] = [];
  const audioLabels: string[] = [];

  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    if (scene.kind === 'video') {
      args.push('-t', String(scene.durationSec), '-i', scene.path);
      filterSteps.push(
        `[${i}:v]scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,crop=${WIDTH}:${HEIGHT},setsar=1,fps=${fps},format=yuv420p[v${i}]`,
      );
    } else {
      const motionPreset = scene.motionPreset ?? 'zoom_in';
      const needsLoopedInput =
        Boolean(scene.blurBackdrop) || motionPreset === 'static_card';
      if (needsLoopedInput) {
        args.push('-loop', '1', '-t', String(scene.durationSec), '-i', scene.path);
      } else {
        args.push('-i', scene.path);
      }
      if (scene.blurBackdrop) {
        filterSteps.push(
          `[${i}:v]split[bg${i}][fg${i}];[bg${i}]scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,crop=${WIDTH}:${HEIGHT},boxblur=24:6,eq=brightness=-0.14:saturation=0.9[blurred${i}];[fg${i}]scale=1000:1240:force_original_aspect_ratio=decrease[scaled${i}];[blurred${i}][scaled${i}]overlay=(W-w)/2:(H-h-180)/2,setsar=1,fps=${fps},format=yuv420p[v${i}]`,
        );
      } else {
        const frames = Math.max(15, Math.round(scene.durationSec * fps));
        filterSteps.push(
          `[${i}:v]${buildZoompanFilter(motionPreset, frames, fps)}[v${i}]`,
        );
      }
    }
    concatLabels.push(`[v${i}]`);
  }

  let audioInputIndex: number | null = null;
  if (safeAudioPath) {
    audioInputIndex = scenes.length;
    args.push('-i', safeAudioPath);
  } else if (!preserveNativeClipAudio) {
    audioInputIndex = scenes.length;
    args.push(
      '-f',
      'lavfi',
      '-i',
      'anullsrc=channel_layout=stereo:sample_rate=44100',
    );
  }

  const requestedTransition = opts.transitionPreset ?? 'cut';
  const safeTransitionDur = computeSafeTransitionDuration(
    scenes.map((s) => s.durationSec),
    requestedTransition,
    opts.transitionDurationSec,
  );
  const useXfade = safeTransitionDur > 0;

  const videoConcatOut = safeAssPath ? '[vcat]' : '[vout]';
  if (useXfade) {
    let prevLabel = concatLabels[0];
    let cumulativeDuration = scenes[0].durationSec;
    for (let i = 1; i < scenes.length; i++) {
      const offset = Number(
        Math.max(0.05, cumulativeDuration - safeTransitionDur).toFixed(3),
      );
      const outLabel =
        i === scenes.length - 1 ? videoConcatOut : `[vxf${i}]`;
      filterSteps.push(
        `${prevLabel}${concatLabels[i]}xfade=transition=${requestedTransition}:duration=${safeTransitionDur}:offset=${offset}${outLabel}`,
      );
      prevLabel = outLabel;
      cumulativeDuration = offset + scenes[i].durationSec;
    }
  } else {
    filterSteps.push(
      `${concatLabels.join('')}concat=n=${scenes.length}:v=1:a=0${videoConcatOut}`,
    );
  }
  if (safeAssPath) {
    filterSteps.push(`[vcat]ass=${safeAssPath}[vout]`);
  }

  if (safeAudioPath && audioInputIndex !== null) {
    const useAmbientBgm =
      (opts.audioMode === 'edge_tts' || opts.audioMode === 'creator_voice_note') &&
      opts.enableAmbientBgm !== false;

    if (useAmbientBgm) {
      const voicePrep =
        opts.audioMode === 'creator_voice_note'
          ? `[${audioInputIndex}:a]loudnorm=I=-14:TP=-1.5:LRA=11[voice]`
          : `[${audioInputIndex}:a]anull[voice]`;
      filterSteps.push(
        `${voicePrep};sine=frequency=220:sample_rate=44100[bgm1];sine=frequency=330:sample_rate=44100[bgm2];[bgm1][bgm2]amix=inputs=2:duration=longest:normalize=0,lowpass=f=420,volume=0.045,afade=t=in:st=0:d=0.8[bgm];[voice][bgm]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,apad[aout]`,
      );
    } else {
      const audioFilter =
        opts.audioMode === 'creator_voice_note'
          ? `[${audioInputIndex}:a]loudnorm=I=-14:TP=-1.5:LRA=11,apad[aout]`
          : `[${audioInputIndex}:a]apad[aout]`;
      filterSteps.push(audioFilter);
    }
  } else if (preserveNativeClipAudio) {
    const audioFormat =
      'aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo';
    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i];
      if (scene.kind === 'video' && scene.hasAudio) {
        filterSteps.push(
          `[${i}:a]atrim=start=0:end=${scene.durationSec},asetpts=PTS-STARTPTS,${audioFormat}[a${i}]`,
        );
      } else {
        filterSteps.push(
          `anullsrc=channel_layout=stereo:sample_rate=44100,atrim=start=0:end=${scene.durationSec},asetpts=PTS-STARTPTS,${audioFormat}[a${i}]`,
        );
      }
      audioLabels.push(`[a${i}]`);
    }
    if (useXfade) {
      let prevAudioLabel = audioLabels[0];
      for (let i = 1; i < audioLabels.length; i++) {
        const outAudioLabel =
          i === audioLabels.length - 1 ? '[acat]' : `[axf${i}]`;
        filterSteps.push(
          `${prevAudioLabel}${audioLabels[i]}acrossfade=d=${safeTransitionDur}:c1=tri:c2=tri${outAudioLabel}`,
        );
        prevAudioLabel = outAudioLabel;
      }
    } else {
      filterSteps.push(
        `${audioLabels.join('')}concat=n=${scenes.length}:v=0:a=1[acat]`,
      );
    }
    filterSteps.push('[acat]loudnorm=I=-14:TP=-1.5:LRA=11[aout]');
  } else if (audioInputIndex !== null) {
    filterSteps.push(`[${audioInputIndex}:a]anull[aout]`);
  }

  args.push(
    '-filter_complex',
    filterSteps.join(';'),
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-crf',
    '23',
    '-preset',
    'veryfast',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-shortest',
    '-movflags',
    '+faststart',
    outputPath,
  );

  return args;
}

export interface FrameSequenceOpts {
  framesPattern: string;
  fps?: number;
  outputPath: string;
}

/**
 * Builds shell-safe `ffmpeg` arguments to encode deterministic PNG motion frames
 * into a 1080x1920 H.264 `yuv420p` intermediate clip for kinetic motion cards.
 */
export function buildFrameSequenceToMp4Args(opts: FrameSequenceOpts): string[] {
  const safePattern = assertSafeFilePath(opts.framesPattern, 'framesPattern');
  const safeOutput = assertSafeFilePath(opts.outputPath, 'output');
  const fps =
    typeof opts.fps === 'number' && Number.isFinite(opts.fps) && opts.fps > 0
      ? Math.round(opts.fps)
      : DEFAULT_FPS;

  return [
    '-y',
    '-framerate',
    String(fps),
    '-i',
    safePattern,
    '-vf',
    `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,crop=${WIDTH}:${HEIGHT},setsar=1,format=yuv420p`,
    '-c:v',
    'libx264',
    '-crf',
    '20',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-an',
    safeOutput,
  ];
}

/**
 * Builds shell-safe `ffmpeg` args for `silencedetect` pass on a full vlog recording.
 */
export function buildSilenceDetectArgs(
  inputPath: string,
  opts?: { noiseDb?: number; minSilenceSec?: number },
): string[] {
  const safeInput = assertSafeFilePath(inputPath, 'input');
  const noiseDb =
    typeof opts?.noiseDb === 'number' && Number.isFinite(opts.noiseDb)
      ? opts.noiseDb
      : -32;
  const minSilenceSec =
    typeof opts?.minSilenceSec === 'number' &&
    Number.isFinite(opts.minSilenceSec) &&
    opts.minSilenceSec > 0
      ? opts.minSilenceSec
      : 0.6;

  return [
    '-i',
    safeInput,
    '-af',
    `silencedetect=noise=${noiseDb}dB:d=${minSilenceSec}`,
    '-f',
    'null',
    '-',
  ];
}

/**
 * Computes speech keep-segments from FFmpeg `silencedetect` stderr output,
 * leaving small natural breath padding around spoken chunks.
 */
export function computeKeepSegmentsFromSilence(
  silenceStderr: string,
  totalDurationSec: number,
  opts?: { padSec?: number; minSegmentSec?: number },
): KeepSegment[] {
  const total =
    Number.isFinite(totalDurationSec) && totalDurationSec > 0
      ? totalDurationSec
      : 0;
  if (total <= 0) {
    return [];
  }

  const padSec =
    typeof opts?.padSec === 'number' && opts.padSec >= 0 ? opts.padSec : 0.12;
  const minSegmentSec =
    typeof opts?.minSegmentSec === 'number' && opts.minSegmentSec > 0
      ? opts.minSegmentSec
      : 0.25;

  const silences: Array<{ start: number; end: number }> = [];
  let pendingStart: number | null = null;

  for (const line of silenceStderr.split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*(-?\d+(?:\.\d+)?)/);
    if (startMatch) {
      pendingStart = Math.max(0, Number(startMatch[1]));
      continue;
    }
    const endMatch = line.match(/silence_end:\s*(-?\d+(?:\.\d+)?)/);
    if (endMatch) {
      const endVal = Math.min(total, Math.max(0, Number(endMatch[1])));
      const startVal = pendingStart ?? 0;
      if (endVal > startVal) {
        silences.push({ start: startVal, end: endVal });
      }
      pendingStart = null;
    }
  }

  if (pendingStart !== null && total > pendingStart) {
    silences.push({ start: pendingStart, end: total });
  }

  if (silences.length === 0) {
    return [{ start: 0, end: Number(total.toFixed(3)) }];
  }

  const kept: KeepSegment[] = [];
  let cursor = 0;

  for (const s of silences) {
    const segStart = Math.max(0, cursor);
    const segEnd = Math.min(total, s.start + padSec);
    if (segEnd - segStart >= minSegmentSec) {
      kept.push({
        start: Number(segStart.toFixed(3)),
        end: Number(segEnd.toFixed(3)),
      });
    }
    cursor = Math.max(cursor, s.end - padSec);
  }

  if (total - cursor >= minSegmentSec) {
    kept.push({
      start: Number(Math.max(0, cursor).toFixed(3)),
      end: Number(total.toFixed(3)),
    });
  }

  return kept.length > 0 ? kept : [{ start: 0, end: Number(total.toFixed(3)) }];
}

/**
 * Builds shell-safe `ffmpeg` argument arrays for `vlog_affiliate` auto-trim,
 * `loudnorm` (-14 LUFS), 1080x1920 9:16 crop, and optional `.ass` karaoke subtitles.
 */
export function buildVlogAutoTrimArgs(opts: VlogRenderOpts): string[] {
  const safeInput = assertSafeFilePath(opts.inputPath, 'input');
  const safeOutput = assertSafeFilePath(opts.outputPath, 'output');
  const safeAssPath = opts.assPath
    ? escapeFfmpegFilterPath(opts.assPath)
    : null;
  const hasAudio = opts.hasAudio !== false;
  const fps =
    typeof opts.fps === 'number' && Number.isFinite(opts.fps) && opts.fps > 0
      ? Math.round(opts.fps)
      : DEFAULT_FPS;

  const validSegments = opts.keepSegments.filter(
    (s) =>
      Number.isFinite(s.start) &&
      Number.isFinite(s.end) &&
      s.start >= 0 &&
      s.end > s.start,
  );

  const args: string[] = ['-y', '-i', safeInput];
  if (!hasAudio) {
    args.push(
      '-f',
      'lavfi',
      '-i',
      'anullsrc=channel_layout=stereo:sample_rate=44100',
    );
  }

  const filterSteps: string[] = [];

  if (validSegments.length > 0) {
    const vLabels: string[] = [];
    const aLabels: string[] = [];
    for (let i = 0; i < validSegments.length; i++) {
      const seg = validSegments[i];
      const start = seg.start.toFixed(3);
      const end = seg.end.toFixed(3);
      filterSteps.push(
        `[0:v]trim=start=${start}:end=${end},setpts=PTS-STARTPTS[v${i}]`,
      );
      vLabels.push(`[v${i}]`);
      if (hasAudio) {
        filterSteps.push(
          `[0:a]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS[a${i}]`,
        );
        aLabels.push(`[a${i}]`);
      }
    }
    if (hasAudio) {
      const interleaved = vLabels.map((v, i) => `${v}${aLabels[i]}`).join('');
      filterSteps.push(
        `${interleaved}concat=n=${validSegments.length}:v=1:a=1[vcat][acat]`,
      );
    } else {
      filterSteps.push(
        `${vLabels.join('')}concat=n=${validSegments.length}:v=1:a=0[vcat]`,
      );
      filterSteps.push('[1:a]anull[acat]');
    }
  } else {
    filterSteps.push('[0:v]null[vcat]');
    filterSteps.push(hasAudio ? '[0:a]anull[acat]' : '[1:a]anull[acat]');
  }

  const assFilter = safeAssPath ? `,ass=${safeAssPath}` : '';
  filterSteps.push(
    `[vcat]scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,crop=${WIDTH}:${HEIGHT},setsar=1,fps=${fps},format=yuv420p${assFilter}[vout]`,
  );
  filterSteps.push('[acat]loudnorm=I=-14:TP=-1.5:LRA=11[aout]');

  args.push(
    '-filter_complex',
    filterSteps.join(';'),
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-crf',
    '23',
    '-preset',
    'veryfast',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-shortest',
    '-movflags',
    '+faststart',
    safeOutput,
  );

  return args;
}

/**
 * Builds shell-safe `ffmpeg` args to pad/trim per-scene voiceover clips (or insert
 * silence slots when a scene has no audio) to exact visual slot durations, concatenate
 * them seamlessly, and normalize output loudness to -14 LUFS for TikTok.
 */
export function buildConcatAudioTracksArgs(
  tracks: SyncedAudioTrackInput[],
  outputPath: string,
): string[] {
  if (tracks.length === 0) {
    throw new Error('At least one audio track slot is required');
  }
  const safeOutput = assertSafeFilePath(outputPath, 'output');
  const audioFormat =
    'aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo';

  const args: string[] = ['-y'];
  const filterSteps: string[] = [];
  const labels: string[] = [];
  let nextInputIdx = 0;

  for (let i = 0; i < tracks.length; i++) {
    const slotDur = assertPositiveDuration(
      tracks[i].slotDurationSec,
      `audioSlot[${i}]`,
    );
    const trackPath = tracks[i].path
      ? assertSafeFilePath(tracks[i].path!, `audioTrack[${i}]`)
      : null;

    if (trackPath) {
      const idx = nextInputIdx++;
      args.push('-i', trackPath);
      filterSteps.push(
        `[${idx}:a]apad,atrim=start=0:end=${slotDur},asetpts=PTS-STARTPTS,${audioFormat}[a${i}]`,
      );
    } else {
      filterSteps.push(
        `anullsrc=channel_layout=stereo:sample_rate=44100,atrim=start=0:end=${slotDur},asetpts=PTS-STARTPTS,${audioFormat}[a${i}]`,
      );
    }
    labels.push(`[a${i}]`);
  }

  if (labels.length === 1) {
    filterSteps.push(`${labels[0]}loudnorm=I=-14:TP=-1.5:LRA=11[aout]`);
  } else {
    filterSteps.push(
      `${labels.join('')}concat=n=${labels.length}:v=0:a=1[acat]`,
    );
    filterSteps.push('[acat]loudnorm=I=-14:TP=-1.5:LRA=11[aout]');
  }

  args.push(
    '-filter_complex',
    filterSteps.join(';'),
    '-map',
    '[aout]',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    safeOutput,
  );
  return args;
}

/**
 * Builds shell-safe `ffmpeg` argument arrays for fast `subtitle_only` re-renders
 * copying the existing audio stream (`-c:a copy`) while burning updated `.ass` subtitles.
 */
export function buildSubtitleOnlyArgs(opts: SubtitleOnlyOpts): string[] {
  const safeBase = assertSafeFilePath(opts.baseVideoPath, 'baseVideo');
  const safeAss = escapeFfmpegFilterPath(opts.assPath);
  const safeOutput = assertSafeFilePath(opts.outputPath, 'output');

  return [
    '-y',
    '-i',
    safeBase,
    '-vf',
    `ass=${safeAss}`,
    '-c:v',
    'libx264',
    '-crf',
    '23',
    '-preset',
    'veryfast',
    '-c:a',
    'copy',
    '-movflags',
    '+faststart',
    safeOutput,
  ];
}

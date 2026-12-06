import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const VOICE_ID_RE = /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9]+Neural$/;
const DEFAULT_VOICE_ID = 'id-ID-GadisNeural';
const RATE_RE = /^[+-]?\d{1,2}%$/;
const DEFAULT_SPEECH_RATE = '+8%';

export interface WordTiming {
  word: string;
  start_ms: number;
  end_ms: number;
}

export type EdgeTtsResult =
  | { audioPath: string; wordTimings: WordTiming[] }
  | { fallbackCaptionOnly: true };

export type ExecFileFn = (
  cmd: string,
  args: string[],
  opts: { shell: boolean; timeout?: number; maxBuffer?: number },
) => Promise<{ stdout: string; stderr: string }>;

export interface EdgeTtsDeps {
  execFileFn?: ExecFileFn;
  timeoutMs?: number;
  rate?: string;
}

function defaultExecFile(
  cmd: string,
  args: string[],
  opts: { shell: boolean; timeout?: number; maxBuffer?: number },
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(cmd, args, {
    shell: false,
    timeout: opts.timeout,
    maxBuffer: opts.maxBuffer,
    encoding: 'utf8',
  });
}

function parseTimestampToMs(raw: string): number {
  const normalized = raw.trim().replace(',', '.');
  const parts = normalized.split(':');
  if (parts.length === 2) {
    const [minStr, secStr] = parts;
    const min = Number(minStr);
    const sec = Number(secStr);
    if (!Number.isFinite(min) || !Number.isFinite(sec)) {
      return 0;
    }
    return Math.max(0, Math.round((min * 60 + sec) * 1000));
  }
  if (parts.length === 3) {
    const [hrStr, minStr, secStr] = parts;
    const hr = Number(hrStr);
    const min = Number(minStr);
    const sec = Number(secStr);
    if (!Number.isFinite(hr) || !Number.isFinite(min) || !Number.isFinite(sec)) {
      return 0;
    }
    return Math.max(0, Math.round((hr * 3600 + min * 60 + sec) * 1000));
  }
  return 0;
}

function distributeWordsInCue(
  cueText: string,
  startMs: number,
  endMs: number,
): WordTiming[] {
  const words = cueText
    .replace(/<[^>]+>/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);

  if (words.length === 0) {
    return [];
  }

  const safeStart = Math.max(0, Math.round(startMs));
  const safeEnd = Math.max(safeStart + words.length * 10, Math.round(endMs));
  const totalMs = safeEnd - safeStart;
  const perWord = Math.floor(totalMs / words.length);
  let remainder = totalMs - perWord * words.length;

  let cursor = safeStart;
  return words.map((word) => {
    const extra = remainder > 0 ? 1 : 0;
    if (remainder > 0) remainder -= 1;
    const nextEnd = cursor + perWord + extra;
    const item: WordTiming = {
      word,
      start_ms: cursor,
      end_ms: nextEnd,
    };
    cursor = nextEnd;
    return item;
  });
}

/**
 * Parses WebVTT or SRT subtitle output from `edge-tts --write-subtitles` into word-level timings.
 */
export function parseEdgeTtsSubtitles(rawSubtitleText: string): WordTiming[] {
  const blocks = rawSubtitleText.trim().split(/\r?\n\r?\n+/);
  const timings: WordTiming[] = [];

  for (const block of blocks) {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0 || lines[0].startsWith('WEBVTT')) {
      continue;
    }

    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx === -1) {
      continue;
    }

    const [startRaw, endRaw] = lines[timingIdx].split('-->');
    if (!startRaw || !endRaw) {
      continue;
    }

    const startMs = parseTimestampToMs(startRaw.trim().split(/\s+/)[0]);
    const endMs = parseTimestampToMs(endRaw.trim().split(/\s+/)[0]);
    const cueText = lines.slice(timingIdx + 1).join(' ').trim();
    if (!cueText) {
      continue;
    }

    timings.push(...distributeWordsInCue(cueText, startMs, endMs));
  }

  return timings;
}

/**
 * Synthesizes Indonesian speech using `edge-tts` via shell-safe `execFile` (`shell: false`),
 * falling back cleanly to `{ fallbackCaptionOnly: true }` if the endpoint fails or returns empty media.
 */
export async function synthesizeWithEdgeTts(
  text: string,
  voiceId: string,
  outDir: string,
  deps?: EdgeTtsDeps,
): Promise<EdgeTtsResult> {
  const cleanText = text.replace(/[\0\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleanText) {
    return { fallbackCaptionOnly: true };
  }

  const safeVoice = VOICE_ID_RE.test(voiceId.trim())
    ? voiceId.trim()
    : DEFAULT_VOICE_ID;
  const rawRate = deps?.rate?.trim() ?? '';
  const safeRate = RATE_RE.test(rawRate) ? rawRate : DEFAULT_SPEECH_RATE;

  mkdirSync(outDir, { recursive: true });
  const audioPath = path.join(outDir, 'voiceover.mp3');
  const subsPath = path.join(outDir, 'voiceover.vtt');
  const execFn = deps?.execFileFn ?? defaultExecFile;
  const timeoutMs = deps?.timeoutMs ?? 60_000;

  try {
    await execFn(
      'edge-tts',
      [
        '--voice',
        safeVoice,
        `--rate=${safeRate}`,
        `--text=${cleanText}`,
        '--write-media',
        audioPath,
        '--write-subtitles',
        subsPath,
      ],
      {
        shell: false,
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
      },
    );

    if (!existsSync(audioPath) || statSync(audioPath).size === 0) {
      return { fallbackCaptionOnly: true };
    }

    const wordTimings = existsSync(subsPath)
      ? parseEdgeTtsSubtitles(readFileSync(subsPath, 'utf8'))
      : [];

    return {
      audioPath,
      wordTimings,
    };
  } catch {
    return { fallbackCaptionOnly: true };
  }
}

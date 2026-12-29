import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ExecFileFn, WordTiming } from './tts-edge';
import { buildProportionalWordTimings } from './tts-premium';

export const DEFAULT_GEMINI_TTS_MODEL = 'gemini-3.8-flash-tts';
export const FALLBACK_GEMINI_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const DEFAULT_TIMEOUT_MS = 25_000;
const SAFE_MODEL_RE = /^[A-Za-z0-9._-]{3,80}$/;
const ALLOWED_GEMINI_VOICES = new Set([
  'Kore',
  'Aoede',
  'Puck',
  'Charon',
  'Fenrir',
  'Leda',
  'Zephyr',
  'Orus',
]);

export interface GeminiTtsConfig {
  apiKey: string;
  model?: string;
  voiceId?: string;
  voiceName?: string;
}

export interface GeminiTtsResult {
  audioPath: string;
  wordTimings: WordTiming[];
}

export interface GeminiTtsDeps {
  fetchFn?: typeof fetch;
  execFileFn: ExecFileFn;
  timeoutMs?: number;
}

/**
 * Maps Edge TTS / internal creator voice IDs into expressive Gemini prebuilt voice names.
 */
export function resolveGeminiVoiceName(
  voiceId?: string | null,
  voiceName?: string | null,
): string {
  const direct = voiceName?.trim();
  if (direct && ALLOWED_GEMINI_VOICES.has(direct)) {
    return direct;
  }
  const raw = (voiceId ?? '').trim();
  if (raw && ALLOWED_GEMINI_VOICES.has(raw)) {
    return raw;
  }
  if (/Ardi|male|pria|cowok/i.test(raw)) {
    return 'Puck';
  }
  return 'Kore';
}

function parsePcmSampleRate(mimeType: string): number {
  const match = /rate=(\d{4,6})/i.exec(mimeType);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000) {
      return parsed;
    }
  }
  return 24000;
}

async function probeAudioDurationSec(
  audioPath: string,
  execFileFn: ExecFileFn,
): Promise<number> {
  try {
    const { stdout } = await execFileFn(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        audioPath,
      ],
      { shell: false, timeout: 15_000 },
    );
    const parsed = Number.parseFloat(stdout.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

/**
 * Synthesizes expressive Indonesian voiceover via Google AI Studio Gemini Flash TTS (free-tier compatible).
 * Returns `null` on quota/rate-limit/network errors so the worker cleanly falls back to Edge TTS.
 */
export async function synthesizeWithGeminiTts(
  text: string,
  config: GeminiTtsConfig,
  outputDir: string,
  deps: GeminiTtsDeps,
): Promise<GeminiTtsResult | null> {
  const cleanText = text.trim();
  const apiKey = config.apiKey?.trim();
  if (!cleanText || !apiKey) {
    return null;
  }

  const rawModel = config.model?.trim() || DEFAULT_GEMINI_TTS_MODEL;
  const safeModel = SAFE_MODEL_RE.test(rawModel)
    ? rawModel
    : DEFAULT_GEMINI_TTS_MODEL;
  const modelCandidates =
    safeModel === FALLBACK_GEMINI_TTS_MODEL
      ? [safeModel]
      : [safeModel, FALLBACK_GEMINI_TTS_MODEL];
  const voiceName = resolveGeminiVoiceName(config.voiceId, config.voiceName);
  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const prompt = `Bacakan naskah berikut dalam Bahasa Indonesia yang natural, hangat, jelas, dan antusias seperti kreator konten profesional tanpa menambah atau mengurangi kata:\n\n${cleanText}`;

  try {
    let inlineData: { data?: unknown; mimeType?: unknown } | null = null;
    for (const model of modelCandidates) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        continue;
      }

      const payload = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              inlineData?: { data?: unknown; mimeType?: unknown };
            }>;
          };
        }>;
      };
      const candidateInline =
        payload.candidates?.[0]?.content?.parts?.find(
          (p) =>
            typeof p.inlineData?.data === 'string' &&
            p.inlineData.data.length > 0,
        )?.inlineData ?? null;

      if (candidateInline && typeof candidateInline.data === 'string') {
        inlineData = candidateInline;
        break;
      }
    }

    if (!inlineData || typeof inlineData.data !== 'string') {
      return null;
    }

    const audioBytes = new Uint8Array(Buffer.from(inlineData.data, 'base64'));
    if (audioBytes.byteLength < 128) {
      return null;
    }

    const mimeType =
      typeof inlineData.mimeType === 'string'
        ? inlineData.mimeType.toLowerCase()
        : 'audio/l16;codec=pcm;rate=24000';

    mkdirSync(outputDir, { recursive: true });
    let audioPath: string;

    if (mimeType.includes('mpeg') || mimeType.includes('mp3')) {
      audioPath = path.join(outputDir, 'tts-gemini.mp3');
      writeFileSync(audioPath, audioBytes);
    } else if (mimeType.includes('wav')) {
      audioPath = path.join(outputDir, 'tts-gemini.wav');
      writeFileSync(audioPath, audioBytes);
    } else {
      const sampleRate = parsePcmSampleRate(mimeType);
      const pcmPath = path.join(outputDir, 'tts-gemini.pcm');
      const mp3Path = path.join(outputDir, 'tts-gemini.mp3');
      writeFileSync(pcmPath, audioBytes);
      await deps.execFileFn(
        'ffmpeg',
        [
          '-y',
          '-f',
          's16le',
          '-ar',
          String(sampleRate),
          '-ac',
          '1',
          '-i',
          pcmPath,
          '-c:a',
          'libmp3lame',
          '-b:a',
          '192k',
          mp3Path,
        ],
        { shell: false, timeout: 25_000 },
      );
      audioPath = mp3Path;
    }

    if (statSync(audioPath).size <= 0) {
      return null;
    }

    const durationSec = await probeAudioDurationSec(audioPath, deps.execFileFn);
    const wordTimings = buildProportionalWordTimings(cleanText, durationSec);

    return { audioPath, wordTimings };
  } catch {
    return null;
  }
}

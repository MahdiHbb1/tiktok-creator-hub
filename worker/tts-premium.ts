import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { RenderTtsProviderConfig } from '../src/lib/media/render-dispatch';
import type { ExecFileFn, WordTiming } from './tts-edge';

const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_ELEVENLABS_VOICE_ID = '21m00Tcm4TlvDq8ikWAM';
const DEFAULT_OPENAI_VOICE_ID = 'nova';
const SAFE_MODEL_RE = /^[A-Za-z0-9._:/-]{2,80}$/;

export interface PremiumTtsResult {
  audioPath: string;
  wordTimings: WordTiming[];
}

export interface PremiumTtsDeps {
  fetchFn?: typeof fetch;
  execFileFn: ExecFileFn;
  timeoutMs?: number;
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

export function buildProportionalWordTimings(
  text: string,
  durationSec: number,
): WordTiming[] {
  const words = text
    .trim()
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (words.length === 0) {
    return [];
  }

  const totalMs = Math.max(
    words.length * 140,
    Math.round((durationSec > 0 ? durationSec : words.length * 0.35) * 1000),
  );
  const weights = words.map((w) => Math.max(2, w.replace(/[^a-zA-Z0-9]/g, '').length));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  let cursor = 0;
  return words.map((word, idx) => {
    const isLast = idx === words.length - 1;
    const share = isLast
      ? Math.max(80, totalMs - cursor)
      : Math.max(80, Math.round((weights[idx] / totalWeight) * totalMs));
    const start_ms = cursor;
    const end_ms = Math.min(totalMs, cursor + share);
    cursor = end_ms;
    return { word, start_ms, end_ms };
  });
}

async function callElevenLabsTts(
  text: string,
  config: RenderTtsProviderConfig,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<Uint8Array | null> {
  const voice = config.voiceId?.trim() || DEFAULT_ELEVENLABS_VOICE_ID;
  const model =
    config.model && SAFE_MODEL_RE.test(config.model)
      ? config.model
      : 'eleven_multilingual_v2';
  const endpoint = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}`;
  const res = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      Accept: 'audio/mpeg',
      'Content-Type': 'application/json',
      'xi-api-key': config.apiKey,
    },
    body: JSON.stringify({
      text,
      model_id: model,
      voice_settings: { stability: 0.45, similarity_boost: 0.78 },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    return null;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  return bytes.byteLength > 256 ? bytes : null;
}

async function callOpenAiTts(
  text: string,
  config: RenderTtsProviderConfig,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<Uint8Array | null> {
  const model =
    config.model && SAFE_MODEL_RE.test(config.model)
      ? config.model
      : 'gpt-4o-mini-tts';
  const voice = config.voiceId?.trim() || DEFAULT_OPENAI_VOICE_ID;
  const res = await fetchFn('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      voice,
      input: text,
      response_format: 'mp3',
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    return null;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  return bytes.byteLength > 256 ? bytes : null;
}

async function callFishAudioTts(
  text: string,
  config: RenderTtsProviderConfig,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<Uint8Array | null> {
  const res = await fetchFn('https://api.fish.audio/v1/tts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      text,
      format: 'mp3',
      ...(config.voiceId?.trim() ? { reference_id: config.voiceId.trim() } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    return null;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  return bytes.byteLength > 256 ? bytes : null;
}

/**
 * Synthesizes voiceover via a configured premium TTS provider (ElevenLabs / Fish Audio / OpenAI).
 * Returns `null` on any failure so the worker can cleanly fall back to free Edge TTS.
 */
export async function synthesizeWithPremiumTts(
  text: string,
  config: RenderTtsProviderConfig,
  outputDir: string,
  deps: PremiumTtsDeps,
): Promise<PremiumTtsResult | null> {
  const cleanText = text.trim();
  const apiKey = config.apiKey?.trim();
  if (!cleanText || !apiKey) {
    return null;
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  try {
    let audioBytes: Uint8Array | null = null;
    if (config.provider === 'elevenlabs') {
      audioBytes = await callElevenLabsTts(cleanText, config, fetchFn, timeoutMs);
    } else if (config.provider === 'openai') {
      audioBytes = await callOpenAiTts(cleanText, config, fetchFn, timeoutMs);
    } else if (config.provider === 'fish_audio') {
      audioBytes = await callFishAudioTts(cleanText, config, fetchFn, timeoutMs);
    }

    if (!audioBytes) {
      return null;
    }

    mkdirSync(outputDir, { recursive: true });
    const audioPath = path.join(outputDir, 'tts-premium.mp3');
    writeFileSync(audioPath, audioBytes);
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

import type {
  VideoFontPreset,
  VideoTextSize,
} from '@/lib/media/motion-card-html';

export interface SubtitleWord {
  word: string;
  start_ms: number;
  end_ms: number;
}

export interface SubtitleSegment {
  segment_index: number;
  start_ms: number;
  end_ms: number;
  text: string;
  words_json?: unknown;
}

/**
 * Strips ASS override braces, backslash control escapes (`\N`, `\n`, `\h`, etc.),
 * and line breaks from untrusted text before emitting ASS dialogue lines.
 */
function sanitizeAssText(raw: string): string {
  return raw
    .replace(/[\r\n\0]+/g, ' ')
    .replace(/[{}\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatAssTimestamp(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const totalCs = Math.floor(safeMs / 10);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hour = Math.floor(totalMin / 60);

  return `${hour}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function extractValidWords(wordsJson: unknown): SubtitleWord[] {
  if (!Array.isArray(wordsJson)) {
    return [];
  }
  const out: SubtitleWord[] = [];
  for (const item of wordsJson) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const candidate = item as {
      word?: unknown;
      start_ms?: unknown;
      end_ms?: unknown;
    };
    if (
      typeof candidate.word === 'string' &&
      typeof candidate.start_ms === 'number' &&
      Number.isFinite(candidate.start_ms) &&
      typeof candidate.end_ms === 'number' &&
      Number.isFinite(candidate.end_ms)
    ) {
      out.push({
        word: candidate.word,
        start_ms: candidate.start_ms,
        end_ms: candidate.end_ms,
      });
    }
  }
  return out;
}

function formatKaraokeText(seg: SubtitleSegment, segStartMs: number, segEndMs: number): string {
  const cleanText = sanitizeAssText(seg.text);
  const words = extractValidWords(seg.words_json);
  const wordTokens: string[] = [];
  const cleanWords: string[] = [];

  for (const w of words) {
    const cleanWord = sanitizeAssText(w.word);
    if (!cleanWord) {
      continue;
    }
    cleanWords.push(cleanWord);
    const cs = Math.max(1, Math.round((w.end_ms - w.start_ms) / 10));
    wordTokens.push(`{\\k${cs}}${cleanWord}`);
  }

  const normalizedWordsText = cleanWords.join(' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const normalizedSegText = cleanText.replace(/\s+/g, ' ').trim().toLowerCase();

  if (wordTokens.length > 0 && normalizedWordsText === normalizedSegText) {
    return wordTokens.join(' ');
  }

  if (!cleanText) {
    return '';
  }

  const parts = cleanText.split(/\s+/).filter(Boolean);
  const totalCs = Math.max(parts.length, Math.round((segEndMs - segStartMs) / 10));
  const perWordCs = Math.max(1, Math.floor(totalCs / parts.length));
  let remainder = Math.max(0, totalCs - perWordCs * parts.length);

  return parts
    .map((part) => {
      const extra = remainder > 0 ? 1 : 0;
      if (remainder > 0) remainder -= 1;
      return `{\\k${perWordCs + extra}}${part}`;
    })
    .join(' ');
}

export interface TikTokChunkOpts {
  maxWords?: number;
  maxChars?: number;
  startIndex?: number;
}

/**
 * Groups word-level timings into punchy CapCut/TikTok-style 2-3 word chunks that
 * respect character budgets and sentence boundaries so subtitles never clip horizontally.
 */
export function chunkWordTimingsForTikTok(
  words: SubtitleWord[],
  opts?: TikTokChunkOpts,
): SubtitleSegment[] {
  const cleanWords = words
    .map((w) => ({
      word: w.word.trim(),
      start_ms: Math.max(0, Math.round(w.start_ms)),
      end_ms: Math.max(Math.max(0, Math.round(w.start_ms)), Math.round(w.end_ms)),
    }))
    .filter((w) => w.word.length > 0);

  if (cleanWords.length === 0) {
    return [];
  }

  const maxWords =
    typeof opts?.maxWords === 'number' && opts.maxWords >= 1
      ? Math.round(opts.maxWords)
      : 3;
  const maxChars =
    typeof opts?.maxChars === 'number' && opts.maxChars >= 8
      ? Math.round(opts.maxChars)
      : 22;
  let nextIdx =
    typeof opts?.startIndex === 'number' && opts.startIndex >= 0
      ? Math.round(opts.startIndex)
      : 0;

  const segments: SubtitleSegment[] = [];
  let current: SubtitleWord[] = [];
  let currentLen = 0;

  const flush = () => {
    if (current.length === 0) return;
    const startMs = current[0].start_ms;
    const endMs = Math.max(startMs + 50, current[current.length - 1].end_ms);
    segments.push({
      segment_index: nextIdx++,
      start_ms: startMs,
      end_ms: endMs,
      text: current.map((w) => w.word).join(' '),
      words_json: current,
    });
    current = [];
    currentLen = 0;
  };

  for (const w of cleanWords) {
    if (current.length > 0) {
      const candidateLen = currentLen + 1 + w.word.length;
      if (current.length >= maxWords || candidateLen > maxChars) {
        flush();
      }
    }
    current.push(w);
    currentLen = current.length === 1 ? w.word.length : currentLen + 1 + w.word.length;
    if (/[.!?]$/.test(w.word)) {
      flush();
    }
  }
  flush();

  return segments;
}

/**
 * Splits plain fallback narration text across `[startMs, endMs]` into crisp CapCut-style
 * timed segments so caption-only fallbacks never dump an entire paragraph on screen.
 */
export function chunkPlainTextIntoTimedSegments(
  text: string,
  startMs: number,
  endMs: number,
  opts?: TikTokChunkOpts,
): SubtitleSegment[] {
  const tokens = text
    .replace(/[\r\n\0]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    return [];
  }

  const safeStart = Math.max(0, Math.round(startMs));
  const safeEnd = Math.max(safeStart + tokens.length * 60, Math.round(endMs));
  const totalMs = safeEnd - safeStart;
  const weights = tokens.map((t) => Math.max(2, t.length + 2));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);

  const timedWords: SubtitleWord[] = [];
  let cursor = safeStart;
  for (let i = 0; i < tokens.length; i++) {
    const isLast = i === tokens.length - 1;
    const share = isLast
      ? safeEnd - cursor
      : Math.max(40, Math.round((totalMs * weights[i]) / totalWeight));
    const wordEnd = isLast ? safeEnd : Math.min(safeEnd, cursor + share);
    timedWords.push({
      word: tokens[i],
      start_ms: cursor,
      end_ms: Math.max(cursor + 20, wordEnd),
    });
    cursor = wordEnd;
  }

  return chunkWordTimingsForTikTok(timedWords, opts);
}

const ASS_HEX_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Converts a validated `#RRGGBB` hex color into libass `&H00BBGGRR` PrimaryColour syntax.
 */
export function hexToAssColor(
  hex: string,
  fallbackAss = '&H0000E5FF',
): string {
  const clean = typeof hex === 'string' ? hex.trim() : '';
  if (!ASS_HEX_RE.test(clean)) {
    return fallbackAss;
  }
  const rr = clean.slice(1, 3).toUpperCase();
  const gg = clean.slice(3, 5).toUpperCase();
  const bb = clean.slice(5, 7).toUpperCase();
  return `&H00${bb}${gg}${rr}`;
}

function resolveAssFontName(preset?: VideoFontPreset): string {
  switch (preset) {
    case 'editorial_serif':
      return 'DejaVu Serif';
    case 'mono_tech':
      return 'DejaVu Sans Mono';
    case 'clean_sans':
      return 'DejaVu Sans';
    case 'jakarta':
    default:
      return 'Arial';
  }
}

function resolveAssHeightRatio(size?: VideoTextSize): number {
  switch (size) {
    case 'sm':
      return 0.025;
    case 'lg':
      return 0.033;
    case 'md':
    default:
      return 0.029;
  }
}

/**
 * Builds an injection-safe TikTok 9:16 ASS karaoke subtitle document with
 * smart word wrapping and bottom/side-safe margins positioned above TikTok's overlay zones.
 */
export function buildTikTokAssSubtitle(
  segments: SubtitleSegment[],
  opts?: {
    width?: number;
    height?: number;
    fontPreset?: VideoFontPreset;
    textSize?: VideoTextSize;
    highlightColorHex?: string;
  },
): string {
  const width =
    typeof opts?.width === 'number' && Number.isFinite(opts.width) && opts.width > 0
      ? Math.round(opts.width)
      : 1080;
  const height =
    typeof opts?.height === 'number' && Number.isFinite(opts.height) && opts.height > 0
      ? Math.round(opts.height)
      : 1920;
  const fontSize = Math.max(24, Math.round(height * resolveAssHeightRatio(opts?.textSize)));
  const assFontName = resolveAssFontName(opts?.fontPreset);
  const primaryAssColour = hexToAssColor(opts?.highlightColorHex ?? '', '&H0000E5FF');
  const marginH = Math.max(100, Math.round(width * 0.11));
  const marginV = Math.max(360, Math.round(height * 0.2));

  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: TikTokKaraoke,${assFontName},${fontSize},${primaryAssColour},&H00FFFFFF,&H000F0F12,&HA0000000,-1,0,0,0,100,100,0.5,0,1,6,3,2,${marginH},${marginH},${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const sorted = [...segments].sort((a, b) =>
    a.start_ms !== b.start_ms
      ? a.start_ms - b.start_ms
      : a.segment_index - b.segment_index,
  );

  const dialogues: string[] = [];
  for (const seg of sorted) {
    const startMs = Math.max(0, Math.round(seg.start_ms));
    const endMs = Math.max(startMs + 10, Math.round(seg.end_ms));
    const karaokeLine = formatKaraokeText(seg, startMs, endMs);
    if (!karaokeLine) {
      continue;
    }
    dialogues.push(
      `Dialogue: 0,${formatAssTimestamp(startMs)},${formatAssTimestamp(endMs)},TikTokKaraoke,,0,0,0,,${karaokeLine}`,
    );
  }

  return [...header, ...dialogues, ''].join('\n');
}

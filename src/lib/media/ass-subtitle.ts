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

/**
 * Builds an injection-safe TikTok 9:16 ASS karaoke subtitle document with
 * bottom-safe margins positioned above TikTok's caption overlay zone.
 */
export function buildTikTokAssSubtitle(
  segments: SubtitleSegment[],
  opts?: { width?: number; height?: number },
): string {
  const width =
    typeof opts?.width === 'number' && Number.isFinite(opts.width) && opts.width > 0
      ? Math.round(opts.width)
      : 1080;
  const height =
    typeof opts?.height === 'number' && Number.isFinite(opts.height) && opts.height > 0
      ? Math.round(opts.height)
      : 1920;
  const fontSize = Math.max(24, Math.round(height * 0.036));
  const marginH = Math.max(40, Math.round(width * 0.074));
  const marginV = Math.max(320, Math.round(height * 0.19));

  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: TikTokKaraoke,Arial,${fontSize},&H0000FFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,4,2,2,${marginH},${marginH},${marginV},1`,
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

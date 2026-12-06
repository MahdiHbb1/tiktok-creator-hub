import { describe, it, expect } from 'vitest';
import {
  buildTikTokAssSubtitle,
  chunkPlainTextIntoTimedSegments,
  chunkWordTimingsForTikTok,
  hexToAssColor,
} from '@/lib/media/ass-subtitle';

describe('ass-subtitle', () => {
  it('emits PlayResX 1080 PlayResY 1920 karaoke tags and strips ASS override braces from untrusted text', () => {
    const ass = buildTikTokAssSubtitle([
      {
        segment_index: 0,
        start_ms: 0,
        end_ms: 1500,
        text: 'Halo {\\fnEvil} dunia',
        words_json: [
          { word: 'Halo', start_ms: 0, end_ms: 500 },
          { word: '{\\fnEvil}', start_ms: 500, end_ms: 1000 },
        ],
      },
    ]);
    expect(ass).toContain('PlayResX: 1080');
    expect(ass).toContain('PlayResY: 1920');
    expect(ass).not.toContain('{\\fnEvil}');
    expect(ass).toContain('\\k50');
  });

  it('strips backslash control escapes, unbalanced braces, and newlines to block Dialogue injection', () => {
    const ass = buildTikTokAssSubtitle([
      {
        segment_index: 0,
        start_ms: 100,
        end_ms: 2100,
        text: 'Promo\\N{\\pos(1,1)}\\hhemat\r\nDialogue: 0,0:00:00.00,0:00:10.00,Default,,0,0,0,,INJECTED',
        words_json: [
          { word: 'Promo\\N', start_ms: 100, end_ms: 600 },
          {
            word: '{\\pos(1,1)}\\hhemat\r\nDialogue: 0,0:00:00.00,0:00:10.00,Default,,0,0,0,,INJECTED',
            start_ms: 600,
            end_ms: 1600,
          },
        ],
      },
    ]);

    const dialogueLines = ass
      .split('\n')
      .filter((line) => line.startsWith('Dialogue:'));
    expect(dialogueLines).toHaveLength(1);
    expect(dialogueLines[0]).not.toContain('\\N');
    expect(dialogueLines[0]).not.toContain('\\h');
    expect(dialogueLines[0]).not.toContain('{\\pos');
    expect(ass).toContain('MarginV');
    // Bottom-safe TikTok margin should be >= 300px on 1920px canvas
    const styleLine = ass.split('\n').find((l) => l.startsWith('Style:'));
    expect(styleLine).toBeDefined();
    const fields = styleLine!.split(',');
    const marginV = Number(fields[21]);
    expect(marginV).toBeGreaterThanOrEqual(300);
  });

  it('distributes timing from segment text when words_json is empty', () => {
    const ass = buildTikTokAssSubtitle([
      {
        segment_index: 0,
        start_ms: 1000,
        end_ms: 2000,
        text: 'Kopi {enak} sekali',
        words_json: [],
      },
    ]);

    expect(ass).toContain('Dialogue: 0,0:00:01.00,0:00:02.00,');
    expect(ass).toContain('{\\k');
    expect(ass).not.toContain('{enak}');
  });

  it('ignores stale words_json when seg.text has been edited and renders the new text words', () => {
    const ass = buildTikTokAssSubtitle([
      {
        segment_index: 0,
        start_ms: 0,
        end_ms: 2000,
        text: 'Promo baru spesial hari ini',
        words_json: [
          { word: 'Teks', start_ms: 0, end_ms: 900 },
          { word: 'lama', start_ms: 900, end_ms: 2000 },
        ],
      },
    ]);

    const dialogue = ass
      .split('\n')
      .find((line) => line.startsWith('Dialogue:'));
    expect(dialogue).toBeDefined();
    expect(dialogue).toContain('Promo');
    expect(dialogue).toContain('baru');
    expect(dialogue).toContain('spesial');
    expect(dialogue).toContain('hari');
    expect(dialogue).toContain('ini');
    expect(dialogue).not.toContain('Teks');
    expect(dialogue).not.toContain('lama');
    expect(dialogue).toContain('{\\k40}Promo');
  });

  it('preserves word-level karaoke timings when words_json matches seg.text after whitespace/case normalization', () => {
    const ass = buildTikTokAssSubtitle([
      {
        segment_index: 0,
        start_ms: 0,
        end_ms: 1200,
        text: 'Kopi   Mantap',
        words_json: [
          { word: 'kopi', start_ms: 0, end_ms: 300 },
          { word: 'mantap', start_ms: 300, end_ms: 1200 },
        ],
      },
    ]);

    expect(ass).toContain('{\\k30}kopi {\\k90}mantap');
  });

  it('enforces anti-clipping WrapStyle 0, >=100px horizontal margins, and compact font size on 1080x1920', () => {
    const ass = buildTikTokAssSubtitle([
      {
        segment_index: 0,
        start_ms: 0,
        end_ms: 2000,
        text: 'Susah fokus gara-gara sekitar berisik?',
        words_json: [],
      },
    ]);

    expect(ass).toContain('WrapStyle: 0');
    expect(ass).not.toContain('WrapStyle: 2');

    const styleLine = ass.split('\n').find((l) => l.startsWith('Style:'));
    expect(styleLine).toBeDefined();
    const fields = styleLine!.split(',');
    const fontSize = Number(fields[2]);
    const marginL = Number(fields[19]);
    const marginR = Number(fields[20]);
    const marginV = Number(fields[21]);
    const outline = Number(fields[16]);
    const shadow = Number(fields[17]);

    expect(fontSize).toBeLessThanOrEqual(58);
    expect(fontSize).toBeGreaterThanOrEqual(48);
    expect(marginL).toBeGreaterThanOrEqual(100);
    expect(marginR).toBeGreaterThanOrEqual(100);
    expect(marginV).toBeGreaterThanOrEqual(360);
    expect(outline).toBeGreaterThanOrEqual(6);
    expect(shadow).toBeGreaterThanOrEqual(3);
  });

  it('chunks word timings into short CapCut-style 2-3 word lines and breaks on punctuation or char budget', () => {
    const words = [
      { word: 'Susah', start_ms: 0, end_ms: 300 },
      { word: 'fokus', start_ms: 300, end_ms: 600 },
      { word: 'gara-gara', start_ms: 600, end_ms: 1000 },
      { word: 'sekitar', start_ms: 1000, end_ms: 1400 },
      { word: 'berisik?', start_ms: 1400, end_ms: 1800 },
      { word: 'Coba', start_ms: 1900, end_ms: 2200 },
      { word: 'Airboom', start_ms: 2200, end_ms: 2600 },
      { word: 'Pro.', start_ms: 2600, end_ms: 3000 },
    ];

    const segments = chunkWordTimingsForTikTok(words);
    expect(segments.map((s) => s.text)).toEqual([
      'Susah fokus gara-gara',
      'sekitar berisik?',
      'Coba Airboom Pro.',
    ]);
    expect(segments[0]).toMatchObject({
      segment_index: 0,
      start_ms: 0,
      end_ms: 1000,
    });
    expect(segments[1]).toMatchObject({
      segment_index: 1,
      start_ms: 1000,
      end_ms: 1800,
    });
    expect(segments[2]).toMatchObject({
      segment_index: 2,
      start_ms: 1900,
      end_ms: 3000,
    });

    const plainSegments = chunkPlainTextIntoTimedSegments(
      'Suara luar diredam bersih, bikin kerja makin tenang.',
      1000,
      5000,
    );
    expect(plainSegments.length).toBeGreaterThanOrEqual(3);
    expect(plainSegments[0].start_ms).toBe(1000);
    expect(plainSegments[plainSegments.length - 1].end_ms).toBe(5000);
    for (const seg of plainSegments) {
      expect(seg.text.split(/\s+/).length).toBeLessThanOrEqual(3);
    }
  });

  it('applies user-selectable fontPreset, textSize, and validated highlightColorHex (converting #RRGGBB to &H00BBGGRR)', () => {
    expect(hexToAssColor('#FFE500')).toBe('&H0000E5FF');
    expect(hexToAssColor('#38BDF8')).toBe('&H00F8BD38');
    expect(hexToAssColor('invalid;\\N{pos(1,1)}')).toBe('&H0000E5FF');

    const segs = [
      {
        segment_index: 0,
        start_ms: 0,
        end_ms: 1500,
        text: 'Warna dan font baru',
        words_json: [],
      },
    ];

    const serifSm = buildTikTokAssSubtitle(segs, {
      fontPreset: 'editorial_serif',
      textSize: 'sm',
      highlightColorHex: '#38BDF8',
    });
    const styleSm = serifSm.split('\n').find((l) => l.startsWith('Style:'))!;
    expect(styleSm).toContain(',DejaVu Serif,48,&H00F8BD38,');

    const monoLg = buildTikTokAssSubtitle(segs, {
      fontPreset: 'mono_tech',
      textSize: 'lg',
      highlightColorHex: '#4ADE80',
    });
    const styleLg = monoLg.split('\n').find((l) => l.startsWith('Style:'))!;
    expect(styleLg).toContain(',DejaVu Sans Mono,63,&H0080DE4A,');
  });
});

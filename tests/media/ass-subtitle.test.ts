import { describe, it, expect } from 'vitest';
import { buildTikTokAssSubtitle } from '@/lib/media/ass-subtitle';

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
});

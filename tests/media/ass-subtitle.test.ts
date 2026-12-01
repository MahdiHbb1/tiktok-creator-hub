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
});

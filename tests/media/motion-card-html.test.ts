import { describe, it, expect } from 'vitest';
import {
  MOTION_CARD_TEMPLATES,
  renderSafeMotionCardHtml,
  resolveMotionCardTemplate,
} from '@/lib/media/motion-card-html';

describe('motion-card-html', () => {
  it('escapes HTML tags and scripts completely for Playwright 1080x1920 capture', () => {
    const html = renderSafeMotionCardHtml({
      headline: '<script>alert(1)</script>Promo!',
      badgeText: 'Rp25.000',
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;Promo!');
    expect(html).toContain('width: 1080px');
    expect(html).toContain('height: 1920px');
  });

  it('escapes quotes and ampersands on all fields and validates accentHex strictly', () => {
    const html = renderSafeMotionCardHtml({
      headline: 'Beli "Kopi" & \'Teh\'',
      body: '<img src=x onerror="alert(1)"> Deskripsi & info',
      badgeText: '<b onclick=\'x\'>HEMAT</b>',
      accentHex: 'red; background: url(https://evil.test/x)',
    });

    expect(html).not.toContain('url(https://evil.test');
    expect(html).not.toContain('https://');
    expect(html).not.toContain('http://');
    expect(html).not.toContain('<img');
    expect(html).toContain('Beli &quot;Kopi&quot; &amp; &#39;Teh&#39;');
    expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    expect(html).toContain('&lt;b onclick=&#39;x&#39;&gt;HEMAT&lt;/b&gt;');

    const validAccentHtml = renderSafeMotionCardHtml({
      headline: 'Promo',
      accentHex: '#0EA5E9',
    });
    expect(validAccentHtml).toContain('#0EA5E9');
  });

  it('supports 4 kinetic studio templates driven by pure CSS --p progress without any <script> tags or external URLs', () => {
    expect(MOTION_CARD_TEMPLATES).toEqual([
      'kinetic_hook',
      'promo_price_drop',
      'step_list_reveal',
      'editorial_quote',
    ]);
    expect(resolveMotionCardTemplate('promo_price_drop')).toBe('promo_price_drop');
    expect(resolveMotionCardTemplate('unknown_value')).toBe('kinetic_hook');

    for (const template of MOTION_CARD_TEMPLATES) {
      const html = renderSafeMotionCardHtml({
        headline: 'Hemat 30% Hari Ini',
        body: 'Poin satu\nPoin dua',
        badgeText: 'Rp49.000',
        accentHex: '#E11D48',
        template,
        progress: 0.45,
        stepIndex: 1,
        totalSteps: 4,
      });

      expect(html).toContain(`data-template="${template}"`);
      expect(html).toContain('--p: 0.45');
      expect(html).not.toContain('<script');
      expect(html).not.toContain('http://');
      expect(html).not.toContain('https://');
      expect(html).toContain('width: 1080px');
      expect(html).toContain('height: 1920px');
    }

    // kinetic_hook splits headline into staggered kinetic word spans
    const hookHtml = renderSafeMotionCardHtml({
      headline: 'Bongkar Rahasia <svg>Kopi</svg>',
      template: 'kinetic_hook',
      progress: 0.25,
    });
    expect(hookHtml).toContain('class="kw"');
    expect(hookHtml).toContain('&lt;svg&gt;Kopi&lt;/svg&gt;');
    expect(hookHtml).not.toContain('<svg>');

    // step_list_reveal splits multi-line body into numbered step rows
    const stepHtml = renderSafeMotionCardHtml({
      headline: '3 Langkah Cepat',
      body: 'Siapkan bahan\nAduk rata\nSajikan hangat',
      template: 'step_list_reveal',
      progress: 0.8,
    });
    expect(stepHtml).toContain('class="step-item"');
    expect(stepHtml).toContain('Siapkan bahan');
    expect(stepHtml).toContain('Sajikan hangat');
  });

  it('uses real-time --dur fast entrance timing, highlights kinetic_hook punchline, and splits sentence-based steps', () => {
    const hookHtml = renderSafeMotionCardHtml({
      headline: 'Fokus kerja buyar gara-gara suara luar?',
      template: 'kinetic_hook',
      progress: 0.25,
      durationSec: 5.5,
      stepIndex: 0,
      totalSteps: 4,
    });
    expect(hookHtml).toContain('--dur: 5.5');
    expect(hookHtml).toContain('kw-accent');
    expect(hookHtml).toContain('#FAF9F6');
    // No generic translucent dark SaaS glass card box
    expect(hookHtml).not.toContain('rgba(250, 249, 246, 0.06)');

    const sentenceStepHtml = renderSafeMotionCardHtml({
      headline: 'Kenapa Wajib Coba',
      body: 'Redam bising sekitar. Baterai tahan seharian. Harga promo akhir tahun.',
      template: 'step_list_reveal',
      progress: 1,
      durationSec: 4,
    });
    expect((sentenceStepHtml.match(/class="step-item"/g) ?? []).length).toBe(3);
  });
});

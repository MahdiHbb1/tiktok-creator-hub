import { describe, it, expect } from 'vitest';
import {
  MOTION_CARD_TEMPLATES,
  renderSafeMotionCardHtml,
  renderStudioMediaSceneHtml,
  resolveMotionCardTemplate,
  resolveVideoFontPreset,
  resolveVideoTextSize,
  VIDEO_FONT_PRESETS,
  VIDEO_TEXT_SIZES,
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
    expect(hookHtml).toContain('PlusJakartaStudio');
    expect(hookHtml).not.toContain('<script');
    expect(hookHtml).not.toContain('http://');
    expect(hookHtml).not.toContain('https://');

    const promoCtaHtml = renderSafeMotionCardHtml({
      headline: 'Diskon 30% Hari Ini',
      badgeText: 'PROMO AKHIR TAHUN',
      template: 'promo_price_drop',
      progress: 1,
      durationSec: 4,
      isLastScene: true,
    });
    expect(promoCtaHtml).toContain('Cek Keranjang Kuning');
  });

  it('renders Studio Media Compositor scenes (product_spotlight & cinematic_fullbleed) safely with data URI only', () => {
    const sampleDataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    const productHtml = renderStudioMediaSceneHtml({
      imageDataUri: sampleDataUri,
      isNonVertical: true,
      headline: '4 in 1 <script>alert(1)</script> Touch Sensor',
      badgeText: 'Vyatta Airboom Pro',
      motionPreset: 'zoom_in',
      progress: 0.5,
      durationSec: 4,
      stepIndex: 1,
      totalSteps: 4,
      isLastScene: true,
    });
    expect(productHtml).toContain('data-layout="product_spotlight"');
    expect(productHtml).toContain('PlusJakartaStudio');
    expect(productHtml).toContain('Cek Keranjang Kuning');
    expect(productHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(productHtml).not.toContain('<script>');
    expect(productHtml).not.toContain('http://');
    expect(productHtml).not.toContain('https://');
    expect(productHtml).toContain('object-fit: contain');

    const fullbleedHtml = renderStudioMediaSceneHtml({
      imageDataUri: sampleDataUri,
      isNonVertical: false,
      headline: 'Fokus Kerja Tanpa Gangguan',
      motionPreset: 'pan_left',
      progress: 0.4,
      durationSec: 4,
      stepIndex: 2,
      totalSteps: 4,
    });
    expect(fullbleedHtml).toContain('data-layout="cinematic_fullbleed"');
    expect(fullbleedHtml).toContain('translate3d');
    expect(fullbleedHtml).toContain('Fokus Kerja Tanpa Gangguan');
    expect(fullbleedHtml).not.toContain('<script>');
    expect(fullbleedHtml).not.toContain('http://');

    expect(() =>
      renderStudioMediaSceneHtml({
        imageDataUri: 'https://evil.test/image.png',
        isNonVertical: true,
      }),
    ).toThrow(/Invalid imageDataUri/i);
  });

  it('supports user-selectable fontPreset, textSize scaling, and accentHex across motion cards and studio media', () => {
    expect(VIDEO_FONT_PRESETS).toEqual([
      'jakarta',
      'editorial_serif',
      'mono_tech',
      'clean_sans',
    ]);
    expect(VIDEO_TEXT_SIZES).toEqual(['sm', 'md', 'lg']);
    expect(resolveVideoFontPreset('bogus')).toBe('jakarta');
    expect(resolveVideoTextSize('huge')).toBe('md');

    const sampleDataUri =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    const extractFontPx = (html: string, selector: string): number => {
      const m = html.match(new RegExp(`\\.${selector}\\s*\\{[^}]*font-size:\\s*(\\d+)px`));
      return m ? Number(m[1]) : 0;
    };

    const smHtml = renderSafeMotionCardHtml({
      headline: 'Promo Hemat Hari Ini',
      fontPreset: 'editorial_serif',
      textSize: 'sm',
      accentHex: '#0EA5E9',
    });
    const mdHtml = renderSafeMotionCardHtml({
      headline: 'Promo Hemat Hari Ini',
      fontPreset: 'mono_tech',
      textSize: 'md',
      accentHex: '#10B981',
    });
    const lgHtml = renderSafeMotionCardHtml({
      headline: 'Promo Hemat Hari Ini',
      fontPreset: 'clean_sans',
      textSize: 'lg',
      accentHex: '#F59E0B',
    });

    expect(smHtml).toContain('data-font="editorial_serif"');
    expect(smHtml).toContain('data-size="sm"');
    expect(smHtml).toContain("Georgia, 'Liberation Serif'");
    expect(smHtml).toContain('#0EA5E9');

    expect(mdHtml).toContain('data-font="mono_tech"');
    expect(mdHtml).toContain('JetBrainsStudio');
    expect(mdHtml).toContain('#10B981');

    expect(lgHtml).toContain('data-font="clean_sans"');
    expect(lgHtml).toContain("Liberation Sans");
    expect(lgHtml).toContain('#F59E0B');

    const smPx = extractFontPx(smHtml, 'headline');
    const mdPx = extractFontPx(mdHtml, 'headline');
    const lgPx = extractFontPx(lgHtml, 'headline');
    expect(smPx).toBeGreaterThan(0);
    expect(smPx).toBeLessThan(mdPx);
    expect(mdPx).toBeLessThan(lgPx);

    const mediaLg = renderStudioMediaSceneHtml({
      imageDataUri: sampleDataUri,
      isNonVertical: true,
      headline: 'Teknologi Fokus Kerja',
      fontPreset: 'mono_tech',
      textSize: 'lg',
      accentHex: '#8B5CF6',
    });
    expect(mediaLg).toContain('data-font="mono_tech"');
    expect(mediaLg).toContain('data-size="lg"');
    expect(mediaLg).toContain('#8B5CF6');
    expect(mediaLg).toContain('JetBrainsStudio');
    expect(mediaLg).not.toContain('<script>');
    expect(mediaLg).not.toContain('http://');
  });
});

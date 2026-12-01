import { describe, it, expect } from 'vitest';
import { renderSafeMotionCardHtml } from '@/lib/media/motion-card-html';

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
});

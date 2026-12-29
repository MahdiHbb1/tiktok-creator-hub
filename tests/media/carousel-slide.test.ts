import { describe, expect, it } from 'vitest';
import {
  buildCarouselSlidesFromJob,
  CAROUSEL_MARKER_TAG,
  escapeXml,
  isCarouselJob,
  renderCarouselSlideSvg,
} from '@/lib/media/carousel-slide';

describe('4:5 editorial carousel slide generator', () => {
  it('detects carousel marker tag and escapes XML safely', () => {
    expect(isCarouselJob(`${CAROUSEL_MARKER_TAG} Trending beat`)).toBe(true);
    expect(isCarouselJob('Normal audio note')).toBe(false);
    expect(escapeXml('<script>alert("x")</script> & \'y\'')).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &apos;y&apos;',
    );
  });

  it('builds structured cover, body, and CTA slides and renders valid 1080x1350 SVG', () => {
    const slides = buildCarouselSlidesFromJob(
      {
        title: '5 Tips Hemat Listrik Kos',
        hook_text: 'Tagihan listrik membengkak? Cek 5 kebiasaan ini!',
        product_link_note: 'Cek link rekomendasi meteran pintar di bio.',
      },
      [
        {
          on_screen_text: 'Matikan charger menganggur',
          narration_text: 'Adaptor tetap menarik daya siaga walau tidak dipakai.',
        },
        {
          on_screen_text: 'Atur suhu AC 25°C',
          narration_text: 'Setiap turun 1 derajat menambah beban kompresor.',
        },
      ],
    );

    expect(slides.length).toBe(4);
    expect(slides[0].totalSlides).toBe(4);
    expect(slides[3].ctaNote).toBeTruthy();

    const svgDark = renderCarouselSlideSvg(slides[0], 'obsidian_studio');
    expect(svgDark).toContain('width="1080" height="1350"');
    expect(svgDark).toContain('#0B0D12');

    const svgXss = renderCarouselSlideSvg(
      {
        slideIndex: 1,
        totalSlides: 2,
        eyebrow: 'TEST <XSS>',
        headline: 'Judul <script>alert(1)</script>',
        body: 'Aman & bersih',
      },
      'editorial_light',
    );
    expect(svgXss).not.toContain('<script>');
    expect(svgXss).toContain('&lt;script&gt;');
  });
});

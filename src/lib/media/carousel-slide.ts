export type CarouselThemeId =
  | 'obsidian_studio'
  | 'editorial_light'
  | 'crimson_promo';

export interface CarouselThemePalette {
  id: CarouselThemeId;
  label: string;
  bgStart: string;
  bgEnd: string;
  accent: string;
  glow: string;
  textPrimary: string;
  textSecondary: string;
  pillBg: string;
  pillBorder: string;
  cardBg: string;
  cardBorder: string;
}

export const CAROUSEL_THEMES: Record<CarouselThemeId, CarouselThemePalette> = {
  obsidian_studio: {
    id: 'obsidian_studio',
    label: 'Obsidian Dark',
    bgStart: '#0B0D12',
    bgEnd: '#151926',
    accent: '#E11D48',
    glow: 'rgba(225, 29, 72, 0.24)',
    textPrimary: '#F8FAFC',
    textSecondary: '#A8B1C4',
    pillBg: 'rgba(255, 255, 255, 0.08)',
    pillBorder: 'rgba(255, 255, 255, 0.14)',
    cardBg: 'rgba(255, 255, 255, 0.04)',
    cardBorder: 'rgba(255, 255, 255, 0.10)',
  },
  editorial_light: {
    id: 'editorial_light',
    label: 'Editorial Light',
    bgStart: '#F8F9FC',
    bgEnd: '#ECEFF6',
    accent: '#111827',
    glow: 'rgba(225, 29, 72, 0.10)',
    textPrimary: '#111827',
    textSecondary: '#475569',
    pillBg: 'rgba(17, 24, 39, 0.06)',
    pillBorder: 'rgba(17, 24, 39, 0.12)',
    cardBg: '#FFFFFF',
    cardBorder: 'rgba(15, 23, 42, 0.08)',
  },
  crimson_promo: {
    id: 'crimson_promo',
    label: 'Crimson Promo',
    bgStart: '#180B10',
    bgEnd: '#3B0F20',
    accent: '#FB7185',
    glow: 'rgba(251, 113, 133, 0.30)',
    textPrimary: '#FFF5F7',
    textSecondary: '#FECDD3',
    pillBg: 'rgba(255, 255, 255, 0.12)',
    pillBorder: 'rgba(255, 255, 255, 0.20)',
    cardBg: 'rgba(255, 255, 255, 0.06)',
    cardBorder: 'rgba(255, 255, 255, 0.14)',
  },
};

export const CAROUSEL_MARKER_TAG = '[CAROUSEL_POST]' as const;

export interface CarouselSlideData {
  slideIndex: number;
  totalSlides: number;
  eyebrow: string;
  headline: string;
  body: string;
  ctaNote?: string;
}

export function isCarouselJob(soundNote?: string | null): boolean {
  return Boolean(soundNote && soundNote.includes(CAROUSEL_MARKER_TAG));
}

export function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapTextLines(
  text: string,
  maxCharsPerLine: number,
  maxLines: number,
): string[] {
  const words = text
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .filter(Boolean);
  if (words.length === 0) {
    return [];
  }

  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) {
          return lines;
        }
      }
      current = word.length > maxCharsPerLine
        ? `${word.slice(0, maxCharsPerLine - 1)}…`
        : word;
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

/**
 * Derives 4–5 crisp 4:5 carousel slides from a content job and its storyboard scenes.
 */
export function buildCarouselSlidesFromJob(
  job: {
    title?: string | null;
    hook_text?: string | null;
    voiceover_script?: string | null;
    caption_text?: string | null;
    product_link_note?: string | null;
  },
  scenes: ReadonlyArray<{
    on_screen_text?: string | null;
    narration_text?: string | null;
  }>,
): CarouselSlideData[] {
  const rawSlides: Array<{
    eyebrow: string;
    headline: string;
    body: string;
    ctaNote?: string;
  }> = [];

  const coverHeadline =
    job.hook_text?.trim() || job.title?.trim() || 'Tips & Info Penting';
  const coverBody =
    job.title?.trim() && job.title.trim() !== coverHeadline
      ? job.title.trim()
      : 'Geser ke samping untuk ringkasan lengkap dan langkah praktisnya.';

  rawSlides.push({
    eyebrow: 'SLIDE PEMBUKA',
    headline: coverHeadline,
    body: coverBody,
  });

  const usableScenes = scenes
    .map((s) => ({
      headline: (s.on_screen_text ?? '').trim(),
      body: (s.narration_text ?? '').trim(),
    }))
    .filter((s) => s.headline.length > 0 || s.body.length > 0)
    .slice(0, 4);

  if (usableScenes.length > 0) {
    usableScenes.forEach((s, idx) => {
      rawSlides.push({
        eyebrow: `POIN 0${idx + 1}`,
        headline: s.headline || `Langkah ${idx + 1}`,
        body:
          s.body ||
          'Terapkan poin ini secara konsisten agar hasil konten lebih efektif.',
      });
    });
  } else {
    const sentences = (job.voiceover_script || job.caption_text || '')
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 10)
      .slice(0, 3);
    sentences.forEach((sentence, idx) => {
      rawSlides.push({
        eyebrow: `POIN 0${idx + 1}`,
        headline: sentence.slice(0, 56),
        body: sentence,
      });
    });
  }

  rawSlides.push({
    eyebrow: 'SIMPAN & BAGIKAN',
    headline: 'Mau coba langsung?',
    body:
      job.product_link_note?.trim() ||
      'Simpan postingan ini supaya mudah dilihat lagi, lalu bagikan ke teman yang butuh.',
    ctaNote: 'Simpan · Komentar · Bagikan',
  });

  const totalSlides = rawSlides.length;
  return rawSlides.map((slide, idx) => ({
    ...slide,
    slideIndex: idx,
    totalSlides,
  }));
}

/**
 * Renders a single 1080×1350 (4:5) social carousel slide as a pure, XML-escaped SVG string.
 */
export function renderCarouselSlideSvg(
  slide: CarouselSlideData,
  themeId: CarouselThemeId = 'obsidian_studio',
): string {
  const palette = CAROUSEL_THEMES[themeId] ?? CAROUSEL_THEMES.obsidian_studio;
  const pageTag = `${String(slide.slideIndex + 1).padStart(2, '0')} / ${String(slide.totalSlides).padStart(2, '0')}`;
  const isCover = slide.slideIndex === 0;

  const headlineLines = wrapTextLines(
    slide.headline,
    isCover ? 18 : 22,
    isCover ? 4 : 3,
  );
  const bodyLines = wrapTextLines(slide.body, 34, 5);

  const headlineFontSize = isCover ? 76 : 62;
  const headlineLineHeight = isCover ? 90 : 76;
  const headlineStartY = isCover ? 420 : 390;

  const headlineSvg = headlineLines
    .map(
      (line, i) =>
        `<tspan x="88" y="${headlineStartY + i * headlineLineHeight}">${escapeXml(line)}</tspan>`,
    )
    .join('');

  const bodyStartY = headlineStartY + headlineLines.length * headlineLineHeight + 56;
  const bodySvg = bodyLines
    .map(
      (line, i) =>
        `<tspan x="88" y="${bodyStartY + i * 54}">${escapeXml(line)}</tspan>`,
    )
    .join('');

  const progressRatio =
    slide.totalSlides > 0 ? (slide.slideIndex + 1) / slide.totalSlides : 1;
  const progressWidth = Math.max(80, Math.round(904 * progressRatio));

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.bgStart}" />
      <stop offset="100%" stop-color="${palette.bgEnd}" />
    </linearGradient>
    <radialGradient id="ambientGlow" cx="85%" cy="15%" r="55%">
      <stop offset="0%" stop-color="${palette.glow}" />
      <stop offset="100%" stop-color="rgba(0,0,0,0)" />
    </radialGradient>
  </defs>

  <rect width="1080" height="1350" fill="url(#bgGrad)" />
  <rect width="1080" height="1350" fill="url(#ambientGlow)" />

  <rect x="44" y="44" width="992" height="1262" rx="48" fill="${palette.cardBg}" stroke="${palette.cardBorder}" stroke-width="2" />

  <rect x="88" y="108" width="248" height="52" rx="26" fill="${palette.pillBg}" stroke="${palette.pillBorder}" stroke-width="1.5" />
  <text x="116" y="142" font-family="Plus Jakarta Sans, system-ui, -apple-system, sans-serif" font-size="22" font-weight="700" letter-spacing="1.6" fill="${palette.textSecondary}">${escapeXml(slide.eyebrow.slice(0, 18))}</text>

  <text x="992" y="144" text-anchor="end" font-family="JetBrains Mono, ui-monospace, monospace" font-size="28" font-weight="700" fill="${palette.textSecondary}">${escapeXml(pageTag)}</text>

  <rect x="88" y="250" width="92" height="10" rx="5" fill="${palette.accent}" />

  <text font-family="Plus Jakarta Sans, system-ui, -apple-system, sans-serif" font-size="${headlineFontSize}" font-weight="800" letter-spacing="-1.5" fill="${palette.textPrimary}">${headlineSvg}</text>

  <text font-family="Plus Jakarta Sans, system-ui, -apple-system, sans-serif" font-size="36" font-weight="500" fill="${palette.textSecondary}">${bodySvg}</text>

  ${
    slide.ctaNote
      ? `<rect x="88" y="1080" width="520" height="72" rx="36" fill="${palette.accent}" />
  <text x="348" y="1126" text-anchor="middle" font-family="Plus Jakarta Sans, system-ui, -apple-system, sans-serif" font-size="28" font-weight="700" fill="#FFFFFF">${escapeXml(slide.ctaNote)}</text>`
      : `<text x="88" y="1132" font-family="Plus Jakarta Sans, system-ui, -apple-system, sans-serif" font-size="26" font-weight="600" fill="${palette.textSecondary}">Geser →</text>`
  }

  <rect x="88" y="1218" width="904" height="8" rx="4" fill="${palette.pillBg}" />
  <rect x="88" y="1218" width="${progressWidth}" height="8" rx="4" fill="${palette.accent}" />
</svg>`;
}

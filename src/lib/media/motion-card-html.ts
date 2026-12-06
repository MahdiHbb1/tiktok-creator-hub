import { readFileSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_VIDEO_ACCENT_HEX = '#E11D48';
export const DEFAULT_SUBTITLE_HIGHLIGHT_HEX = '#FFE500';
const DEFAULT_ACCENT_HEX = DEFAULT_VIDEO_ACCENT_HEX;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const SAFE_DATA_IMAGE_URI_RE =
  /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

export const VIDEO_FONT_PRESETS = [
  'jakarta',
  'editorial_serif',
  'mono_tech',
  'clean_sans',
] as const;

export type VideoFontPreset = (typeof VIDEO_FONT_PRESETS)[number];

export const VIDEO_TEXT_SIZES = ['sm', 'md', 'lg'] as const;

export type VideoTextSize = (typeof VIDEO_TEXT_SIZES)[number];

export const MOTION_CARD_TEMPLATES = [
  'kinetic_hook',
  'promo_price_drop',
  'step_list_reveal',
  'editorial_quote',
] as const;

export type MotionCardTemplate = (typeof MOTION_CARD_TEMPLATES)[number];

export type StudioMotionPreset =
  | 'zoom_in'
  | 'zoom_out'
  | 'pan_left'
  | 'pan_right'
  | 'static_card';

export function isValidHexColor(raw?: string | null): boolean {
  return typeof raw === 'string' && HEX_COLOR_RE.test(raw.trim());
}

export function resolveVideoFontPreset(raw?: string | null): VideoFontPreset {
  if (
    typeof raw === 'string' &&
    (VIDEO_FONT_PRESETS as readonly string[]).includes(raw.trim())
  ) {
    return raw.trim() as VideoFontPreset;
  }
  return 'jakarta';
}

export function resolveVideoTextSize(raw?: string | null): VideoTextSize {
  if (
    typeof raw === 'string' &&
    (VIDEO_TEXT_SIZES as readonly string[]).includes(raw.trim())
  ) {
    return raw.trim() as VideoTextSize;
  }
  return 'md';
}

function resolveTextSizeScale(size: VideoTextSize): number {
  switch (size) {
    case 'sm':
      return 0.85;
    case 'lg':
      return 1.14;
    case 'md':
    default:
      return 1;
  }
}

function loadEmbeddedWoff2FontFace(params: {
  fontFamily: string;
  relWoff2Path: string;
  localFallbacks: string[];
}): string {
  try {
    const fontPath = path.resolve(process.cwd(), params.relWoff2Path);
    const b64 = readFileSync(fontPath).toString('base64');
    return `@font-face {
      font-family: '${params.fontFamily}';
      src: url(data:font/woff2;base64,${b64}) format('woff2');
      font-weight: 400 900;
      font-style: normal;
      font-display: block;
    }`;
  } catch {
    const locals = params.localFallbacks.map((f) => `local('${f}')`).join(', ');
    return `@font-face {
      font-family: '${params.fontFamily}';
      src: ${locals};
      font-weight: 400 900;
      font-style: normal;
    }`;
  }
}

const JAKARTA_FONT_FACE_CSS = loadEmbeddedWoff2FontFace({
  fontFamily: 'PlusJakartaStudio',
  relWoff2Path:
    'node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2',
  localFallbacks: ['Plus Jakarta Sans', 'Segoe UI', 'Arial'],
});

const JETBRAINS_FONT_FACE_CSS = loadEmbeddedWoff2FontFace({
  fontFamily: 'JetBrainsStudio',
  relWoff2Path:
    'node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2',
  localFallbacks: ['JetBrains Mono', 'DejaVu Sans Mono', 'Consolas'],
});

function resolveStudioFontFaceCss(preset: VideoFontPreset): string {
  if (preset === 'mono_tech') {
    return `${JAKARTA_FONT_FACE_CSS}\n${JETBRAINS_FONT_FACE_CSS}`;
  }
  return JAKARTA_FONT_FACE_CSS;
}

function resolveStudioFontStack(preset: VideoFontPreset): string {
  switch (preset) {
    case 'editorial_serif':
      return "Georgia, 'Liberation Serif', 'DejaVu Serif', 'Times New Roman', serif";
    case 'mono_tech':
      return "'JetBrainsStudio', 'DejaVu Sans Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    case 'clean_sans':
      return "'Liberation Sans', 'DejaVu Sans', 'Trebuchet MS', Arial, sans-serif";
    case 'jakarta':
    default:
      return "'PlusJakartaStudio', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif";
  }
}

export function resolveMotionCardTemplate(raw?: string | null): MotionCardTemplate {
  if (
    typeof raw === 'string' &&
    (MOTION_CARD_TEMPLATES as readonly string[]).includes(raw.trim())
  ) {
    return raw.trim() as MotionCardTemplate;
  }
  return 'kinetic_hook';
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function resolveSafeAccentHex(accentHex?: string): string {
  if (typeof accentHex === 'string' && HEX_COLOR_RE.test(accentHex.trim())) {
    return accentHex.trim();
  }
  return DEFAULT_ACCENT_HEX;
}

function clampProgress(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 1;
  }
  return Math.max(0, Math.min(1, Number(value.toFixed(4))));
}

function clampDurationSec(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 3;
  }
  return Math.max(1, Math.min(20, Number(value.toFixed(2))));
}

function formatSceneCounter(stepIndex?: number, totalSteps?: number): string {
  if (
    typeof stepIndex === 'number' &&
    typeof totalSteps === 'number' &&
    totalSteps > 1
  ) {
    return `${String(Math.max(1, Math.round(stepIndex) + 1)).padStart(2, '0')} / ${String(Math.round(totalSteps)).padStart(2, '0')}`;
  }
  return '';
}

function resolveHeadlineFontSize(
  rawHeadline: string,
  template: MotionCardTemplate,
): number {
  const len = rawHeadline.trim().length;
  if (template === 'step_list_reveal') {
    return len <= 28 ? 72 : 60;
  }
  if (template === 'promo_price_drop') {
    if (len <= 20) return 96;
    if (len <= 40) return 80;
    return 66;
  }
  if (template === 'editorial_quote') {
    if (len <= 24) return 86;
    if (len <= 48) return 74;
    return 62;
  }
  if (len <= 22) return 106;
  if (len <= 44) return 88;
  return 72;
}

function buildKineticWordSpans(rawHeadline: string): string {
  const words = rawHeadline
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 28);
  if (words.length === 0) {
    return '';
  }
  const accentStartIdx =
    words.length >= 5 && words[words.length - 1].length <= 6
      ? words.length - 2
      : words.length >= 2
        ? words.length - 1
        : -1;

  return words
    .map((word, idx) => {
      // Stagger delay in real seconds (capped at 0.36s so all words snap sharp within ~0.62s)
      const delaySec = Number(Math.min(0.36, idx * 0.055).toFixed(3));
      const cls =
        accentStartIdx >= 0 && idx >= accentStartIdx ? 'kw kw-accent' : 'kw';
      return `<span class="${cls}" style="--d:${delaySec}">${escapeHtml(word)}</span>`;
    })
    .join(' ');
}

function buildStepItemsHtml(rawBody: string): string {
  let lines = rawBody
    .split(/\n+/)
    .map((line) => line.replace(/^[\s\-•*\d.)]+/, '').trim())
    .filter(Boolean);

  if (lines.length === 1) {
    const sentences = lines[0]
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (sentences.length > 1) {
      lines = sentences;
    }
  }

  lines = lines.slice(0, 4);
  if (lines.length === 0) {
    return '';
  }
  return `<ol class="step-list">${lines
    .map((line, idx) => {
      const delaySec = Number(Math.min(0.48, 0.1 + idx * 0.11).toFixed(3));
      const numCls = idx === 0 ? 'step-num step-num-lead' : 'step-num';
      return `<li class="step-item" style="--d:${delaySec}"><span class="${numCls}">${String(idx + 1).padStart(2, '0')}</span><span class="step-copy">${escapeHtml(line)}</span><span class="step-check" aria-hidden="true"></span></li>`;
    })
    .join('')}</ol>`;
}

export interface MotionCardInput {
  headline: string;
  body?: string;
  badgeText?: string;
  accentHex?: string;
  template?: MotionCardTemplate;
  fontPreset?: VideoFontPreset;
  textSize?: VideoTextSize;
  /** Deterministic animation progress in [0, 1]; defaults to 1 (fully revealed). */
  progress?: number;
  /** Scene duration in seconds used to keep entrance snappy (~0.62s) regardless of clip length. */
  durationSec?: number;
  stepIndex?: number;
  totalSteps?: number;
  isLastScene?: boolean;
}

/**
 * Renders a self-contained 1080x1920 editorial HTML kinetic motion card with embedded
 * Studio fonts, living CSS camera breathe & architectural backdrop shapes,
 * strict HTML escaping, and zero `<script>` tags or external URLs.
 */
export function renderSafeMotionCardHtml(card: MotionCardInput): string {
  const rawHeadline = String(card.headline ?? '');
  const safeHeadline = escapeHtml(rawHeadline);
  const rawBody = typeof card.body === 'string' ? card.body.trim() : '';
  const safeBody = rawBody ? escapeHtml(rawBody) : '';
  const safeBadge =
    typeof card.badgeText === 'string' && card.badgeText.trim()
      ? escapeHtml(card.badgeText.trim())
      : '';
  const safeAccent = resolveSafeAccentHex(card.accentHex);
  const template = resolveMotionCardTemplate(card.template);
  const fontPreset = resolveVideoFontPreset(card.fontPreset);
  const textSize = resolveVideoTextSize(card.textSize);
  const sizeScale = resolveTextSizeScale(textSize);
  const fontFaceCss = resolveStudioFontFaceCss(fontPreset);
  const fontStack = resolveStudioFontStack(fontPreset);
  const progress = clampProgress(card.progress);
  const durationSec = clampDurationSec(card.durationSec);
  const baseHeadlinePx = resolveHeadlineFontSize(rawHeadline, template);
  const headlinePx = Math.min(118, Math.max(46, Math.round(baseHeadlinePx * sizeScale)));
  const bodyPx = Math.min(48, Math.max(30, Math.round(40 * sizeScale)));
  const stepCopyPx = Math.min(44, Math.max(28, Math.round(36 * sizeScale)));
  const counterLabel = formatSceneCounter(card.stepIndex, card.totalSteps);
  const showKeranjangCta = Boolean(card.isLastScene);
  const quoteHeadlineFontRule = card.fontPreset ? fontStack : "Georgia, 'Times New Roman', serif";

  const headlineHtml =
    template === 'kinetic_hook'
      ? buildKineticWordSpans(rawHeadline) || safeHeadline
      : safeHeadline;

  const bodyHtml =
    template === 'step_list_reveal' && rawBody
      ? buildStepItemsHtml(rawBody)
      : safeBody
        ? `<p class="body">${safeBody}</p>`
        : '';

  const quoteMarkHtml =
    template === 'editorial_quote'
      ? '<div class="quote-mark" aria-hidden="true">&ldquo;</div>'
      : '';

  const ctaPillHtml = showKeranjangCta
    ? `<div class="cta-pill"><span class="cta-dot" aria-hidden="true"></span><span>Cek Keranjang Kuning</span></div>`
    : '';

  const templateStyles =
    template === 'promo_price_drop'
      ? `
    html, body { background: #111113; color: #FAF9F6; }
    .canvas {
      background: linear-gradient(168deg, #17171B 0%, #0E0E10 100%);
      padding: 200px 76px 520px;
    }
    .diag-stripe {
      position: absolute;
      top: -180px;
      right: -240px;
      width: 680px;
      height: 2400px;
      background: rgba(255, 255, 255, 0.035);
      transform: rotate(16deg) translate3d(calc(var(--p) * -28px), 0, 0);
      pointer-events: none;
    }
    .geo-ring {
      border-color: rgba(250, 249, 246, 0.08);
    }
    .top-bar { border-bottom-color: rgba(250, 249, 246, 0.14); }
    .progress-track { background: rgba(250, 249, 246, 0.16); }
    .counter { color: rgba(250, 249, 246, 0.78); }
    .stage {
      background: #FAF9F6;
      color: #141417;
      padding: 72px 64px;
      border-radius: 22px;
      box-shadow: 14px 14px 0 0 ${safeAccent};
      border: 3px solid #141417;
      opacity: var(--e1);
      transform: translateY(calc((1 - var(--e1)) * 34px)) scale(calc(1 + var(--p) * 0.028));
    }
    .headline { color: #141417; font-size: ${headlinePx}px; letter-spacing: -0.02em; word-spacing: 0.04em; }
    .body { color: #44403C; }
    .accent-rule { height: 10px; width: calc(var(--e2) * 190px); }
    .badge {
      background: ${safeAccent};
      color: #FFFFFF;
      border-radius: 10px;
      padding: 16px 28px;
      font-size: 34px;
      font-weight: 900;
      letter-spacing: 0.03em;
      transform: translateY(calc((1 - var(--e1)) * -22px));
    }`
      : template === 'step_list_reveal'
        ? `
    html, body { background: #FAF9F6; color: #141417; }
    .canvas {
      background: linear-gradient(172deg, #FAF9F6 0%, #EFEAE1 100%);
      padding: 200px 76px 500px;
    }
    .stage {
      background: transparent;
      padding: 0;
      gap: 38px;
      transform: scale(calc(1 + var(--p) * 0.024));
    }
    .headline {
      color: #141417;
      font-size: ${headlinePx}px;
      letter-spacing: -0.02em;
      word-spacing: 0.04em;
      opacity: var(--e1);
      transform: translateY(calc((1 - var(--e1)) * 22px));
    }`
        : template === 'editorial_quote'
          ? `
    html, body { background: #141417; color: #FAF9F6; }
    .canvas {
      background: linear-gradient(175deg, #19191D 0%, #0F0F12 100%);
      padding: 200px 88px 520px;
    }
    .geo-ring {
      border-color: ${safeAccent}26;
    }
    .top-bar { border-bottom-color: rgba(250, 249, 246, 0.14); }
    .progress-track { background: rgba(250, 249, 246, 0.16); }
    .counter { color: rgba(250, 249, 246, 0.78); }
    .stage {
      background: transparent;
      padding: 48px 0;
      border-top: 2px solid rgba(250, 249, 246, 0.24);
      border-bottom: 2px solid rgba(250, 249, 246, 0.24);
      gap: 28px;
      opacity: var(--e1);
      transform: translateY(calc((1 - var(--e1)) * 22px)) scale(calc(1 + var(--p) * 0.028));
    }
    .quote-mark {
      font-family: Georgia, 'Times New Roman', serif;
      font-size: 164px;
      line-height: 0.65;
      font-weight: 700;
      color: ${safeAccent};
      margin-bottom: -12px;
      opacity: var(--e2);
    }
    .accent-rule {
      height: 6px;
      width: calc(var(--p) * 100%);
    }
    .headline {
      font-family: ${quoteHeadlineFontRule};
      font-size: ${headlinePx}px;
      line-height: 1.15;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: #FAF9F6;
    }
    .body { color: #D6D3D1; }`
          : `
    /* kinetic_hook: Full-bleed warm editorial poster with living typography */
    html, body { background: #FAF9F6; color: #141417; }
    .canvas {
      background: linear-gradient(170deg, #FAF9F6 0%, #EFEAE1 100%);
      padding: 200px 84px 520px;
    }
    .stage {
      background: transparent;
      padding: 0;
      gap: 34px;
      transform: scale(calc(1 + var(--p) * 0.032));
      transform-origin: left center;
    }
    .headline {
      color: #141417;
      font-size: ${headlinePx}px;
      line-height: 1.06;
      letter-spacing: -0.02em;
      word-spacing: 0.04em;
    }
    .kw-accent {
      position: relative;
      color: ${safeAccent};
      padding: 0 6px;
    }
    .kw-accent::after {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      bottom: 6px;
      height: 14px;
      background: ${safeAccent}29;
      transform: scaleX(var(--e2));
      transform-origin: left center;
      z-index: -1;
    }
    .body { color: #44403C; }`;

  return `<!DOCTYPE html>
<html lang="id" style="--p: ${progress}; --dur: ${durationSec};">
<head>
  <meta charset="utf-8" />
  <title>${safeHeadline}</title>
  <style>
    ${fontFaceCss}
    :root {
      --p: ${progress};
      --dur: ${durationSec};
      --t: calc(var(--p) * var(--dur));
      --e1-raw: clamp(0, calc(var(--t) / 0.45), 1);
      --e1: calc(1 - (1 - var(--e1-raw)) * (1 - var(--e1-raw)));
      --e2-raw: clamp(0, calc((var(--t) - 0.10) / 0.40), 1);
      --e2: calc(1 - (1 - var(--e2-raw)) * (1 - var(--e2-raw)));
      --e3-raw: clamp(0, calc((var(--t) - 0.22) / 0.42), 1);
      --e3: calc(1 - (1 - var(--e3-raw)) * (1 - var(--e3-raw)));
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 1080px;
      height: 1920px;
      overflow: hidden;
      font-family: ${fontStack};
      background: #FAF9F6;
      color: #141417;
      -webkit-font-smoothing: antialiased;
    }
    .canvas {
      position: relative;
      width: 1080px;
      height: 1920px;
      padding: 200px 84px 520px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: flex-start;
      gap: 34px;
      overflow: hidden;
    }
    .geo-ring {
      position: absolute;
      width: 780px;
      height: 780px;
      border-radius: 9999px;
      border: 3px solid ${safeAccent}1C;
      right: -240px;
      bottom: 220px;
      transform: translate3d(calc(var(--p) * -36px), calc(var(--p) * -28px), 0) scale(calc(0.95 + var(--p) * 0.08));
      pointer-events: none;
    }
    .top-bar {
      position: absolute;
      top: 104px;
      left: 84px;
      right: 84px;
      padding-bottom: 24px;
      border-bottom: 2px solid rgba(20, 20, 23, 0.12);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 28px;
      z-index: 3;
    }
    .progress-track {
      flex: 1;
      height: 6px;
      border-radius: 999px;
      background: rgba(20, 20, 23, 0.12);
      overflow: hidden;
    }
    .progress-fill {
      height: 100%;
      width: calc(var(--p) * 100%);
      border-radius: 999px;
      background: ${safeAccent};
    }
    .counter {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 28px;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: #57534E;
    }
    .badge {
      position: relative;
      z-index: 2;
      display: inline-block;
      padding: 14px 26px;
      border-radius: 10px;
      background: #141417;
      color: #FAF9F6;
      font-size: 32px;
      font-weight: 800;
      letter-spacing: 0.02em;
      opacity: var(--e1);
      transform: translateY(calc((1 - var(--e1)) * 20px));
    }
    .stage {
      position: relative;
      z-index: 2;
      width: 100%;
      display: flex;
      flex-direction: column;
      gap: 32px;
    }
    .accent-rule {
      height: 10px;
      width: calc(var(--e2) * 210px);
      border-radius: 3px;
      background: ${safeAccent};
    }
    .headline {
      font-size: ${headlinePx}px;
      line-height: 1.07;
      font-weight: 900;
      color: #141417;
      word-break: break-word;
    }
    .kw {
      display: inline-block;
      margin-right: 0.16em;
      --wp-raw: clamp(0, calc((var(--t) - var(--d, 0)) / 0.24), 1);
      --wp: calc(1 - (1 - var(--wp-raw)) * (1 - var(--wp-raw)));
      opacity: var(--wp);
      transform: translateY(calc((1 - var(--wp)) * 26px));
    }
    .kw-accent {
      color: ${safeAccent};
    }
    .body {
      font-size: ${bodyPx}px;
      line-height: 1.4;
      font-weight: 500;
      color: #44403C;
      word-break: break-word;
      opacity: var(--e3);
      transform: translateY(calc((1 - var(--e3)) * 18px));
    }
    .step-list {
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 20px;
      width: 100%;
    }
    .step-item {
      display: flex;
      align-items: center;
      gap: 22px;
      padding: 26px 30px;
      border-radius: 18px;
      background: #FFFFFF;
      border: 2px solid rgba(20, 20, 23, 0.12);
      box-shadow: 0 10px 28px -16px rgba(20, 20, 23, 0.2);
      --sp-raw: clamp(0, calc((var(--t) - var(--d, 0)) / 0.28), 1);
      --sp: calc(1 - (1 - var(--sp-raw)) * (1 - var(--sp-raw)));
      opacity: var(--sp);
      transform: translateY(calc((1 - var(--sp)) * 24px));
    }
    .step-num {
      flex-shrink: 0;
      padding: 8px 16px;
      border-radius: 10px;
      background: #141417;
      color: #FAF9F6;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 30px;
      font-weight: 800;
    }
    .step-num-lead {
      background: ${safeAccent};
      color: #FFFFFF;
    }
    .step-copy {
      flex: 1;
      font-size: ${stepCopyPx}px;
      line-height: 1.32;
      font-weight: 700;
      color: #141417;
      word-break: break-word;
    }
    .step-check {
      flex-shrink: 0;
      width: 14px;
      height: 14px;
      border-radius: 999px;
      background: ${safeAccent};
      opacity: var(--sp);
    }
    .cta-pill {
      position: absolute;
      left: 84px;
      bottom: 495px;
      z-index: 4;
      display: inline-flex;
      align-items: center;
      gap: 14px;
      padding: 18px 30px;
      border-radius: 12px;
      background: #FACC15;
      color: #141417;
      font-size: 34px;
      font-weight: 900;
      letter-spacing: -0.01em;
      box-shadow: 0 18px 40px -12px rgba(0, 0, 0, 0.55);
      opacity: var(--e3);
      transform: translateY(calc((1 - var(--e3)) * 22px));
    }
    .cta-dot {
      width: 14px;
      height: 14px;
      border-radius: 999px;
      background: #141417;
    }
    ${templateStyles}
  </style>
</head>
<body>
  <main class="canvas" data-template="${template}" data-font="${fontPreset}" data-size="${textSize}">
    <div class="diag-stripe" aria-hidden="true"></div>
    <div class="geo-ring" aria-hidden="true"></div>
    <div class="top-bar">
      <div class="progress-track"><div class="progress-fill"></div></div>
      ${counterLabel ? `<span class="counter">${counterLabel}</span>` : ''}
    </div>
    ${safeBadge ? `<div class="badge">${safeBadge}</div>` : ''}
    <section class="stage">
      ${quoteMarkHtml}
      <h1 class="headline">${headlineHtml}</h1>
      <div class="accent-rule"></div>
      ${bodyHtml}
    </section>
    ${ctaPillHtml}
  </main>
</body>
</html>`;
}

export interface StudioMediaSceneInput {
  /** Base64 `data:image/(png|jpeg|jpg|webp);base64,...` URI (validated, zero remote URLs). */
  imageDataUri: string;
  isNonVertical: boolean;
  headline?: string;
  badgeText?: string;
  motionPreset?: StudioMotionPreset;
  accentHex?: string;
  fontPreset?: VideoFontPreset;
  textSize?: VideoTextSize;
  progress?: number;
  durationSec?: number;
  stepIndex?: number;
  totalSteps?: number;
  isLastScene?: boolean;
}

function buildMotionTransformCss(preset: StudioMotionPreset): string {
  switch (preset) {
    case 'zoom_out':
      return 'translate3d(0, 0, 0) scale(calc(1.12 - var(--p) * 0.12))';
    case 'pan_left':
      return 'scale(1.12) translate3d(calc(42px - var(--p) * 84px), 0, 0)';
    case 'pan_right':
      return 'scale(1.12) translate3d(calc(-42px + var(--p) * 84px), 0, 0)';
    case 'static_card':
      return 'translate3d(0, 0, 0) scale(calc(1.0 + var(--p) * 0.04))';
    case 'zoom_in':
    default:
      return 'translate3d(0, 0, 0) scale(calc(1.0 + var(--p) * 0.12))';
  }
}

/**
 * Renders a self-contained 1080x1920 Studio Media Compositor scene for real product photos
 * (`product_spotlight`, uncropped inside an animated showcase frame with studio sheen & scrim)
 * or full-bleed vertical AI visuals (`cinematic_fullbleed`, subpixel pan/zoom + editorial headline).
 */
export function renderStudioMediaSceneHtml(input: StudioMediaSceneInput): string {
  const safeUri = typeof input.imageDataUri === 'string' ? input.imageDataUri.trim() : '';
  if (!SAFE_DATA_IMAGE_URI_RE.test(safeUri)) {
    throw new Error('Invalid imageDataUri: must be a base64 png/jpeg/webp data URI');
  }

  const layout = input.isNonVertical ? 'product_spotlight' : 'cinematic_fullbleed';
  const rawHeadline = typeof input.headline === 'string' ? input.headline.trim() : '';
  const safeHeadline = rawHeadline ? escapeHtml(rawHeadline) : '';
  const safeBadge =
    typeof input.badgeText === 'string' && input.badgeText.trim()
      ? escapeHtml(input.badgeText.trim())
      : '';
  const safeAccent = resolveSafeAccentHex(input.accentHex);
  const fontPreset = resolveVideoFontPreset(input.fontPreset);
  const textSize = resolveVideoTextSize(input.textSize);
  const sizeScale = resolveTextSizeScale(textSize);
  const fontFaceCss = resolveStudioFontFaceCss(fontPreset);
  const fontStack = resolveStudioFontStack(fontPreset);
  const progress = clampProgress(input.progress);
  const durationSec = clampDurationSec(input.durationSec);
  const counterLabel = formatSceneCounter(input.stepIndex, input.totalSteps);
  const preset: StudioMotionPreset = input.motionPreset ?? 'zoom_in';
  const fullbleedTransform = buildMotionTransformCss(preset);

  const baseSpotlightPx =
    rawHeadline.length <= 26 ? 58 : rawHeadline.length <= 44 ? 50 : 44;
  const baseFullbleedPx =
    rawHeadline.length <= 24 ? 64 : rawHeadline.length <= 44 ? 54 : 46;
  const spotlightHeadlinePx = Math.min(68, Math.max(36, Math.round(baseSpotlightPx * sizeScale)));
  const fullbleedHeadlinePx = Math.min(76, Math.max(38, Math.round(baseFullbleedPx * sizeScale)));

  const ctaPillHtml = input.isLastScene
    ? `<div class="cta-pill"><span class="cta-dot" aria-hidden="true"></span><span>Cek Keranjang Kuning</span></div>`
    : '';

  const stageMarkup = input.isNonVertical
    ? `
    <img class="bg-blur" src="${safeUri}" alt="" />
    <div class="bg-vignette" aria-hidden="true"></div>
    <div class="top-bar">
      <div class="progress-track"><div class="progress-fill"></div></div>
      ${counterLabel ? `<span class="counter">${counterLabel}</span>` : ''}
    </div>
    <div class="spotlight-wrap">
      ${
        safeHeadline || safeBadge
          ? `<header class="callout-head">
              ${safeBadge ? `<span class="callout-badge">${safeBadge}</span>` : ''}
              ${safeHeadline ? `<h1 class="callout-title">${safeHeadline}</h1>` : ''}
              <div class="callout-rule"></div>
            </header>`
          : ''
      }
      <div class="showcase-frame">
        <img class="showcase-img" src="${safeUri}" alt="${safeHeadline || 'Foto Produk'}" />
        <div class="sheen" aria-hidden="true"></div>
      </div>
    </div>
    <div class="bottom-scrim" aria-hidden="true"></div>
    ${ctaPillHtml}`
    : `
    <img class="fullbleed-img" src="${safeUri}" alt="${safeHeadline || 'Visual Adegan'}" />
    <div class="top-scrim" aria-hidden="true"></div>
    <div class="bottom-scrim" aria-hidden="true"></div>
    <div class="top-bar">
      <div class="progress-track"><div class="progress-fill"></div></div>
      ${counterLabel ? `<span class="counter">${counterLabel}</span>` : ''}
    </div>
    ${
      safeHeadline || safeBadge
        ? `<header class="fullbleed-head">
            ${safeBadge ? `<span class="callout-badge">${safeBadge}</span>` : ''}
            ${safeHeadline ? `<h1 class="fullbleed-title">${safeHeadline}</h1>` : ''}
            <div class="callout-rule"></div>
          </header>`
        : ''
    }
    ${ctaPillHtml}`;

  return `<!DOCTYPE html>
<html lang="id" style="--p: ${progress}; --dur: ${durationSec};">
<head>
  <meta charset="utf-8" />
  <title>${safeHeadline || 'TikTok Studio Scene'}</title>
  <style>
    ${fontFaceCss}
    :root {
      --p: ${progress};
      --dur: ${durationSec};
      --t: calc(var(--p) * var(--dur));
      --e1-raw: clamp(0, calc(var(--t) / 0.45), 1);
      --e1: calc(1 - (1 - var(--e1-raw)) * (1 - var(--e1-raw)));
      --e2-raw: clamp(0, calc((var(--t) - 0.12) / 0.40), 1);
      --e2: calc(1 - (1 - var(--e2-raw)) * (1 - var(--e2-raw)));
      --sheen-p: clamp(0, calc((var(--t) - 0.25) / 0.80), 1);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 1080px;
      height: 1920px;
      overflow: hidden;
      font-family: ${fontStack};
      background: #0D0D10;
      color: #FAF9F6;
      -webkit-font-smoothing: antialiased;
    }
    .scene {
      position: relative;
      width: 1080px;
      height: 1920px;
      overflow: hidden;
      background: #0D0D10;
    }
    .top-bar {
      position: absolute;
      top: 104px;
      left: 84px;
      right: 84px;
      padding-bottom: 22px;
      border-bottom: 2px solid rgba(250, 249, 246, 0.2);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 28px;
      z-index: 6;
    }
    .progress-track {
      flex: 1;
      height: 6px;
      border-radius: 999px;
      background: rgba(250, 249, 246, 0.22);
      overflow: hidden;
    }
    .progress-fill {
      height: 100%;
      width: calc(var(--p) * 100%);
      border-radius: 999px;
      background: ${safeAccent};
    }
    .counter {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 28px;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: rgba(250, 249, 246, 0.88);
    }
    .bg-blur {
      position: absolute;
      inset: -60px;
      width: 1200px;
      height: 2040px;
      object-fit: cover;
      filter: blur(34px) brightness(0.42) saturate(1.18);
      transform: scale(calc(1.14 + var(--p) * 0.1));
      z-index: 1;
    }
    .bg-vignette {
      position: absolute;
      inset: 0;
      background: linear-gradient(180deg, rgba(10, 10, 14, 0.52) 0%, rgba(10, 10, 14, 0.18) 45%, rgba(10, 10, 14, 0.78) 100%);
      z-index: 2;
    }
    .spotlight-wrap {
      position: absolute;
      top: 195px;
      left: 68px;
      right: 68px;
      bottom: 585px;
      z-index: 4;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 24px;
    }
    .callout-head, .fullbleed-head {
      display: flex;
      flex-direction: column;
      gap: 16px;
      opacity: var(--e1);
      transform: translate3d(0, calc((1 - var(--e1)) * 22px), 0);
    }
    .callout-head {
      width: 100%;
      align-items: flex-start;
    }
    .callout-badge {
      display: inline-block;
      padding: 10px 22px;
      border-radius: 8px;
      background: ${safeAccent};
      color: #FFFFFF;
      font-size: 26px;
      font-weight: 800;
      letter-spacing: 0.03em;
    }
    .callout-title {
      font-size: ${spotlightHeadlinePx}px;
      line-height: 1.12;
      font-weight: 900;
      letter-spacing: -0.02em;
      word-spacing: 0.04em;
      color: #FAF9F6;
      text-shadow: 0 6px 24px rgba(0, 0, 0, 0.5);
    }
    .callout-rule {
      height: 8px;
      width: calc(var(--e2) * 160px);
      border-radius: 3px;
      background: ${safeAccent};
    }
    .showcase-frame {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      max-width: 940px;
      max-height: 860px;
      padding: 14px;
      border-radius: 28px;
      background: rgba(255, 255, 255, 0.08);
      border: 2px solid rgba(255, 255, 255, 0.24);
      box-shadow: 0 36px 84px rgba(0, 0, 0, 0.65);
      overflow: hidden;
      opacity: var(--e1);
      transform: translate3d(0, calc((1 - var(--e1)) * 24px), 0) scale(calc(0.93 + var(--e1) * 0.07 + var(--p) * 0.032));
    }
    .showcase-img {
      display: block;
      max-width: 912px;
      max-height: 832px;
      width: auto;
      height: auto;
      object-fit: contain;
      border-radius: 20px;
    }
    .sheen {
      position: absolute;
      top: -20%;
      bottom: -20%;
      width: 240px;
      left: calc(-320px + var(--sheen-p) * 1600px);
      background: linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.24) 50%, transparent 100%);
      transform: skewX(-22deg);
      pointer-events: none;
    }
    .fullbleed-img {
      position: absolute;
      inset: 0;
      width: 1080px;
      height: 1920px;
      object-fit: cover;
      transform: ${fullbleedTransform};
      z-index: 1;
    }
    .top-scrim {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 540px;
      background: linear-gradient(to bottom, rgba(10, 10, 12, 0.8) 0%, rgba(10, 10, 12, 0.35) 58%, transparent 100%);
      z-index: 2;
    }
    .bottom-scrim {
      position: absolute;
      bottom: 0;
      left: 0;
      right: 0;
      height: 560px;
      background: linear-gradient(to top, rgba(10, 10, 12, 0.88) 0%, rgba(10, 10, 12, 0.45) 55%, transparent 100%);
      z-index: 3;
    }
    .fullbleed-head {
      position: absolute;
      top: 210px;
      left: 84px;
      right: 84px;
      z-index: 5;
      align-items: flex-start;
    }
    .fullbleed-title {
      font-size: ${fullbleedHeadlinePx}px;
      line-height: 1.1;
      font-weight: 900;
      letter-spacing: -0.02em;
      word-spacing: 0.04em;
      color: #FAF9F6;
      text-shadow: 0 8px 28px rgba(0, 0, 0, 0.65);
    }
    .cta-pill {
      position: absolute;
      left: 84px;
      bottom: 495px;
      z-index: 6;
      display: inline-flex;
      align-items: center;
      gap: 14px;
      padding: 18px 30px;
      border-radius: 12px;
      background: #FACC15;
      color: #141417;
      font-size: 34px;
      font-weight: 900;
      letter-spacing: -0.01em;
      box-shadow: 0 18px 40px -12px rgba(0, 0, 0, 0.65);
      opacity: var(--e2);
      transform: translate3d(0, calc((1 - var(--e2)) * 20px), 0);
    }
    .cta-dot {
      width: 14px;
      height: 14px;
      border-radius: 999px;
      background: #141417;
    }
  </style>
</head>
<body>
  <main class="scene" data-layout="${layout}" data-font="${fontPreset}" data-size="${textSize}">
    ${stageMarkup}
  </main>
</body>
</html>`;
}

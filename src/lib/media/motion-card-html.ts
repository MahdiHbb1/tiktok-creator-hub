const DEFAULT_ACCENT_HEX = '#E11D48';
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export const MOTION_CARD_TEMPLATES = [
  'kinetic_hook',
  'promo_price_drop',
  'step_list_reveal',
  'editorial_quote',
] as const;

export type MotionCardTemplate = (typeof MOTION_CARD_TEMPLATES)[number];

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
  // kinetic_hook
  if (len <= 22) return 104;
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
      // Stagger delay in real seconds (capped at 0.42s so all words snap sharp within ~0.68s)
      const delaySec = Number(Math.min(0.42, idx * 0.06).toFixed(3));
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

  // Split single-paragraph Indonesian narration cleanly on sentence boundaries into structured steps.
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
      const delaySec = Number(Math.min(0.54, 0.12 + idx * 0.12).toFixed(3));
      const numCls = idx === 0 ? 'step-num step-num-lead' : 'step-num';
      return `<li class="step-item" style="--d:${delaySec}"><span class="${numCls}">${String(idx + 1).padStart(2, '0')}</span><span class="step-copy">${escapeHtml(line)}</span></li>`;
    })
    .join('')}</ol>`;
}

export interface MotionCardInput {
  headline: string;
  body?: string;
  badgeText?: string;
  accentHex?: string;
  template?: MotionCardTemplate;
  /** Deterministic animation progress in [0, 1]; defaults to 1 (fully revealed). */
  progress?: number;
  /** Scene duration in seconds used to keep entrance snappy (~0.65s) regardless of clip length. */
  durationSec?: number;
  stepIndex?: number;
  totalSteps?: number;
}

/**
 * Renders a self-contained 1080x1920 editorial HTML kinetic motion card with strict HTML escaping,
 * validated accent hex color, deterministic pure-CSS `--p` + `--dur` real-time motion progress,
 * high-contrast typography safe above TikTok subtitles, and zero `<script>` tags or external URLs.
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
  const progress = clampProgress(card.progress);
  const durationSec = clampDurationSec(card.durationSec);
  const headlinePx = resolveHeadlineFontSize(rawHeadline, template);

  const hasCounter =
    typeof card.stepIndex === 'number' &&
    typeof card.totalSteps === 'number' &&
    card.totalSteps > 1;
  const counterLabel = hasCounter
    ? `${String(Math.max(1, Math.round(card.stepIndex!) + 1)).padStart(2, '0')} / ${String(Math.round(card.totalSteps!)).padStart(2, '0')}`
    : '';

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

  const templateStyles =
    template === 'promo_price_drop'
      ? `
    html, body { background: #111113; color: #FAF9F6; }
    .canvas {
      background: linear-gradient(180deg, #161619 0%, #0E0E10 100%);
      padding: 200px 76px 520px;
    }
    .top-bar { border-bottom-color: rgba(250, 249, 246, 0.14); }
    .progress-track { background: rgba(250, 249, 246, 0.16); }
    .counter { color: rgba(250, 249, 246, 0.72); }
    .stage {
      background: #FAF9F6;
      color: #141417;
      padding: 72px 64px;
      border-radius: 20px;
      box-shadow: 14px 14px 0 0 ${safeAccent};
      border: 3px solid #141417;
      opacity: var(--e1);
      transform: translateY(calc((1 - var(--e1)) * 34px));
    }
    .headline { color: #141417; font-size: ${headlinePx}px; letter-spacing: -0.03em; }
    .body { color: #44403C; }
    .accent-rule { height: 10px; width: calc(var(--e2) * 180px); }
    .badge {
      background: ${safeAccent};
      color: #FFFFFF;
      border-radius: 8px;
      padding: 16px 28px;
      font-size: 34px;
      font-weight: 900;
      letter-spacing: 0.03em;
      transform: translateY(calc((1 - var(--e1)) * -24px));
    }`
      : template === 'step_list_reveal'
        ? `
    html, body { background: #FAF9F6; color: #141417; }
    .canvas {
      background: linear-gradient(180deg, #FAF9F6 0%, #F2EFE9 100%);
      padding: 200px 76px 500px;
    }
    .stage {
      background: transparent;
      padding: 0;
      gap: 40px;
      opacity: 1;
      transform: none;
    }
    .headline {
      color: #141417;
      font-size: ${headlinePx}px;
      letter-spacing: -0.03em;
      opacity: var(--e1);
      transform: translateY(calc((1 - var(--e1)) * 24px));
    }`
        : template === 'editorial_quote'
          ? `
    html, body { background: #141417; color: #FAF9F6; }
    .canvas {
      background: linear-gradient(180deg, #18181B 0%, #101012 100%);
      padding: 200px 88px 520px;
    }
    .top-bar { border-bottom-color: rgba(250, 249, 246, 0.14); }
    .progress-track { background: rgba(250, 249, 246, 0.16); }
    .counter { color: rgba(250, 249, 246, 0.72); }
    .stage {
      background: transparent;
      padding: 48px 0;
      border-top: 2px solid rgba(250, 249, 246, 0.22);
      border-bottom: 2px solid rgba(250, 249, 246, 0.22);
      gap: 28px;
      opacity: var(--e1);
      transform: translateY(calc((1 - var(--e1)) * 22px));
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
    .accent-rule { display: none; }
    .headline {
      font-family: Georgia, 'Times New Roman', serif;
      font-size: ${headlinePx}px;
      line-height: 1.16;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: #FAF9F6;
    }
    .body { color: #D6D3D1; }`
          : `
    /* kinetic_hook: Full-bleed warm editorial poster for instant scroll-stop */
    html, body { background: #FAF9F6; color: #141417; }
    .canvas {
      background: linear-gradient(180deg, #FAF9F6 0%, #F2EFE9 100%);
      padding: 200px 84px 520px;
    }
    .stage {
      background: transparent;
      padding: 0;
      gap: 36px;
      opacity: 1;
      transform: none;
    }
    .headline {
      color: #141417;
      font-size: ${headlinePx}px;
      line-height: 1.07;
      letter-spacing: -0.035em;
    }
    .body { color: #44403C; }`;

  return `<!DOCTYPE html>
<html lang="id" style="--p: ${progress}; --dur: ${durationSec};">
<head>
  <meta charset="utf-8" />
  <title>${safeHeadline}</title>
  <style>
    :root {
      --p: ${progress};
      --dur: ${durationSec};
      --t: calc(var(--p) * var(--dur));
      --e1-raw: clamp(0, calc(var(--t) / 0.5), 1);
      --e1: calc(1 - (1 - var(--e1-raw)) * (1 - var(--e1-raw)));
      --e2-raw: clamp(0, calc((var(--t) - 0.12) / 0.45), 1);
      --e2: calc(1 - (1 - var(--e2-raw)) * (1 - var(--e2-raw)));
      --e3-raw: clamp(0, calc((var(--t) - 0.24) / 0.45), 1);
      --e3: calc(1 - (1 - var(--e3-raw)) * (1 - var(--e3-raw)));
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 1080px;
      height: 1920px;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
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
      gap: 36px;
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
      display: inline-block;
      padding: 14px 26px;
      border-radius: 8px;
      background: #141417;
      color: #FAF9F6;
      font-size: 32px;
      font-weight: 800;
      letter-spacing: 0.02em;
      opacity: var(--e1);
      transform: translateY(calc((1 - var(--e1)) * 20px));
    }
    .stage {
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
      line-height: 1.08;
      font-weight: 900;
      color: #141417;
      word-break: break-word;
    }
    .kw {
      display: inline-block;
      margin-right: 0.16em;
      --wp-raw: clamp(0, calc((var(--t) - var(--d, 0)) / 0.26), 1);
      --wp: calc(1 - (1 - var(--wp-raw)) * (1 - var(--wp-raw)));
      opacity: var(--wp);
      transform: translateY(calc((1 - var(--wp)) * 28px));
    }
    .kw-accent {
      color: ${safeAccent};
    }
    .body {
      font-size: 40px;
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
      gap: 22px;
      width: 100%;
    }
    .step-item {
      display: flex;
      align-items: flex-start;
      gap: 24px;
      padding: 28px 32px;
      border-radius: 16px;
      background: #FFFFFF;
      border: 2px solid rgba(20, 20, 23, 0.12);
      --sp-raw: clamp(0, calc((var(--t) - var(--d, 0)) / 0.3), 1);
      --sp: calc(1 - (1 - var(--sp-raw)) * (1 - var(--sp-raw)));
      opacity: var(--sp);
      transform: translateY(calc((1 - var(--sp)) * 26px));
    }
    .step-num {
      flex-shrink: 0;
      padding: 8px 16px;
      border-radius: 8px;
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
      font-size: 38px;
      line-height: 1.32;
      font-weight: 700;
      color: #141417;
      word-break: break-word;
    }
    ${templateStyles}
  </style>
</head>
<body>
  <main class="canvas" data-template="${template}">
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
  </main>
</body>
</html>`;
}

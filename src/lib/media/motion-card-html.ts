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

function buildKineticWordSpans(rawHeadline: string): string {
  const words = rawHeadline
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 28);
  if (words.length === 0) {
    return '';
  }
  return words
    .map((word, idx) => {
      const delay = Number(Math.min(0.65, idx * 0.065).toFixed(3));
      return `<span class="kw" style="--d:${delay}">${escapeHtml(word)}</span>`;
    })
    .join(' ');
}

function buildStepItemsHtml(rawBody: string): string {
  const lines = rawBody
    .split(/\n+/)
    .map((line) => line.replace(/^[\s\-•*\d.)]+/, '').trim())
    .filter(Boolean)
    .slice(0, 5);
  if (lines.length === 0) {
    return '';
  }
  return `<ol class="step-list">${lines
    .map((line, idx) => {
      const delay = Number(Math.min(0.7, 0.14 + idx * 0.14).toFixed(3));
      return `<li class="step-item" style="--d:${delay}"><span class="step-num">${String(idx + 1).padStart(2, '0')}</span><span class="step-copy">${escapeHtml(line)}</span></li>`;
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
  stepIndex?: number;
  totalSteps?: number;
}

/**
 * Renders a self-contained 1080x1920 HTML kinetic motion card with strict HTML escaping,
 * validated accent hex color, deterministic pure-CSS `--p` motion progress, and zero
 * `<script>` tags or external URLs for offline sandboxed Playwright capture.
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

  const templateStyles =
    template === 'promo_price_drop'
      ? `
    .canvas {
      background:
        radial-gradient(circle at 82% 16%, ${safeAccent}38 0%, transparent 48%),
        linear-gradient(165deg, #161413 0%, #0b0a0a 100%);
    }
    .card {
      background: #FAF9F6;
      color: #18181B;
      border: none;
      box-shadow: 0 32px 80px -24px rgba(0, 0, 0, 0.72);
    }
    .headline { color: #18181B; font-size: 74px; }
    .body { color: #57534E; }
    .badge {
      transform: translateY(calc((1 - var(--e1)) * -44px)) scale(calc(0.92 + var(--e1) * 0.08));
      box-shadow: 0 18px 40px -12px ${safeAccent}88;
    }`
      : template === 'editorial_quote'
        ? `
    .canvas {
      background: linear-gradient(175deg, #18181B 0%, #111113 100%);
    }
    .card {
      background: transparent;
      border: none;
      border-left: 12px solid ${safeAccent};
      border-radius: 0;
      padding: 20px 0 20px 56px;
    }
    .headline { font-size: 70px; font-weight: 800; letter-spacing: -0.02em; }`
        : '';

  return `<!DOCTYPE html>
<html lang="id" style="--p: ${progress};">
<head>
  <meta charset="utf-8" />
  <title>${safeHeadline}</title>
  <style>
    :root {
      --p: ${progress};
      --e1: clamp(0, calc(var(--p) * 3.2), 1);
      --e2: clamp(0, calc((var(--p) - 0.14) * 3.0), 1);
      --e3: clamp(0, calc((var(--p) - 0.28) * 2.8), 1);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 1080px;
      height: 1920px;
      overflow: hidden;
      font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      background: #0f0f12;
      color: #FAF9F6;
    }
    .canvas {
      position: relative;
      width: 1080px;
      height: 1920px;
      padding: 170px 84px 410px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: flex-start;
      gap: 38px;
      background:
        radial-gradient(circle at 18% 18%, ${safeAccent}2E 0%, transparent 52%),
        linear-gradient(160deg, #17171B 0%, #0B0B0E 100%);
    }
    .top-bar {
      position: absolute;
      top: 96px;
      left: 84px;
      right: 84px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 24px;
    }
    .progress-track {
      flex: 1;
      height: 8px;
      border-radius: 999px;
      background: rgba(250, 249, 246, 0.14);
      overflow: hidden;
    }
    .progress-fill {
      height: 100%;
      width: calc(var(--p) * 100%);
      border-radius: 999px;
      background: ${safeAccent};
    }
    .counter {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 28px;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: rgba(250, 249, 246, 0.72);
    }
    .badge {
      display: inline-block;
      padding: 18px 34px;
      border-radius: 16px;
      background: ${safeAccent};
      color: #ffffff;
      font-size: 36px;
      font-weight: 800;
      letter-spacing: 0.02em;
      opacity: var(--e1);
      transform: translateY(calc((1 - var(--e1)) * 28px));
    }
    .card {
      width: 100%;
      padding: 62px;
      border-radius: 36px;
      background: rgba(250, 249, 246, 0.06);
      border: 2px solid rgba(250, 249, 246, 0.14);
      display: flex;
      flex-direction: column;
      gap: 32px;
      opacity: var(--e1);
      transform: translateY(calc((1 - var(--e1)) * 32px));
    }
    .accent-rule {
      height: 8px;
      width: calc(var(--e2) * 180px);
      border-radius: 999px;
      background: ${safeAccent};
    }
    .headline {
      font-size: 76px;
      line-height: 1.14;
      font-weight: 900;
      color: #FAF9F6;
      word-break: break-word;
    }
    .kw {
      display: inline-block;
      margin-right: 0.16em;
      --wp: clamp(0, calc((var(--p) - var(--d, 0)) * 4.5), 1);
      opacity: var(--wp);
      transform: translateY(calc((1 - var(--wp)) * 34px));
    }
    .body {
      font-size: 42px;
      line-height: 1.42;
      font-weight: 500;
      color: #D6D3D1;
      word-break: break-word;
      opacity: var(--e3);
      transform: translateY(calc((1 - var(--e3)) * 24px));
    }
    .step-list {
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 24px;
      width: 100%;
    }
    .step-item {
      display: flex;
      align-items: flex-start;
      gap: 24px;
      padding: 24px 28px;
      border-radius: 22px;
      background: rgba(250, 249, 246, 0.07);
      border: 1.5px solid rgba(250, 249, 246, 0.14);
      --sp: clamp(0, calc((var(--p) - var(--d, 0)) * 4), 1);
      opacity: var(--sp);
      transform: translateX(calc((1 - var(--sp)) * -36px));
    }
    .step-num {
      flex-shrink: 0;
      padding: 8px 16px;
      border-radius: 12px;
      background: ${safeAccent};
      color: #ffffff;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 32px;
      font-weight: 800;
    }
    .step-copy {
      font-size: 38px;
      line-height: 1.35;
      font-weight: 600;
      color: #FAF9F6;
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
    <section class="card">
      <div class="accent-rule"></div>
      <h1 class="headline">${headlineHtml}</h1>
      ${bodyHtml}
    </section>
  </main>
</body>
</html>`;
}

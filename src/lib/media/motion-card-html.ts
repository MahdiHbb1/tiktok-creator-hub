const DEFAULT_ACCENT_HEX = '#FE2C55';
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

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

/**
 * Renders a self-contained 1080x1920 HTML motion card with strict HTML escaping,
 * validated accent hex color, and zero external URLs/fonts/scripts for offline Playwright capture.
 */
export function renderSafeMotionCardHtml(card: {
  headline: string;
  body?: string;
  badgeText?: string;
  accentHex?: string;
}): string {
  const safeHeadline = escapeHtml(String(card.headline ?? ''));
  const safeBody =
    typeof card.body === 'string' && card.body.trim()
      ? escapeHtml(card.body.trim())
      : '';
  const safeBadge =
    typeof card.badgeText === 'string' && card.badgeText.trim()
      ? escapeHtml(card.badgeText.trim())
      : '';
  const safeAccent = resolveSafeAccentHex(card.accentHex);

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>${safeHeadline}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 1080px;
      height: 1920px;
      overflow: hidden;
      font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      background: #0b0d14;
      color: #ffffff;
    }
    .canvas {
      width: 1080px;
      height: 1920px;
      padding: 180px 88px 420px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: flex-start;
      gap: 40px;
      background:
        radial-gradient(circle at 20% 20%, ${safeAccent}33 0%, transparent 55%),
        linear-gradient(160deg, #111827 0%, #090b10 100%);
    }
    .badge {
      display: inline-block;
      padding: 18px 36px;
      border-radius: 999px;
      background: ${safeAccent};
      color: #ffffff;
      font-size: 38px;
      font-weight: 800;
      letter-spacing: 0.03em;
    }
    .card {
      width: 100%;
      padding: 64px;
      border-radius: 40px;
      background: rgba(255, 255, 255, 0.06);
      border: 3px solid ${safeAccent};
      display: flex;
      flex-direction: column;
      gap: 32px;
    }
    .headline {
      font-size: 76px;
      line-height: 1.15;
      font-weight: 900;
      color: #ffffff;
      word-break: break-word;
    }
    .body {
      font-size: 44px;
      line-height: 1.4;
      font-weight: 500;
      color: #e5e7eb;
      word-break: break-word;
    }
  </style>
</head>
<body>
  <main class="canvas">
    ${safeBadge ? `<div class="badge">${safeBadge}</div>` : ''}
    <section class="card">
      <h1 class="headline">${safeHeadline}</h1>
      ${safeBody ? `<p class="body">${safeBody}</p>` : ''}
    </section>
  </main>
</body>
</html>`;
}

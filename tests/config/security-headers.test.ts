import { describe, it, expect } from 'vitest';
import nextConfig from '../../next.config';

describe('next.config.ts security headers', () => {
  it('sets hardened CSP and security headers on /(.*)', async () => {
    const headerRules = await nextConfig.headers?.();
    expect(headerRules).toBeDefined();
    const catchAll = headerRules?.find((rule) => rule.source === '/(.*)');
    expect(catchAll).toBeDefined();

    const byKey = new Map(
      catchAll!.headers.map((h) => [h.key.toLowerCase(), h.value]),
    );

    const csp = byKey.get('content-security-policy');
    expect(csp).toBeDefined();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("img-src 'self' data: blob: https:");
    expect(csp).toContain("media-src 'self' blob: https:");
    expect(csp).toContain("connect-src 'self' https:");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");

    expect(byKey.get('strict-transport-security')).toMatch(/max-age=\d+/);
    expect(byKey.get('x-frame-options')).toBe('DENY');
    expect(byKey.get('x-content-type-options')).toBe('nosniff');
    expect(byKey.get('referrer-policy')).toBe(
      'strict-origin-when-cross-origin',
    );
  });
});

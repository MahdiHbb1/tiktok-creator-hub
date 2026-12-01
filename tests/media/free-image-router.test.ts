import { describe, it, expect, vi } from 'vitest';
import { generateFreeKeyframe } from '@/lib/adapters/image/free-image-router';

describe('free-image-router', () => {
  it('prefers native 9:16 Pollinations and falls back to Cloudflare FLUX 1024x1024 blur_backdrop', async () => {
    const okFetch = vi.fn().mockResolvedValue(
      new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      }),
    );
    const r1 = await generateFreeKeyframe('warm coffee', { fetchFn: okFetch });
    expect(r1.provider).toBe('pollinations');
    expect(r1.layoutMode).toBe('native_9_16');
    expect(r1.mime).toBe('image/jpeg');
    expect(okFetch).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = okFetch.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe(
      'https://image.pollinations.ai/prompt/warm%20coffee?width=768&height=1344&model=flux&nologo=true',
    );
    expect(init.signal).toBeInstanceOf(AbortSignal);

    const fallbackFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        }),
      );
    const r2 = await generateFreeKeyframe('warm coffee', {
      fetchFn: fallbackFetch,
      cfAccountId: 'acc',
      cfApiToken: 'tok',
    });
    expect(r2.provider).toBe('cloudflare_flux');
    expect(r2.layoutMode).toBe('blur_backdrop');
    expect(r2.mime).toBe('image/png');
    expect(fallbackFetch).toHaveBeenCalledTimes(2);
    expect(fallbackFetch.mock.calls[1][0]).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acc/ai/run/@cf/black-forest-labs/flux-1-schnell',
    );
  });

  it('rejects non-image payloads with invalid magic bytes and falls back cleanly', async () => {
    const htmlThenPngFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('<html>502 Bad Gateway</html>', {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            result: {
              image: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]).toString('base64'),
            },
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
      );

    const res = await generateFreeKeyframe('kopi susu', {
      fetchFn: htmlThenPngFetch,
      cfAccountId: 'acc',
      cfApiToken: 'tok',
    });
    expect(res.provider).toBe('cloudflare_flux');
    expect(res.mime).toBe('image/png');
  });

  it('enforces Cost Gate (Rp0 hard floor) whenever a paid provider is requested', async () => {
    const fetchFn = vi.fn();
    await expect(
      generateFreeKeyframe('warm coffee', {
        fetchFn,
        requestedProvider: 'fal_flux_pro',
        env: { ENABLE_PAID_PROVIDERS: false },
      }),
    ).rejects.toThrow(/Cost Gate/i);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('throws on empty prompt or when all free providers fail', async () => {
    await expect(generateFreeKeyframe('   ')).rejects.toThrow(/prompt/i);

    const failFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('error', { status: 500 }))
      .mockResolvedValueOnce(new Response('cf error', { status: 500 }));
    await expect(
      generateFreeKeyframe('kopi tubruk', {
        fetchFn: failFetch,
        cfAccountId: 'acc',
        cfApiToken: 'tok',
      }),
    ).rejects.toThrow();
  });
});

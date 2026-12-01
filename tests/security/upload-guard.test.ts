import { describe, it, expect } from 'vitest';
import {
  validateUploadFile,
  assertCreatorStoragePath,
} from '@/lib/security/upload-guard';

describe('upload-guard', () => {
  it('rejects HTML spoofed as image/jpeg via magic bytes', () => {
    const fakeJpg = new TextEncoder().encode('<html><script>alert(1)</script></html>');
    const res = validateUploadFile({
      bytes: fakeJpg,
      declaredMime: 'image/jpeg',
      bucket: 'assets-permanent',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('MAGIC_MISMATCH');
      expect(res.messageId.length).toBeGreaterThan(0);
    }
  });

  it('enforces 5 MB cap on assets-permanent, 20 MB on Telegram video, and 50 MB on PWA inputs', () => {
    const jpgHeader = new Uint8Array([
      0xff,
      0xd8,
      0xff,
      0xe0,
      ...new Array(6 * 1024 * 1024).fill(0),
    ]);
    const overAsset = validateUploadFile({
      bytes: jpgHeader,
      declaredMime: 'image/jpeg',
      bucket: 'assets-permanent',
    });
    expect(overAsset.ok).toBe(false);
    if (!overAsset.ok) expect(overAsset.code).toBe('SIZE_EXCEEDED');

    const mp4OverTg = new Uint8Array(21 * 1024 * 1024);
    mp4OverTg.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70], 0); // ftyp
    const tgRes = validateUploadFile({
      bytes: mp4OverTg,
      declaredMime: 'video/mp4',
      bucket: 'inputs-ephemeral',
      source: 'telegram',
    });
    expect(tgRes.ok).toBe(false);
    if (!tgRes.ok) expect(tgRes.code).toBe('SIZE_EXCEEDED');

    const pwaOk = validateUploadFile({
      bytes: mp4OverTg,
      declaredMime: 'video/mp4',
      bucket: 'inputs-ephemeral',
      source: 'pwa',
    });
    expect(pwaOk).toEqual({ ok: true, detectedMime: 'video/mp4' });

    const mp4OverPwa = new Uint8Array(51 * 1024 * 1024);
    mp4OverPwa.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70], 0);
    const pwaOverRes = validateUploadFile({
      bytes: mp4OverPwa,
      declaredMime: 'video/mp4',
      bucket: 'inputs-ephemeral',
      source: 'pwa',
    });
    expect(pwaOverRes.ok).toBe(false);
    if (!pwaOverRes.ok) expect(pwaOverRes.code).toBe('SIZE_EXCEEDED');
  });

  it('accepts valid magic bytes for images and ephemeral media, and rejects disallowed MIME types', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(
      validateUploadFile({
        bytes: png,
        declaredMime: 'image/png',
        bucket: 'assets-permanent',
      }),
    ).toEqual({ ok: true, detectedMime: 'image/png' });

    const webp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    expect(
      validateUploadFile({
        bytes: webp,
        declaredMime: 'image/webp',
        bucket: 'assets-permanent',
      }),
    ).toEqual({ ok: true, detectedMime: 'image/webp' });

    const ogg = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]);
    expect(
      validateUploadFile({
        bytes: ogg,
        declaredMime: 'audio/ogg; codecs=opus',
        bucket: 'inputs-ephemeral',
      }),
    ).toEqual({ ok: true, detectedMime: 'audio/ogg' });

    const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42]);
    expect(
      validateUploadFile({
        bytes: webm,
        declaredMime: 'video/webm',
        bucket: 'inputs-ephemeral',
      }),
    ).toEqual({ ok: true, detectedMime: 'video/webm' });

    const mp3Id3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00]);
    expect(
      validateUploadFile({
        bytes: mp3Id3,
        declaredMime: 'audio/mpeg',
        bucket: 'inputs-ephemeral',
      }),
    ).toEqual({ ok: true, detectedMime: 'audio/mpeg' });

    const mp3Sync = new Uint8Array([0xff, 0xfb, 0x90, 0x00]);
    expect(
      validateUploadFile({
        bytes: mp3Sync,
        declaredMime: 'audio/mpeg',
        bucket: 'inputs-ephemeral',
      }),
    ).toEqual({ ok: true, detectedMime: 'audio/mpeg' });

    const svgRes = validateUploadFile({
      bytes: new TextEncoder().encode('<svg></svg>'),
      declaredMime: 'image/svg+xml',
      bucket: 'assets-permanent',
    });
    expect(svgRes.ok).toBe(false);
    if (!svgRes.ok) expect(svgRes.code).toBe('INVALID_TYPE');

    const mp4 = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]);
    const videoInPermanent = validateUploadFile({
      bytes: mp4,
      declaredMime: 'video/mp4',
      bucket: 'assets-permanent',
    });
    expect(videoInPermanent.ok).toBe(false);
    if (!videoInPermanent.ok) expect(videoInPermanent.code).toBe('INVALID_TYPE');
  });

  it('rejects declared/magic mismatches between valid media types', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const res = validateUploadFile({
      bytes: png,
      declaredMime: 'image/jpeg',
      bucket: 'assets-permanent',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('MAGIC_MISMATCH');
  });

  it('rejects path traversal and cross-creator paths in assertCreatorStoragePath', () => {
    const cid = '11111111-1111-1111-1111-111111111111';
    expect(assertCreatorStoragePath(`${cid}/job-1/a.mp4`, cid, 'inputs-ephemeral')).toBe(
      `${cid}/job-1/a.mp4`,
    );
    expect(assertCreatorStoragePath(`${cid}/logo.png`, cid, 'assets-permanent')).toBe(
      `${cid}/logo.png`,
    );
    expect(assertCreatorStoragePath(`${cid}/render.mp4`, cid, 'renders-public')).toBe(
      `${cid}/render.mp4`,
    );
    expect(() =>
      assertCreatorStoragePath(`${cid}/../other/a.mp4`, cid, 'inputs-ephemeral'),
    ).toThrow();
    expect(() =>
      assertCreatorStoragePath(
        '22222222-2222-2222-2222-222222222222/a.mp4',
        cid,
        'inputs-ephemeral',
      ),
    ).toThrow();
    expect(() =>
      assertCreatorStoragePath(`/${cid}/a.mp4`, cid, 'inputs-ephemeral'),
    ).toThrow();
    expect(() =>
      assertCreatorStoragePath(`${cid}\\a.mp4`, cid, 'inputs-ephemeral'),
    ).toThrow();
    expect(() =>
      assertCreatorStoragePath(`${cid}/`, cid, 'inputs-ephemeral'),
    ).toThrow();
  });
});

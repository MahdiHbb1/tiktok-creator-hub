import { describe, it, expect, vi } from 'vitest';
import {
  saveEncryptedBufferConfig,
  generateTelegramPairingCode,
  createCreatorAsset,
  listTrendNotesForCreator,
  distillOnboardingDna,
  appendStyleSampleToDna,
  AssetValidationError,
} from '@/lib/creator/dna-service';
import { ForbiddenError } from '@/lib/auth/session';
import { decryptSecret } from '@/lib/security/crypto';

const KEY = 'ab'.repeat(32);
const CTX = {
  actorId: 'c1',
  effectiveCreatorId: 'c1',
  role: 'creator' as const,
  isAdminAssist: false,
};
const ASSIST_CTX = {
  actorId: 'admin-1',
  effectiveCreatorId: 'c1',
  role: 'admin' as const,
  isAdminAssist: true,
  assistSessionId: 'assist-1',
};

const VALID_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
]);
const VALID_JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

describe('dna-service', () => {
  it('encrypts Buffer token with AES-256-GCM and never returns raw token in response', async () => {
    const saved: Record<string, unknown> = {};
    const res = await saveEncryptedBufferConfig(
      CTX,
      {
        rawToken: 'buf_tok_999',
        channelId: 'ch_1',
        defaultPublishMode: 'notify_me',
      },
      { updateBuffer: async (_cid, data) => Object.assign(saved, data) },
      KEY,
    );
    expect(res).toEqual({
      connected: true,
      channelId: 'ch_1',
      defaultPublishMode: 'notify_me',
    });
    expect(JSON.stringify(res)).not.toContain('buf_tok_999');
    expect(decryptSecret(String(saved.buffer_token_enc), KEY)).toBe(
      'buf_tok_999',
    );
  });

  it('rejects Buffer token mutation and Telegram pairing code generation during Admin Assist mode', async () => {
    const updateBuffer = vi.fn();
    await expect(
      saveEncryptedBufferConfig(
        ASSIST_CTX,
        {
          rawToken: 'buf_tok_999',
          channelId: 'ch_1',
          defaultPublishMode: 'notify_me',
        },
        { updateBuffer },
        KEY,
      ),
    ).rejects.toThrow(ForbiddenError);
    expect(updateBuffer).not.toHaveBeenCalled();

    const insertPairing = vi.fn();
    await expect(
      generateTelegramPairingCode(ASSIST_CTX, { insertPairing }, 'pep'),
    ).rejects.toThrow(ForbiddenError);
    expect(insertPairing).not.toHaveBeenCalled();
  });

  it('issues 6-char pairing code valid for 10 minutes and hashes it in DB', async () => {
    let storedHash = '';
    let storedCreatorId = '';
    let storedExpiresAt = '';
    const t0 = new Date('2026-11-27T07:00:00Z');
    const out = await generateTelegramPairingCode(
      CTX,
      {
        insertPairing: async (r) => {
          storedHash = r.code_hash;
          storedCreatorId = r.creator_id;
          storedExpiresAt = r.expires_at;
        },
      },
      'pep',
      t0,
    );
    expect(out.code).toMatch(/^[A-Z0-9]{6}$/);
    expect(storedHash).not.toBe(out.code);
    expect(storedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(storedCreatorId).toBe('c1');
    expect(out.expiresAt.getTime() - t0.getTime()).toBe(10 * 60 * 1000);
    expect(storedExpiresAt).toBe(out.expiresAt.toISOString());
  });

  it('runs visual descriptor distillation once for character_ref/style_ref and namespaces path by creator_id', async () => {
    const distill = vi
      .fn()
      .mockResolvedValue('Warm pastel flat-vector character in hoodie');
    const upload = vi.fn().mockResolvedValue(undefined);
    const asset = await createCreatorAsset(
      CTX,
      {
        bytes: VALID_PNG,
        mime: 'image/png',
        assetType: 'character_ref',
        label: 'Maskot',
      },
      {
        uploadPrivate: upload,
        insertAsset: async (row) => row,
        distillVisualDescriptor: distill,
      },
    );
    expect(distill).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(asset.creator_id).toBe('c1');
    expect(asset.storage_path.startsWith('c1/')).toBe(true);
    expect(asset.metadata.visual_descriptor).toContain('Warm pastel');
  });

  it('skips visual distillation for product_photo/brand_logo and handles Gemini vision errors without blocking upload', async () => {
    const distill = vi.fn().mockRejectedValue(new Error('Gemini 429'));
    const upload = vi.fn().mockResolvedValue(undefined);

    const productAsset = await createCreatorAsset(
      CTX,
      {
        bytes: VALID_JPG,
        mime: 'image/jpeg',
        assetType: 'product_photo',
        label: 'Rendang 250g',
        metadata: { price: 'Rp45.000', keranjang_note: 'Rendang 250g' },
      },
      {
        uploadPrivate: upload,
        insertAsset: async (row) => row,
        distillVisualDescriptor: distill,
      },
    );
    expect(distill).not.toHaveBeenCalled();
    expect(productAsset.metadata.price).toBe('Rp45.000');

    const styleAsset = await createCreatorAsset(
      CTX,
      {
        bytes: VALID_PNG,
        mime: 'image/png',
        assetType: 'style_ref',
        label: 'Gaya Pastel',
      },
      {
        uploadPrivate: upload,
        insertAsset: async (row) => row,
        distillVisualDescriptor: distill,
      },
    );
    expect(distill).toHaveBeenCalledTimes(1);
    expect(styleAsset.storage_path.startsWith('c1/')).toBe(true);
    expect(styleAsset.metadata.visual_descriptor).toBeUndefined();
  });

  it('rejects oversized (> 5 MB) or magic-byte-mismatched uploads before storage write', async () => {
    const upload = vi.fn();
    const insertAsset = vi.fn();

    await expect(
      createCreatorAsset(
        CTX,
        {
          bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]), // PDF bytes disguised as PNG
          mime: 'image/png',
          assetType: 'product_photo',
          label: 'Palsu',
        },
        { uploadPrivate: upload, insertAsset },
      ),
    ).rejects.toThrow(AssetValidationError);

    const oversized = new Uint8Array(5 * 1024 * 1024 + 1);
    oversized.set(VALID_JPG, 0);
    await expect(
      createCreatorAsset(
        CTX,
        {
          bytes: oversized,
          mime: 'image/jpeg',
          assetType: 'product_photo',
          label: 'Terlalu Besar',
        },
        { uploadPrivate: upload, insertAsset },
      ),
    ).rejects.toThrow(AssetValidationError);

    expect(upload).not.toHaveBeenCalled();
    expect(insertAsset).not.toHaveBeenCalled();
  });

  it('isolates trend notes by creator_id/shared, active flag, and expiry timestamp', async () => {
    const now = new Date('2026-11-27T07:00:00Z');
    const trends = await listTrendNotesForCreator(
      'c1',
      {
        listActiveTrendsForCreator: async () => [
          {
            id: 't1',
            creator_id: null,
            note_text: 'Sound akustik hangat pagi',
            active: true,
            created_at: '2026-11-26T00:00:00Z',
            expires_at: '2026-12-02T00:00:00Z',
          },
          {
            id: 't2',
            creator_id: 'c1',
            note_text: 'Tren hijab earth tone minggu ini',
            active: true,
            created_at: '2026-11-26T00:00:00Z',
            expires_at: '2026-12-01T00:00:00Z',
          },
          {
            id: 't3',
            creator_id: 'c2',
            note_text: 'Rahasia kreator lain',
            active: true,
            created_at: '2026-11-26T00:00:00Z',
            expires_at: '2026-12-01T00:00:00Z',
          },
          {
            id: 't4',
            creator_id: null,
            note_text: 'Sudah kedaluwarsa',
            active: true,
            created_at: '2026-11-10T00:00:00Z',
            expires_at: '2026-11-20T00:00:00Z',
          },
          {
            id: 't5',
            creator_id: 'c1',
            note_text: 'Dinonaktifkan',
            active: false,
            created_at: '2026-11-26T00:00:00Z',
            expires_at: '2026-12-01T00:00:00Z',
          },
        ],
      },
      now,
    );

    expect(trends.map((t) => t.id)).toEqual(['t1', 't2']);
  });

  it('distills onboarding Creator DNA with LLM fallback and appends style samples idempotently', async () => {
    const fallbackDna = await distillOnboardingDna(
      {
        displayName: 'Ibu Sari',
        niche: 'Kuliner Rumahan',
        targetAudience: 'Ibu rumah tangga sibuk',
        tone: 'Hangat dan jujur',
        sampleCaptions: ['Rendang empuk siap saji tanpa ribet!'],
      },
      {
        distillWithLlm: async () => {
          throw new Error('Gemini unavailable');
        },
      },
    );
    expect(fallbackDna).toContain('Ibu Sari');
    expect(fallbackDna).toContain('Kuliner Rumahan');
    expect(fallbackDna).toContain('Rendang empuk siap saji');

    const withSample = appendStyleSampleToDna(fallbackDna, {
      title: 'Promo Akhir Pekan',
      hook: 'Baru matang langsung wangi serumah!',
      caption: 'Klik keranjang kuning sebelum kehabisan.',
    });
    expect(withSample).toContain('Contoh Gaya');
    expect(withSample).toContain('Baru matang langsung wangi serumah!');

    const deduplicated = appendStyleSampleToDna(withSample, {
      title: 'Promo Akhir Pekan',
      hook: 'Baru matang langsung wangi serumah!',
      caption: 'Klik keranjang kuning sebelum kehabisan.',
    });
    expect(deduplicated).toBe(withSample);
  });
});

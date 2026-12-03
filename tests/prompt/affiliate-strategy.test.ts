import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_ASSIST_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  signAssistCookie,
  signSessionCookie,
} from '@/lib/auth/session';
import {
  buildAngleAndClaimGuidance,
  CLAIM_BASIS_OPTIONS,
  evaluateProductOpportunity,
  MARKETING_ANGLE_OPTIONS,
} from '@/lib/prompt/affiliate-strategy';
import { POST as opportunityScorePost } from '@/app/api/creator/opportunity-score/route';

const TEST_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://demo.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  GEMINI_API_KEY: 'gem-key',
  APP_SIGNING_SECRET: 's'.repeat(32),
  TOKEN_ENCRYPTION_KEY: 'b'.repeat(64),
  RENDER_CALLBACK_SECRET: 'r'.repeat(32),
  TELEGRAM_BOT_TOKEN: 'bot-token',
  TELEGRAM_WEBHOOK_SECRET: 'wh-secret',
  CRON_SECRET: 'cron-secret',
  NEXT_PUBLIC_APP_URL: 'https://app.example.test',
  ENABLE_PAID_PROVIDERS: false,
};

const CREATOR_1 = '11111111-1111-4111-8111-111111111111';
const CREATOR_2 = '22222222-2222-4222-8222-222222222222';
const ADMIN_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ASSIST_SID = '99999999-0000-4000-8000-000000000001';
const ASSET_C1 = '33333333-3333-4333-8333-333333333333';
const ASSET_C2 = '44444444-4444-4444-8444-444444444444';

let mockCookieMap = new Map<string, string>();

const fakeAssets = [
  {
    id: ASSET_C1,
    creator_id: CREATOR_1,
    asset_type: 'product_photo',
    label: 'Tumbler Vacuum 600ml',
    metadata: { price: '89000', keranjang_note: 'Etalase 1 Tumbler', usp: 'Tahan dingin 12 jam' },
  },
  {
    id: ASSET_C2,
    creator_id: CREATOR_2,
    asset_type: 'product_photo',
    label: 'Produk Rahasia C2',
    metadata: { price: '999000' },
  },
];

function createFakeAdmin() {
  return {
    from(table: string) {
      if (table === 'creators') {
        return {
          select() {
            return {
              eq(_col: string, val: string) {
                return {
                  async maybeSingle() {
                    if (val === CREATOR_1) {
                      return {
                        data: { id: CREATOR_1, role: 'creator', allow_admin_assist: true },
                        error: null,
                      };
                    }
                    if (val === ADMIN_1) {
                      return {
                        data: { id: ADMIN_1, role: 'admin', allow_admin_assist: false },
                        error: null,
                      };
                    }
                    return { data: null, error: null };
                  },
                };
              },
            };
          },
        };
      }
      if (table === 'admin_assist_sessions') {
        return {
          select() {
            const chain = {
              eq() {
                return chain;
              },
              is() {
                return chain;
              },
              gt() {
                return chain;
              },
              async maybeSingle() {
                return {
                  data: {
                    id: ASSIST_SID,
                    admin_id: ADMIN_1,
                    target_creator_id: CREATOR_1,
                    expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
                    revoked_at: null,
                  },
                  error: null,
                };
              },
            };
            return chain;
          },
        };
      }
      if (table === 'creator_assets') {
        return {
          select() {
            let creatorId = '';
            let ids: string[] = [];
            const chain = {
              eq(col: string, val: string) {
                if (col === 'creator_id') creatorId = val;
                return chain;
              },
              in(_col: string, val: string[]) {
                ids = val;
                return Promise.resolve({
                  data: fakeAssets.filter(
                    (a) => a.creator_id === creatorId && ids.includes(a.id),
                  ),
                  error: null,
                });
              },
            };
            return chain;
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

vi.mock('next/headers', () => ({
  cookies: async () => ({
    getAll() {
      return Array.from(mockCookieMap.entries()).map(([name, value]) => ({ name, value }));
    },
    get(name: string) {
      const value = mockCookieMap.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
  }),
}));

vi.mock('@/lib/env', () => ({
  getEnv: () => TEST_ENV,
}));

vi.mock('@/lib/db/supabase-server', () => ({
  createSupabaseAdminClient: () => createFakeAdmin(),
}));

beforeEach(() => {
  mockCookieMap = new Map();
});

describe('affiliate-strategy opportunity scoring & guidance', () => {
  it('scores a complete product promo with price, pain hook, photos, and clean claims as siap_gas (>= 75)', () => {
    const result = evaluateProductOpportunity({
      mode: 'product_promo',
      inputText:
        'Capek es batu cepat cair di jalan? Tumbler vacuum 600ml cuma Rp89.000, tahan dingin 12 jam, cek Keranjang Kuning.',
      selectedAssets: [
        {
          label: 'Tumbler Vacuum 600ml',
          assetType: 'product_photo',
          metadata: { price: '89000', keranjang_note: 'Etalase 1' },
        },
        {
          label: 'Detail Tutup Anti Bocor',
          assetType: 'product_photo',
        },
      ],
      hasProductClip: true,
      claimBasis: 'research_and_specs',
    });

    expect(result.totalScore).toBeGreaterThanOrEqual(75);
    expect(result.totalScore).toBeLessThanOrEqual(100);
    expect(result.grade).toBe('siap_gas');
    expect(result.flaggedClaims).toEqual([]);
    expect(result.breakdown.complianceSafety).toBe(25);
    expect(result.breakdown.visualProof).toBeGreaterThanOrEqual(18);
    expect(['price_value', 'problem_solution']).toContain(result.recommendedAngle);
  });

  it('flags Indonesian TikTok Shop medical and instant overclaims, drops grade to perlu_diperkuat, and gives actionable tips', () => {
    const result = evaluateProductOpportunity({
      mode: 'product_promo',
      inputText:
        'Serum ini dijamin putih dalam 1 hari, 100% ampuh menyembuhkan diabetes dan pasti laku keras!',
      selectedAssets: [],
    });

    expect(result.flaggedClaims.length).toBeGreaterThanOrEqual(2);
    expect(result.breakdown.complianceSafety).toBeLessThan(15);
    expect(result.grade).toBe('perlu_diperkuat');
    expect(result.actionableTips.length).toBeGreaterThan(0);
  });

  it('recommends distinct marketing angles based on content cues and emits clean research vs first-hand claim guidance', () => {
    expect(MARKETING_ANGLE_OPTIONS.length).toBeGreaterThanOrEqual(6);
    expect(CLAIM_BASIS_OPTIONS).toHaveLength(2);

    const textureScore = evaluateProductOpportunity({
      mode: 'product_promo',
      inputText: 'Unboxing bahan katun combed 24s, jahitan rapi dan tekstur adem banget buat dipakai keluar.',
      selectedAssets: [{ label: 'Kaos Polos', assetType: 'product_photo' }],
    });
    expect(textureScore.recommendedAngle).toBe('unboxing_texture');

    const mythScore = evaluateProductOpportunity({
      mode: 'vlog_affiliate',
      inputText: 'Katanya kopi tubruk selalu pahit? Padahal beda banget kalau dibanding sama roast medium ini.',
    });
    expect(mythScore.recommendedAngle).toBe('comparison_myth');

    const researchGuidance = buildAngleAndClaimGuidance('price_value', 'research_and_specs');
    expect(researchGuidance).toMatch(/harga|nilai/i);
    expect(researchGuidance).toMatch(/DILARANG.*memakai produk sendiri|spesifikasi/i);

    const firstHandGuidance = buildAngleAndClaimGuidance('daily_routine', 'first_hand_experience');
    expect(firstHandGuidance).toMatch(/rutinitas/i);
    expect(firstHandGuidance).toMatch(/pengalaman pribadi|POV/i);
  });

  it('POST /api/creator/opportunity-score requires auth, scopes selectedAssetIds to effectiveCreatorId under Admin Assist, and ignores cross-creator assets', async () => {
    const unauth = await opportunityScorePost(
      new Request('https://app.example.test/api/creator/opportunity-score', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ inputText: 'Promo kopi' }),
      }),
    );
    expect(unauth.status).toBe(401);

    mockCookieMap = new Map([
      [SESSION_COOKIE_NAME, signSessionCookie({ creatorId: ADMIN_1, role: 'admin' }, TEST_ENV.APP_SIGNING_SECRET)],
      [
        ADMIN_ASSIST_COOKIE_NAME,
        signAssistCookie(
          { assistSessionId: ASSIST_SID, adminId: ADMIN_1, targetCreatorId: CREATOR_1 },
          TEST_ENV.APP_SIGNING_SECRET,
        ),
      ],
    ]);

    const res = await opportunityScorePost(
      new Request('https://app.example.test/api/creator/opportunity-score', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'product_promo',
          inputText: 'Capek minum hangat terus di kantor? Cek tumbler ini!',
          selectedAssetIds: [ASSET_C1, ASSET_C2], // ASSET_C2 belongs to CREATOR_2 and must be ignored
        }),
      }),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.totalScore).toBeGreaterThanOrEqual(65);
    expect(json.matchedAssetCount).toBe(1);
    expect(json.recommendedAngle).toBeTruthy();
  });
});

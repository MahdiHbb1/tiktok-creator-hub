import { describe, it, expect, vi } from 'vitest';
import {
  BANNED_AI_CLICHES,
  buildBlueprintPromptGuidance,
  ECOMMERCE_PRODUCT_LOCK_PROMPT,
  HOOK_FORMULAS,
  INDONESIAN_HUMANIZER_SYSTEM_PROMPT,
  SOUND_NOTE_ANTI_HALLUCINATION_RULE,
  stripBannedAiCliches,
} from '@/lib/prompt/prompts-catalog';
import {
  createJobAndDraftBlueprint,
  generateDailyBriefForCreator,
} from '@/lib/prompt/blueprint-service';
import { CreatorValidationError, NotFoundError } from '@/lib/creator/dna-service';

describe('prompts-catalog', () => {
  it('bans Indonesian AI clichés, defines hook formulas, enforces Product-Lock, and prevents sound hallucination', () => {
    expect(BANNED_AI_CLICHES).toContain('Di era digital saat ini');
    expect(BANNED_AI_CLICHES).toContain('Tahukah kamu');
    expect(BANNED_AI_CLICHES).toContain('Simak sampai habis');

    expect(INDONESIAN_HUMANIZER_SYSTEM_PROMPT).toContain('Di era digital saat ini');
    expect(INDONESIAN_HUMANIZER_SYSTEM_PROMPT).toContain('Tahukah kamu');
    expect(INDONESIAN_HUMANIZER_SYSTEM_PROMPT).toContain('Simak sampai habis');
    expect(ECOMMERCE_PRODUCT_LOCK_PROMPT).toMatch(/Product-Lock|foto asli|tidak pernah/i);
    expect(SOUND_NOTE_ANTI_HALLUCINATION_RULE).toMatch(/DILARANG|JANGAN|judul lagu/i);
    expect(HOOK_FORMULAS.length).toBeGreaterThanOrEqual(4);

    const promoGuidance = buildBlueprintPromptGuidance('product_promo', 'silent_or_native');
    expect(promoGuidance).toContain('Product-Lock');
    expect(promoGuidance).toContain('silent_or_native');

    expect(
      stripBannedAiCliches('Di era digital saat ini, kopi makin mahal. Simak sampai habis!'),
    ).toBe('Kopi makin mahal.');
  });

  it('enforces humanizer-indonesia anti-slop rules: strips em-dashes while preserving Indonesian reduplications, bans kalke/intensifiers, and blocks fabricated first-hand claims', () => {
    // Em-dashes replaced cleanly, hyphenated reduplications ("jalan-jalan", "produk-produk") preserved
    expect(
      stripBannedAiCliches(
        'Tidak dapat dipungkiri, jalan-jalan sore makin asyik — apalagi bawa produk-produk hemat 15-30 menit.',
      ),
    ).toBe('Jalan-jalan sore makin asyik, apalagi bawa produk-produk hemat 15-30 menit.');

    // Additional Indonesian AI opening/closing tells stripped deterministically
    expect(
      stripBannedAiCliches(
        'Seiring dengan perkembangan teknologi yang semakin pesat, resep ini cepat jadi. Sebagai penutup, coba sekarang.',
      ),
    ).toBe('Resep ini cepat jadi. Coba sekarang.');

    // Prompt system rules reflect humanizer-indonesia & anti-fabrication guardrails
    expect(INDONESIAN_HUMANIZER_SYSTEM_PROMPT).toMatch(/nominalisasi|verba ringan/i);
    expect(INDONESIAN_HUMANIZER_SYSTEM_PROMPT).toMatch(/yang mana|kalke/i);
    expect(INDONESIAN_HUMANIZER_SYSTEM_PROMPT).toMatch(/em-dash|em dash/i);
    expect(INDONESIAN_HUMANIZER_SYSTEM_PROMPT).toMatch(/pengalaman pribadi|fakta/i);

    // None of the hook formulas themselves should contain AI em-dash slop
    for (const hook of HOOK_FORMULAS) {
      expect(hook.pattern).not.toMatch(/[—–]/);
    }
  });
});

describe('blueprint-service', () => {
  it('fetches DNA/assets/trends strictly for effectiveCreatorId, sets is_aigc=true for faceless_ai, and runs Humanizer', async () => {
    const fetchCreator = vi.fn().mockResolvedValue({
      id: 'c1',
      dna_markdown: 'Santai',
      default_mode: 'faceless_ai',
      default_audio_mode: 'edge_tts',
    });
    const listAssets = vi.fn().mockResolvedValue([]);
    const listTrends = vi.fn().mockResolvedValue([]);
    const humanize = vi
      .fn()
      .mockImplementation(async (t: string) => t.replace('Di era digital saat ini, ', ''));
    const genBlueprint = vi.fn().mockResolvedValue({
      title: 'Fakta Kopi',
      hook_text: 'Di era digital saat ini, kopi makin mahal',
      voiceover_script: 'Di era digital saat ini, begini cara hemat.',
      talking_points: [],
      caption_text: 'Setuju gak?',
      hashtags: ['#kopi'],
      sound_note: 'Beat santai lo-fi di tab Trending TikTok',
      product_link_note: '',
      scenes: [
        {
          scene_index: 0,
          duration_sec: 5,
          narration_text: 'Begini cara hemat.',
          on_screen_text: 'Hemat Kopi',
          visual_type: 'html_motion_card',
          visual_prompt: 'Minimalist coffee card',
          motion_preset: 'static_card',
        },
      ],
    });

    const job = await createJobAndDraftBlueprint(
      {
        actorId: 'admin-1',
        effectiveCreatorId: 'c1',
        role: 'admin',
        isAdminAssist: true,
        assistSessionId: 'assist-1',
      },
      { mode: 'faceless_ai', sourceChannel: 'pwa', inputText: 'fakta kopi' },
      {
        fetchCreator,
        listAssets,
        listTrends,
        saveJob: async (j) => j,
        llm: {
          generateBlueprint: genBlueprint,
          humanizeIndonesianCopy: humanize,
        } as never,
      },
    );

    expect(fetchCreator).toHaveBeenCalledWith('c1');
    expect(listAssets).toHaveBeenCalledWith('c1');
    expect(listTrends).toHaveBeenCalledWith('c1');
    expect(job.creator_id).toBe('c1');
    expect(job.is_aigc).toBe(true);
    expect(humanize).toHaveBeenCalled();
    expect(job.hook_text).toBe('kopi makin mahal');
    expect(job.voiceover_script).toBe('begini cara hemat.');
    expect(job.status).toBe('awaiting_script_approval');
  });

  it('enforces Product-Lock for product_promo, rejects cross-creator selectedAssetIds, and transcribes voice note STT', async () => {
    const transcribe = vi.fn().mockResolvedValue('Promo rendang 250g harga 45 ribu');
    const genBlueprint = vi.fn().mockResolvedValue({
      title: 'Promo Rendang',
      hook_text: 'Baru matang!',
      voiceover_script: '',
      talking_points: [],
      caption_text: 'Cobain rendang rumahan ini.',
      hashtags: ['#rendang'],
      sound_note: 'Musik ceria di tab Trending TikTok',
      product_link_note: 'Keranjang Kuning: Rendang 250g',
      scenes: [
        {
          scene_index: 0,
          duration_sec: 4,
          narration_text: '',
          on_screen_text: 'Rp45.000',
          visual_type: 'ai_image', // AI tried to regenerate product photo; Product-Lock must coerce it!
          visual_prompt: 'Render product',
          motion_preset: 'zoom_in',
        },
      ],
    });

    const asset1 = {
      id: '11111111-1111-4111-8111-111111111111',
      creator_id: 'c1',
      asset_type: 'product_photo' as const,
      label: 'Rendang 250g',
      metadata: { price: '45000', keranjang_note: 'Rendang 250g' },
    };

    const job = await createJobAndDraftBlueprint(
      { actorId: 'c1', effectiveCreatorId: 'c1', role: 'creator', isAdminAssist: false },
      {
        mode: 'product_promo',
        audioMode: 'silent_or_native',
        sourceChannel: 'telegram',
        inputText: '',
        selectedAssetIds: [asset1.id],
        voiceNote: {
          bytes: new Uint8Array([0x4f, 0x67, 0x67, 0x53]),
          mimeType: 'audio/ogg',
        },
      },
      {
        fetchCreator: async () => ({
          id: 'c1',
          dna_markdown: 'Hangat',
          default_mode: 'product_promo',
          default_audio_mode: 'silent_or_native',
        }),
        listAssets: async () => [asset1],
        listTrends: async () => [{ creator_id: 'c1', note_text: 'Sound masak viral' }],
        saveJob: async (j) => j,
        llm: {
          transcribeVoiceNote: transcribe,
          generateBlueprint: genBlueprint,
          humanizeIndonesianCopy: async (t: string) => t,
        } as never,
      },
    );

    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(job.is_aigc).toBe(false);
    expect(job.scenes[0].visual_type).toBe('locked_product_photo');
    expect(job.scenes[0].asset_id).toBe(asset1.id);

    await expect(
      createJobAndDraftBlueprint(
        { actorId: 'c1', effectiveCreatorId: 'c1', role: 'creator', isAdminAssist: false },
        {
          mode: 'product_promo',
          inputText: 'Test',
          selectedAssetIds: ['22222222-2222-4222-8222-222222222222'],
        },
        {
          fetchCreator: async () => ({
            id: 'c1',
            dna_markdown: '',
            default_mode: 'product_promo',
            default_audio_mode: 'silent_or_native',
          }),
          listAssets: async () => [asset1],
          listTrends: async () => [],
          saveJob: async (j) => j,
          llm: {
            generateBlueprint: genBlueprint,
            humanizeIndonesianCopy: async (t: string) => t,
          } as never,
        },
      ),
    ).rejects.toThrow(NotFoundError);
  });

  it('handles blocked TikTok reference URL gracefully when manual notes exist, and fails cleanly when no fallback input is given', async () => {
    const extractReference = vi.fn().mockResolvedValue({
      status: 'blocked_fallback_required',
      reason: 'HTTP 403',
    });
    const genBlueprint = vi.fn().mockResolvedValue({
      title: 'Ref Manual',
      hook_text: 'Hook segar',
      voiceover_script: 'Isi script',
      talking_points: ['Poin 1'],
      caption_text: 'Caption oke',
      hashtags: ['#tips'],
      sound_note: 'Tempo cepat',
      product_link_note: '',
      scenes: [
        {
          scene_index: 0,
          duration_sec: 5,
          narration_text: 'Isi script',
          on_screen_text: 'Tips',
          visual_type: 'user_clip',
          visual_prompt: 'Vlog',
          motion_preset: 'static_card',
        },
      ],
    });

    const job = await createJobAndDraftBlueprint(
      { actorId: 'c1', effectiveCreatorId: 'c1', role: 'creator', isAdminAssist: false },
      {
        mode: 'vlog_affiliate',
        inputText: '',
        inputReferenceUrl: 'https://www.tiktok.com/@u/video/1',
        referenceManualNotes: 'Caption tempelan manual: cara pilih tumbler anti bocor',
      },
      {
        fetchCreator: async () => ({
          id: 'c1',
          dna_markdown: 'Energik',
          default_mode: 'vlog_affiliate',
          default_audio_mode: 'silent_or_native',
        }),
        listAssets: async () => [],
        listTrends: async () => [],
        saveJob: async (j) => j,
        extractReference,
        llm: {
          generateBlueprint: genBlueprint,
          humanizeIndonesianCopy: async (t: string) => t,
        } as never,
      },
    );

    expect(job.mode).toBe('vlog_affiliate');
    expect(genBlueprint.mock.calls[0][0].referenceData?.rawNotes).toContain('tumbler anti bocor');

    await expect(
      createJobAndDraftBlueprint(
        { actorId: 'c1', effectiveCreatorId: 'c1', role: 'creator', isAdminAssist: false },
        {
          mode: 'vlog_affiliate',
          inputText: '',
          inputReferenceUrl: 'https://www.tiktok.com/@u/video/1',
        },
        {
          fetchCreator: async () => ({
            id: 'c1',
            dna_markdown: '',
            default_mode: 'vlog_affiliate',
            default_audio_mode: 'silent_or_native',
          }),
          listAssets: async () => [],
          listTrends: async () => [],
          saveJob: async (j) => j,
          extractReference,
          llm: {
            generateBlueprint: genBlueprint,
            humanizeIndonesianCopy: async (t: string) => t,
          } as never,
        },
      ),
    ).rejects.toThrow(CreatorValidationError);
  });

  it('generates and persists a stateless single-creator Daily Brief of 3 humanized ideas', async () => {
    const saveBrief = vi.fn().mockResolvedValue(undefined);
    const generateDailyBrief = vi.fn().mockResolvedValue({
      ideas: [
        {
          title: 'Ide 1',
          hook: 'Di era digital saat ini, ini wajib dicoba!',
          angle: 'Demo cepat 15 detik',
          suggested_mode: 'product_promo',
          sound_note: 'Beat ceria di tab Trending TikTok',
        },
        {
          title: 'Ide 2',
          hook: 'Unboxing paket hemat',
          angle: 'Review jujur pemakaian harian',
          suggested_mode: 'vlog_affiliate',
          sound_note: 'Suara asli jernih',
        },
        {
          title: 'Ide 3',
          hook: '3 fakta unik kopi tubruk',
          angle: 'Motion card edukasi',
          suggested_mode: 'faceless_ai',
          sound_note: 'Lo-fi santai',
        },
      ],
    });
    const humanize = vi
      .fn()
      .mockImplementation(async (t: string) => t.replace('Di era digital saat ini, ', ''));

    const brief = await generateDailyBriefForCreator('c1', '2026-12-01', {
      fetchCreator: async () => ({
        id: 'c1',
        dna_markdown: 'Santai & hangat',
        default_mode: 'product_promo',
        default_audio_mode: 'silent_or_native',
      }),
      listAssets: async () => [{ id: 'a1', creator_id: 'c1', asset_type: 'product_photo', label: 'Kopi Robusta' }],
      listTrends: async () => [
        { creator_id: null, note_text: 'Tren kopi susu gula aren' },
        { creator_id: 'c2', note_text: 'Bocoran akun lain - harus disaring!' },
      ],
      saveBrief,
      llm: {
        generateDailyBrief,
        humanizeIndonesianCopy: humanize,
      } as never,
    });

    expect(brief.ideas).toHaveLength(3);
    expect(brief.ideas[0].hook).toBe('ini wajib dicoba!');
    expect(generateDailyBrief.mock.calls[0][0].trendNotes).toEqual([
      'Tren kopi susu gula aren',
    ]);
    expect(saveBrief).toHaveBeenCalledWith({
      creator_id: 'c1',
      brief_date: '2026-12-01',
      ideas_json: brief.ideas,
    });
  });

  it('throws manual-notes validation when TikTok URL is blocked even if creator owns assets, and avoids leaking unrelated product notes into faceless_ai', async () => {
    const extractReference = vi.fn().mockResolvedValue({
      status: 'blocked_fallback_required',
      reason: 'HTTP 403',
    });
    const ownedAsset = {
      id: '11111111-1111-4111-8111-111111111111',
      creator_id: 'c1',
      asset_type: 'product_photo',
      label: 'Rendang 250g',
      metadata: { keranjang_note: 'Rendang 250g' },
    };
    const genBlueprint = vi.fn().mockResolvedValue({
      title: 'Fakta Teh Hijau',
      hook_text: 'Minum teh hijau pagi hari.',
      voiceover_script: 'Simak fakta singkat teh hijau.',
      talking_points: [],
      caption_text: 'Bener gak nih?',
      hashtags: ['#tehhijau'],
      sound_note: 'Beat lo-fi santai',
      product_link_note: '',
      scenes: [
        {
          scene_index: 0,
          duration_sec: 4,
          narration_text: 'Minum teh hijau pagi hari.',
          on_screen_text: 'Teh Hijau',
          visual_type: 'html_motion_card',
          visual_prompt: 'Tea card',
          motion_preset: 'static_card',
        },
      ],
    });

    await expect(
      createJobAndDraftBlueprint(
        { actorId: 'c1', effectiveCreatorId: 'c1', role: 'creator', isAdminAssist: false },
        {
          mode: 'vlog_affiliate',
          inputText: '',
          inputReferenceUrl: 'https://www.tiktok.com/@u/video/1',
        },
        {
          fetchCreator: async () => ({
            id: 'c1',
            dna_markdown: 'Santai',
            default_mode: 'vlog_affiliate',
            default_audio_mode: 'silent_or_native',
          }),
          listAssets: async () => [ownedAsset],
          listTrends: async () => [],
          saveJob: async (j) => j,
          extractReference,
          llm: {
            generateBlueprint: genBlueprint,
            humanizeIndonesianCopy: async (t: string) => t,
          } as never,
        },
      ),
    ).rejects.toThrow(CreatorValidationError);

    const facelessJob = await createJobAndDraftBlueprint(
      { actorId: 'c1', effectiveCreatorId: 'c1', role: 'creator', isAdminAssist: false },
      {
        mode: 'faceless_ai',
        inputText: 'Fakta teh hijau',
      },
      {
        fetchCreator: async () => ({
          id: 'c1',
          dna_markdown: 'Santai',
          default_mode: 'faceless_ai',
          default_audio_mode: 'edge_tts',
        }),
        listAssets: async () => [ownedAsset],
        listTrends: async () => [],
        saveJob: async (j) => j,
        llm: {
          generateBlueprint: genBlueprint,
          humanizeIndonesianCopy: async (t: string) => t,
        } as never,
      },
    );

    expect(genBlueprint.mock.calls[0][0].assets).toEqual([]);
    expect(facelessJob.product_link_note).toBe('');
  });

  it('deterministically strips banned clichés from Humanizer output and scene narration_text, and clamps oversized Daily Brief copy', async () => {
    const genBlueprint = vi.fn().mockResolvedValue({
      title: 'Tips Hemat',
      hook_text: 'Di era digital saat ini, ngopi hemat itu gampang.',
      voiceover_script: 'Tahukah kamu, ini caranya.',
      talking_points: [],
      caption_text: 'Simak sampai habis, coba hari ini.',
      hashtags: ['#hemat'],
      sound_note: 'Santai',
      product_link_note: '',
      scenes: [
        {
          scene_index: 0,
          duration_sec: 4,
          narration_text: 'Tahukah kamu, seduh kopi tubruk bikin hemat. Simak sampai habis!',
          on_screen_text: 'Hemat',
          visual_type: 'html_motion_card',
          visual_prompt: 'Card',
          motion_preset: 'static_card',
        },
      ],
    });

    const job = await createJobAndDraftBlueprint(
      { actorId: 'c1', effectiveCreatorId: 'c1', role: 'creator', isAdminAssist: false },
      { mode: 'faceless_ai', inputText: 'Tips hemat kopi' },
      {
        fetchCreator: async () => ({
          id: 'c1',
          dna_markdown: 'Santai',
          default_mode: 'faceless_ai',
          default_audio_mode: 'edge_tts',
        }),
        listAssets: async () => [],
        listTrends: async () => [],
        saveJob: async (j) => j,
        llm: {
          generateBlueprint: genBlueprint,
          // Simulate LLM returning uncleaned banned clichés despite instruction
          humanizeIndonesianCopy: async (t: string) => t,
        } as never,
      },
    );

    expect(job.hook_text).not.toMatch(/Di era digital saat ini/i);
    expect(job.voiceover_script).not.toMatch(/Tahukah kamu/i);
    expect(job.caption_text).not.toMatch(/Simak sampai habis/i);
    expect(job.scenes[0].narration_text).not.toMatch(/Tahukah kamu|Simak sampai habis/i);

    const brief = await generateDailyBriefForCreator('c1', '2026-12-01', {
      fetchCreator: async () => ({
        id: 'c1',
        dna_markdown: 'Santai',
        default_mode: 'faceless_ai',
        default_audio_mode: 'edge_tts',
      }),
      listAssets: async () => [],
      listTrends: async () => [],
      llm: {
        generateDailyBrief: async () => ({
          ideas: [
            { title: 'A', hook: 'Pendek 1', angle: 'Sudut 1', suggested_mode: 'faceless_ai', sound_note: 'S1' },
            { title: 'B', hook: 'Pendek 2', angle: 'Sudut 2', suggested_mode: 'product_promo', sound_note: 'S2' },
            { title: 'C', hook: 'Pendek 3', angle: 'Sudut 3', suggested_mode: 'vlog_affiliate', sound_note: 'S3' },
          ],
        }),
        humanizeIndonesianCopy: async (t: string) => `${t} ${'x'.repeat(600)}`,
      } as never,
    });

    expect(brief.ideas[0].hook.length).toBeLessThanOrEqual(300);
    expect(brief.ideas[0].angle.length).toBeLessThanOrEqual(500);
  });

  it('defaults product_promo audio_mode to silent_or_native even when new creator row has Postgres default edge_tts, and returns briefId from generateDailyBriefForCreator', async () => {
    const genBlueprint = vi.fn().mockResolvedValue({
      title: 'Promo Tumbler',
      hook_text: 'Anti bocor!',
      voiceover_script: '',
      talking_points: [],
      caption_text: 'Cek keranjang!',
      hashtags: ['#tumbler'],
      sound_note: 'Trending TikTok',
      product_link_note: 'Etalase 1',
      scenes: [
        {
          scene_index: 0,
          duration_sec: 4,
          narration_text: '',
          on_screen_text: 'Anti Bocor',
          visual_type: 'locked_product_photo',
          visual_prompt: 'Tumbler',
          motion_preset: 'zoom_in',
        },
      ],
    });

    const promoJobDefault = await createJobAndDraftBlueprint(
      { actorId: 'c-new', effectiveCreatorId: 'c-new', role: 'creator', isAdminAssist: false },
      { mode: 'product_promo', inputText: 'Promo tumbler' },
      {
        fetchCreator: async () => ({
          id: 'c-new',
          dna_markdown: 'Santai',
          default_mode: 'product_promo',
          default_audio_mode: 'edge_tts', // Postgres default on new accounts
        }),
        listAssets: async () => [],
        listTrends: async () => [],
        saveJob: async (j) => j,
        llm: {
          generateBlueprint: genBlueprint,
          humanizeIndonesianCopy: async (t: string) => t,
        } as never,
      },
    );
    expect(promoJobDefault.audio_mode).toBe('silent_or_native');

    const promoJobExplicit = await createJobAndDraftBlueprint(
      { actorId: 'c-new', effectiveCreatorId: 'c-new', role: 'creator', isAdminAssist: false },
      { mode: 'product_promo', audioMode: 'edge_tts', inputText: 'Promo tumbler TTS' },
      {
        fetchCreator: async () => ({
          id: 'c-new',
          dna_markdown: 'Santai',
          default_mode: 'product_promo',
          default_audio_mode: 'edge_tts',
        }),
        listAssets: async () => [],
        listTrends: async () => [],
        saveJob: async (j) => j,
        llm: {
          generateBlueprint: genBlueprint,
          humanizeIndonesianCopy: async (t: string) => t,
        } as never,
      },
    );
    expect(promoJobExplicit.audio_mode).toBe('edge_tts');

    const brief = await generateDailyBriefForCreator('c-new', '2026-12-01', {
      fetchCreator: async () => ({
        id: 'c-new',
        dna_markdown: 'Santai',
        default_mode: 'product_promo',
        default_audio_mode: 'edge_tts',
      }),
      listAssets: async () => [],
      listTrends: async () => [],
      saveBrief: async () => ({ id: 'brief-uuid-1' }),
      llm: {
        generateDailyBrief: async () => ({
          ideas: [
            { title: 'A', hook: 'H1', angle: 'A1', suggested_mode: 'product_promo', sound_note: 'S1' },
            { title: 'B', hook: 'H2', angle: 'A2', suggested_mode: 'vlog_affiliate', sound_note: 'S2' },
            { title: 'C', hook: 'H3', angle: 'A3', suggested_mode: 'faceless_ai', sound_note: 'S3' },
          ],
        }),
        humanizeIndonesianCopy: async (t: string) => t,
      } as never,
    });

    expect((brief as { briefId?: string }).briefId).toBe('brief-uuid-1');
  });

  it('injects selected marketingAngle and claimBasis guidance into generateBlueprint prompt input', async () => {
    const genBlueprint = vi.fn().mockResolvedValue({
      title: 'Promo Hemat',
      hook_text: 'Modal 45 ribu udah dapat paket lengkap',
      voiceover_script: '',
      talking_points: [],
      caption_text: 'Cek keranjang kuning sekarang.',
      hashtags: ['#hemat'],
      sound_note: 'Beat santai',
      product_link_note: 'Etalase 1',
      scenes: [
        {
          scene_index: 0,
          duration_sec: 4,
          narration_text: '',
          on_screen_text: 'Rp45.000',
          visual_type: 'locked_product_photo',
          visual_prompt: 'Produk',
          motion_preset: 'zoom_in',
        },
      ],
    });

    const guidanceWithAngle = buildBlueprintPromptGuidance(
      'product_promo',
      'silent_or_native',
      {
        marketingAngle: 'price_value',
        claimBasis: 'research_and_specs',
      },
    );
    expect(guidanceWithAngle).toMatch(/Harga & Nilai|nilai hemat/i);
    expect(guidanceWithAngle).toMatch(/Riset & Spesifikasi/i);

    await createJobAndDraftBlueprint(
      { actorId: 'c1', effectiveCreatorId: 'c1', role: 'creator', isAdminAssist: false },
      {
        mode: 'product_promo',
        inputText: 'Promo kopi tubruk 45 ribu',
        marketingAngle: 'unboxing_texture',
        claimBasis: 'first_hand_experience',
      },
      {
        fetchCreator: async () => ({
          id: 'c1',
          dna_markdown: 'Santai',
          default_mode: 'product_promo',
          default_audio_mode: 'silent_or_native',
        }),
        listAssets: async () => [],
        listTrends: async () => [],
        saveJob: async (j) => j,
        llm: {
          generateBlueprint: genBlueprint,
          humanizeIndonesianCopy: async (t: string) => t,
        } as never,
      },
    );

    const passedPrompt = String(genBlueprint.mock.calls[0][0].inputText ?? '');
    expect(passedPrompt).toMatch(/Detail Fisik|Tekstur/i);
    expect(passedPrompt).toMatch(/Pengalaman Pribadi/i);
  });
});

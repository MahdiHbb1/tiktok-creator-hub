import { z } from 'zod';
import type { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { decryptSecret, encryptSecret } from '@/lib/security/crypto';

export const BYOK_PROVIDER_VALUES = [
  'gemini',
  'elevenlabs',
  'fish_audio',
  'openai',
  'fal',
  'replicate',
] as const;

export type ByokProvider = (typeof BYOK_PROVIDER_VALUES)[number];
export type ByokCategory = 'llm' | 'tts' | 'image';

export const ByokProviderSchema = z.enum(BYOK_PROVIDER_VALUES);

export interface ByokProviderCatalogItem {
  provider: ByokProvider;
  label: string;
  category: ByokCategory;
  categoryLabel: string;
  defaultModel: string;
  placeholder: string;
  setupHint: string;
}

export const BYOK_PROVIDER_CATALOG: readonly ByokProviderCatalogItem[] = [
  {
    provider: 'gemini',
    label: 'Google Gemini API',
    category: 'llm',
    categoryLabel: 'Skrip & Storyboard AI',
    defaultModel: 'gemini-3.5-flash-lite',
    placeholder: 'AIzaSy...',
    setupHint:
      'Gunakan Gemini API Key dari Google AI Studio (aistudio.google.com/api-keys). Gratis tersedia: gemini-3.5-flash-lite (500 RPD default), gemini-4-hydrogen, atau gemini-3.8-flash.',
  },
  {
    provider: 'elevenlabs',
    label: 'ElevenLabs TTS',
    category: 'tts',
    categoryLabel: 'Suara AI Premium',
    defaultModel: 'eleven_multilingual_v2',
    placeholder: 'sk_...',
    setupHint:
      'Menggantikan Edge TTS dengan suara natural multibahasa saat render video.',
  },
  {
    provider: 'fish_audio',
    label: 'Fish Audio S1/TTS',
    category: 'tts',
    categoryLabel: 'Suara AI Premium',
    defaultModel: 'speech-1.6',
    placeholder: 'fish_...',
    setupHint:
      'Suara AI realistis dan ekspresif untuk voiceover konten berbahasa Indonesia.',
  },
  {
    provider: 'openai',
    label: 'OpenAI Audio (TTS)',
    category: 'tts',
    categoryLabel: 'Suara AI Premium',
    defaultModel: 'gpt-4o-mini-tts',
    placeholder: 'sk-proj-...',
    setupHint: 'Memakai OpenAI Audio API untuk voiceover video yang jernih.',
  },
  {
    provider: 'fal',
    label: 'Fal.ai (FLUX Visual)',
    category: 'image',
    categoryLabel: 'Visual AI 9:16',
    defaultModel: 'fal-ai/flux/schnell',
    placeholder: 'key_id:key_secret',
    setupHint:
      'Diprioritaskan untuk menghasilkan visual scene AI resolusi vertikal tajam.',
  },
  {
    provider: 'replicate',
    label: 'Replicate (FLUX Visual)',
    category: 'image',
    categoryLabel: 'Visual AI 9:16',
    defaultModel: 'black-forest-labs/flux-schnell',
    placeholder: 'r8_...',
    setupHint:
      'Alternatif generator visual AI 9:16 memakai token Replicate Anda.',
  },
] as const;

export interface SafeCreatorApiKeyItem extends ByokProviderCatalogItem {
  connected: boolean;
  keyHint: string | null;
  preferredModel: string | null;
  isActive: boolean;
  updatedAt: string | null;
}

export interface ResolvedCreatorApiKey {
  provider: ByokProvider;
  apiKey: string;
  preferredModel: string | null;
}

interface RawCreatorApiKeyRow {
  provider: ByokProvider;
  key_enc?: string;
  key_hint: string;
  preferred_model: string | null;
  is_active: boolean;
  updated_at: string;
}

/**
 * Produces a non-reversible masked key hint (e.g. `••••a9Z3`) safe for UI display.
 */
export function maskApiKeyHint(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length < 6) {
    return '••••';
  }
  return `••••${trimmed.slice(-4)}`;
}

export async function listCreatorApiKeys(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
): Promise<SafeCreatorApiKeyItem[]> {
  let rowMap = new Map<ByokProvider, RawCreatorApiKeyRow>();

  try {
    const { data, error } = await admin
      .from('creator_api_keys')
      .select('provider, key_hint, preferred_model, is_active, updated_at')
      .eq('creator_id', creatorId);

    if (!error && Array.isArray(data)) {
      rowMap = new Map(
        (data as RawCreatorApiKeyRow[]).map((row) => [row.provider, row]),
      );
    }
  } catch {
    // Graceful empty fallback if table not yet migrated in tests/dev
  }

  return BYOK_PROVIDER_CATALOG.map((meta) => {
    const existing = rowMap.get(meta.provider);
    return {
      ...meta,
      connected: Boolean(existing?.is_active),
      keyHint: existing?.key_hint || null,
      preferredModel: existing?.preferred_model || null,
      isActive: Boolean(existing?.is_active),
      updatedAt: existing?.updated_at || null,
    };
  });
}

export async function upsertCreatorApiKey(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  input: {
    provider: ByokProvider;
    rawApiKey: string;
    preferredModel?: string | null;
  },
  masterKeyHex: string,
): Promise<SafeCreatorApiKeyItem> {
  const cleanKey = input.rawApiKey.trim();
  if (cleanKey.length < 8 || cleanKey.length > 512) {
    throw new Error('API Key harus antara 8 hingga 512 karakter.');
  }

  const cleanModel = input.preferredModel?.trim() || null;
  if (cleanModel && !/^[A-Za-z0-9._:/-]{2,100}$/.test(cleanModel)) {
    throw new Error('Nama model pilihan mengandung karakter tidak valid.');
  }

  const keyEnc = encryptSecret(cleanKey, masterKeyHex);
  const keyHint = maskApiKeyHint(cleanKey);

  const { data, error } = await admin
    .from('creator_api_keys')
    .upsert(
      {
        creator_id: creatorId,
        provider: input.provider,
        key_enc: keyEnc,
        key_hint: keyHint,
        preferred_model: cleanModel,
        is_active: true,
      },
      { onConflict: 'creator_id,provider' },
    )
    .select('provider, key_hint, preferred_model, is_active, updated_at')
    .single();

  if (error || !data) {
    throw error ?? new Error('Gagal menyimpan API key terenkripsi.');
  }

  const row = data as RawCreatorApiKeyRow;
  const meta = BYOK_PROVIDER_CATALOG.find((c) => c.provider === input.provider)!;
  return {
    ...meta,
    connected: Boolean(row.is_active),
    keyHint: row.key_hint,
    preferredModel: row.preferred_model,
    isActive: Boolean(row.is_active),
    updatedAt: row.updated_at,
  };
}

export async function deleteCreatorApiKey(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  provider: ByokProvider,
): Promise<void> {
  const { error } = await admin
    .from('creator_api_keys')
    .delete()
    .eq('creator_id', creatorId)
    .eq('provider', provider);

  if (error) {
    throw error;
  }
}

/**
 * Server-only helper that decrypts an active creator BYO key (never exposed to client DTOs).
 */
export async function resolveCreatorApiKey(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  provider: ByokProvider,
  masterKeyHex: string,
): Promise<ResolvedCreatorApiKey | null> {
  try {
    const { data, error } = await admin
      .from('creator_api_keys')
      .select('provider, key_enc, preferred_model, is_active')
      .eq('creator_id', creatorId)
      .eq('provider', provider)
      .eq('is_active', true)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    const row = data as RawCreatorApiKeyRow;
    if (!row.key_enc) {
      return null;
    }

    const apiKey = decryptSecret(row.key_enc, masterKeyHex).trim();
    if (!apiKey) {
      return null;
    }

    return {
      provider,
      apiKey,
      preferredModel: row.preferred_model?.trim() || null,
    };
  } catch {
    return null;
  }
}

export async function resolveFirstAvailableByokKey(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  providers: readonly ByokProvider[],
  masterKeyHex: string,
): Promise<ResolvedCreatorApiKey | null> {
  for (const provider of providers) {
    const resolved = await resolveCreatorApiKey(
      admin,
      creatorId,
      provider,
      masterKeyHex,
    );
    if (resolved) {
      return resolved;
    }
  }
  return null;
}

export async function hasAnyActiveByokKey(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  creatorId: string,
  providers: readonly ByokProvider[],
): Promise<boolean> {
  try {
    const { data, error } = await admin
      .from('creator_api_keys')
      .select('provider')
      .eq('creator_id', creatorId)
      .eq('is_active', true)
      .in('provider', [...providers])
      .limit(1);

    if (error || !Array.isArray(data)) {
      return false;
    }
    return data.length > 0;
  } catch {
    return false;
  }
}

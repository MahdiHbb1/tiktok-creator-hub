import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { resolveAuthContext } from '@/lib/auth/session';
import { CreatorModeSchema } from '@/lib/adapters/llm/types';
import {
  handleCreatorApiError,
  jsonOk,
  parseJsonBody,
} from '@/lib/creator/dna-service';
import {
  ClaimBasisSchema,
  evaluateProductOpportunity,
  type OpportunityAssetInput,
} from '@/lib/prompt/affiliate-strategy';

const OpportunityScoreBodySchema = z
  .object({
    mode: CreatorModeSchema.optional(),
    inputText: z.string().max(4000).optional(),
    input_text: z.string().max(4000).optional(),
    referenceManualNotes: z.string().max(4000).optional(),
    reference_manual_notes: z.string().max(4000).optional(),
    hasReferenceUrl: z.boolean().optional(),
    hasProductClip: z.boolean().optional(),
    hasVoiceNote: z.boolean().optional(),
    claimBasis: ClaimBasisSchema.optional(),
    claim_basis: ClaimBasisSchema.optional(),
    selectedAssetIds: z.array(z.string().uuid()).max(10).optional(),
    selected_asset_ids: z.array(z.string().uuid()).max(10).optional(),
  })
  .transform((val) => ({
    mode: val.mode ?? 'product_promo',
    inputText: val.inputText ?? val.input_text ?? '',
    referenceManualNotes:
      val.referenceManualNotes ?? val.reference_manual_notes ?? '',
    hasReferenceUrl: Boolean(val.hasReferenceUrl),
    hasProductClip: Boolean(val.hasProductClip),
    hasVoiceNote: Boolean(val.hasVoiceNote),
    claimBasis: val.claimBasis ?? val.claim_basis ?? 'research_and_specs',
    selectedAssetIds: Array.from(
      new Set(val.selectedAssetIds ?? val.selected_asset_ids ?? []),
    ),
  }));

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const ctx = await resolveAuthContext(req);
    const body = await parseJsonBody(
      req,
      OpportunityScoreBodySchema,
      'Data penilaian peluang konten tidak valid.',
    );

    let selectedAssets: OpportunityAssetInput[] = [];
    if (body.selectedAssetIds.length > 0) {
      const env = getEnv();
      const admin = createSupabaseAdminClient(env);
      const { data, error } = await admin
        .from('creator_assets')
        .select('id, asset_type, label, metadata')
        .eq('creator_id', ctx.effectiveCreatorId)
        .in('id', body.selectedAssetIds);
      if (error) {
        throw error;
      }
      selectedAssets = (
        (data ?? []) as Array<{
          asset_type: string;
          label: string;
          metadata?: Record<string, unknown>;
        }>
      ).map((row) => ({
        assetType: row.asset_type,
        label: row.label,
        metadata: row.metadata ?? {},
      }));
    }

    const result = evaluateProductOpportunity({
      mode: body.mode,
      inputText: body.inputText,
      referenceManualNotes: body.referenceManualNotes,
      hasReferenceUrl: body.hasReferenceUrl,
      hasProductClip: body.hasProductClip,
      hasVoiceNote: body.hasVoiceNote,
      claimBasis: body.claimBasis,
      selectedAssets,
    });

    return jsonOk({
      ...result,
      matchedAssetCount: selectedAssets.length,
    });
  } catch (err) {
    return handleCreatorApiError(err);
  }
}

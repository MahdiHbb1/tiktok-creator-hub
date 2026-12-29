import type { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import type { CreatorRole } from '@/lib/auth/session';

export interface OAuthUserLike {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}

export interface ProvisionedCreatorResult {
  id: string;
  displayName: string;
  role: CreatorRole;
  onboardingCompleted: boolean;
}

/**
 * Derives a clean creator display name (1-80 chars) from OAuth metadata or email.
 */
export function deriveCreatorDisplayName(user: {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}): string {
  const meta = user.user_metadata ?? {};
  const candidates = [meta.full_name, meta.name, meta.display_name];
  for (const raw of candidates) {
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim().slice(0, 80);
    }
  }
  const email = user.email?.trim() || '';
  if (email.includes('@')) {
    const local = email.split('@')[0]?.trim() || '';
    if (local.length > 0) {
      return local.slice(0, 80);
    }
  }
  return 'Kreator Baru';
}

/**
 * Returns the existing `creators` row or auto-provisions one for first-time Google OAuth logins.
 */
export async function ensureCreatorForOAuthUser(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  user: OAuthUserLike,
): Promise<ProvisionedCreatorResult> {
  const { data: existing, error: selectErr } = await admin
    .from('creators')
    .select('id, role, display_name, onboarding_completed')
    .eq('id', user.id)
    .maybeSingle();

  if (selectErr) {
    throw selectErr;
  }

  if (existing) {
    const row = existing as {
      id: string;
      role: string;
      display_name: string;
      onboarding_completed: boolean;
    };
    return {
      id: row.id,
      displayName: row.display_name || deriveCreatorDisplayName(user),
      role: row.role === 'admin' ? 'admin' : 'creator',
      onboardingCompleted: Boolean(row.onboarding_completed),
    };
  }

  const displayName = deriveCreatorDisplayName(user);
  const { error: insertErr } = await admin.from('creators').insert({
    id: user.id,
    display_name: displayName,
    role: 'creator',
    allow_admin_assist: false,
  });

  if (insertErr) {
    throw insertErr;
  }

  return {
    id: user.id,
    displayName,
    role: 'creator',
    onboardingCompleted: false,
  };
}

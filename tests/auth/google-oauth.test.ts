import { describe, expect, it, vi } from 'vitest';
import {
  deriveCreatorDisplayName,
  ensureCreatorForOAuthUser,
} from '@/lib/auth/google-oauth';

describe('Google OAuth creator provisioning helpers', () => {
  it('derives clean display names from metadata, email, or fallback', () => {
    expect(
      deriveCreatorDisplayName({
        email: 'mahdi@example.com',
        user_metadata: { full_name: '  Mahdi Habibi  ' },
      }),
    ).toBe('Mahdi Habibi');

    expect(
      deriveCreatorDisplayName({
        email: 'kreator.keren@gmail.com',
        user_metadata: {},
      }),
    ).toBe('kreator.keren');

    expect(
      deriveCreatorDisplayName({
        email: null,
        user_metadata: { name: 'A'.repeat(120) },
      }).length,
    ).toBe(80);

    expect(deriveCreatorDisplayName({ email: null, user_metadata: {} })).toBe(
      'Kreator Baru',
    );
  });

  it('returns existing creator without inserting and auto-provisions new Google user', async () => {
    const insertExisting = vi.fn();
    const existingAdmin = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                id: 'u-existing',
                role: 'admin',
                display_name: 'Admin Lama',
                onboarding_completed: true,
              },
              error: null,
            }),
          }),
        }),
        insert: insertExisting,
      })),
    } as unknown as Parameters<typeof ensureCreatorForOAuthUser>[0];

    const existingRes = await ensureCreatorForOAuthUser(existingAdmin, {
      id: 'u-existing',
      email: 'admin@example.com',
    });
    expect(existingRes).toEqual({
      id: 'u-existing',
      displayName: 'Admin Lama',
      role: 'admin',
      onboardingCompleted: true,
    });
    expect(insertExisting).not.toHaveBeenCalled();

    const insertNew = vi.fn(async () => ({ error: null }));
    const newAdmin = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
        insert: insertNew,
      })),
    } as unknown as Parameters<typeof ensureCreatorForOAuthUser>[0];

    const newRes = await ensureCreatorForOAuthUser(newAdmin, {
      id: 'u-new',
      email: 'baru@gmail.com',
      user_metadata: { full_name: 'Kreator Baru Google' },
    });
    expect(newRes).toEqual({
      id: 'u-new',
      displayName: 'Kreator Baru Google',
      role: 'creator',
      onboardingCompleted: false,
    });
    expect(insertNew).toHaveBeenCalledWith({
      id: 'u-new',
      display_name: 'Kreator Baru Google',
      role: 'creator',
      allow_admin_assist: false,
    });
  });
});

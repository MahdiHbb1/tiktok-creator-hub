import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react';
import { AdminAssistBanner } from '@/components/AdminAssistBanner';
import { shouldHideBottomNav } from '@/components/BottomNav';
import { PrivacyNotice } from '@/components/PrivacyNotice';
import { AppShell } from '@/components/AppShell';
import HomeDashboardPage from '@/app/page';
import AssetsPage from '@/app/assets/page';
import OnboardingPage from '@/app/onboarding/page';
import {
  ASSIST_CHANGED_EVENT,
  notifyAssistStateChanged,
} from '@/lib/ui/creator-labels';

const mockRouter = {
  refresh: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
};

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => mockRouter,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mockRouter.refresh.mockReset();
  mockRouter.push.mockReset();
  mockRouter.replace.mockReset();
});

describe('AdminAssistBanner', () => {
  it('renders warning banner with target name, publish-locked notice, and exit action', () => {
    const onExit = vi.fn();
    render(
      <AdminAssistBanner
        targetName="Kreator Kuliner"
        expiresAtIso="2026-11-27T08:00:00Z"
        onExit={onExit}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/MODE BANTUAN ADMIN/i);
    expect(screen.getByText(/Kreator Kuliner/)).toBeInTheDocument();
    expect(screen.getByText(/Publish Dikunci/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Keluar/i }));
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('calls DELETE /api/admin/assist when no custom onExit is supplied', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    render(
      <AdminAssistBanner
        targetName="Kreator Fashion"
        expiresAtIso="2026-11-27T08:30:00Z"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Keluar Mode Bantuan/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/admin/assist',
        expect.objectContaining({ method: 'DELETE' }),
      );
    });
  });
});

describe('BottomNav visibility & PrivacyNotice', () => {
  it('hides bottom navigation on auth and onboarding routes', () => {
    expect(shouldHideBottomNav('/login')).toBe(true);
    expect(shouldHideBottomNav('/signup')).toBe(true);
    expect(shouldHideBottomNav('/onboarding')).toBe(true);
    expect(shouldHideBottomNav('/')).toBe(false);
    expect(shouldHideBottomNav('/assets')).toBe(false);
    expect(shouldHideBottomNav('/settings')).toBe(false);
    expect(shouldHideBottomNav('/jobs/new')).toBe(false);
  });

  it('renders the free-tier public content privacy reminder', () => {
    render(<PrivacyNotice />);
    expect(
      screen.getByText(/Pengingat Privasi Materi Konten \(Tingkat Gratis\)/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/KTP/i)).toBeInTheDocument();
  });
});

describe('Assist state synchronization across AppShell and pages', () => {
  it('AppShell emits ASSIST_CHANGED_EVENT when GET /api/admin/assist clears a stale assist cookie', async () => {
    const assistListener = vi.fn();
    window.addEventListener(ASSIST_CHANGED_EVENT, assistListener);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          isAdminAssist: false,
          actorId: 'admin-1',
          effectiveCreatorId: 'admin-1',
          role: 'admin',
          assistSessionId: null,
          targetName: null,
          expiresAtIso: null,
          optInCreators: [],
          clearedStaleSession: true,
        }),
        { status: 200 },
      ),
    );

    render(
      <AppShell>
        <div>Konten Uji</div>
      </AppShell>,
    );

    await waitFor(() => {
      expect(assistListener).toHaveBeenCalledTimes(1);
    });

    window.removeEventListener(ASSIST_CHANGED_EVENT, assistListener);
  });

  it('HomeDashboardPage reloads creator profile when ASSIST_CHANGED_EVENT fires', async () => {
    let callCycle = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/creator/profile')) {
        callCycle += 1;
        const name = callCycle === 1 ? 'Kreator Target' : 'Admin Utama';
        return new Response(
          JSON.stringify({
            profile: {
              id: 'u1',
              display_name: name,
              role: 'admin',
              allow_admin_assist: false,
              onboarding_completed: true,
              default_mode: 'product_promo',
              default_audio_mode: 'edge_tts',
              telegram_user_id: null,
              telegram_linked: false,
              buffer_connected: false,
              buffer_channel_id: null,
              default_publish_mode: 'notify_me',
              daily_brief_time: '07:00',
              timezone: 'Asia/Jakarta',
              dna_markdown: '',
              voice_id: 'id-ID-GadisNeural',
              created_at: '2026-12-01T00:00:00Z',
              updated_at: '2026-12-01T00:00:00Z',
            },
          }),
          { status: 200 },
        );
      }
      if (url.startsWith('/api/jobs')) {
        return new Response(JSON.stringify({ jobs: [] }), { status: 200 });
      }
      if (url.startsWith('/api/trends')) {
        return new Response(JSON.stringify({ trends: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    render(<HomeDashboardPage />);

    expect(await screen.findByText(/Halo, Kreator Target/)).toBeInTheDocument();

    act(() => {
      notifyAssistStateChanged();
    });

    expect(await screen.findByText(/Halo, Admin Utama/)).toBeInTheDocument();
  });

  it('AssetsPage reloads assets when ASSIST_CHANGED_EVENT fires', async () => {
    let callCycle = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      callCycle += 1;
      const label = callCycle === 1 ? 'Produk Target' : 'Produk Admin';
      return new Response(
        JSON.stringify({
          assets: [
            {
              id: `asset-${callCycle}`,
              creator_id: 'c1',
              asset_type: 'product_photo',
              label,
              storage_path: 'c1/a.png',
              metadata: {},
              created_at: '2026-12-01T00:00:00Z',
              signedUrl: null,
              signedUrlExpiresInSec: 600,
            },
          ],
        }),
        { status: 200 },
      );
    });

    render(<AssetsPage />);
    expect(await screen.findByText('Produk Target')).toBeInTheDocument();

    act(() => {
      notifyAssistStateChanged();
    });

    expect(await screen.findByText('Produk Admin')).toBeInTheDocument();
  });

  it('OnboardingPage reloads profile when ASSIST_CHANGED_EVENT fires', async () => {
    let callCycle = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      callCycle += 1;
      const displayName = callCycle === 1 ? 'Target Onboarding' : 'Admin Onboarding';
      return new Response(
        JSON.stringify({
          profile: {
            id: 'c1',
            display_name: displayName,
            role: 'creator',
            allow_admin_assist: false,
            onboarding_completed: false,
            default_mode: 'product_promo',
            default_audio_mode: 'edge_tts',
            telegram_user_id: null,
            telegram_linked: false,
            buffer_connected: false,
            buffer_channel_id: null,
            default_publish_mode: 'notify_me',
            daily_brief_time: '07:00',
            timezone: 'Asia/Jakarta',
            dna_markdown: '',
            voice_id: 'id-ID-GadisNeural',
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
          assist: {
            isAdminAssist: callCycle === 1,
          },
        }),
        { status: 200 },
      );
    });

    render(<OnboardingPage />);
    const input = (await screen.findByLabelText(
      /Nama Tampilan Kreator/i,
    )) as HTMLInputElement;
    expect(input.value).toBe('Target Onboarding');

    act(() => {
      notifyAssistStateChanged();
    });

    await waitFor(() => {
      expect(
        (screen.getByLabelText(/Nama Tampilan Kreator/i) as HTMLInputElement)
          .value,
      ).toBe('Admin Onboarding');
    });
  });
});

import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AdminAssistBanner } from '@/components/AdminAssistBanner';
import { shouldHideBottomNav } from '@/components/BottomNav';
import { PrivacyNotice } from '@/components/PrivacyNotice';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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

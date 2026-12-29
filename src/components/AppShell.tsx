'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AdminAssistBanner } from '@/components/AdminAssistBanner';
import { BottomNav, shouldHideBottomNav } from '@/components/BottomNav';
import {
  getCachedJson,
  setCachedJson,
} from '@/lib/ui/client-cache';
import {
  ASSIST_CHANGED_EVENT,
  notifyAssistStateChanged,
  type AssistStatusDto,
} from '@/lib/ui/creator-labels';

const AUTH_EXEMPT_PATHS = ['/login', '/signup', '/legal'];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [assistState, setAssistState] = useState<{
    isAdminAssist: boolean;
    targetName: string;
    expiresAtIso: string | null;
  }>({
    isAdminAssist: false,
    targetName: '',
    expiresAtIso: null,
  });

  const isAuthPage = AUTH_EXEMPT_PATHS.some(
    (p) => pathname === p || pathname?.startsWith(`${p}/`),
  );

  const fetchAssistState = useCallback(
    async (trigger: 'route' | 'event' = 'route') => {
      if (isAuthPage) {
        setAssistState({
          isAdminAssist: false,
          targetName: '',
          expiresAtIso: null,
        });
        return;
      }

      if (trigger === 'route') {
        const cachedAssist = getCachedJson<AssistStatusDto>(
          '/api/admin/assist',
          60_000,
        );
        if (cachedAssist) {
          setAssistState(
            cachedAssist.isAdminAssist && cachedAssist.targetName
              ? {
                  isAdminAssist: true,
                  targetName: cachedAssist.targetName,
                  expiresAtIso: cachedAssist.expiresAtIso,
                }
              : {
                  isAdminAssist: false,
                  targetName: '',
                  expiresAtIso: null,
                },
          );
          return;
        }
      }

      try {
        const res = await fetch('/api/admin/assist', {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!res.ok) {
          setAssistState({
            isAdminAssist: false,
            targetName: '',
            expiresAtIso: null,
          });
          return;
        }
        const data = (await res.json()) as AssistStatusDto;
        setCachedJson('/api/admin/assist', data);
        if (data.isAdminAssist && data.targetName) {
          setAssistState({
            isAdminAssist: true,
            targetName: data.targetName,
            expiresAtIso: data.expiresAtIso,
          });
        } else {
          setAssistState({
            isAdminAssist: false,
            targetName: '',
            expiresAtIso: null,
          });
        }
        if (trigger === 'route' && data.clearedStaleSession) {
          notifyAssistStateChanged();
        }
      } catch {
        // Ignore transient network errors when refreshing banner status.
      }
    },
    [isAuthPage],
  );

  useEffect(() => {
    void fetchAssistState('route');
  }, [fetchAssistState, pathname]);

  useEffect(() => {
    const onAssistChanged = () => {
      void fetchAssistState('event');
    };
    window.addEventListener(ASSIST_CHANGED_EVENT, onAssistChanged);
    return () => {
      window.removeEventListener(ASSIST_CHANGED_EVENT, onAssistChanged);
    };
  }, [fetchAssistState]);

  const handleExitAssist = async () => {
    const res = await fetch('/api/admin/assist', {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    if (!res.ok) {
      throw new Error('Gagal keluar dari Mode Bantuan Admin.');
    }
    setAssistState({
      isAdminAssist: false,
      targetName: '',
      expiresAtIso: null,
    });
    notifyAssistStateChanged();
    router.refresh();
  };

  const hasBottomNav = !shouldHideBottomNav(pathname);

  return (
    <div className="min-h-dvh bg-[#07080B] text-[#F8FAFC]">
      {assistState.isAdminAssist ? (
        <AdminAssistBanner
          targetName={assistState.targetName}
          expiresAtIso={assistState.expiresAtIso}
          onExit={handleExitAssist}
        />
      ) : null}

      <div
        className={`studio-canvas mx-auto min-h-dvh w-full max-w-[480px] shadow-[0_0_0_1px_rgba(255,255,255,0.06),0_24px_64px_-28px_rgba(0,0,0,0.85)] ${
          hasBottomNav
            ? 'pb-[calc(6.75rem+env(safe-area-inset-bottom,0px))]'
            : 'pb-[calc(2.5rem+env(safe-area-inset-bottom,0px))]'
        }`}
      >
        <main className="px-4 pt-[calc(1.25rem+env(safe-area-inset-top,0px))]">
          {children}
        </main>
      </div>

      <BottomNav />
    </div>
  );
}

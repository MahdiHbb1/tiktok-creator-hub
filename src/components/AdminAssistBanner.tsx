'use client';

import { useState } from 'react';
import { LockIcon } from '@/components/Icons';
import {
  formatExpiryLabel,
  notifyAssistStateChanged,
} from '@/lib/ui/creator-labels';

export interface AdminAssistBannerProps {
  targetName: string;
  expiresAtIso?: string | null;
  onExit?: () => void | Promise<void>;
}

export function AdminAssistBanner({
  targetName,
  expiresAtIso,
  onExit,
}: AdminAssistBannerProps) {
  const [exiting, setExiting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleExit = async () => {
    if (exiting) return;
    setExiting(true);
    setErrorMsg(null);
    try {
      if (onExit) {
        await onExit();
      } else {
        const res = await fetch('/api/admin/assist', {
          method: 'DELETE',
          credentials: 'same-origin',
        });
        if (!res.ok) {
          throw new Error('Gagal keluar dari Mode Bantuan Admin.');
        }
        notifyAssistStateChanged();
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal keluar dari Mode Bantuan.',
      );
    } finally {
      setExiting(false);
    }
  };

  const expiryText = formatExpiryLabel(expiresAtIso);

  return (
    <div
      role="alert"
      className="sticky top-0 z-50 border-b border-amber-400/60 bg-[#78350F] px-4 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-3 text-amber-50 shadow-[0_6px_20px_-10px_rgba(120,53,15,0.65)]"
    >
      <div className="mx-auto flex max-w-[480px] flex-col gap-2">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-300 px-2 py-0.5 text-[11px] font-bold tracking-wide text-amber-950 uppercase">
                <LockIcon className="h-3 w-3" />
                MODE BANTUAN ADMIN
              </span>
              <span className="tabular-nums text-xs font-medium text-amber-200">
                {expiryText}
              </span>
            </div>
            <p className="text-sm leading-snug font-semibold text-white">
              Mengelola akun:{' '}
              <span className="underline decoration-amber-300/90 underline-offset-2">
                {targetName}
              </span>
            </p>
            <p className="text-xs text-amber-100/90">
              Tombol Publish Dikunci — hanya pemilik akun yang dapat menerbitkan konten.
            </p>
          </div>
          <button
            type="button"
            onClick={handleExit}
            disabled={exiting}
            className="pressable min-h-[44px] shrink-0 rounded-xl border border-amber-200/70 bg-amber-100 px-3 py-2 text-xs font-bold text-amber-950 hover:bg-white disabled:opacity-60"
          >
            {exiting ? 'Keluar...' : 'Keluar Mode Bantuan'}
          </button>
        </div>
        {errorMsg ? (
          <p className="text-xs font-medium text-rose-200">{errorMsg}</p>
        ) : null}
      </div>
    </div>
  );
}

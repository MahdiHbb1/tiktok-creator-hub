'use client';

import { ShieldNoticeIcon } from '@/components/Icons';

export function PrivacyNotice({ compact = false }: { compact?: boolean }) {
  return (
    <aside
      aria-label="Pengingat Privasi Layanan Gratis"
      className="rounded-[20px] border border-amber-400/25 bg-amber-500/10 p-3.5 text-amber-100"
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-400/15 text-amber-300"
        >
          <ShieldNoticeIcon className="h-4 w-4" />
        </span>
        <div className="min-w-0 space-y-1 text-xs leading-relaxed">
          <p className="font-semibold text-amber-200">
            Pengingat Privasi Materi Konten (Tingkat Gratis)
          </p>
          <p className="text-amber-100/85">
            Aplikasi ini memproses ide naskah dan foto aset lewat layanan AI tingkat gratis.{' '}
            <strong className="font-semibold text-amber-100">
              Kirim hanya materi konten publik.
            </strong>
          </p>
          {!compact ? (
            <p className="text-amber-100/75">
              Jangan pernah mengunggah foto KTP, nomor rekening bank, alamat rumah lengkap, kata sandi, atau data pribadi sensitif lainnya.
            </p>
          ) : null}
        </div>
      </div>
    </aside>
  );
}

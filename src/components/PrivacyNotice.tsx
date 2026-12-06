'use client';

import { ShieldNoticeIcon } from '@/components/Icons';

export function PrivacyNotice({ compact = false }: { compact?: boolean }) {
  return (
    <aside
      aria-label="Pengingat Privasi Layanan Gratis"
      className="rounded-[20px] border border-amber-300/80 bg-amber-50/90 p-3.5 text-amber-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.7)]"
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-200/80 text-amber-950"
        >
          <ShieldNoticeIcon className="h-4 w-4" />
        </span>
        <div className="min-w-0 space-y-1 text-xs leading-relaxed">
          <p className="font-semibold text-amber-950">
            Pengingat Privasi Materi Konten (Tingkat Gratis)
          </p>
          <p className="text-amber-950/90">
            Aplikasi ini memproses ide naskah dan foto aset lewat layanan AI tingkat gratis.{' '}
            <strong className="font-semibold text-amber-950">
              Kirim hanya materi konten TikTok yang bersifat publik.
            </strong>
          </p>
          {!compact ? (
            <p className="text-amber-950/85">
              Jangan pernah mengunggah foto KTP, nomor rekening bank, alamat rumah lengkap, kata sandi, atau data pribadi sensitif lainnya.
            </p>
          ) : null}
        </div>
      </div>
    </aside>
  );
}

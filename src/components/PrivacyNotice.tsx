'use client';

export function PrivacyNotice({ compact = false }: { compact?: boolean }) {
  return (
    <aside
      aria-label="Pengingat Privasi Layanan Gratis"
      className="rounded-2xl border border-amber-300/90 bg-amber-50/90 p-3.5 text-amber-950"
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-200 text-xs font-bold text-amber-950"
        >
          !
        </span>
        <div className="space-y-1 text-xs leading-relaxed">
          <p className="font-semibold text-amber-950">
            Pengingat Privasi Materi Konten (Tingkat Gratis)
          </p>
          <p className="text-amber-900">
            Aplikasi ini memproses ide naskah dan foto aset menggunakan layanan AI tingkat gratis.{' '}
            <strong>Hanya kirimkan materi konten TikTok yang bersifat publik.</strong>
          </p>
          {!compact ? (
            <p className="text-amber-900">
              Jangan pernah mengunggah atau menuliskan foto KTP, nomor rekening bank, alamat rumah lengkap, kata sandi, atau data pribadi sensitif lainnya.
            </p>
          ) : null}
        </div>
      </div>
    </aside>
  );
}

import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPageShell } from '@/components/legal/LegalPageShell';

export const metadata: Metadata = {
  title: 'Penghapusan Data & Cabut Akses',
  description:
    'Instruksi resmi untuk menghapus data akun, token OAuth TikTok, Instagram, Facebook, Threads, dan X dari Creator Studio.',
};

export default async function DataDeletionPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const params = await searchParams;
  const confirmationCode =
    typeof params?.code === 'string' ? params.code.trim().slice(0, 32) : '';

  return (
    <LegalPageShell
      activePath="/legal/data-deletion"
      title="Penghapusan Data & Cabut Akses"
      subtitle="Cara memutus koneksi platform media sosial, menghapus API key pribadi, atau meminta penghapusan permanen data akun Anda."
    >
      {confirmationCode ? (
        <div className="rounded-[16px] border border-emerald-400/30 bg-emerald-500/12 p-4 text-xs text-emerald-100">
          <p className="font-bold text-emerald-200">
            Permintaan Penghapusan Data Diterima
          </p>
          <p className="mt-1">
            Kode konfirmasi Anda:{' '}
            <span className="font-mono font-bold">{confirmationCode}</span>
          </p>
          <p className="mt-1 text-emerald-100/90">
            Koneksi OAuth Meta (Instagram/Facebook/Threads) terkait telah dicabut dari sistem kami.
          </p>
        </div>
      ) : null}

      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          1. Putuskan Akun Sosial Secara Instan
        </h2>
        <p className="text-[#CBD5E1]">
          Buka{' '}
          <Link
            href="/settings#social"
            className="font-semibold text-rose-300 underline underline-offset-2 hover:text-rose-200"
          >
            Pengaturan → Koneksi Platform Sosial
          </Link>{' '}
          lalu tekan tombol <strong>Putuskan</strong> pada akun TikTok, Instagram, Facebook, Threads, atau X. Token OAuth terenkripsi akan langsung dihapus permanen dari database.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          2. Cabut Akses dari Sisi Platform
        </h2>
        <ul className="list-disc space-y-1.5 pl-5 text-[#CBD5E1]">
          <li>
            <strong>Facebook & Instagram:</strong> Pengaturan Facebook → Keamanan → Aplikasi dan Situs Web → Hapus Creator Studio.
          </li>
          <li>
            <strong>Threads:</strong> Pengaturan Threads → Akun → Izin Situs Web → Hapus akses aplikasi.
          </li>
          <li>
            <strong>TikTok:</strong> Pengaturan & Privasi → Keamanan & Izin → Kelola izin aplikasi → Cabut akses.
          </li>
          <li>
            <strong>X (Twitter):</strong> Settings → Security and account access → Apps and sessions → Connected apps → Revoke access.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          3. Hapus Proyek & API Key Pribadi
        </h2>
        <p className="text-[#CBD5E1]">
          Anda dapat menghapus masing-masing proyek konten dari halaman Studio Proyek (beserta seluruh berkas sementara terkait) dan menghapus BYO API Key dari bagian Pengaturan kapan saja. Permintaan penghapusan seluruh akun dapat dikirimkan melalui admin bot Telegram resmi dengan menyebutkan email akun terdaftar.
        </p>
      </section>

      <section className="space-y-2 rounded-[16px] border border-white/[0.08] bg-[#0E1117] p-4">
        <h2 className="text-sm font-bold text-[#F8FAFC]">
          Meta Data Deletion Callback
        </h2>
        <p className="text-xs leading-relaxed text-[#CBD5E1]">
          Signed deletion requests from Meta are handled automatically via{' '}
          <code className="font-mono text-[#F8FAFC]">
            POST /api/legal/meta-data-deletion
          </code>
          , which verifies HMAC-SHA256 signatures, purges linked OAuth tokens, and returns a confirmation URL and tracking code.
        </p>
      </section>
    </LegalPageShell>
  );
}

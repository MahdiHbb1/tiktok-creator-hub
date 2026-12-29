import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPageShell } from '@/components/legal/LegalPageShell';

export const metadata: Metadata = {
  title: 'Kebijakan Privasi',
  description:
    'Kebijakan privasi resmi Creator Studio untuk pengelolaan akun, pemrosesan AI, dan koneksi OAuth TikTok, Instagram, Facebook, Threads, serta X.',
};

export default function PrivacyPolicyPage() {
  return (
    <LegalPageShell
      activePath="/legal/privacy"
      title="Kebijakan Privasi"
      subtitle="Bagaimana kami mengumpulkan, mengenkripsi, menggunakan, dan menghapus data akun serta token media sosial Anda."
    >
      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          1. Data yang Kami Proses
        </h2>
        <ul className="list-disc space-y-1.5 pl-5 text-[#CBD5E1]">
          <li>
            <strong>Akun Kreator:</strong> email, nama tampilan, zona waktu, dan preferensi gaya naskah yang disimpan aman di Supabase.
          </li>
          <li>
            <strong>Materi Konten:</strong> ide teks, rekaman suara, foto produk, video hasil render, dan slide carousel yang Anda unggah atau buat.
          </li>
          <li>
            <strong>Token Integrasi & BYO API Key:</strong> kunci API pribadi (Gemini, ElevenLabs, dll.) serta token OAuth platform sosial (<strong>TikTok, Instagram, Facebook, Threads, dan X</strong>) dienkripsi menggunakan <strong>AES-256-GCM</strong> di sisi server dan tidak pernah dikirim ulang ke browser dalam bentuk teks biasa.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          2. Tujuan Penggunaan Data
        </h2>
        <p className="text-[#CBD5E1]">
          Data Anda hanya digunakan untuk menghasilkan naskah, audio narasi, visual video/carousel, serta mempublikasikan konten ke akun platform yang secara eksplisit Anda pilih dan hubungkan. Kami tidak menjual data pribadi Anda ke pihak ketiga.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          3. Pemrosesan AI & Retensi Media
        </h2>
        <p className="text-[#CBD5E1]">
          Pada paket gratis, teks ide dan aset publik diproses melalui layanan AI tingkat gratis (seperti Google AI Studio Gemini dan Edge TTS). Hindari mengunggah dokumen rahasia, data identitas pribadi, atau informasi finansial sensitif ke dalam prompt konten. Berkas media sementara dibersihkan berkala sesuai jadwal retensi sistem.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          4. Hak Pengguna & Pencabutan Akses
        </h2>
        <p className="text-[#CBD5E1]">
          Anda dapat memutus koneksi platform sosial atau menghapus BYO API Key kapan saja melalui halaman Pengaturan. Untuk panduan penghapusan data lengkap (termasuk tinjauan Meta/TikTok/X), baca{' '}
          <Link
            href="/legal/data-deletion"
            className="font-semibold text-rose-300 underline underline-offset-2 hover:text-rose-200"
          >
            Halaman Penghapusan Data
          </Link>
          .
        </p>
      </section>

      <section className="space-y-2 rounded-[16px] border border-white/[0.08] bg-[#0E1117] p-4">
        <h2 className="text-sm font-bold text-[#F8FAFC]">
          English Summary (Platform App Review)
        </h2>
        <p className="text-xs leading-relaxed text-[#CBD5E1]">
          Creator Studio only accesses OAuth scopes explicitly granted by the authenticated creator for publishing videos and photo carousels to TikTok, Instagram Business/Creator, Facebook Pages, Threads, and X (Twitter). All OAuth access and refresh tokens are encrypted at rest with AES-256-GCM (server-only access, no client RLS exposure). Users may disconnect any platform immediately from Settings or request deletion via our Data Deletion page and Meta signed_request callback endpoint.
        </p>
      </section>
    </LegalPageShell>
  );
}

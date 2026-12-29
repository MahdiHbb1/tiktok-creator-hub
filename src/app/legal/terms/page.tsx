import type { Metadata } from 'next';
import { LegalPageShell } from '@/components/legal/LegalPageShell';

export const metadata: Metadata = {
  title: 'Syarat & Ketentuan Layanan',
  description:
    'Syarat penggunaan Creator Studio untuk pembuatan konten AI dan publikasi multi-platform.',
};

export default function TermsPage() {
  return (
    <LegalPageShell
      activePath="/legal/terms"
      title="Syarat & Ketentuan Layanan"
      subtitle="Ketentuan penggunaan aplikasi, kepemilikan konten, dan tanggung jawab publikasi di platform pihak ketiga."
    >
      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          1. Kepemilikan & Tanggung Jawab Konten
        </h2>
        <p className="text-[#CBD5E1]">
          Hak cipta atas foto produk, rekaman suara, dan materi asli yang Anda unggah tetap milik Anda sepenuhnya. Anda bertanggung jawab memastikan naskah, klaim promosi, musik, dan media yang dipublikasikan melalui Creator Studio mematuhi hukum yang berlaku serta pedoman komunitas TikTok, Instagram, Facebook, Threads, dan X.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          2. Penggunaan AI & Transparansi
        </h2>
        <p className="text-[#CBD5E1]">
          Konten yang dibuat dengan mode AI Faceless dapat memerlukan penandaan konten buatan AI (AIGC disclosure) sesuai aturan masing-masing platform. Selalu periksa kembali fakta harga, manfaat produk, dan subtitle sebelum menekan tombol publikasi.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          3. Batasan Layanan Pihak Ketiga
        </h2>
        <p className="text-[#CBD5E1]">
          Fitur pembuatan AI dan publikasi otomatis bergantung pada ketersediaan, kuota gratis, serta kebijakan API dari Google AI Studio, Pixabay/Pexels, TikTok, Meta (Instagram/Facebook/Threads), dan X. Gangguan atau perubahan kuota dari pihak ketiga berada di luar kendali kami.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          4. Larangan Penyalahgunaan
        </h2>
        <p className="text-[#CBD5E1]">
          Dilarang menggunakan layanan ini untuk spam massal, penipuan, impersonasi akun lain, distribusi malware, atau konten yang melanggar hak kekayaan intelektual pihak lain.
        </p>
      </section>
    </LegalPageShell>
  );
}

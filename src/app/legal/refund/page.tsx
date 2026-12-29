import type { Metadata } from 'next';
import { LegalPageShell } from '@/components/legal/LegalPageShell';

export const metadata: Metadata = {
  title: 'Kebijakan Refund & Kredit AI',
  description:
    'Ketentuan pembelian paket Pro Bulanan, kredit satuan per video, dan pengembalian otomatis saat render gagal.',
};

export default function RefundPolicyPage() {
  return (
    <LegalPageShell
      activePath="/legal/refund"
      title="Kebijakan Refund & Kredit AI"
      subtitle="Aturan transparan penggunaan kredit render video premium, paket langganan bulanan, dan penanganan transaksi QRIS/Midtrans."
    >
      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          1. Jenis Paket & Masa Berlaku
        </h2>
        <ul className="list-disc space-y-1.5 pl-5 text-[#CBD5E1]">
          <li>
            <strong>Pro Bulanan (Rp99.000 / 30 hari):</strong> memberikan 30 kredit render AI premium yang aktif selama 30 hari sejak verifikasi pembayaran.
          </li>
          <li>
            <strong>Bayar per 1 Video (Rp5.000 / kredit):</strong> kredit satuan tanpa langganan bulanan dan tidak hangus.
          </li>
          <li>
            <strong>BYO API Key (Gratis):</strong> Anda dapat memasang API key sendiri (Gemini, ElevenLabs, Fal.ai, dll.) di Pengaturan tanpa memakai kredit platform.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          2. Pengembalian Kredit Otomatis Jika Render Gagal
        </h2>
        <p className="text-[#CBD5E1]">
          Apabila sistem gagal memulai atau menyelesaikan proses render premium karena gangguan teknis internal atau API penyedia, kredit yang sempat dipotong akan dikembalikan secara otomatis ke saldo akun Anda secara idempoten.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#F8FAFC]">
          3. Refund Pembayaran & Transaksi Ganda
        </h2>
        <p className="text-[#CBD5E1]">
          Kredit yang sudah berhasil dipakai untuk menghasilkan video final tidak dapat diuangkan kembali. Namun, apabila terjadi salah transfer, pembayaran ganda, atau pembayaran terverifikasi yang belum menambah saldo dalam 1×24 jam, silakan hubungi admin melalui bot Telegram resmi atau email dukungan dengan menyertakan ID pesanan (`order_id`) untuk penyelesaian atau pengembalian dana penuh.
        </p>
      </section>
    </LegalPageShell>
  );
}

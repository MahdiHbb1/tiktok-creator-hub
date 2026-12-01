'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PrivacyNotice } from '@/components/PrivacyNotice';
import { notifyAssistStateChanged } from '@/lib/ui/creator-labels';

interface SignupResponse {
  user?: {
    id: string;
    displayName: string;
    role: 'creator' | 'admin';
  };
  error?: string;
}

export default function SignupPage() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (loading) return;

    if (!displayName.trim() || !email.trim() || !inviteCode.trim()) {
      setErrorMsg('Semua kolom pendaftaran wajib diisi.');
      return;
    }
    if (password.length < 8) {
      setErrorMsg('Kata sandi minimal 8 karakter.');
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          displayName: displayName.trim(),
          email: email.trim(),
          password,
          inviteCode: inviteCode.trim(),
        }),
      });

      const data = (await res.json().catch(() => ({}))) as SignupResponse;
      if (!res.ok) {
        setErrorMsg(data.error ?? 'Pendaftaran gagal. Periksa kembali data Anda.');
        return;
      }

      notifyAssistStateChanged();
      router.push('/onboarding');
      router.refresh();
    } catch {
      setErrorMsg('Tidak dapat terhubung ke server. Periksa koneksi Anda.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5 py-4">
      <header className="space-y-1.5">
        <div className="inline-flex items-center gap-2 rounded-full border border-[#E7E5E4] bg-white px-3 py-1 text-xs font-semibold text-[#E11D48]">
          <span className="h-2 w-2 rounded-full bg-[#E11D48]" aria-hidden="true" />
          Pendaftaran Kreator
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-[#18181B]">
          Buat Akun Baru
        </h1>
        <p className="text-sm leading-relaxed text-[#57534E]">
          Masukkan kode undangan untuk mulai menyiapkan profil dan gaya konten Anda.
        </p>
      </header>

      <PrivacyNotice />

      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-2xl border border-[#E7E5E4] bg-white p-5 shadow-xs"
      >
        <div className="space-y-1.5">
          <label
            htmlFor="signup-display-name"
            className="block text-sm font-medium text-[#18181B]"
          >
            Nama Tampilan Kreator
          </label>
          <input
            id="signup-display-name"
            type="text"
            required
            maxLength={80}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Contoh: Dapur Kreasi Nusantara"
            className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm text-[#18181B] placeholder:text-[#A8A29E]"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="signup-email"
            className="block text-sm font-medium text-[#18181B]"
          >
            Email
          </label>
          <input
            id="signup-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nama@contoh.com"
            className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm text-[#18181B] placeholder:text-[#A8A29E]"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="signup-password"
            className="block text-sm font-medium text-[#18181B]"
          >
            Kata Sandi (minimal 8 karakter)
          </label>
          <input
            id="signup-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimal 8 karakter"
            className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm text-[#18181B] placeholder:text-[#A8A29E]"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="signup-invite-code"
            className="block text-sm font-medium text-[#18181B]"
          >
            Kode Undangan
          </label>
          <input
            id="signup-invite-code"
            type="text"
            required
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value)}
            placeholder="Masukkan kode undangan"
            className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm uppercase tracking-wider text-[#18181B] placeholder:normal-case placeholder:tracking-normal placeholder:text-[#A8A29E]"
          />
        </div>

        {errorMsg ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
          >
            {errorMsg}
          </div>
        ) : null}

        <button
          type="submit"
          disabled={loading}
          className="min-h-[48px] w-full rounded-xl bg-[#E11D48] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#BE123C] disabled:opacity-60"
        >
          {loading ? 'Mendaftarkan akun...' : 'Daftar & Lanjut'}
        </button>
      </form>

      <p className="text-center text-sm text-[#57534E]">
        Sudah punya akun?{' '}
        <Link
          href="/login"
          className="font-semibold text-[#E11D48] underline-offset-4 hover:underline"
        >
          Masuk di sini
        </Link>
      </p>
    </div>
  );
}

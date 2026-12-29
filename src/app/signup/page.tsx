'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { GoogleSignInButton } from '@/components/auth/GoogleSignInButton';
import { BrandMark } from '@/components/Icons';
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
          inviteCode: inviteCode.trim().toUpperCase(),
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
      <header className="glass-hero space-y-3.5 rounded-[26px] p-5">
        <div className="flex items-center gap-3">
          <BrandMark className="h-11 w-11" />
          <div className="min-w-0">
            <p className="text-base font-bold tracking-tight text-[#F8FAFC]">
              TikTok Creator Hub
            </p>
            <p className="text-xs font-medium text-[#A1A9BC]">
              Studio produksi video harian
            </p>
          </div>
        </div>
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-[#F8FAFC]">
            Buat Akun Kreator
          </h1>
          <p className="text-sm leading-relaxed text-[#A1A9BC]">
            Masukkan kode undangan untuk menyiapkan profil dan gaya naskah Anda.
          </p>
        </div>
      </header>

      <PrivacyNotice />

      <div className="surface-card space-y-4 rounded-[24px] p-5">
        <GoogleSignInButton label="Daftar cepat dengan Google" />

        <div className="flex items-center gap-3 text-xs text-[#94A3B8]">
          <span className="h-px flex-1 bg-white/[0.10]" />
          <span>atau daftar dengan kode undangan</span>
          <span className="h-px flex-1 bg-white/[0.10]" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="signup-display-name"
            className="block text-sm font-semibold text-[#F8FAFC]"
          >
            Nama Tampilan Kreator
          </label>
          <input
            id="signup-display-name"
            type="text"
            enterKeyHint="next"
            required
            maxLength={80}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Contoh: Dapur Kreasi Nusantara"
            className="studio-input"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="signup-email"
            className="block text-sm font-semibold text-[#F8FAFC]"
          >
            Email
          </label>
          <input
            id="signup-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="next"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nama@contoh.com"
            className="studio-input"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="signup-password"
            className="block text-sm font-semibold text-[#F8FAFC]"
          >
            Kata Sandi (minimal 8 karakter)
          </label>
          <input
            id="signup-password"
            type="password"
            autoComplete="new-password"
            enterKeyHint="next"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimal 8 karakter"
            className="studio-input"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="signup-invite-code"
            className="block text-sm font-semibold text-[#F8FAFC]"
          >
            Kode Undangan
          </label>
          <input
            id="signup-invite-code"
            type="text"
            autoCapitalize="characters"
            autoCorrect="off"
            enterKeyHint="done"
            required
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
            placeholder="Masukkan kode undangan"
            className="studio-input font-mono-nums uppercase tracking-wider placeholder:font-sans placeholder:normal-case placeholder:tracking-normal"
          />
        </div>

        {errorMsg ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-400/30 bg-rose-500/15 px-3.5 py-2.5 text-xs font-medium text-rose-200"
          >
            {errorMsg}
          </div>
        ) : null}

        <button
          type="submit"
          disabled={loading}
          className="pressable cta-primary min-h-[50px] w-full rounded-[16px] px-4 py-3 text-sm font-bold text-white disabled:opacity-60"
        >
          {loading ? 'Mendaftarkan akun...' : 'Daftar & Lanjut'}
        </button>
        </form>
      </div>

      <p className="text-center text-sm text-[#A1A9BC]">
        Sudah punya akun?{' '}
        <Link
          href="/login"
          className="font-semibold text-[#F8FAFC] underline decoration-slate-300 underline-offset-4 hover:decoration-[#111827]"
        >
          Masuk di sini
        </Link>
      </p>
      <p className="text-center text-xs text-[#94A3B8]">
        <Link href="/legal/privacy" className="hover:text-[#F8FAFC]">
          Privasi
        </Link>
        {' · '}
        <Link href="/legal/terms" className="hover:text-[#F8FAFC]">
          Syarat
        </Link>
        {' · '}
        <Link href="/legal/refund" className="hover:text-[#F8FAFC]">
          Refund
        </Link>
      </p>
    </div>
  );
}

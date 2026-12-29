'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { GoogleSignInButton } from '@/components/auth/GoogleSignInButton';
import { BrandMark } from '@/components/Icons';
import { notifyAssistStateChanged } from '@/lib/ui/creator-labels';

interface LoginResponse {
  user?: {
    id: string;
    displayName: string;
    role: 'creator' | 'admin';
    onboardingCompleted?: boolean;
  };
  error?: string;
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const authErr = params.get('auth_error');
    if (authErr) {
      setErrorMsg(authErr);
    }
  }, []);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (loading) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMsg('Email dan kata sandi wajib diisi.');
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ email: trimmedEmail, password }),
      });

      const data = (await res.json().catch(() => ({}))) as LoginResponse;
      if (!res.ok) {
        setErrorMsg(data.error ?? 'Email atau kata sandi salah.');
        return;
      }

      notifyAssistStateChanged();
      if (data.user?.onboardingCompleted === false) {
        router.push('/onboarding');
      } else {
        router.push('/');
      }
      router.refresh();
    } catch {
      setErrorMsg('Tidak dapat terhubung ke server. Periksa koneksi Anda.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-[calc(100dvh-4rem)] flex-col justify-center py-6">
      <header className="glass-hero mb-5 space-y-3.5 rounded-[26px] p-5">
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
            Masuk ke Studio Anda
          </h1>
          <p className="text-sm leading-relaxed text-[#A1A9BC]">
            Kelola ide video, galeri foto produk, dan jadwal tayang TikTok dari satu tempat.
          </p>
        </div>
      </header>

      <div className="surface-card space-y-4 rounded-[24px] p-5">
        <GoogleSignInButton />

        <div className="flex items-center gap-3 text-xs text-[#94A3B8]">
          <span className="h-px flex-1 bg-white/[0.10]" />
          <span>atau lanjutkan dengan email</span>
          <span className="h-px flex-1 bg-white/[0.10]" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="login-email"
            className="block text-sm font-semibold text-[#F8FAFC]"
          >
            Email
          </label>
          <input
            id="login-email"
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
            htmlFor="login-password"
            className="block text-sm font-semibold text-[#F8FAFC]"
          >
            Kata Sandi
          </label>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            enterKeyHint="done"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Masukkan kata sandi"
            className="studio-input"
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
          {loading ? 'Memproses...' : 'Masuk'}
        </button>
        </form>
      </div>

      <div className="mt-5 space-y-3 text-center text-sm text-[#A1A9BC]">
        <p>
          Belum punya akun?{' '}
          <Link
            href="/signup"
            className="font-semibold text-[#F8FAFC] underline decoration-slate-300 underline-offset-4 hover:decoration-[#111827]"
          >
            Daftar dengan kode undangan
          </Link>
        </p>
        <p className="text-xs leading-relaxed text-[#A1A9BC]">
          Sudah menghubungkan Telegram? Anda dapat masuk langsung lewat tautan cepat dari bot Telegram.
        </p>
        <p className="text-xs text-[#94A3B8]">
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
    </div>
  );
}

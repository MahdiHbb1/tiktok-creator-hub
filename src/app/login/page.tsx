'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
      <header className="mb-6 space-y-3">
        <div className="flex items-center gap-2.5">
          <BrandMark className="h-9 w-9" />
          <span className="text-sm font-bold tracking-tight text-[#18181B]">
            TikTok Creator Hub
          </span>
        </div>
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-[#18181B]">
            Masuk ke Studio Anda
          </h1>
          <p className="text-sm leading-relaxed text-[#57534E]">
            Kelola ide video, galeri aset produk, dan jadwal tayang TikTok dari satu tempat.
          </p>
        </div>
      </header>

      <form
        onSubmit={handleSubmit}
        className="surface-card space-y-4 rounded-[20px] p-5"
      >
        <div className="space-y-1.5">
          <label
            htmlFor="login-email"
            className="block text-sm font-medium text-[#18181B]"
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
            className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm text-[#18181B] placeholder:text-[#A8A29E]"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="login-password"
            className="block text-sm font-medium text-[#18181B]"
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
            className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm text-[#18181B] placeholder:text-[#A8A29E]"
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
          className="pressable min-h-[48px] w-full rounded-xl bg-[#E11D48] px-4 py-3 text-sm font-semibold text-white hover:bg-[#BE123C] disabled:opacity-60"
        >
          {loading ? 'Memproses...' : 'Masuk'}
        </button>
      </form>

      <div className="mt-5 space-y-3 text-center text-sm text-[#57534E]">
        <p>
          Belum punya akun?{' '}
          <Link
            href="/signup"
            className="font-semibold text-[#18181B] underline decoration-[#D6D3D1] underline-offset-4 hover:decoration-[#18181B]"
          >
            Daftar dengan kode undangan
          </Link>
        </p>
        <p className="text-xs leading-relaxed text-[#78716C]">
          Sudah menghubungkan Telegram? Anda juga bisa langsung membuka tautan cepat yang dikirim oleh bot Telegram.
        </p>
      </div>
    </div>
  );
}

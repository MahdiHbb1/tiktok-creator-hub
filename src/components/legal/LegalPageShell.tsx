import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowLeftIcon, BrandMark } from '@/components/Icons';

const LEGAL_LINKS = [
  { href: '/legal/privacy', label: 'Privasi' },
  { href: '/legal/terms', label: 'Syarat' },
  { href: '/legal/refund', label: 'Refund' },
  { href: '/legal/data-deletion', label: 'Hapus Data' },
] as const;

export function LegalPageShell({
  activePath,
  title,
  subtitle,
  updatedAt = '29 Desember 2026',
  children,
}: {
  activePath: (typeof LEGAL_LINKS)[number]['href'];
  title: string;
  subtitle: string;
  updatedAt?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-5 py-4">
      <header className="glass-hero space-y-4 rounded-[26px] p-5">
        <div className="flex items-center justify-between gap-3">
          <Link href="/" className="flex items-center gap-3">
            <BrandMark className="h-10 w-10" />
            <div className="min-w-0">
              <p className="text-sm font-bold tracking-tight text-[#F8FAFC]">
                Creator Studio
              </p>
              <p className="text-xs text-[#A1A9BC]">Kebijakan Resmi Layanan</p>
            </div>
          </Link>
          <Link
            href="/settings"
            className="pressable inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] hover:bg-white/[0.12]"
          >
            <ArrowLeftIcon className="h-3.5 w-3.5" />
            Kembali
          </Link>
        </div>

        <nav
          aria-label="Navigasi kebijakan"
          className="flex flex-wrap gap-1.5"
        >
          {LEGAL_LINKS.map((item) => {
            const active = item.href === activePath;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`pressable min-h-[36px] rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#E11D48] text-white'
                    : 'border border-white/[0.10] bg-white/[0.05] text-[#CBD5E1] hover:bg-white/[0.10]'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-[#F8FAFC]">
            {title}
          </h1>
          <p className="text-sm leading-relaxed text-[#A1A9BC]">{subtitle}</p>
          <p className="text-xs text-[#94A3B8]">
            Terakhir diperbarui: {updatedAt}
          </p>
        </div>
      </header>

      <article className="surface-card space-y-5 rounded-[24px] p-5 text-sm leading-relaxed text-[#E2E8F0]">
        {children}
      </article>

      <footer className="pb-4 text-center text-xs text-[#94A3B8]">
        Creator Studio (TikTok Creator Hub) · Kebijakan ini tersedia publik untuk kreator dan tinjauan platform pihak ketiga.
      </footer>
    </div>
  );
}

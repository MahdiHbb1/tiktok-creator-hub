'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

interface NavItem {
  href: string;
  label: string;
  isActive: (pathname: string) => boolean;
  icon: (active: boolean) => ReactNode;
}

const HIDDEN_PREFIXES = ['/login', '/signup', '/onboarding', '/legal'];

const NAV_ITEMS: NavItem[] = [
  {
    href: '/',
    label: 'Beranda',
    isActive: (p) => p === '/',
    icon: (active) => (
      <svg
        viewBox="0 0 24 24"
        fill={active ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth={active ? 1.8 : 1.75}
        className="h-5 w-5"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M3.5 10.6L12 3.5l8.5 7.1V19.5a1.5 1.5 0 0 1-1.5 1.5h-4.5v-5.5a1 1 0 0 0-1-1h-3a1 1 0 0 0-1 1V21H5a1.5 1.5 0 0 1-1.5-1.5v-8.9Z"
        />
      </svg>
    ),
  },
  {
    href: '/jobs/new',
    label: 'Buat',
    isActive: (p) => p.startsWith('/jobs'),
    icon: (active) => (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? 2.1 : 1.75}
        className="h-5 w-5"
        aria-hidden="true"
      >
        <rect
          x="3.5"
          y="3.5"
          width="17"
          height="17"
          rx="5"
          fill={active ? 'currentColor' : 'none'}
          fillOpacity={active ? 0.14 : 0}
        />
        <path strokeLinecap="round" d="M12 8.25v7.5M8.25 12h7.5" />
      </svg>
    ),
  },
  {
    href: '/assets',
    label: 'Galeri',
    isActive: (p) => p.startsWith('/assets'),
    icon: (active) => (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? 2 : 1.75}
        className="h-5 w-5"
        aria-hidden="true"
      >
        <rect
          x="3.5"
          y="4.5"
          width="17"
          height="15"
          rx="3"
          fill={active ? 'currentColor' : 'none'}
          fillOpacity={active ? 0.14 : 0}
        />
        <circle cx="8.75" cy="9.75" r="1.4" fill={active ? 'currentColor' : 'none'} />
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="m20.5 15.25-4.25-4.25-8.5 8.5"
        />
      </svg>
    ),
  },
  {
    href: '/settings',
    label: 'Pengaturan',
    isActive: (p) => p.startsWith('/settings'),
    icon: (active) => (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? 2 : 1.75}
        className="h-5 w-5"
        aria-hidden="true"
      >
        <circle
          cx="12"
          cy="12"
          r="3"
          fill={active ? 'currentColor' : 'none'}
        />
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
        />
      </svg>
    ),
  },
];

export function shouldHideBottomNav(pathname: string | null): boolean {
  if (!pathname) return false;
  return HIDDEN_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function BottomNav() {
  const pathname = usePathname();
  if (shouldHideBottomNav(pathname)) {
    return null;
  }

  return (
    <nav
      aria-label="Navigasi utama"
      className="glass-dock fixed bottom-3 left-1/2 z-40 w-[calc(100%-24px)] max-w-[452px] -translate-x-1/2 rounded-[9999px] pb-[env(safe-area-inset-bottom,0px)]"
    >
      <ul className="grid grid-cols-4 gap-1 px-2 py-2">
        {NAV_ITEMS.map((item) => {
          const active = item.isActive(pathname ?? '/');
          const isCreate = item.href === '/jobs/new';
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                prefetch={true}
                aria-current={active ? 'page' : undefined}
                className={`pressable relative flex min-h-[50px] flex-col items-center justify-center gap-0.5 rounded-[9999px] px-2 py-1 text-[11px] ${
                  active
                    ? isCreate
                      ? 'bg-[#E11D48] font-semibold text-white shadow-[0_8px_22px_-8px_rgba(225,29,72,0.85)]'
                      : 'bg-white/[0.12] font-semibold text-[#F8FAFC]'
                    : 'font-medium text-[#A1A9BC] hover:bg-white/[0.06] hover:text-[#F8FAFC]'
                }`}
              >
                <span
                  className={
                    active
                      ? isCreate
                        ? 'text-white'
                        : 'text-rose-400'
                      : 'text-current'
                  }
                  aria-hidden="true"
                >
                  {item.icon(active)}
                </span>
                <span>{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

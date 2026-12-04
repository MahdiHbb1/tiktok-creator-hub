import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/jetbrains-mono';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/AppShell';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'TikTok Creator Hub',
    template: '%s · TikTok Creator Hub',
  },
  description:
    'Asisten produksi video TikTok harian untuk kreator Indonesia: ide konten, naskah, visual, dan jadwal publikasi.',
  manifest: '/manifest.json',
  applicationName: 'TikTok Creator Hub',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Creator Hub',
  },
  icons: {
    icon: [
      { url: '/icons/icon.svg', type: 'image/svg+xml' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: [{ url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
  themeColor: '#FAF9F6',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body className="min-h-dvh bg-[#EFECE6] text-[#18181B]">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}

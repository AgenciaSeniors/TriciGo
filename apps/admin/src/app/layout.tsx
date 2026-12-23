import type { Metadata } from 'next';
import { AdminShell } from '@/components/layout/AdminShell';
import './globals.css';

export const metadata: Metadata = {
  title: 'TriciGo Admin',
  description: 'Panel de administración de TriciGo',
  icons: {
    icon: '/favicon.png',
    apple: '/icon-192.png',
  },
};

const themeInitScript = `
(function () {
  var saved = null;
  // A browser may refuse storage: the system's theme still applies, without a flash of the other one.
  try { saved = localStorage.getItem('admin-theme'); } catch (_) {}
  var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  var theme = saved === 'light' || saved === 'dark' ? saved : (prefersDark ? 'dark' : 'light');
  if (theme === 'dark') document.documentElement.classList.add('dark');
  document.documentElement.style.colorScheme = theme;
})();
`.trim();

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="bg-surface-sunken text-ink antialiased">
        <AdminShell>{children}</AdminShell>
      </body>
    </html>
  );
}

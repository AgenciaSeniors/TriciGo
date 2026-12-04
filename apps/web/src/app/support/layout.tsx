import type { Metadata } from 'next';
import { pageShareMetadata } from '@/lib/siteMetadata';

export const metadata: Metadata = {
  title: 'Soporte',
  description: 'Centro de ayuda y soporte de TriciGo. Contacta con nuestro equipo para resolver cualquier problema con tu viaje.',
  alternates: {
    canonical: 'https://tricigo.com/support',
  },
  ...pageShareMetadata({
    title: 'Soporte — TriciGo',
    description: 'Centro de ayuda y soporte de TriciGo.',
    url: 'https://tricigo.com/support',
  }),
};

export default function SupportLayout({ children }: { children: React.ReactNode }) {
  return children;
}

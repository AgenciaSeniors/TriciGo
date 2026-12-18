import type { Metadata } from 'next';
import { pageShareMetadata, TITLE_TEMPLATE } from '@/lib/siteMetadata';

export const metadata: Metadata = {
  // An object: a plain string ends the root template for /support/<ticket> (TG-50).
  title: { default: 'Soporte', template: TITLE_TEMPLATE },
  description: 'Centro de ayuda y soporte de TriciGo. Contacta con nuestro equipo para resolver cualquier problema con tu viaje.',
  alternates: {
    canonical: 'https://tricigo.com/support',
  },
  ...pageShareMetadata({
    title: 'Soporte | TriciGo',
    description: 'Centro de ayuda y soporte de TriciGo.',
    url: 'https://tricigo.com/support',
  }),
};

export default function SupportLayout({ children }: { children: React.ReactNode }) {
  return children;
}

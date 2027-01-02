import type { Metadata } from 'next';
import { pageShareMetadata } from '@/lib/siteMetadata';

// The page is a client component and cannot export metadata, so without this
// layout its tab and its Google result used the home page's title (TG-50).
export const metadata: Metadata = {
  title: 'Recargar billetera',
  description:
    'Recarga desde el exterior la billetera TriciGo de un familiar en Cuba, con tarjeta.',
  alternates: {
    canonical: 'https://tricigo.com/recargar',
  },
  ...pageShareMetadata({
    title: 'Recargar billetera | TriciGo',
    description: 'Recarga desde el exterior la billetera TriciGo de un familiar en Cuba.',
    url: 'https://tricigo.com/recargar',
  }),
};

export default function RecargarLayout({ children }: { children: React.ReactNode }) {
  return children;
}

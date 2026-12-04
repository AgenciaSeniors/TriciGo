import type { Metadata } from 'next';
import { pageShareMetadata } from '@/lib/siteMetadata';

export const metadata: Metadata = {
  title: 'Términos de Servicio',
  description: 'Términos y condiciones de uso de TriciGo. Lee nuestras políticas antes de usar el servicio de transporte.',
  alternates: {
    canonical: 'https://tricigo.com/terms',
  },
  ...pageShareMetadata({
    title: 'Términos de Servicio — TriciGo',
    description: 'Términos y condiciones de uso de TriciGo.',
    url: 'https://tricigo.com/terms',
  }),
};

export default function TermsLayout({ children }: { children: React.ReactNode }) {
  return children;
}

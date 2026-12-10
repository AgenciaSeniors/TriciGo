import type { Metadata } from 'next';
import { NO_INDEX, pageShareMetadata } from '@/lib/siteMetadata';

// The link a rider's trusted contacts get by SMS. The root template adds
// " | TriciGo" to the tab title; the share card keeps the brand, because the
// template does not apply to it, and carries the site image (TG-16).
export const metadata: Metadata = {
  title: 'Seguimiento de viaje',
  robots: NO_INDEX,
  description: 'Sigue el recorrido de tu viaje en tiempo real con TriciGo.',
  ...pageShareMetadata({
    title: 'Seguimiento de viaje | TriciGo',
    description: 'Sigue el recorrido de tu viaje en tiempo real.',
  }),
};

export default function SharedTrackingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}

import type { Metadata } from 'next';
import HomeClient from './HomeClient';
import { JsonLd } from '../components/JsonLd';

export const metadata: Metadata = {
  // `absolute` sets the exact <title> (bypasses the root "%s | TriciGo" template).
  title: { absolute: 'TriciGo: app de transporte en triciclo, moto y auto' },
  description:
    'Pide un triciclo, moto o auto con TriciGo. Mira el precio antes de viajar, en las ciudades donde estamos. Descarga gratis.',
  alternates: {
    canonical: 'https://tricigo.com',
  },
};

/* ── Structured data for SEO ── */

const serviceJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'TriciGo - Servicio de Transporte',
  serviceType: 'Taxi Service',
  provider: {
    '@type': 'Organization',
    name: 'TriciGo',
    url: 'https://tricigo.com',
  },
  description: 'Servicio de transporte bajo demanda. Triciclos, motos y autos, con el precio antes de viajar.',
  // No availability claim: today the service runs mostly in La Habana, and the
  // home page speaks for all of Cuba (TG-124).
  offers: {
    '@type': 'Offer',
    priceCurrency: 'CUP',
  },
};

export default function HomePage() {
  return (
    <main>
      {/* Structured data */}
      <JsonLd data={serviceJsonLd} />

      {/* Interactive marketing content (server-rendered since the i18n provider
          no longer gates SSR). Its hero <h1> is the single page heading. */}
      <HomeClient />
    </main>
  );
}

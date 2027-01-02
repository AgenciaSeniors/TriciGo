import type { Metadata } from 'next';
import HomeClient from './HomeClient';
import { JsonLd } from '../components/JsonLd';
import { getAllProvinces } from '@/lib/coverage';
import { COVERAGE_LINE } from '@/lib/coverageClaim';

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
  if(process.env.NODE_ENV === 'development' && process.env.TG505_JOURNEY === '1') {
    return import('../components/journey/JourneyHome').then(({default: JourneyHome}) => home(<JourneyHome />));
  }
  return home(<HomeClient />);
}

function home(content: React.ReactNode) {
  return (
    <main>
      {/* Structured data */}
      <JsonLd data={serviceJsonLd} />

      {/* Interactive marketing content (server-rendered since the i18n provider
          no longer gates SSR). Its hero <h1> is the single page heading. */}
      {content}

      {/* Keep the directory in the server HTML without shipping the province copy
          to HomeClient or prefetching every destination on a mobile connection. */}
      <nav className="container home-places" aria-labelledby="home-places-title">
        <h2 id="home-places-title">Transporte en Cuba</h2>
        <p>{COVERAGE_LINE} En las demás zonas, consulta la disponibilidad en la app.</p>
        <ul className="link-list">
          {getAllProvinces().map(({ slug, name }) => (
            <li key={slug}><a href={`/transporte/${slug}`}>{name}</a></li>
          ))}
        </ul>
        <a href="/transporte">Ver provincias y municipios</a>
      </nav>
    </main>
  );
}

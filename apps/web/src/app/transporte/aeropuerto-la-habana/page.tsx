// Hub for the José Martí airport transfer routes. Links each origin->destination
// page. Static folder takes precedence over the /transporte/[provincia] dynamic
// segment, so this resolves correctly. Server-rendered + in the sitemap.

import type { Metadata } from 'next';
import Link from 'next/link';
import { JsonLd } from '@/components/JsonLd';
import { getPublishedSlugsServer } from '@/lib/blog-server';
import { AIRPORT, AIRPORT_ROUTES } from '@/lib/airport-routes';
import { getPublicFaresServer } from '@/lib/public-fares-server';
import { AIRPORT_FARE_TEXT, buildRouteFares, routePriceLine } from '@/lib/public-fares';
import { pageShareMetadata } from '@/lib/siteMetadata';

const SITE = 'https://tricigo.com';

const PAGE_TITLE = 'Taxi del aeropuerto de La Habana: rutas y distancias';

// Every 10 minutes, like the prices it shows (lib/public-fares-server.ts).
export const revalidate = 600;

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description:
    'Cómo llegar del Aeropuerto José Martí a El Vedado, La Habana Vieja, Miramar o las Playas del Este en taxi. Consulta el estimado en CUP antes de confirmar.',
  alternates: { canonical: `${SITE}${AIRPORT.hubPath}` },
  ...pageShareMetadata({
    title: PAGE_TITLE,
    description:
      'Del Aeropuerto José Martí al Vedado, Habana Vieja, Miramar o Playas del Este. Consulta el estimado en CUP antes de confirmar.',
    url: `${SITE}${AIRPORT.hubPath}`,
  }),
};

const GUIDES = [
  { slug: 'transporte-cuba-turistas', label: 'transporte en Cuba para turistas' },
  { slug: 'tarifas-transporte-cuba-2026', label: 'las tarifas de transporte 2026' },
  { slug: 'no-te-estafen-precio-taxi-cuba', label: 'cómo evitar que te estafen' },
];

export default async function AirportHubPage() {
  // The guides are linked only while they are published (TG-16).
  const [published, fares] = await Promise.all([getPublishedSlugsServer(), getPublicFaresServer()]);
  // No price at all when they could not be read: the distances stay.
  const prices = AIRPORT_ROUTES.map((r) => (fares.ok ? buildRouteFares(fares.data, r.trip) : null));
  const guides = GUIDES.filter((g) => published.includes(g.slug));
  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: SITE },
      { '@type': 'ListItem', position: 2, name: 'Transporte en Cuba', item: `${SITE}/transporte` },
      { '@type': 'ListItem', position: 3, name: 'Aeropuerto de La Habana', item: `${SITE}${AIRPORT.hubPath}` },
    ],
  };

  return (
    <main className="transport-hub" style={{ maxWidth: 820, margin: '0 auto', padding: '3rem min(5vw, 1.5rem)', overflowWrap: 'anywhere' }}>
      <JsonLd data={breadcrumbJsonLd} />

      <nav aria-label="Migas" style={{ fontSize: '0.8rem', color: 'var(--text-tertiary)', marginBottom: '1.25rem' }}>
        <Link href="/" style={{ color: 'var(--text-tertiary)', textDecoration: 'none' }}>Inicio</Link>
        <span style={{ margin: '0 0.4rem' }}>/</span><wbr />
        <Link href="/transporte" style={{ color: 'var(--text-tertiary)', textDecoration: 'none' }}>Transporte en Cuba</Link>
        <span style={{ margin: '0 0.4rem' }}>/</span><wbr />
        <span style={{ color: 'var(--text-secondary)' }}>Aeropuerto de La Habana</span>
      </nav>

      <h1 style={{ fontSize: 'clamp(1.5rem, 15vw, 2.25rem)', fontWeight: 800, lineHeight: 1.2, marginBottom: '0.75rem', color: 'var(--text-primary)' }}>
        Taxi del aeropuerto de La Habana
      </h1>
      <p style={{ color: 'var(--text-secondary)', fontSize: '1.05rem', lineHeight: 1.6, marginBottom: '2rem' }}>
        ¿Sales del <strong>Aeropuerto Internacional José Martí</strong>?
        Elige tu destino para ver la distancia y el tiempo aproximado del viaje.
      </p>

      <h2 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '1rem', color: 'var(--text-primary)' }}>
        Rutas desde el aeropuerto
      </h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 13.75rem), 1fr))', gap: '0.75rem' }}>
        {AIRPORT_ROUTES.map((r, i) => (
          <Link
            key={r.slug}
            href={`${AIRPORT.hubPath}/${r.slug}`}
            style={{
              display: 'block',
              padding: '1rem 1.1rem',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-light)',
              borderRadius: '0.75rem',
              textDecoration: 'none',
              color: 'var(--text-primary)',
              fontWeight: 600,
              fontSize: '0.95rem',
            }}
          >
            {r.destino}
            <span style={{ display: 'block', fontSize: '0.78rem', fontWeight: 400, color: 'var(--text-tertiary)', marginTop: '0.2rem' }}>
              {r.distancia}
            </span>
            {prices[i] && (
              <span data-route-price style={{ display: 'block', fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '0.5rem' }}>
                {routePriceLine(prices[i])}
              </span>
            )}
          </Link>
        ))}
      </div>
      {prices.some(Boolean) && (
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.6, margin: '0.75rem 0 0' }}>
          {AIRPORT_FARE_TEXT.hub_note}
        </p>
      )}

      <section aria-labelledby="airport-pickup" style={{ marginTop: '2rem' }}>
        <h2 id="airport-pickup" style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.75rem' }}>
          Cómo encontrarte con el conductor
        </h2>
        <ol style={{ paddingLeft: '1.5rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          <li>Comprueba en qué terminal estás antes de pedir el viaje.</li>
          <li>Marca el punto de recogida en el mapa. Si un conductor acepta, indícale por el chat en qué salida estás.</li>
          <li>Antes de subir, verifica que la matrícula coincida con la que aparece en la app.</li>
        </ol>
      </section>

      <div style={{ marginTop: '1.5rem' }}>
        <p style={{ color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: '1rem' }}>
          {AIRPORT.bookingNote}
        </p>
        <Link
          href="/book"
          style={{
            display: 'inline-block',
            padding: '0.85rem min(5vw, 1.75rem)',
            background: 'var(--primary)',
            color: 'var(--on-primary)',
            borderRadius: '0.75rem',
            fontSize: '0.95rem',
            fontWeight: 700,
            textDecoration: 'none',
          }}
        >
          Pedir mi viaje
        </Link>
      </div>

      {guides.length > 0 && (
        <p style={{ marginTop: '2rem', color: 'var(--text-secondary)', fontSize: '0.92rem', lineHeight: 1.6 }}>
          ¿Quieres más contexto antes de viajar? Lee{' '}
          {guides.map((g, i) => (
            <span key={g.slug}>
              {i === 0 ? '' : i === guides.length - 1 ? ' o ' : ', '}
              <Link href={`/blog/${g.slug}`} style={{ color: 'var(--primary-text)' }}>{g.label}</Link>
            </span>
          ))}
          .
        </p>
      )}
    </main>
  );
}

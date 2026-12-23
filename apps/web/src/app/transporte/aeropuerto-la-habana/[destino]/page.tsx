// Per-destination airport transfer page (e.g. /transporte/aeropuerto-la-habana/vedado).
// Targets "taxi del aeropuerto de La Habana al <destino>" — high transactional
// intent. Honest pricing: the measured trip to one named place, by hour, and the
// estimate of the real address before confirming. Service + BreadcrumbList JSON-LD.

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AirportFares } from '@/components/AirportFares';
import { JsonLd } from '@/components/JsonLd';
import { getPublishedSlugsServer } from '@/lib/blog-server';
import { AIRPORT, AIRPORT_ROUTES, getAllRouteSlugs, getRouteBySlug } from '@/lib/airport-routes';
import { getPublicFaresServer } from '@/lib/public-fares-server';
import { pageShareMetadata } from '@/lib/siteMetadata';
import { organizationRef } from '@/lib/siteJsonLd';

const SITE = 'https://tricigo.com';

// Every 10 minutes, like the prices it shows (lib/public-fares-server.ts).
export const revalidate = 600;
// The list is complete: Next answers any other address with the whole 404 page.
// notFound() alone would send its HTML empty (src/middleware.ts).
export const dynamicParams = false;

export function generateStaticParams() {
  return getAllRouteSlugs().map((destino) => ({ destino }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ destino: string }>;
}): Promise<Metadata> {
  const { destino } = await params;
  const r = getRouteBySlug(destino);
  if (!r) return { title: 'Ruta no encontrada', robots: { index: false } };
  const url = `${SITE}${AIRPORT.hubPath}/${r.slug}`;
  const title = `Del aeropuerto de La Habana a ${r.destino} en taxi`;
  return {
    title,
    description: r.metaDescription,
    alternates: { canonical: url },
    ...pageShareMetadata({ title, description: r.metaDescription, url }),
  };
}

export default async function AirportRoutePage({
  params,
}: {
  params: Promise<{ destino: string }>;
}) {
  const { destino } = await params;
  const r = getRouteBySlug(destino);
  if (!r) notFound();
  const otherRoutes = AIRPORT_ROUTES.filter(route => route.slug !== r.slug);
  // The guide is linked only while it is published (TG-16).
  const [published, fares] = await Promise.all([getPublishedSlugsServer(), getPublicFaresServer()]);

  const url = `${SITE}${AIRPORT.hubPath}/${r.slug}`;

  const serviceJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Service',
    serviceType: 'Traslado de aeropuerto',
    name: `Taxi del ${AIRPORT.name} a ${r.destino}`,
    description: r.intro,
    provider: organizationRef,
    areaServed: { '@type': 'AdministrativeArea', name: 'La Habana, Cuba' },
    // No price here: the one of the page is an example. Only a driver accepting the request confirms pickup.
    offers: { '@type': 'Offer', priceCurrency: 'CUP' },
  };

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: SITE },
      { '@type': 'ListItem', position: 2, name: 'Transporte en Cuba', item: `${SITE}/transporte` },
      { '@type': 'ListItem', position: 3, name: 'Aeropuerto de La Habana', item: `${SITE}${AIRPORT.hubPath}` },
      { '@type': 'ListItem', position: 4, name: r.destino, item: url },
    ],
  };

  return (
    <main className="transport-hub" style={{ maxWidth: 760, margin: '0 auto', padding: '3rem min(5vw, 1.5rem)', overflowWrap: 'anywhere' }}>
      <JsonLd data={serviceJsonLd} />
      <JsonLd data={breadcrumbJsonLd} />

      <nav aria-label="Migas" style={{ fontSize: '0.8rem', color: 'var(--text-tertiary)', marginBottom: '1.25rem' }}>
        <Link href="/" style={{ color: 'var(--text-tertiary)', textDecoration: 'none' }}>Inicio</Link>
        <span style={{ margin: '0 0.4rem' }}>/</span><wbr />
        <Link href="/transporte" style={{ color: 'var(--text-tertiary)', textDecoration: 'none' }}>Transporte en Cuba</Link>
        <span style={{ margin: '0 0.4rem' }}>/</span><wbr />
        <Link href={AIRPORT.hubPath} style={{ color: 'var(--text-tertiary)', textDecoration: 'none' }}>Aeropuerto de La Habana</Link>
        <span style={{ margin: '0 0.4rem' }}>/</span><wbr />
        <span style={{ color: 'var(--text-secondary)' }}>{r.destino}</span>
      </nav>

      <h1 style={{ fontSize: 'clamp(1.5rem, 15vw, 2rem)', fontWeight: 800, lineHeight: 1.2, marginBottom: '0.5rem', color: 'var(--text-primary)' }}>
        Del aeropuerto de La Habana a {r.destino}
      </h1>
      <p style={{ color: 'var(--text-tertiary)', fontSize: '0.9rem', marginBottom: '1.25rem' }}>{r.distancia}</p>

      {/* What it costs and the button go first; the advice for the destination, after. */}
      <AirportFares fares={fares} trip={r.trip} />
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
          marginBottom: '2.5rem',
        }}
      >
        Pedir mi viaje
      </Link>

      <p style={{ color: 'var(--text-secondary)', fontSize: '1.05rem', lineHeight: 1.6, marginBottom: '1.25rem' }}>
        {r.intro}
      </p>
      {r.bodyParagraphs.map((para, i) => (
        <p
          key={i}
          style={{ color: 'var(--text-secondary)', lineHeight: 1.75, fontSize: '0.98rem', marginBottom: '1.1rem' }}
          dangerouslySetInnerHTML={{ __html: para }}
        />
      ))}

      <h2 style={{ fontSize: '1.35rem', fontWeight: 700, margin: '2.25rem 0 1rem', color: 'var(--text-primary)' }}>
        Preguntas frecuentes
      </h2>
      {r.faqs.map((f, i) => (
        <div key={i} style={{ marginBottom: '1.1rem' }}>
          <h3 style={{ fontSize: '0.98rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.3rem' }}>{f.q}</h3>
          <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.65, fontSize: '0.92rem' }}>{f.a}</p>
        </div>
      ))}

      <div style={{ marginTop: '2.5rem', padding: '2rem min(5vw, 2rem)', background: 'var(--bg-card)', borderRadius: '1rem', border: '1px solid var(--border-light)', textAlign: 'center' }}>
        <h2 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: '0.5rem', color: 'var(--text-primary)' }}>
          Pide tu viaje a {r.destino}
        </h2>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '1.25rem', fontSize: '0.95rem' }}>
          Revisa el estimado en CUP antes de confirmar. Puedes pagar en efectivo o con TriciCoin.
        </p>
        <Link
          href="/book"
          style={{ display: 'inline-block', padding: '0.85rem min(5vw, 1.75rem)', background: 'var(--primary)', color: 'var(--on-primary)', borderRadius: '0.75rem', fontSize: '0.95rem', fontWeight: 700, textDecoration: 'none' }}
        >
          Pedir mi viaje
        </Link>
      </div>

      {otherRoutes.length > 0 && (
        <section aria-labelledby="other-airport-routes" style={{ marginTop: '2rem' }}>
          <h2 id="other-airport-routes" style={{ fontSize: '1.2rem', fontWeight: 700, color: 'var(--text-primary)' }}>
            Otros destinos desde el aeropuerto
          </h2>
          <ul style={{ listStyle: 'none', margin: '0.5rem 0 0', padding: 0 }}>
            {otherRoutes.map(route => (
              <li key={route.slug}>
                <Link
                  href={`${AIRPORT.hubPath}/${route.slug}`}
                  style={{ display: 'inline-block', padding: '0.75rem 0', color: 'var(--primary-text)' }}
                >
                  {route.destino}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p style={{ marginTop: '2rem', color: 'var(--text-secondary)', fontSize: '0.92rem', lineHeight: 1.6 }}>
        Más rutas y consejos: <Link href={AIRPORT.hubPath} style={{ color: 'var(--primary-text)' }}>taxi del aeropuerto de La Habana</Link>
        {published.includes('transporte-cuba-turistas') ? (
          <>
            ,{' '}<Link href="/transporte/la-habana" style={{ color: 'var(--primary-text)' }}>transporte en La Habana</Link> y{' '}
            <Link href="/blog/transporte-cuba-turistas" style={{ color: 'var(--primary-text)' }}>transporte en Cuba para turistas</Link>
          </>
        ) : (
          <>
            {' '}y <Link href="/transporte/la-habana" style={{ color: 'var(--primary-text)' }}>transporte en La Habana</Link>
          </>
        )}
        .
      </p>
    </main>
  );
}

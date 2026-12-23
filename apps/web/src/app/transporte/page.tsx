// Coverage hub: lists the Cuban provinces and explains where the service runs (TG-124) and links to each local landing
// page. Internal-linking hub for the /transporte/[provincia] pages; linked from
// the footer and the home "Cobertura" section. Server-rendered + in the sitemap.

import type { Metadata } from 'next';
import Link from 'next/link';
import { JsonLd } from '@/components/JsonLd';
import { StoreButtons } from '@/components/ui/StoreButtons';
import { TransportFares } from '@/components/TransportFares';
import { getPublicFaresServer } from '@/lib/public-fares-server';
import { AIRPORT, AIRPORT_ROUTES } from '@/lib/airport-routes';
import { getAllProvinces } from '@/lib/coverage';
import { COVERAGE_ANCHOR, COVERAGE_LINE, CUBA_DIVISION } from '@/lib/coverageClaim';
import { pageShareMetadata } from '@/lib/siteMetadata';

const SITE = 'https://tricigo.com';

// The prices are read every 600 s, like the service pages (TG-129).
export const revalidate = 600;

export const metadata: Metadata = {
  title: { absolute: 'Transporte en Cuba con TriciGo: cobertura por provincia' },
  description:
    `Triciclos, motos y autos bajo demanda con TriciGo. ${COVERAGE_LINE} Elige tu provincia y mira cómo funciona el servicio en tu zona.`,
  alternates: { canonical: `${SITE}/transporte` },
  ...pageShareMetadata({
    title: 'Transporte en Cuba con TriciGo: cobertura por provincia',
    description:
      `Triciclos, motos y autos bajo demanda. ${COVERAGE_LINE} Elige tu provincia.`,
    url: `${SITE}/transporte`,
  }),
};

export default async function TransporteHubPage() {
  const provinces = getAllProvinces();
  const fares = await getPublicFaresServer();

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: SITE },
      { '@type': 'ListItem', position: 2, name: 'Transporte en Cuba', item: `${SITE}/transporte` },
    ],
  };

  return (
    <main className="transport-hub" style={{ maxWidth: 860, margin: '0 auto', padding: '3rem min(5vw, 1.5rem)', overflowWrap: 'anywhere' }}>
      <JsonLd data={breadcrumbJsonLd} />

      <nav aria-label="Migas" style={{ fontSize: '0.8rem', color: 'var(--text-tertiary)', marginBottom: '1.25rem' }}>
        <Link href="/" style={{ color: 'var(--text-tertiary)', textDecoration: 'none' }}>Inicio</Link>
        <span style={{ margin: '0 0.4rem' }}>/</span>
        <span style={{ color: 'var(--text-secondary)' }}>Transporte en Cuba</span>
      </nav>

      <h1 style={{ fontSize: 'clamp(1.5rem, 15vw, 2.25rem)', fontWeight: 800, lineHeight: 1.2, marginBottom: '0.75rem', color: 'var(--text-primary)' }}>
        Transporte en Cuba con TriciGo
      </h1>
      <p style={{ color: 'var(--text-secondary)', fontSize: '1.05rem', lineHeight: 1.6, marginBottom: '2.5rem' }}>
        TriciGo es la app de movilidad urbana de Cuba: pide un triciclo, una moto o un auto, o un
        servicio de mensajería, ves el estimado antes de confirmar y sigues tu viaje en tiempo real.
        Elige tu provincia para ver cómo funciona el servicio bajo demanda en tu zona.
      </p>

      {/* Where the service runs today, linked from the home FAQ (TG-124). */}
      <section id={COVERAGE_ANCHOR} style={{ marginBottom: '2.5rem', scrollMarginTop: '5rem' }}>
        <h2 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.75rem', color: 'var(--text-primary)' }}>
          Dónde funcionamos
        </h2>
        <p style={{ color: 'var(--text-secondary)', fontSize: '1rem', lineHeight: 1.6, marginBottom: '0.75rem' }}>
          {COVERAGE_LINE} Ahí están casi todos los conductores y ahí se hacen casi todos los viajes.
        </p>
        <p style={{ color: 'var(--text-secondary)', fontSize: '1rem', lineHeight: 1.6 }}>
          Cuba tiene {CUBA_DIVISION}. Fuera de La Habana el servicio está empezando y depende de que
          haya conductores cerca. Antes de pedir, abre la app: te muestra si hay conductores en tu zona.
        </p>
        <div style={{ marginTop: '1.25rem' }}>
          <StoreButtons align="start" />
        </div>
      </section>

      <TransportFares fares={fares} />

      <h2 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '1rem', color: 'var(--text-primary)' }}>
        Elige tu provincia
      </h2>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 12.5rem), 1fr))',
          gap: '0.75rem',
        }}
      >
        {provinces.map((p) => (
          <Link
            key={p.value}
            href={`/transporte/${p.slug}`}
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
            {p.name}
            <span style={{ display: 'block', fontSize: '0.78rem', fontWeight: 400, color: 'var(--text-tertiary)', marginTop: '0.2rem' }}>
              {p.municipios.length} {p.municipios.length === 1 ? 'municipio' : 'municipios'}
            </span>
          </Link>
        ))}
      </div>

      <h2 style={{ fontSize: '1.25rem', fontWeight: 700, margin: '2.75rem 0 0.75rem', color: 'var(--text-primary)' }}>
        Rutas populares
      </h2>
      <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem', lineHeight: 1.6, marginBottom: '0.5rem' }}>
        ¿Llegas al{' '}
        <Link href={AIRPORT.hubPath} style={{ color: 'var(--primary-text)', fontWeight: 600 }}>
          aeropuerto José Martí
        </Link>
        ? Mira cómo llegar a:
      </p>
      {/* One link per route, so each destination is its own target (TG-129). */}
      <ul data-popular-routes style={{ paddingLeft: '1.25rem', margin: 0, color: 'var(--text-secondary)', lineHeight: 1.8, fontSize: '0.95rem' }}>
        {AIRPORT_ROUTES.map((r) => (
          <li key={r.slug}>
            <Link href={`${AIRPORT.hubPath}/${r.slug}`} style={{ color: 'var(--primary-text)', fontWeight: 600 }}>
              {r.destino}
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}

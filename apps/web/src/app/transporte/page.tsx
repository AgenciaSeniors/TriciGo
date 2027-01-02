// Server-rendered directory of Cuban provinces and published municipalities.

import { ProvinceList } from '@/components/ProvinceList';
import type { Metadata } from 'next';
import Link from 'next/link';
import { JsonLd } from '@/components/JsonLd';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { StoreButtons } from '@/components/ui/StoreButtons';
import { TransportFares } from '@/components/TransportFares';
import { getPublicFaresServer } from '@/lib/public-fares-server';
import { AIRPORT, AIRPORT_ROUTES } from '@/lib/airport-routes';
import { getAllProvinces } from '@/lib/coverage';
import { getCitiesForProvince } from '@/lib/cities';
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
    <main className="transport-hub" data-public="places" style={{ maxWidth: 860, margin: '0 auto', padding: '3rem min(5vw, 1.5rem)', overflowWrap: 'anywhere' }}>
      <JsonLd data={breadcrumbJsonLd} />

      <Breadcrumbs items={[{ name: 'Inicio', href: '/' }, { name: 'Transporte en Cuba' }]} />

      <h1 style={{ fontSize: 'clamp(1.5rem, 15vw, 2.25rem)', fontWeight: 800, lineHeight: 1.2, marginBottom: '0.75rem', color: 'var(--text-primary)' }}>
        Transporte en Cuba con TriciGo
      </h1>
      <p style={{ color: 'var(--text-secondary)', fontSize: '1.05rem', lineHeight: 1.6, marginBottom: '2.5rem' }}>
        TriciGo es la app de movilidad urbana de Cuba: pide un triciclo, una moto o un auto, o un
        servicio de mensajería, ves el estimado antes de confirmar y sigues tu viaje en tiempo real.
        Elige tu provincia para ver cómo funciona el servicio bajo demanda en tu zona.
      </p>

      {/* Where the service runs today, linked from the home FAQ (TG-124). */}
      <section id={COVERAGE_ANCHOR} style={{ marginBottom: '2.5rem' }}>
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
      <ProvinceList provinces={provinces.map(({value,name})=>({value,name}))}>
      <ul
        data-provinces
        className="province-directory"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 12.5rem), 1fr))',
          gap: '0.75rem',
        }}
      >
        {provinces.map((p) => {
          const cities = getCitiesForProvince(p.value);
          return (
            <li key={p.value} data-province={p.value}>
              <h3>
                <Link href={`/transporte/${p.slug}`} prefetch={false}>{p.name}</Link>
              </h3>
              <span>{p.municipios.length} {p.municipios.length === 1 ? 'municipio' : 'municipios'}</span>
              {cities.length > 0 && (
                <ul className="link-list">
                  {cities.map((city) => (
                    <li key={city.citySlug}>
                      <Link href={`/transporte/${p.slug}/${city.citySlug}`} prefetch={false}>
                        {city.cityName === p.name ? `Municipio de ${city.cityName}` : city.cityName}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      </ProvinceList>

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
      <ul data-popular-routes className="link-list" style={{ color: 'var(--text-secondary)', fontSize: '0.95rem' }}>
        {AIRPORT_ROUTES.map((r) => (
          <li key={r.slug}>
            <Link href={`${AIRPORT.hubPath}/${r.slug}`}>{r.destino}</Link>
          </li>
        ))}
      </ul>
    </main>
  );
}

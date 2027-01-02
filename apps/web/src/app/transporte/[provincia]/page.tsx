// Per-province local-SEO landing page. Server-rendered with unique copy +
// the province's real municipality list, plus Service (areaServed)
// and BreadcrumbList JSON-LD. Targets local searches like
// "transporte en La Habana" / "pedir triciclo Santiago de Cuba".

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/JsonLd';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { CoverageNote } from '@/components/CoverageNote';
import { PlaceQuestions, PlaceServices, PlaceSteps } from '@/components/PlacePageSections';
import { TransportFares } from '@/components/TransportFares';
import { getPublicFaresServer } from '@/lib/public-fares-server';
import { StoreButtons } from '@/components/ui/StoreButtons';
import { getAllProvinceSlugs, getProvinceBySlug, provinceHeading } from '@/lib/coverage';
import { getCitiesForProvince } from '@/lib/cities';
import { pageShareMetadata } from '@/lib/siteMetadata';
import { organizationRef } from '@/lib/siteJsonLd';

const SITE = 'https://tricigo.com';

// The prices are read every 600 s, like the service pages (TG-129).
export const revalidate = 600;

// The list is complete: Next answers any other address with the whole 404 page.
// notFound() alone would send its HTML empty (src/middleware.ts).
export const dynamicParams = false;

export function generateStaticParams() {
  return getAllProvinceSlugs().map((provincia) => ({ provincia }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ provincia: string }>;
}): Promise<Metadata> {
  const { provincia } = await params;
  const p = getProvinceBySlug(provincia);
  if (!p) return { title: 'Provincia no encontrada', robots: { index: false } };
  const url = `${SITE}/transporte/${p.slug}`;
  // No "| TriciGo" here — the root layout's title template ('%s | TriciGo')
  // appends it. Including it would double the suffix in the <title>.
  const title = p.content.guide?.title ?? `${provinceHeading(p)}: moto, triciclo y auto`;
  return {
    title,
    description: p.content.metaDescription,
    alternates: { canonical: url },
    ...pageShareMetadata({
      title,
      description: p.content.metaDescription,
      url,
    }),
  };
}

export default async function ProvincePage({
  params,
}: {
  params: Promise<{ provincia: string }>;
}) {
  const { provincia } = await params;
  const p = getProvinceBySlug(provincia);
  if (!p) notFound();

  const url = `${SITE}/transporte/${p.slug}`;
  const cities = getCitiesForProvince(p.value);
  const fares = await getPublicFaresServer();

  const { guide, faqs } = p.content;
  const questions = (
    <PlaceQuestions heading={guide?.heading ?? `Preguntas frecuentes sobre ${p.name}`} faqs={faqs} />
  );

  const serviceJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Service',
    serviceType: 'Transporte bajo demanda',
    name: `TriciGo en ${p.name}`,
    description: p.content.intro,
    provider: organizationRef,
    areaServed: { '@type': 'AdministrativeArea', name: `${p.name}, Cuba` },
    // No availability claim: a price does not mean a driver is nearby (TG-129).
    offers: { '@type': 'Offer', priceCurrency: 'CUP' },
  };

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: SITE },
      { '@type': 'ListItem', position: 2, name: 'Transporte en Cuba', item: `${SITE}/transporte` },
      { '@type': 'ListItem', position: 3, name: p.name, item: url },
    ],
  };

  return (
    <main data-public="region" style={{ maxWidth: 820, margin: '0 auto', padding: '3rem min(5vw, 1.5rem)', overflowWrap: 'anywhere' }}>
      <JsonLd data={serviceJsonLd} />
      <JsonLd data={breadcrumbJsonLd} />

      {/* Breadcrumb */}
      <Breadcrumbs items={[{ name: 'Inicio', href: '/' }, { name: 'Transporte en Cuba', href: '/transporte' }, { name: p.name }]} />

      {/* Hero */}
      <h1 style={{ fontSize: 'clamp(1.5rem, 15vw, 2.25rem)', fontWeight: 800, lineHeight: 1.2, marginBottom: '0.75rem', color: 'var(--text-primary)' }}>
        {provinceHeading(p)} con TriciGo
      </h1>
      <p style={{ color: 'var(--text-secondary)', fontSize: '1.05rem', lineHeight: 1.6, marginBottom: '1.75rem' }}>
        {p.content.intro}
      </p>

      <CoverageNote provinceSlug={p.slug} place={p.name} />

      <Link
        href="/book"
        style={{
          display: 'inline-block',
          padding: '0.85rem 1.75rem',
          background: 'var(--primary)',
          color: 'var(--on-primary)',
          borderRadius: '0.75rem',
          fontSize: '0.95rem',
          fontWeight: 700,
          textDecoration: 'none',
          marginBottom: '2.5rem',
        }}
      >
        Pedir un viaje
      </Link>

      {guide && (
        <section data-local-guide style={{ marginBottom: '2.5rem' }}>
          {questions}
        </section>
      )}

      <TransportFares fares={fares} />

      <PlaceServices place={p.name} />

      <PlaceSteps />

      {/* The special municipality has no municipal subdivisions. */}
      {p.value !== 'isla_de_la_juventud' && (
        <>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 700, margin: '2.25rem 0 1rem', color: 'var(--text-primary)' }}>
            Municipios de {p.name}
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.92rem', marginBottom: '0.85rem', lineHeight: 1.6 }}>
            Municipios de la provincia. Antes de pedir, mira en la app si hay conductores cerca de ti:
          </p>
          {/* Only a municipality with its own page is a link; the rest is plain text (TG-129). */}
          <ul data-municipios className="link-list link-list--inline" style={{ fontSize: '0.92rem' }}>
            {p.municipios.map((m) => {
              const city = cities.find((c) => c.cityValue === m.value);
              return (
                <li key={m.value} style={{ color: 'var(--text-secondary)' }}>
                  {city ? (
                    <Link href={`/transporte/${city.provinceSlug}/${city.citySlug}`}>{m.label}</Link>
                  ) : (
                    m.label
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      {/* Cities with their own landing page */}
      {cities.length > 0 && (
        <>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 700, margin: '2.25rem 0 1rem', color: 'var(--text-primary)' }}>
            Ciudades principales de {p.name}
          </h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 17rem), 1fr))', gap: '0.75rem' }}>
            {cities.map((c) => (
              <Link
                key={c.cityValue}
                href={`/transporte/${c.provinceSlug}/${c.citySlug}`}
                style={{
                  display: 'block',
                  padding: '0.9rem 1.1rem',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-light)',
                  borderRadius: '0.75rem',
                  textDecoration: 'none',
                  color: 'var(--text-primary)',
                  fontWeight: 600,
                  fontSize: '0.95rem',
                }}
              >
                Transporte en {c.cityName}
                <span style={{ display: 'block', fontSize: '0.8rem', fontWeight: 400, color: 'var(--primary-text)', marginTop: '0.2rem' }}>
                  Ver ciudad &rarr;
                </span>
              </Link>
            ))}
          </div>
        </>
      )}

      {!guide && questions}

      {/* CTA */}
      <div style={{ marginTop: '2.75rem', padding: '2rem min(5vw, 2rem)', background: 'var(--bg-card)', borderRadius: '1rem', border: '1px solid var(--border-light)', textAlign: 'center' }}>
        <h2 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: '0.5rem', color: 'var(--text-primary)' }}>
          Pide tu viaje en {p.name}
        </h2>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '1.25rem', fontSize: '0.95rem' }}>
          Descarga TriciGo y solicita tu primer viaje en minutos.
        </p>
        <StoreButtons />
      </div>
    </main>
  );
}

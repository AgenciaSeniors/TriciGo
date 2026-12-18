// Per-city local-SEO landing page. Server-rendered with unique copy, plus
// Service (areaServed = city) and BreadcrumbList (4 levels) JSON-LD.
// Targets city-level searches like "transporte en Santiago de Cuba" /
// "pedir un triciclo en Trinidad". Nested under the province for hierarchy.

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/JsonLd';
import { PlaceServices, PlaceSteps } from '@/components/PlacePageSections';
import { TransportFares } from '@/components/TransportFares';
import { getPublicFaresServer } from '@/lib/public-fares-server';
import { getPublishedSlugsServer } from '@/lib/blog-server';
import { getAllCityParams, getCityBySlug } from '@/lib/cities';
import { pageShareMetadata } from '@/lib/siteMetadata';
import { organizationRef } from '@/lib/siteJsonLd';

const SITE = 'https://tricigo.com';

const ORIENTE = new Set(['las_tunas', 'holguin', 'granma', 'santiago_de_cuba', 'guantanamo', 'camaguey']);

function blogLinksFor(provinceValue: string): { slug: string; label: string }[] {
  const links = [
    { slug: 'tarifas-transporte-cuba-2026', label: 'tarifas de transporte en Cuba 2026' },
    { slug: 'glosario-transporte-cubano', label: 'glosario del transporte cubano' },
  ];
  if (provinceValue === 'la_habana') {
    links.unshift({ slug: 'como-moverse-en-la-habana', label: 'cómo moverse en La Habana' });
  } else if (ORIENTE.has(provinceValue)) {
    links.unshift({ slug: 'como-pedir-carro-app-oriente-cuba', label: 'cómo pedir un carro por app en oriente' });
  }
  return links;
}

// Every 600 s, for the prices (TG-129), like the service pages. The list of
// published posts keeps its own hourly cache (lib/blog-server.ts).
export const revalidate = 600;
// The list is complete: Next answers any other address with the whole 404 page.
// notFound() alone would send its HTML empty (src/middleware.ts).
export const dynamicParams = false;

export function generateStaticParams() {
  return getAllCityParams();
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ provincia: string; ciudad: string }>;
}): Promise<Metadata> {
  const { provincia, ciudad } = await params;
  const city = getCityBySlug(provincia, ciudad);
  if (!city) return { title: 'Ciudad no encontrada', robots: { index: false } };
  const url = `${SITE}/transporte/${city.provinceSlug}/${city.citySlug}`;
  // No "| TriciGo" here — the root layout's title template appends it.
  // The province goes only when it adds something (not "Pinar del Río, Pinar del
  // Río") and fits: over 32 characters here, the <title> passes 80 (TG-127).
  const withProvince = `${city.cityName}, ${city.provinceName}`;
  const place = city.cityName === city.provinceName || withProvince.length > 32 ? city.cityName : withProvince;
  const title = `Transporte en ${place}: moto, triciclo y auto`;
  return {
    title,
    description: city.content.metaDescription,
    alternates: { canonical: url },
    ...pageShareMetadata({
      title,
      description: city.content.metaDescription,
      url,
    }),
  };
}

export default async function CityPage({
  params,
}: {
  params: Promise<{ provincia: string; ciudad: string }>;
}) {
  const { provincia, ciudad } = await params;
  const city = getCityBySlug(provincia, ciudad);
  if (!city) notFound();

  const url = `${SITE}/transporte/${city.provinceSlug}/${city.citySlug}`;
  const provinceUrl = `${SITE}/transporte/${city.provinceSlug}`;
  // The guides are linked only while they are published (TG-16).
  const [published, fares] = await Promise.all([getPublishedSlugsServer(), getPublicFaresServer()]);
  const blogLinks = blogLinksFor(city.provinceValue).filter((b) => published.includes(b.slug));

  const serviceJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Service',
    serviceType: 'Transporte bajo demanda',
    name: `TriciGo en ${city.cityName}`,
    description: city.content.intro,
    provider: organizationRef,
    areaServed: { '@type': 'City', name: `${city.cityName}, ${city.provinceName}, Cuba` },
    // No availability claim: a price does not mean a driver is nearby (TG-129).
    offers: { '@type': 'Offer', priceCurrency: 'CUP' },
  };

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: SITE },
      { '@type': 'ListItem', position: 2, name: 'Transporte en Cuba', item: `${SITE}/transporte` },
      { '@type': 'ListItem', position: 3, name: city.provinceName, item: provinceUrl },
      { '@type': 'ListItem', position: 4, name: city.cityName, item: url },
    ],
  };

  return (
    <main style={{ maxWidth: 820, margin: '0 auto', padding: '3rem min(5vw, 1.5rem)', overflowWrap: 'anywhere' }}>
      <JsonLd data={serviceJsonLd} />
      <JsonLd data={breadcrumbJsonLd} />

      {/* Breadcrumb */}
      <nav aria-label="Migas" style={{ fontSize: '0.8rem', color: 'var(--text-tertiary)', marginBottom: '1.25rem' }}>
        <Link href="/" style={{ color: 'var(--text-tertiary)', textDecoration: 'none' }}>Inicio</Link>
        <span style={{ margin: '0 0.4rem' }}>/</span>
        <Link href="/transporte" style={{ color: 'var(--text-tertiary)', textDecoration: 'none' }}>Transporte en Cuba</Link>
        <span style={{ margin: '0 0.4rem' }}>/</span>
        <Link href={`/transporte/${city.provinceSlug}`} style={{ color: 'var(--text-tertiary)', textDecoration: 'none' }}>{city.provinceName}</Link>
        <span style={{ margin: '0 0.4rem' }}>/</span>
        <span style={{ color: 'var(--text-secondary)' }}>{city.cityName}</span>
      </nav>

      {/* Hero */}
      <h1 style={{ fontSize: 'clamp(1.5rem, 15vw, 2.25rem)', fontWeight: 800, lineHeight: 1.2, marginBottom: '0.75rem', color: 'var(--text-primary)' }}>
        Transporte en {city.cityName} con TriciGo
      </h1>
      <p style={{ color: 'var(--text-secondary)', fontSize: '1.05rem', lineHeight: 1.6, marginBottom: '1.75rem' }}>
        {city.content.intro}
      </p>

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

      <TransportFares fares={fares} />

      <PlaceServices place={city.cityName} />

      <PlaceSteps />

      {/* FAQ */}
      <h2 style={{ fontSize: '1.35rem', fontWeight: 700, margin: '2.5rem 0 1rem', color: 'var(--text-primary)' }}>
        Preguntas frecuentes sobre {city.cityName}
      </h2>
      {city.content.faqs.map((f, i) => (
        <div key={i} style={{ marginBottom: '1.1rem' }}>
          <h3 style={{ fontSize: '0.98rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.3rem' }}>{f.q}</h3>
          <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.65, fontSize: '0.92rem' }}>{f.a}</p>
        </div>
      ))}

      {/* The province, always; a guides heading only when a guide is published (TG-129). */}
      <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem', lineHeight: 1.7, marginTop: '2rem' }}>
        Mira todo el{' '}
        <Link href={`/transporte/${city.provinceSlug}`} style={{ color: 'var(--primary-text)', fontWeight: 600 }}>
          transporte en {city.provinceName}
        </Link>
        .
      </p>
      {blogLinks.length > 0 && (
        <>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 700, margin: '2.5rem 0 1rem', color: 'var(--text-primary)' }}>
            Guías para moverte
          </h2>
          <ul style={{ paddingLeft: '1.25rem', margin: 0, color: 'var(--text-secondary)', lineHeight: 1.7, fontSize: '0.95rem' }}>
            {blogLinks.map((b) => (
              <li key={b.slug}>
                <Link href={`/blog/${b.slug}`} style={{ color: 'var(--primary-text)', fontWeight: 600 }}>
                  {b.label.charAt(0).toUpperCase() + b.label.slice(1)}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}

      {/* CTA */}
      <div style={{ marginTop: '2.75rem', padding: '2rem min(5vw, 2rem)', background: 'var(--bg-card)', borderRadius: '1rem', border: '1px solid var(--border-light)', textAlign: 'center' }}>
        <h2 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: '0.5rem', color: 'var(--text-primary)' }}>
          Pide tu viaje en {city.cityName}
        </h2>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '1.25rem', fontSize: '0.95rem' }}>
          Descarga TriciGo y solicita tu primer viaje en minutos.
        </p>
        <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
          <a href="https://play.google.com/store/apps/details?id=app.tricigo.client" target="_blank" rel="noopener noreferrer"
            style={{ padding: '0.75rem 1.4rem', background: 'var(--primary)', color: 'var(--on-primary)', borderRadius: '0.75rem', fontSize: '0.9rem', fontWeight: 700, textDecoration: 'none' }}>
            Google Play
          </a>
          <a href="https://apps.apple.com/app/id6785157005" target="_blank" rel="noopener noreferrer"
            style={{ padding: '0.75rem 1.4rem', background: 'transparent', color: 'var(--primary-text)', border: '1px solid var(--primary)', borderRadius: '0.75rem', fontSize: '0.9rem', fontWeight: 700, textDecoration: 'none' }}>
            App Store
          </a>
        </div>
      </div>
    </main>
  );
}

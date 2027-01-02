// ============================================================
// The pages that place TriciGo in Cuba, indexable again (TG-16).
//
// Decided with Eduardo on 2026-11-27, confirmed on 2026-12-05: /transporte
// (hub, provinces, cities, airport routes), the four service landings and
// /uber-cuba leave the region-neutral noindex. Each one has its own canonical,
// says Cuba in its text and its JSON-LD, and links to a blog guide only while
// that guide is published: the region-neutral pass unpublished them, and a
// link to an unpublished post lands on "not found".
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Metadata } from 'next';

const blog = vi.hoisted(() => ({ published: [] as string[] }));
vi.mock('@/lib/blog-server', () => ({ getPublishedSlugsServer: async () => blog.published }));
// The prices (TG-129) come from a fixture: no test contacts a backend.
const fares = vi.hoisted(() => ({ result: null as unknown }));
vi.mock('@/lib/public-fares-server', () => ({ getPublicFaresServer: async () => fares.result }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('next/image', () => ({
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { metadata as hubMetadata } from '../app/transporte/page';
import TransporteHubPage from '../app/transporte/page';
import ProvincePage, { generateMetadata as provinceMetadata } from '../app/transporte/[provincia]/page';
import CityPage, { generateMetadata as cityMetadata } from '../app/transporte/[provincia]/[ciudad]/page';
import AirportHubPage, { metadata as airportHubMetadata } from '../app/transporte/aeropuerto-la-habana/page';
import AirportRoutePage, {
  generateMetadata as airportRouteMetadata,
} from '../app/transporte/aeropuerto-la-habana/[destino]/page';
import UberCubaPage, { metadata as uberMetadata } from '../app/uber-cuba/page';
import { ServiceLanding, buildServiceMetadata } from '../components/ServiceLanding';
import { getAllProvinceSlugs, getProvinceBySlug } from '../lib/coverage';
import { getAllCityParams, getCitiesForProvince } from '../lib/cities';
import { getAllServiceSlugs, getService } from '../lib/services';
import { AIRPORT, AIRPORT_ROUTES, getAllRouteSlugs } from '../lib/airport-routes';
import { ORGANIZATION_ID } from '../lib/siteJsonLd';
import { revalidate as hubRevalidate } from '../app/transporte/page';
import { revalidate as provinceRevalidate } from '../app/transporte/[provincia]/page';
import { revalidate as cityRevalidate } from '../app/transporte/[provincia]/[ciudad]/page';
import { HOME_FAQS } from '../lib/home-faq';
import { siteMetadata as rootMetadata } from '../lib/siteMetadata';
import esWeb from '@tricigo/i18n/locales/es/web.json';
import enWeb from '@tricigo/i18n/locales/en/web.json';
import ptWeb from '@tricigo/i18n/locales/pt/web.json';

const SITE = 'https://tricigo.com';

// jsdom gives import.meta.url a non-file scheme, so resolve from the test's folder.
const APP = [resolve(__dirname, '../app'), resolve(process.cwd(), 'src/app'), resolve(process.cwd(), 'apps/web/src/app')].find((p) =>
  existsSync(join(p, 'transporte/page.tsx')),
)!;

const HABANA_CITY = getAllCityParams().find((c) => c.provincia === 'la-habana')!;

/** [path, metadata] of every Cuba page, the dynamic ones with their real params. */
async function cubaPagesMetadata(): Promise<[string, Metadata][]> {
  const out: [string, Metadata][] = [
    ['/transporte', hubMetadata],
    [AIRPORT.hubPath, airportHubMetadata],
    ['/uber-cuba', uberMetadata],
  ];
  for (const provincia of getAllProvinceSlugs()) {
    out.push([`/transporte/${provincia}`, await provinceMetadata({ params: Promise.resolve({ provincia }) })]);
  }
  for (const p of getAllCityParams()) {
    out.push([`/transporte/${p.provincia}/${p.ciudad}`, await cityMetadata({ params: Promise.resolve(p) })]);
  }
  for (const destino of getAllRouteSlugs()) {
    out.push([`${AIRPORT.hubPath}/${destino}`, await airportRouteMetadata({ params: Promise.resolve({ destino }) })]);
  }
  for (const slug of getAllServiceSlugs()) out.push([`/${slug}`, buildServiceMetadata(slug)]);
  return out;
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/** The JSON-LD blocks of a rendered page. */
function jsonLd(html: string): Record<string, unknown>[] {
  return [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
}

/** Every /blog/<slug> href in a rendered page. */
function blogHrefs(html: string): string[] {
  return [...html.matchAll(/href="(\/blog\/[^"]+)"/g)].map((m) => m[1]);
}

const FARE_MINIMA: Record<string, number[]> = {
  moto_standard: [1663, 580, 580, 1056],
  triciclo_basico: [3591, 1250, 1250, 2336],
  auto_standard: [2818, 1450, 1450, 2277],
  auto_confort: [3390, 1880, 1880, 2640],
};

/** What get_zone_fare_minimums returns once 00725 is applied, for a trip from the airport to the Capitolio. */
const AIRPORT_MINIMUMS = [
  { service_type: 'auto_confort', min_fare_cup: 29400, zone_name: 'Aeropuerto José Martí' },
  { service_type: 'auto_standard', min_fare_cup: 24500, zone_name: 'Aeropuerto José Martí' },
];
const AIRPORT_NOTE = 'Viajes desde o hacia Aeropuerto José Martí: Auto desde 24,500 CUP, Confort desde 29,400 CUP.';

/** `zoneMinimums` defaults to none: the function is not in production yet (00725 pending). */
function fareFixture(
  over: (minimum: number, slug: string, band: number) => number = (m) => m,
  zoneMinimums: unknown[] = [],
) {
  const windows = ['00:00:00', '06:00:00', '12:00:00', '18:00:00'];
  return {
    ok: true,
    data: {
      configs: Object.keys(FARE_MINIMA).map((slug) => ({ slug, min_fare_cup: 100, free_wait_minutes: 5, per_wait_minute_rate_cup: 79 })),
      rules: Object.entries(FARE_MINIMA).flatMap(([slug, mins]) =>
        mins.map((m, i) => ({
          service_type: slug,
          time_window_start: windows[i],
          time_window_end: windows[(i + 1) % 4],
          day_of_week: null,
          base_fare_cup: 100,
          per_km_rate_cup: 200,
          per_minute_rate_cup: 10,
          min_fare_cup: over(m, slug, i),
          per_wait_minute_rate_cup: null,
        })),
      ),
      maxBillableWaitMinutes: 20,
      zoneMinimums,
      tripMinimums: {},
    },
  };
}

beforeEach(() => {
  blog.published = [];
  fares.result = fareFixture();
});

describe('Cuba pages: search index', () => {
  it('none says noindex, and each declares its own URL as canonical and og:url', async () => {
    const pages = await cubaPagesMetadata();
    // 1 hub, 16 provinces, the cities with copy, 1 airport hub and its routes, 4 services, /uber-cuba.
    expect(pages.length).toBeGreaterThanOrEqual(1 + 16 + 1 + 4 + 4 + 1);
    for (const [path, meta] of pages) {
      expect(meta.robots, path).toBeUndefined();
      expect(meta.alternates?.canonical, path).toBe(`${SITE}${path}`);
      expect((meta.openGraph as { url?: string }).url, path).toBe(`${SITE}${path}`);
    }
  });

  it('no layout above them takes the index away', () => {
    const dirs = ['transporte', 'uber-cuba', ...getAllServiceSlugs()].map((d) => join(APP, d));
    const layouts = dirs.flatMap((d) => files(d)).filter((f) => /layout\.tsx?$/.test(f));
    for (const layout of layouts) expect(readFileSync(layout, 'utf8'), layout).not.toMatch(/robots|noindex/);
  });
});

describe('Cuba pages: text and JSON-LD say the same', () => {
  it('the hub says Cuba in its title, description, share card, heading and breadcrumb', async () => {
    const html = renderToString(await TransporteHubPage());
    expect(JSON.stringify(hubMetadata.title)).toContain('Cuba');
    expect(hubMetadata.description).toContain('Hoy funcionamos sobre todo en La Habana.');
    expect(hubMetadata.openGraph?.title).toContain('Cuba');
    expect(html).toContain('Transporte en Cuba con TriciGo');
    const crumbs = jsonLd(html).find((b) => b['@type'] === 'BreadcrumbList') as { itemListElement: { name: string }[] };
    expect(crumbs.itemListElement[1].name).toBe('Transporte en Cuba');
    // The airport routes are linked from somewhere public again.
    expect(html).toContain(`href="${AIRPORT.hubPath}"`);
  });

  it.each(getAllServiceSlugs())('/%s: its Service runs in Cuba, in CUP, for the site Organization', async (slug) => {
    const html = renderToString(await ServiceLanding({ slug }));
    const service = jsonLd(html).find((b) => b['@type'] === 'Service')!;
    expect(service.areaServed).toEqual({ '@type': 'Country', name: 'Cuba' });
    expect(service.offers).toMatchObject({ priceCurrency: 'CUP' });
    expect(service.provider).toEqual({ '@id': ORGANIZATION_ID });
    expect(getService(slug)!.content.metaDescription).toContain('Cuba');
    expect(html).toContain('precio estimado en CUP');
  });

  it('provinces, cities and airport routes name the site Organization as provider', async () => {
    const pages = [
      await ProvincePage({ params: Promise.resolve({ provincia: 'la-habana' }) }),
      await CityPage({ params: Promise.resolve(HABANA_CITY) }),
      await AirportRoutePage({ params: Promise.resolve({ destino: getAllRouteSlugs()[0] }) }),
    ];
    for (const page of pages) {
      const service = jsonLd(renderToString(page)).find((b) => b['@type'] === 'Service')!;
      expect(service.provider).toEqual({ '@id': ORGANIZATION_ID });
      expect(JSON.stringify(service.areaServed)).toContain('Cuba');
    }
  });
});

describe('Cuba pages: blog guides only while published', () => {
  async function renderAll(): Promise<Record<string, string>> {
    const out: Record<string, string> = {
      '/uber-cuba': renderToString(await UberCubaPage()),
      [AIRPORT.hubPath]: renderToString(await AirportHubPage()),
      city: renderToString(await CityPage({ params: Promise.resolve(HABANA_CITY) })),
      route: renderToString(await AirportRoutePage({ params: Promise.resolve({ destino: getAllRouteSlugs()[0] }) })),
    };
    for (const slug of getAllServiceSlugs()) out[`/${slug}`] = renderToString(await ServiceLanding({ slug }));
    return out;
  }

  it('with no guide published, no page links to the blog or invites to read one', async () => {
    for (const [page, html] of Object.entries(await renderAll())) {
      expect(blogHrefs(html), page).toEqual([]);
      expect(html, page).not.toMatch(/lee sobre|la guía de|Lee <|Más contexto/i);
    }
  });

  it('with the guides published, each page links to its own', async () => {
    blog.published = [
      'transporte-cuba-turistas',
      'tarifas-transporte-cuba-2026',
      'no-te-estafen-precio-taxi-cuba',
      'glosario-transporte-cubano',
      'como-moverse-en-la-habana',
      ...getAllServiceSlugs().map((s) => getService(s)!.def.blogSlug),
    ];
    const html = await renderAll();
    expect(blogHrefs(html['/uber-cuba'])).toEqual(['/blog/transporte-cuba-turistas']);
    expect(blogHrefs(html[AIRPORT.hubPath])).toEqual([
      '/blog/transporte-cuba-turistas',
      '/blog/tarifas-transporte-cuba-2026',
      '/blog/no-te-estafen-precio-taxi-cuba',
    ]);
    expect(blogHrefs(html.city)).toEqual([
      '/blog/como-moverse-en-la-habana',
      '/blog/tarifas-transporte-cuba-2026',
      '/blog/glosario-transporte-cubano',
    ]);
    expect(blogHrefs(html.route)).toEqual(['/blog/transporte-cuba-turistas']);
    for (const slug of getAllServiceSlugs()) {
      expect(blogHrefs(html[`/${slug}`])).toEqual([`/blog/${getService(slug)!.def.blogSlug}`]);
    }
  });

  it('links only the published ones when some are', async () => {
    blog.published = ['tarifas-transporte-cuba-2026'];
    const html = await renderAll();
    expect(blogHrefs(html[AIRPORT.hubPath])).toEqual(['/blog/tarifas-transporte-cuba-2026']);
    expect(blogHrefs(html.city)).toEqual(['/blog/tarifas-transporte-cuba-2026']);
    expect(blogHrefs(html['/uber-cuba'])).toEqual([]);
  });
});

describe('lib/blog-server: getPublishedSlugsServer', () => {
  it('reads the published slugs, and gives none on an error or a missing env', async () => {
    vi.resetModules();
    vi.doUnmock('@/lib/blog-server');
    vi.doMock('server-only', () => ({}));
    vi.doMock('next/cache', () => ({ unstable_cache: (fn: () => unknown) => fn }));
    const result = { data: [{ slug: 'a' }, { slug: 'b' }] as unknown, error: null as unknown };
    const calls: string[] = [];
    vi.doMock('@supabase/supabase-js', () => ({
      createClient: () => ({
        from: (table: string) => {
          const q = {
            select: (cols: string) => {
              calls.push(`${table}:${cols}`);
              return q;
            },
            eq: (col: string, value: unknown) => {
              calls.push(`${col}=${value}`);
              return q;
            },
            limit: async () => result,
          };
          return q;
        },
      }),
    }));
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_test');
    try {
      const { getPublishedSlugsServer } = await import('../lib/blog-server');
      expect(await getPublishedSlugsServer()).toEqual(['a', 'b']);
      expect(calls).toEqual(['blog_posts:slug', 'is_published=true']);

      result.data = null;
      result.error = { message: 'boom' };
      expect(await getPublishedSlugsServer()).toEqual([]);

      vi.resetModules();
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
      const fresh = await import('../lib/blog-server');
      expect(await fresh.getPublishedSlugsServer()).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
      vi.doUnmock('server-only');
      vi.doUnmock('next/cache');
      vi.doUnmock('@supabase/supabase-js');
    }
  });
});

describe('service pages: prices and copy (TG-129 part 1)', () => {
  const render = async (slug: string) => renderToString(await ServiceLanding({ slug }));
  const cells = (html: string) => [...html.matchAll(/<td data-fare="[^"]*"[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
  const text = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  it.each([
    ['moto', 4],
    ['triciclo', 4],
    ['auto', 8],
    ['mensajeria', 16],
  ])('/%s shows %i "desde" amounts in CUP', async (slug, count) => {
    const found = cells(await render(slug));
    expect(found).toHaveLength(count);
    for (const cell of found) expect(cell).toMatch(/^Desde [\d,.]+ CUP$/);
  });

  it('a changed minimum shows on Moto and delivery, the other bands unchanged', async () => {
    fares.result = fareFixture((m, slug, band) => (slug === 'moto_standard' && band === 1 ? 625 : m));
    expect(cells(await render('moto'))).toEqual(['Desde 1,663 CUP', 'Desde 625 CUP', 'Desde 580 CUP', 'Desde 1,056 CUP']);
    const delivery = await render('mensajeria');
    expect(delivery).toContain('Desde 625 CUP');
  });

  it('explains waiting with the free minutes and the cap, and weather', async () => {
    const auto = text(await render('auto'));
    expect(auto).toContain('Si tu conductor te espera más de 5 minutos, se cobra cada minuto completo adicional, hasta un máximo de 20 minutos.');
    expect(auto).toContain('Con mal tiempo el precio puede subir.');
    expect(auto).toContain('Consulta si hay conductores disponibles antes de salir.');
    expect(auto).toMatch(/aproximados/);
  });

  // The airport minimum (00725) is not in production: the page states it only
  // when get_zone_fare_minimums returns it, with the real amounts.
  it.each(getAllServiceSlugs())('/%s: (a) with no zone minimum read, no airport note and the prices render', async (slug) => {
    const html = await render(slug);
    expect(cells(html).length).toBeGreaterThan(0);
    expect(text(html)).not.toMatch(/aeropuerto|José Martí|precio mínimo propio/i);
  });

  it('(b) with the airport rows, /auto names each car minimum, and Moto, Triciclo and delivery say nothing', async () => {
    fares.result = fareFixture(undefined, AIRPORT_MINIMUMS);
    const auto = await render('auto');
    expect(text(auto)).toContain(AIRPORT_NOTE);
    expect(cells(auto)).toHaveLength(8);
    for (const slug of ['moto', 'triciclo', 'mensajeria']) {
      expect(text(await render(slug)), slug).not.toMatch(/aeropuerto|José Martí/i);
    }
  });

  it('a zone minimum shows only for the vehicles of the block', async () => {
    fares.result = fareFixture(undefined, [AIRPORT_MINIMUMS[1]]);
    expect(text(await render('auto'))).toContain('Viajes desde o hacia Aeropuerto José Martí: Auto desde 24,500 CUP.');
    fares.result = fareFixture((m, slug) => (slug === 'auto_standard' ? -1 : m), AIRPORT_MINIMUMS);
    const auto = text(await render('auto'));
    expect(auto).toContain('Viajes desde o hacia Aeropuerto José Martí: Confort desde 29,400 CUP.');
    expect(auto).not.toContain('Auto desde 24,500');
  });

  it('(c) a failed price read shows no airport note either', async () => {
    fares.result = { ok: false, reason: 'error' };
    expect(text(await render('auto'))).not.toMatch(/aeropuerto|José Martí/i);
  });

  it.each(getAllServiceSlugs())('/%s: a failed read shows a notice and no number, and the page still renders', async (slug) => {
    fares.result = { ok: false, reason: 'timeout' };
    const html = await render(slug);
    expect(cells(html)).toEqual([]);
    expect(html).toContain('Ahora no podemos mostrarte los precios. Consulta el estimado en la app.');
    expect(text(html)).not.toMatch(/\d[\d,.]* CUP/);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const question = [...doc.querySelectorAll('h3')].find((h) => h.textContent?.startsWith('¿De qué depende el precio'));
    const answer = question?.nextElementSibling?.textContent ?? '';
    expect.soft(answer).not.toMatch(/en esta página ves|aquí ves/i);
    expect.soft(answer).toMatch(/estimado.*antes de confirmar/i);
    expect.soft(answer).toMatch(/espera/i);
    expect.soft(answer).toMatch(/mal tiempo/i);
    const meta = buildServiceMetadata(slug);
    expect(`${String(meta.title)} ${meta.description}`).not.toMatch(/\d[\d,.]* CUP|InStock|disponible/i);
  });

  it('hides only the vehicle with bad rows', async () => {
    fares.result = fareFixture((m, slug, band) => (slug === 'auto_confort' && band === 2 ? -1 : m));
    const html = await render('auto');
    expect(cells(html)).toHaveLength(4);
    expect(html).toContain('data-vehicle="auto_standard"');
    expect(html).not.toContain('data-vehicle="auto_confort"');
  });

  it.each(getAllServiceSlugs())('/%s: one short H1, no filler paragraphs, no electric or availability claim', async (slug) => {
    blog.published = getAllServiceSlugs().map((s) => getService(s)!.def.blogSlug);
    const html = await render(slug);
    const h1s = [...html.matchAll(/<h1[^>]*>([^<]*)<\/h1>/g)].map((m) => m[1]);
    expect(h1s).toHaveLength(1);
    expect(h1s[0].length).toBeLessThanOrEqual(32);
    expect(text(html)).not.toMatch(/el[ée]ctric|ecol[óo]gic|en grupo|—/i);
    expect(html).not.toContain('InStock');
    expect(Object.keys(getService(slug)!.content)).not.toContain('bodyParagraphs');
  });

  it('the delivery FAQ distinguishes required recipient details from optional measurements', async () => {
    const doc = new DOMParser().parseFromString(await render('mensajeria'), 'text/html');
    const question = [...doc.querySelectorAll('h3')].find((h) => h.textContent === '¿Qué puedo enviar?');
    const answer = question?.nextElementSibling?.textContent;
    expect(answer).toContain('qué mandas');
    expect.soft(answer).toContain('indica el nombre y el teléfono del destinatario');
    expect(answer).toContain('El peso y las medidas son opcionales');
  });

  it('the delivery page talks about a package, never a passenger ride', async () => {
    const delivery = text(await render('mensajeria'));
    expect(delivery).toContain('Envía un paquete');
    expect(delivery).toContain('Confirma tu envío');
    expect(delivery).toContain('Enviar un paquete');
    expect(delivery).not.toMatch(/Pedir un viaje|Confirma tu viaje|Viaja seguro|Confirma el mensajer/);
    const moto = text(await render('moto'));
    expect(moto).toContain('Pedir un viaje');
    expect(moto).not.toContain('Enviar un paquete');
  });

  it('with no guides published, links coverage inline and invites to read nothing', async () => {
    for (const slug of getAllServiceSlugs()) {
      const html = await render(slug);
      expect(html).toContain('href="/transporte"');
      expect(text(html)).not.toMatch(/lee sobre/i);
    }
  });

  it('links the three other services, each with the same icon box', async () => {
    const html = await render('moto');
    const others = [...html.matchAll(/<a href="\/(triciclo|auto|mensajeria)"[^>]*>\s*<img[^>]*>/g)];
    expect(others.map((m) => m[1])).toEqual(['triciclo', 'auto', 'mensajeria']);
  });
});

describe('transport pages: prices and copy (TG-129 part 2)', () => {
  const cells = (html: string) => [...html.matchAll(/<td data-fare="[^"]*"[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
  const text = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');
  const h1s = (html: string) => [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1].replace(/<!--[^>]*-->/g, '').replace(/<[^>]+>/g, '').trim());

  /** [path, html] of the 43 general transport pages: hub, 16 provinces, 26 cities. */
  async function renderPlaces(): Promise<[string, string][]> {
    const out: [string, string][] = [['/transporte', renderToString(await TransporteHubPage())]];
    for (const provincia of getAllProvinceSlugs()) {
      out.push([`/transporte/${provincia}`, renderToString(await ProvincePage({ params: Promise.resolve({ provincia }) }))]);
    }
    for (const p of getAllCityParams()) {
      out.push([`/transporte/${p.provincia}/${p.ciudad}`, renderToString(await CityPage({ params: Promise.resolve(p) }))]);
    }
    return out;
  }

  it('renders the 43 pages, each with the 16 "desde" amounts of the four vehicles', async () => {
    const pages = await renderPlaces();
    expect(pages).toHaveLength(43);
    for (const [path, html] of pages) {
      const found = cells(html);
      expect(found, path).toHaveLength(16);
      for (const cell of found) expect(cell, path).toMatch(/^Desde [\d,.]+ CUP$/);
      expect(text(html), path).toContain('Consulta si hay conductores disponibles antes de salir.');
    }
  });

  it('(a) with no zone minimum read, no airport note on the 43 pages, prices render', async () => {
    for (const [path, html] of await renderPlaces()) {
      expect(cells(html), path).toHaveLength(16);
      expect(text(html), path).not.toMatch(/precio mínimo propio|Viajes desde o hacia/);
    }
  });

  it('(b) with the airport rows, the 43 pages name the car minimums', async () => {
    fares.result = fareFixture(undefined, AIRPORT_MINIMUMS);
    for (const [path, html] of await renderPlaces()) {
      expect(cells(html), path).toHaveLength(16);
      expect(text(html), path).toContain(AIRPORT_NOTE);
    }
  });

  it('a changed minimum shows on every place page', async () => {
    fares.result = fareFixture((m, slug, band) => (slug === 'moto_standard' && band === 1 ? 625 : m));
    for (const [path, html] of await renderPlaces()) expect(html, path).toContain('Desde 625 CUP');
  });

  it('a failed read shows the notice, no amount, and the 43 pages still render', async () => {
    fares.result = { ok: false, reason: 'timeout' };
    for (const [path, html] of await renderPlaces()) {
      expect(cells(html), path).toEqual([]);
      expect(html, path).toContain('Ahora no podemos mostrarte los precios. Consulta el estimado en la app.');
      expect(text(html), path).not.toMatch(/\d[\d,.]* CUP/);
    }
  });

  it('read prices every 600 s, like the service pages', () => {
    expect([hubRevalidate, provinceRevalidate, cityRevalidate]).toEqual([600, 600, 600]);
  });

  it('one H1 per page and no two pages share one, Las Tunas included', async () => {
    const pages = await renderPlaces();
    const headings = pages.map(([path, html]) => {
      expect(h1s(html), path).toHaveLength(1);
      return h1s(html)[0];
    });
    expect(new Set(headings).size).toBe(43);
    const tunas = pages.filter(([path]) => path.includes('las-tunas')).map(([, html]) => h1s(html)[0]);
    expect(tunas).toHaveLength(2);
    expect(tunas[0]).not.toBe(tunas[1]);
  });

  it('one paragraph of place copy: the intro, and no filler paragraphs', async () => {
    const habana = getProvinceBySlug('la-habana')!;
    expect(Object.keys(habana.content)).not.toContain('bodyParagraphs');
    const city = getAllCityParams().map((c) => c.ciudad);
    expect(city.length).toBe(26);
    for (const [path, page] of await renderPlaces()) {
      expect(text(page), path).not.toMatch(/el[ée]ctric|ecol[óo]gic|econ[óo]mic|en grupo|—/i);
      expect(page, path).not.toContain('InStock');
    }
  });

  it('the hub links each of the four airport routes directly', async () => {
    const html = renderToString(await TransporteHubPage());
    for (const r of AIRPORT_ROUTES) {
      expect(html, r.slug).toContain(`href="${AIRPORT.hubPath}/${r.slug}"`);
    }
    expect(html).toContain(`href="${AIRPORT.hubPath}"`);
  });

  it('puts the nine distinct local guides before the fare schedule, even when prices fail', async () => {
    const guides = new Map([
      ['/transporte/la-habana', 'Centro Habana'],
      ['/transporte/la-habana/plaza-de-la-revolucion', 'La Rampa'],
      ['/transporte/isla-de-la-juventud', 'Nueva Gerona'],
      ['/transporte/mayabeque/san-jose-de-las-lajas', 'Universidad Agraria'],
      ['/transporte/villa-clara/santa-clara', 'Parque Vidal'],
      ['/transporte/sancti-spiritus/sancti-spiritus', 'Yayabo'],
      ['/transporte/granma/manzanillo', 'Glorieta'],
      ['/transporte/las-tunas', 'Jobabo'],
      ['/transporte/las-tunas/las-tunas', 'terminal'],
    ]);
    const titles = new Set<string>();
    const questions = new Set<string>();
    for (const [path, meta] of await cubaPagesMetadata()) {
      if (!guides.has(path)) continue;
      titles.add(String(meta.title));
      expect(String(meta.description).length, path).toBeGreaterThanOrEqual(120);
      expect(String(meta.description).length, path).toBeLessThanOrEqual(160);
    }
    expect(titles.size).toBe(guides.size);
    for (const result of [fareFixture(), { ok: false, reason: 'timeout' }]) {
      fares.result = result;
      questions.clear();
      for (const [path, html] of await renderPlaces()) {
        const marker = guides.get(path);
        if (!marker) {
          expect(html, path).not.toContain('data-local-guide');
          continue;
        }
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const guide = doc.querySelector('[data-local-guide]')!;
        expect(guide?.textContent, path).toContain(marker);
        expect(guide.querySelectorAll('h3'), path).toHaveLength(3);
        expect(guide.nextElementSibling?.querySelector('#public-fares-title'), path).not.toBeNull();
        for (const q of guide.querySelectorAll('h3')) {
          expect(doc.body.textContent!.split(q.textContent!), path).toHaveLength(2);
          questions.add(q.textContent!);
        }
      }
      expect(questions.size).toBe(guides.size * 3);
    }
  });

  it('only a municipality with its own page looks clickable', async () => {
    for (const provincia of getAllProvinceSlugs()) {
      const p = getProvinceBySlug(provincia)!;
      const html = renderToString(await ProvincePage({ params: Promise.resolve({ provincia }) }));
      if (provincia === 'isla-de-la-juventud') {
        expect(html).not.toContain('data-municipios');
        expect(text(html)).not.toContain('Municipios de la provincia');
        expect(text(html)).toContain('Zonas de la Isla');
        expect(text(html)).toContain('Santa Fe');
        expect(getCitiesForProvince(p.value)).toHaveLength(0);
        continue;
      }
      const list = html.match(/<ul data-municipios[^>]*>([\s\S]*?)<\/ul>/)?.[1] ?? '';
      const links = [...list.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
      const cityHrefs = getCitiesForProvince(p.value).map((c) => `/transporte/${c.provinceSlug}/${c.citySlug}`);
      expect(links.sort(), provincia).toEqual([...cityHrefs].sort());
      expect([...list.matchAll(/<li/g)], provincia).toHaveLength(p.municipios.length);
      // No municipality is a styled pill: the non-links are plain text.
      expect(list, provincia).not.toMatch(/<span[^>]*border/);
    }
  });

  it('links other published municipalities in the same province, never itself', async () => {
    for (const params of getAllCityParams()) {
      const page = document.createElement('div');
      page.innerHTML = renderToString(await CityPage({ params: Promise.resolve(params) }));
      const siblings = getAllCityParams().filter(
        (p) => p.provincia === params.provincia && p.ciudad !== params.ciudad,
      );
      const links = Array.from(page.querySelectorAll('[data-other-cities] a'));
      expect(links.map((link) => link.getAttribute('href'))).toEqual(
        siblings.map((p) => `/transporte/${p.provincia}/${p.ciudad}`),
      );
      expect(page.querySelectorAll('[data-other-cities]')).toHaveLength(siblings.length ? 1 : 0);
    }
  });

  it('shows a guides heading only with published guides', async () => {
    const render = async () => renderToString(await CityPage({ params: Promise.resolve(HABANA_CITY) }));
    blog.published = [];
    const none = await render();
    expect(none).not.toContain('Guías para moverte');
    expect(none).not.toContain('Sigue leyendo');
    expect(none).toContain(`href="/transporte/${HABANA_CITY.provincia}"`);
    blog.published = ['como-moverse-en-la-habana'];
    const one = await render();
    expect(one).toContain('Guías para moverte');
    expect(blogHrefs(one)).toEqual(['/blog/como-moverse-en-la-habana']);
  });

  it('home, booking and the share card rank no vehicle as the cheap one', () => {
    const RANKING = /econ[óoô]mic|affordable|cheap|barat|mejor precio|melhor preço|best price/i;
    for (const [lang, web] of [['es', esWeb], ['en', enWeb], ['pt', ptWeb]] as const) {
      const w = web as { home: Record<string, string>; book: Record<string, string> };
      expect(w.home.service_triciclo_desc, lang).not.toMatch(RANKING);
      expect(w.book.service_triciclo_desc, lang).not.toMatch(RANKING);
    }
    const og = `${rootMetadata.openGraph?.description} ${rootMetadata.twitter?.description}`;
    expect(og).not.toMatch(RANKING);
    // The price depends on the hour, the distance and the vehicle, not on demand or the place.
    const homePrice = HOME_FAQS.find((f) => /cuánto cuesta/i.test(f.q))!.a;
    expect(homePrice).not.toMatch(/demanda/);
    expect(homePrice).toMatch(/hora/);
  });
});

describe('passenger downloads on public pages (TG-17)', () => {
  it('names the app and takes each visitor directly to the right listing without JavaScript', async () => {
    const pages = [
      await UberCubaPage(),
      await TransporteHubPage(),
      await ProvincePage({ params: Promise.resolve({ provincia: 'la-habana' }) }),
      await CityPage({ params: Promise.resolve(HABANA_CITY) }),
      ...await Promise.all(getAllServiceSlugs().map((slug) => ServiceLanding({ slug }))),
    ];
    for (const page of pages) {
      const doc = new DOMParser().parseFromString(renderToString(page), 'text/html');
      const stores = [...doc.querySelectorAll<HTMLAnchorElement>('main a[href*="play.google.com"], main a[href*="apps.apple.com"]')];
      expect(stores.map((link) => link.href)).toEqual([
        'https://play.google.com/store/apps/details?id=app.tricigo.client',
        'https://apps.apple.com/app/id6785157005',
      ]);
      for (const link of stores) {
        expect(link.getAttribute('aria-label')).toBe(`TriciGo · ${link.textContent?.trim()}`);
        expect(link.target).toBe('_blank');
        expect(link.relList.contains('noopener')).toBe(true);
        expect(link.relList.contains('noreferrer')).toBe(true);
      }
    }
  });

  it('keeps store IDs out of page templates, the footer and structured data', () => {
    const surfaces = [
      'HomeClient.tsx', 'web-footer.tsx', 'app/driver/profile/documents/DriverDocumentsContent.tsx',
      'conductores/page.tsx', 'uber-cuba/page.tsx', 'transporte/[provincia]/page.tsx',
      'transporte/[provincia]/[ciudad]/page.tsx', '../components/ServiceLanding.tsx', '../lib/siteJsonLd.ts',
    ];
    for (const path of surfaces) {
      expect(readFileSync(join(APP, path), 'utf8'), path).not.toMatch(/https:\/\/(play\.google|apps\.apple)\.com\//);
    }
  });
});

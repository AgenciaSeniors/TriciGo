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
import { getAllProvinceSlugs } from '../lib/coverage';
import { getAllCityParams } from '../lib/cities';
import { getAllServiceSlugs, getService } from '../lib/services';
import { AIRPORT, getAllRouteSlugs } from '../lib/airport-routes';
import { ORGANIZATION_ID } from '../lib/siteJsonLd';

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

beforeEach(() => {
  blog.published = [];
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
  it('the hub says Cuba in its title, description, share card, heading and breadcrumb', () => {
    const html = renderToString(<TransporteHubPage />);
    expect(JSON.stringify(hubMetadata.title)).toContain('Cuba');
    expect(hubMetadata.description).toContain('16 provincias de Cuba');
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

describe('passenger downloads on public pages (TG-17)', () => {
  it('names the app and takes each visitor directly to the right listing without JavaScript', async () => {
    const pages = [
      await UberCubaPage(),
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

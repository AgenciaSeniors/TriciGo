// ============================================================
// Title and search index of every page, TG-127. The h1 of each changed page is
// in src/screens/__tests__/pageHeading.screen.test.tsx.
//
// Most pages of the web are client components, which cannot export metadata:
// without a layout.tsx of their own they showed the home page's title in the
// tab and said nothing to search engines. This resolves the metadata the way
// Next does (root layout, then each layout and the page on the way down) for
// every page.tsx, so a new page without a title fails here.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { Metadata } from 'next';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: (fn: () => unknown) => fn }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
// Its client code (the Supabase client) has no metadata.
vi.mock('../app/profile/ProfileGuard', () => ({ default: () => null }));

import { siteMetadata } from '../lib/siteMetadata';
import { getAllCityParams } from '../lib/cities';
import { getAllProvinceSlugs, getProvinceBySlug, provinceHeading } from '../lib/coverage';
import { getAllRouteSlugs } from '../lib/airport-routes';
import robots from '../app/robots';

const APP = [resolve(__dirname, '../app'), resolve(process.cwd(), 'src/app')].find((p) => existsSync(join(p, 'terms/layout.tsx')))!;

interface MetadataModule {
  metadata?: Metadata;
  generateMetadata?: (props: unknown) => Promise<Metadata>;
}
// Vite resolves the glob; by path, because a folder such as [code] is a pattern for import().
const MODULES = (import.meta as unknown as { glob: (p: string) => Record<string, () => Promise<MetadataModule>> }).glob(
  '../app/**/{page,layout}.tsx',
);

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pages(path);
    return name === 'page.tsx' ? ['/' + relative(APP, dirname(path)).split(sep).join('/')] : [];
  });
}
const ROUTES = pages(APP).sort();

type Params = Record<string, string>;

/** One set of real params for each dynamic route that reads them for its metadata. */
const PARAMS: Record<string, Params[]> = {
  '/transporte/[provincia]': getAllProvinceSlugs().map((provincia) => ({ provincia })),
  '/transporte/[provincia]/[ciudad]': getAllCityParams(),
  '/transporte/aeropuerto-la-habana/[destino]': getAllRouteSlugs().map((destino) => ({ destino })),
  '/promo/[code]': [{ code: 'ABC123' }],
  '/refer/[code]': [{ code: 'ABC123' }],
  '/gift/[code]': [{ code: 'ABC123' }],
};
// Its title is the post's (blogPostTitle.test.ts).
const BY_POST = '/blog/[slug]';

/** The <title> and robots Next resolves for a route. */
async function resolved(route: string, params: Params = {}): Promise<{ title: string; own: boolean; robots: Metadata['robots'] }> {
  let template = '%s';
  let title = '';
  let own = false;
  let index: Metadata['robots'];
  /** True when the metadata sets a title. */
  const apply = (meta: Metadata | undefined): boolean => {
    if (meta?.robots !== undefined) index = meta!.robots;
    const t = meta?.title as string | { default?: string; template?: string; absolute?: string } | undefined;
    if (t === undefined) return false;
    if (typeof t === 'string') {
      title = template.replace('%s', t);
      template = '%s';
    } else {
      title = t.absolute ?? template.replace('%s', t.default ?? '');
      template = t.template ?? '%s';
    }
    return true;
  };
  apply(siteMetadata);
  const parts = route.split('/').filter(Boolean);
  const files = [...parts.map((_, i) => [...parts.slice(0, i + 1), 'layout.tsx']), [...parts, 'page.tsx']];
  for (const file of files) {
    if (!existsSync(join(APP, ...file))) continue;
    // A client page cannot export metadata, and some pull in the map.
    const src = readFileSync(join(APP, ...file), 'utf8');
    if (/^'use client';/m.test(src)) continue;
    const mod = await MODULES[`../app/${file.join('/')}`]!();
    const set = apply(
      mod.generateMetadata
        ? await mod.generateMetadata({ params: Promise.resolve(params), searchParams: Promise.resolve({}) })
        : mod.metadata,
    );
    // The title of the page's own folder, not one it gets from a section above.
    if (set && file.length === parts.length + 1) own = true;
  }
  return { title, own, robots: index };
}

const CASES = ROUTES.filter((r) => r !== BY_POST).flatMap((route) =>
  (PARAMS[route] ?? [{}]).map((params) => ({
    route,
    params,
    path: route.replace(/\[(\w+)\]/g, (whole, key: string) => (params as Params)[key] ?? whole),
  })),
);

describe('page titles', () => {
  it('finds the pages', () => {
    expect(ROUTES.length).toBeGreaterThan(50);
    expect(CASES.length).toBeGreaterThan(90);
  });

  it('every page has its own title: the brand once, no dash, under 80 characters, no repeats', async () => {
    const problems: string[] = [];
    const seen = new Map<string, string>();
    for (const { route, params, path } of CASES) {
      const { title, own } = await resolved(route, params);
      if (!own) problems.push(`${path}: no title of its own (${title})`);
      if (title.match(/TriciGo/g)?.length !== 1) problems.push(`${path}: brand not once (${title})`);
      if (/[—–]/.test(title)) problems.push(`${path}: dash (${title})`);
      if (title.length >= 80) problems.push(`${path}: ${title.length} characters (${title})`);
      if (seen.has(title)) problems.push(`${path}: same title as ${seen.get(title)} (${title})`);
      seen.set(title, path);
    }
    expect(problems).toEqual([]);
  }, 180_000);

  it('the pages under a titled section keep the brand', async () => {
    expect((await resolved('/wallet/receipts')).title).toBe('Comprobantes de recarga | TriciGo');
    expect((await resolved('/rides/[id]/dispute')).title).toBe('Disputa de viaje | TriciGo');
    expect((await resolved('/support/[ticketId]')).title).toBe('Ticket de soporte | TriciGo');
  });

  it('a capital with the name of its province says it once', async () => {
    const { title } = await resolved('/transporte/[provincia]/[ciudad]', { provincia: 'pinar-del-rio', ciudad: 'pinar-del-rio' });
    expect(title).toBe('Transporte en Pinar del Río: moto, triciclo y auto | TriciGo');
  });
});

describe('search index', () => {
  const PRIVATE =
    /^\/(account|app|auth|book|chat|complete-profile|correos|driver-profile|gift|login|negocios|notifications|profile|promo|refer|resumen-diario|ride|rides|support\/\[|track|verify-phone|wallet)/;

  it('session, code and tracking pages say noindex; the others do not', async () => {
    const wrong: string[] = [];
    for (const { route, params, path } of CASES) {
      const { robots: value } = await resolved(route, params);
      const noindex = (value as { index?: boolean } | undefined)?.index === false;
      if (noindex !== PRIVATE.test(route)) wrong.push(`${path}: noindex=${noindex}`);
    }
    expect(wrong).toEqual([]);
  }, 180_000);

  it('robots.txt lets a crawler read the noindex of /login', () => {
    expect(JSON.stringify(robots().rules)).not.toContain('/login');
  });
});

describe('no promise of a driver at any hour', () => {
  it('the default description and the JSON-LD do not say 24/7', async () => {
    expect(siteMetadata.description).not.toMatch(/24\s*\/\s*7|24 horas/);
    for (const file of ['page.tsx', 'layout.tsx']) expect(readFileSync(join(APP, file), 'utf8')).not.toMatch(/24\s*\/\s*7/);
  });
});

describe('headings', () => {
  it('no province shares its heading with a city', () => {
    const provinces = getAllProvinceSlugs().map((slug) => provinceHeading(getProvinceBySlug(slug)!));
    expect(provinces).toContain('Transporte en la provincia de Cienfuegos');
    expect(provinces).toContain('Transporte en Isla de la Juventud');
    const cityPage = readFileSync(join(APP, 'transporte/[provincia]/[ciudad]/page.tsx'), 'utf8');
    expect(cityPage).toContain('Transporte en {city.cityName} con TriciGo');
    expect(new Set(provinces).size).toBe(16);
  });
});

describe('an address that cannot be a driver', () => {
  it('answers 404, and a uuid does not', async () => {
    const { default: Layout } = await import('../app/driver-profile/[userId]/layout');
    const open = (userId: string) => Layout({ children: 'ok', params: Promise.resolve({ userId }) });
    await expect(open('no-existe')).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(open('3b0c8f1e-0000-4000-8000-00000000000')).rejects.toThrow('NEXT_NOT_FOUND');
    expect(await open('3B0C8F1E-0000-4000-8000-000000000000')).toBe('ok');
  });
});

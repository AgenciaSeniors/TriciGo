// ============================================================
// A page that calls notFound() answers 404, TG-16.
//
// Next sends the status with the first byte of the response. Inside a
// <Suspense> boundary a page streams: the 200 has already gone out when it
// calls notFound(), and Google gets a "soft 404". The root layout wrapped
// every page in one, so https://tricigo.com/blog/no-existe answered 200.
//
// The boundary now sits only around what reads useSearchParams(), and
// `next build` fails when one of those is left without it. This guards the
// other direction: nothing may put a boundary back above every page. A
// loading.tsx is one too: Next wraps its segment's pages in <Suspense>.
//
// Without the boundary the status is right but the HTML of a notFound() has an
// empty <body>: Next 15 only puts the message in it once JavaScript runs. A
// path with no route gets the complete page, so a missing address must never
// reach the page that would show it: the router rejects it (dynamicParams =
// false), or src/middleware.ts does, for the blog (blogRequest.test.tsx).
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
// The transport pages read the published posts on the server (lib/blog-server.ts).
vi.mock('server-only', () => ({}));
import * as airportRoutePage from '../app/transporte/aeropuerto-la-habana/[destino]/page';
import * as cityPage from '../app/transporte/[provincia]/[ciudad]/page';
import * as provincePage from '../app/transporte/[provincia]/page';

// jsdom gives import.meta.url a non-file scheme, so resolve from the test's folder.
const APP = [resolve(__dirname, '../app'), resolve(process.cwd(), 'src/app'), resolve(process.cwd(), 'apps/web/src/app')].find((p) =>
  existsSync(join(p, 'layout.tsx')),
)!;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

describe('not-found pages answer 404', () => {
  it('the root layout does not wrap the pages in <Suspense>', () => {
    const layout = readFileSync(join(APP, 'layout.tsx'), 'utf8');
    expect(layout).toContain('{children}');
    expect(layout).not.toMatch(/<Suspense\b/);
  });

  it('no loading.tsx wraps the pages of a segment in <Suspense>', () => {
    const loading = files(APP).filter((f) => /[/\\]loading\.tsx?$/.test(f)).map((f) => relative(APP, f));
    expect(loading).toEqual([]);
  });

  it('a page that calls notFound() has a fixed list of addresses, and Next rejects the rest', () => {
    const pages = files(APP)
      .filter((f) => /[/\\]page\.tsx$/.test(f))
      .map((f) => ({ route: `/${relative(APP, dirname(f)).replace(/\\/g, '/')}`, source: readFileSync(f, 'utf8') }))
      .filter((p) => /\bnotFound\(\)/.test(p.source));
    expect(pages.map((p) => p.route)).toContain('/transporte/[provincia]');

    const open = pages.filter((p) => !/^export const dynamicParams = false;/m.test(p.source)).map((p) => p.route);
    expect(open).toEqual([]);
  });

  // With dynamicParams = false an address missing from the list is a 404, so
  // the list must have every address the page can show. Its other spellings are
  // redirected (transporteRedirects.test.ts).
  it('the transporte pages list every address they can show', async () => {
    const { getAllProvinces } = await import('../lib/coverage');
    const { getCitiesForProvince } = await import('../lib/cities');
    const { AIRPORT_ROUTES } = await import('../lib/airport-routes');
    const provinces = getAllProvinces();
    expect(provinces.length).toBeGreaterThan(0);
    expect(provincePage.generateStaticParams()).toEqual(provinces.map((p) => ({ provincia: p.slug })));
    expect(new Set(cityPage.generateStaticParams().map((c) => `${c.provincia}/${c.ciudad}`))).toEqual(
      new Set(provinces.flatMap((p) => getCitiesForProvince(p.value)).map((c) => `${c.provinceSlug}/${c.citySlug}`)),
    );
    expect(airportRoutePage.generateStaticParams()).toEqual(AIRPORT_ROUTES.map((r) => ({ destino: r.slug })));
  });
});

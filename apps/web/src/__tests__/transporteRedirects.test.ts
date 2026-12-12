// ============================================================
// Every address a /transporte page has answered to still works, TG-16.
//
// The pages turn "-" into "_" to find their data, so /transporte/la_habana, or
// any mix of the two, showed La Habana, also percent-encoded: the page gets the
// address decoded and the rules do not. Since the pages only answer to their
// listed address (dynamicParams = false), those were 404. Now they are
// redirected to the listed one.
//
// Each rule is compiled with Next's own code, the same the server runs.
// ============================================================

import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import nextConfig from '../../next.config';
import { AIRPORT, getAllRouteSlugs, getRouteBySlug } from '../lib/airport-routes';
import { getAllCityParams, getCityBySlug } from '../lib/cities';
import { getAllProvinceSlugs, getProvinceBySlug } from '../lib/coverage';

const require = createRequire(import.meta.url);
const { buildCustomRoute } = require('next/dist/lib/build-custom-route.js') as {
  buildCustomRoute: (type: 'redirect', route: object, restricted: string[]) => { regex: string; statusCode: number };
};

const rules = (await nextConfig.redirects!()).map((rule) => {
  const { regex, statusCode } = buildCustomRoute('redirect', rule, ['/_next']);
  // The server compiles them case-insensitive too.
  return { matches: new RegExp(regex, 'i'), to: rule.destination, statusCode };
});

/** Where the first rule that matches sends the address, as the server does, or null. */
function redirectOf(path: string): { to: string; statusCode: number } | null {
  const rule = rules.find((r) => r.matches.test(path));
  return rule ? { to: rule.to, statusCode: rule.statusCode } : null;
}

/** Every way to write an address with "-" or "_" at each place. */
function spellings(path: string): string[] {
  return path.split('-').reduce<string[]>((all, part, i) => (i === 0 ? [part] : all.flatMap((s) => [`${s}-${part}`, `${s}_${part}`])), []);
}

/** The address with every nth character percent-encoded, "/" aside. */
function encoded(path: string, nth: number): string {
  return [...path].map((c, i) => (c === '/' || i % nth ? c : `%${c.charCodeAt(0).toString(16)}`)).join('');
}

const provinces = getAllProvinceSlugs();
const cities = getAllCityParams().map(({ provincia, ciudad }) => `${provincia}/${ciudad}`);

describe('/transporte', () => {
  it('sends every other spelling of a province or a city to its address, for good', () => {
    const others = [...provinces, ...cities].flatMap((path) => spellings(path).filter((s) => s !== path).map((s) => [s, path] as const));
    expect(others.length).toBeGreaterThan(100);
    for (const [other, path] of others) {
      // What the pages accepted, by the functions they look their data up with.
      const [provincia, ciudad] = other.split('/');
      expect(ciudad ? getCityBySlug(provincia!, ciudad) : getProvinceBySlug(provincia!), other).not.toBeNull();
      const redirect = { to: `/transporte/${path}`, statusCode: 308 };
      expect(redirectOf(`/transporte/${other}`), other).toEqual(redirect);
      expect(redirectOf(`/transporte/${other.replaceAll('_', '%5F')}`), other).toEqual(redirect);
      expect(redirectOf(`/transporte/${other.replaceAll('-', '%2d')}`), other).toEqual(redirect);
      // Letters too, such as /transporte/%6Ca%5Fhabana.
      for (const nth of [1, 2, 3]) {
        expect(decodeURIComponent(encoded(other, nth))).toBe(other);
        expect(redirectOf(`/transporte/${encoded(other, nth)}`), encoded(other, nth)).toEqual(redirect);
        expect(redirectOf(`/transporte/${encoded(other, nth).toUpperCase()}`.replace('/TRANSPORTE', '/transporte')), other).toEqual(redirect);
      }
    }
  });

  it('leaves the addresses the pages answer to alone', () => {
    const airport = getAllRouteSlugs().map((slug) => `${AIRPORT.hubPath}/${slug}`);
    for (const path of ['/transporte', AIRPORT.hubPath, ...airport, ...[...provinces, ...cities].map((p) => `/transporte/${p}`)]) {
      expect(redirectOf(path), path).toBeNull();
    }
  });

  it('leaves an address with nothing behind it to the 404', () => {
    for (const path of ['no_existe', 'la_habana/no_existe', 'no_existe/playa', 'la_habana/vedado', 'villa_clara/playa', 'la_habana/playa/x', 'xla_habana', '%6Eo%5Fexiste', '%4Ca%5Fhabana', 'la%5Fhabana%2Fplaya']) {
      expect(redirectOf(`/transporte/${path}`), path).toBeNull();
    }
  });

  // The router decodes the address, finds the airport page, and looks for it
  // again with the address as it came: /transporte/%61eropuerto-la-habana was a 500.
  it('sends the airport page to its address when it comes encoded', () => {
    const hub = AIRPORT.hubPath.replace('/transporte/', '');
    for (const other of [1, 2, 3].map((nth) => encoded(hub, nth)).concat(hub.replaceAll('-', '%2D'))) {
      expect(redirectOf(`/transporte/${other}`), other).toEqual({ to: AIRPORT.hubPath, statusCode: 308 });
    }
    expect(redirectOf('/transporte/aeropuerto_la_habana')).toBeNull();
  });

  it('the airport pages never took another spelling', () => {
    const others = getAllRouteSlugs().flatMap((slug) => spellings(slug).filter((s) => s !== slug));
    expect(others.length).toBeGreaterThan(0);
    for (const other of others) expect(getRouteBySlug(other), other).toBeNull();
    expect(getProvinceBySlug('aeropuerto_la_habana')).toBeNull();
  });
});

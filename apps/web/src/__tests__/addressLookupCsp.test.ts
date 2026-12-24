// The services the web asks for the address of a point, against the site's own
// Content-Security-Policy (next.config.ts). The browser blocks whatever
// connect-src does not name, and the lookup takes the block for "no answer".
// The public Overpass servers were asked that way: they never got the question,
// and only the console said so.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reverseGeocodeStructured } from '@tricigo/utils';
import nextConfig from '../../next.config';
import '@/app/providers';

let asked: URL[];

beforeEach(() => {
  asked = [];
  vi.stubEnv('NEXT_PUBLIC_MAPBOX_TOKEN', 'pk.test');
  // Nobody knows the point, so the lookup goes through every service it has.
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    asked.push(new URL(input instanceof Request ? input.url : String(input)));
    return new Response('[]', { status: 200 });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function connectSources(): Promise<string[]> {
  const everyPage = (await nextConfig.headers!()).find((rule) => rule.source === '/(.*)')!;
  const policy = everyPage.headers.find((header) => header.key === 'Content-Security-Policy')!.value;
  const directive = policy.split('; ').find((line) => line.startsWith('connect-src '))!;
  return directive.split(' ').slice(1).filter((source) => source.startsWith('https://'));
}

const allows = (source: string, url: URL): boolean => {
  const host = source.replace('https://', '');
  return host.startsWith('*.') ? url.hostname.endsWith(host.slice(1)) : url.hostname === host;
};

it('asks only services the policy of the site lets the browser reach', async () => {
  const sources = await connectSources();
  // A point in the country, where our own data has no street.
  await reverseGeocodeStructured(21.5, -78.05);

  // The lookup did go out: our corners, Mapbox, and Nominatim after Mapbox had nothing.
  expect(asked.some((url) => url.pathname.endsWith('/get_nearest_cross_streets'))).toBe(true);
  expect(asked.map((url) => url.hostname)).toContain('api.mapbox.com');
  expect(asked.map((url) => url.hostname)).toContain('nominatim.openstreetmap.org');

  const blocked = asked.filter((url) => !sources.some((source) => allows(source, url))).map((url) => url.hostname);
  expect(blocked).toEqual([]);
});

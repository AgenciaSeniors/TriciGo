// The services the web asks for the address of a point, against the site's own
// Content-Security-Policy (next.config.ts). The browser blocks whatever
// connect-src does not name, and the lookup takes the block for "no answer".
// It happened with the public Overpass servers, until the lookup stopped asking
// them: the web's question never went out, and only the console said so.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reverseGeocodeStructured } from '@tricigo/utils';
import nextConfig from '../../next.config';

let asked: URL[];
/** What every service answers. */
let status: number;

beforeEach(() => {
  asked = [];
  vi.stubEnv('NEXT_PUBLIC_MAPBOX_TOKEN', 'pk.test');
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    asked.push(new URL(input instanceof Request ? input.url : String(input)));
    return new Response('[]', { status });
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
  return host.startsWith('*.') ? url.host.endsWith(host.slice(1)) : url.host === host;
};

// Each case has its own point: the answers are cached. Together they go through
// every service the lookup has, the ones it asks only after another one failed too.
it.each([
  ['nobody knows the point', 200, 21.5],
  ['every service fails', 503, 21.6],
])('asks only services the policy of the site lets the browser reach: %s', async (_case, answer, latitude) => {
  status = answer;
  const sources = await connectSources();
  await reverseGeocodeStructured(latitude, -78.05);

  // The lookup did go out: our corners, Mapbox, and Nominatim after Mapbox had nothing.
  expect(asked.some((url) => url.pathname.endsWith('/get_nearest_cross_streets'))).toBe(true);
  expect(asked.map((url) => url.host)).toContain('api.mapbox.com');
  expect(asked.map((url) => url.host)).toContain('nominatim.openstreetmap.org');

  const blocked = asked.filter((url) => !sources.some((source) => allows(source, url))).map((url) => url.host);
  expect(blocked).toEqual([]);
});

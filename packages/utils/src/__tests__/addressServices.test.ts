import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reverseGeocodeStructured } from '../geo';

// Who is asked for the address of a point a person marked. The point is where
// somebody is, or is going, so it goes only to the services named here. Until
// December 2026 a point with no block in our data also went to two public
// Overpass servers.
//
// Every test looks up its own point, because the answers are cached by cell.

const OURS = 'project.supabase.co';
const MAPBOX = 'api.mapbox.com';
const NOMINATIM = 'nominatim.openstreetmap.org';

let asked: URL[];
let mapbox: () => Response;
/** What get_nearest_cross_streets answers, in order; after them, an empty list. */
let corners: Response[];

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const place = (road?: string) => json({
  features: [{
    properties: {
      context: { ...(road ? { street: { name: road } } : {}), place: { name: 'Florida' }, region: { name: 'Camagüey' } },
    },
  }],
});
const block = { main_street: 'Calle Real', cross_streets: ['Calle Martí', 'Calle Maceo'], municipality: 'Florida', province: 'Camagüey' };

beforeEach(() => {
  asked = [];
  corners = [];
  mapbox = () => place('Carretera Central');
  vi.stubEnv('EXPO_PUBLIC_SUPABASE_URL', `https://${OURS}`);
  vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', 'anon');
  vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', 'pk.test');
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = new URL(String(input));
    asked.push(url);
    if (url.host === MAPBOX) return mapbox();
    if (url.pathname.endsWith('/get_nearest_main_street')) return json([{ main_street: 'Calle Agramonte', municipality: 'Florida', province: 'Camagüey' }]);
    if (url.pathname.endsWith('/get_nearest_cross_streets') && corners.length) return corners.shift()!;
    return json([]);
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const hosts = () => [...new Set(asked.map((url) => url.host))].sort();
const cornerRequests = () => asked.filter((url) => url.pathname.endsWith('/get_nearest_cross_streets')).length;

describe('the address of a point with no block in our data', () => {
  it('says the street Mapbox has, and the point goes to nobody else', async () => {
    const address = await reverseGeocodeStructured(21.5, -78.05);
    expect(address).toMatchObject({ source: 'road', street: 'Carretera Central', municipality: 'Florida', province: 'Camagüey' });
    expect(hosts()).toEqual([MAPBOX, OURS]);
  });

  it('says our nearest street when Mapbox has only the town', async () => {
    mapbox = () => place();
    const address = await reverseGeocodeStructured(21.51, -78.05);
    expect(address).toMatchObject({ source: 'nearest_street', street: 'Calle Agramonte' });
    expect(hosts()).toEqual([MAPBOX, OURS]);
  });

  it('asks Nominatim only when Mapbox does not answer', async () => {
    mapbox = () => new Response('', { status: 503 });
    await reverseGeocodeStructured(21.52, -78.05);
    expect(hosts()).toEqual([MAPBOX, NOMINATIM, OURS]);
  });

  it('asks our corners once when they answered that there are none', async () => {
    await reverseGeocodeStructured(21.53, -78.05);
    expect(cornerRequests()).toBe(1);
  });
});

describe('our corners, when the request fails', () => {
  it('are asked again, and the block is said', async () => {
    corners = [new Response('upstream timeout', { status: 504 }), json([block])];
    const address = await reverseGeocodeStructured(21.54, -78.05);
    expect(address).toMatchObject({ source: 'cross_streets', street: 'Calle Real e/ Calle Martí y Calle Maceo' });
    expect(cornerRequests()).toBe(2);
  });

  it('are asked again without connection too, and twice at most', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      asked.push(new URL(String(input)));
      throw new TypeError('Network request failed');
    }));
    expect(await reverseGeocodeStructured(21.55, -78.05)).toBeNull();
    expect(cornerRequests()).toBe(2);
    expect(hosts()).toEqual([MAPBOX, NOMINATIM, OURS]);
  });
});

it('nothing an app, the web, the panel or a function runs asks an Overpass server', () => {
  const root = resolve(__dirname, '../../../..');
  const code: string[] = [];
  const read = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (/^(node_modules|__tests__|dist|build|public|assets|coverage|\..*)$/.test(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) read(path);
      else if (/\.(ts|tsx|js|mjs)$/.test(entry.name) && !/\.test\./.test(entry.name)) code.push(path);
    }
  };
  for (const dir of ['apps', 'packages', 'supabase/functions']) read(join(root, dir));
  expect(code.length).toBeGreaterThan(500);
  const asking = code.filter((path) => /overpass[\w.-]*\.(de|systems|coffee|ru|ch|fr|org)\b|\/api\/interpreter/i.test(readFileSync(path, 'utf8')));
  expect(asking.map((path) => relative(root, path))).toEqual([]);
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findIntersection, reverseGeocodeStructured, searchOverpassPOI, setOverpassAllowed } from '../geo';

// A point with no block in our own data: get_nearest_cross_streets answers an
// empty list. That is where the lookup used to ask the public Overpass servers.
// Every test looks up its own point, because the answers are cached by cell.

const OVERPASS = /overpass/;
const CORNERS = /get_nearest_cross_streets/;
const NEAREST = /get_nearest_main_street/;

let asked: string[];
let mapboxRoad: string;
/** What get_nearest_cross_streets answers, in order; after them, an empty list. */
let corners: Response[];

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

beforeEach(() => {
  asked = [];
  corners = [];
  mapboxRoad = 'Carretera Central';
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
  vi.stubEnv('NEXT_PUBLIC_MAPBOX_TOKEN', 'pk.test');
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = String(input);
    asked.push(url);
    if (OVERPASS.test(url)) {
      return json({
        elements: [
          { tags: { name: 'Calle Real' }, geometry: [{ lat: 21.5, lon: -78.1 }, { lat: 21.5, lon: -78.0 }] },
          { tags: { name: 'Calle Martí' }, geometry: [{ lat: 21.4, lon: -78.05 }, { lat: 21.6, lon: -78.05 }] },
        ],
      });
    }
    if (url.includes('api.mapbox.com')) {
      return json({
        features: [{
          properties: {
            context: { ...(mapboxRoad ? { street: { name: mapboxRoad } } : {}), place: { name: 'Florida' }, region: { name: 'Camagüey' } },
          },
        }],
      });
    }
    if (NEAREST.test(url)) return json([{ main_street: 'Calle Agramonte', municipality: 'Florida', province: 'Camagüey' }]);
    if (CORNERS.test(url) && corners.length) return corners.shift()!;
    return json([]);
  }));
});

afterEach(() => {
  setOverpassAllowed(true);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const askedOf = (service: RegExp) => asked.filter((url) => service.test(url));

describe('setOverpassAllowed', () => {
  it('asks Overpass by default when our data has no block for the point, as the apps do', async () => {
    const address = await reverseGeocodeStructured(21.5, -78.05);
    expect(askedOf(OVERPASS)).toHaveLength(2);
    expect(address).toMatchObject({ source: 'overpass', street: 'Calle Real y Calle Martí', municipality: 'Florida' });
  });

  it('turned off, sends the point to no Overpass server and says the street Mapbox has', async () => {
    setOverpassAllowed(false);
    const address = await reverseGeocodeStructured(21.51, -78.05);
    expect(askedOf(OVERPASS)).toEqual([]);
    expect(address).toMatchObject({ source: 'road', street: 'Carretera Central', municipality: 'Florida', province: 'Camagüey' });
  });

  it('turned off, still says our nearest street when Mapbox has none', async () => {
    mapboxRoad = '';
    setOverpassAllowed(false);
    const address = await reverseGeocodeStructured(21.52, -78.05);
    expect(askedOf(OVERPASS)).toEqual([]);
    expect(address).toMatchObject({ source: 'nearest_street', street: 'Calle Agramonte' });
  });

  it('turned off, still asks our own corners again when the first request failed', async () => {
    corners = [
      new Response('upstream timeout', { status: 504 }),
      json([{ main_street: 'Calle Real', cross_streets: ['Calle Martí', 'Calle Maceo'], municipality: 'Florida', province: 'Camagüey' }]),
    ];
    setOverpassAllowed(false);
    const address = await reverseGeocodeStructured(21.53, -78.05);
    expect(address?.street).toBe('Calle Real e/ Calle Martí y Calle Maceo');
    expect(askedOf(OVERPASS)).toEqual([]);
  });

  it('turned off, the other two searches ask no Overpass server either', async () => {
    setOverpassAllowed(false);
    await findIntersection('Calle Real', 'Calle Martí', undefined, { latitude: 21.54, longitude: -78.05 });
    expect(await searchOverpassPOI('farmacia', { latitude: 21.54, longitude: -78.05 })).toEqual([]);
    expect(askedOf(OVERPASS)).toEqual([]);
  });
});

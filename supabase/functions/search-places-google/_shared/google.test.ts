import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeCacheKey, cubaProximity, googlePlacesAutocomplete, withCubanStreetLines, type SearchBoxResult } from './google.ts';
import * as efText from './address-text.ts';
import * as appText from '../../../../packages/utils/src/addressText.ts';

// QA round 3 (2026-11-20):
//   R3-04: "Vedado" came back as "Vedado, Havana, Cuba". The autocomplete call
//          asked for Spanish but the Place Details call, where the address
//          comes from, did not.
//   R3-05: picking "Vedado" stopped asking the rider to confirm the point,
//          because the result kept only Google's FIRST type, and Google moved
//          `geocode` ahead of `sublocality_level_1` for that place.

interface FakePlace {
  placeId: string;
  mainText: string;
  types: string[];
  address: string;
  lat?: number;
  lng?: number;
}

function stubGoogle(places: FakePlace[]) {
  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('places:autocomplete')) {
      return new Response(
        JSON.stringify({
          suggestions: places.map((p) => ({
            placePrediction: {
              placeId: p.placeId,
              text: { text: p.mainText },
              structuredFormat: { mainText: { text: p.mainText }, secondaryText: { text: 'La Habana' } },
              types: p.types,
            },
          })),
        }),
        { status: 200 },
      );
    }
    const place = places.find((p) => url.includes(`/places/${p.placeId}`));
    if (!place) return new Response('not found', { status: 404 });
    return new Response(
      JSON.stringify({
        location: { latitude: place.lat ?? 23.1366, longitude: place.lng ?? -82.3923 },
        formattedAddress: place.address,
      }),
      { status: 200 },
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

const CONFIG = { apiKey: 'test-key' };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('googlePlacesAutocomplete', () => {
  it('asks Place Details for Spanish, so the address is not in English', async () => {
    const calls = stubGoogle([
      { placeId: 'vedado', mainText: 'Vedado', types: ['geocode'], address: 'Vedado, La Habana, Cuba' },
    ]);

    await googlePlacesAutocomplete('vedado', CONFIG, undefined, 5, 'tok-1');

    const details = calls.find((u) => u.includes('/places/vedado'));
    expect(details).toBeDefined();
    const params = new URL(details!).searchParams;
    expect(params.get('languageCode')).toBe('es');
    expect(params.get('regionCode')).toBe('CU');
    expect(params.get('sessionToken')).toBe('tok-1');
  });

  it('asks for Spanish without a session token too', async () => {
    const calls = stubGoogle([
      { placeId: 'vedado', mainText: 'Vedado', types: ['geocode'], address: 'Vedado, La Habana, Cuba' },
    ]);

    await googlePlacesAutocomplete('vedado', CONFIG);

    const details = calls.find((u) => u.includes('/places/vedado'));
    const params = new URL(details!).searchParams;
    expect(params.get('languageCode')).toBe('es');
    expect(params.has('sessionToken')).toBe(false);
  });

  it('marks a neighbourhood as a zone even when Google lists `geocode` first', async () => {
    stubGoogle([
      {
        placeId: 'vedado',
        mainText: 'Vedado',
        types: ['geocode', 'political', 'sublocality', 'sublocality_level_1'],
        address: 'Vedado, La Habana, Cuba',
      },
    ]);

    const [r] = await googlePlacesAutocomplete('vedado', CONFIG);

    expect(r?.matchedCategory).toBe('sublocality');
  });

  it('keeps the first type for a specific place', async () => {
    stubGoogle([
      {
        placeId: 'coppelia',
        mainText: 'Coppelia',
        types: ['ice_cream_shop', 'food', 'point_of_interest', 'establishment'],
        address: 'Calle 23 y L, La Habana, Cuba',
      },
    ]);

    const [r] = await googlePlacesAutocomplete('coppelia', CONFIG);

    expect(r?.matchedCategory).toBe('ice_cream_shop');
  });

  it('keeps a locality as a zone', async () => {
    stubGoogle([
      {
        placeId: 'plaza',
        mainText: 'Plaza de la Revolución',
        types: ['locality', 'political'],
        address: 'Plaza de la Revolución, La Habana, Cuba',
      },
    ]);

    const [r] = await googlePlacesAutocomplete('plaza', CONFIG);

    expect(r?.matchedCategory).toBe('locality');
  });

  it('returns null when Google gives no types', async () => {
    stubGoogle([{ placeId: 'x', mainText: 'X', types: [], address: 'X, La Habana, Cuba' }]);

    const [r] = await googlePlacesAutocomplete('x', CONFIG);

    expect(r?.matchedCategory).toBeNull();
  });
});

describe('computeCacheKey', () => {
  async function sha256(s: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  it('does not reuse the entries cached before the Spanish and zone fixes', async () => {
    const { hash } = await computeCacheKey('Vedado', { latitude: 23.1352, longitude: -82.3597 });

    expect(hash).not.toBe(await sha256('vedado|23.14,-82.36'));
  });

  it('is still the same key for the same query and rounded position', async () => {
    const a = await computeCacheKey('Vedado ', { latitude: 23.1352, longitude: -82.3597 });
    const b = await computeCacheKey('vedado', { latitude: 23.1371, longitude: -82.3601 });

    expect(a.hash).toBe(b.hash);
    expect(a.proximityKey).toBe('23.14,-82.36');
  });
});

describe('cubaProximity (QA R5-07)', () => {
  it('keeps a point inside Cuba', () => {
    expect(cubaProximity({ latitude: 23.1352, longitude: -82.3597 })).toEqual({ latitude: 23.1352, longitude: -82.3597 });
    expect(cubaProximity({ latitude: 20.0247, longitude: -75.8219 })).toEqual({ latitude: 20.0247, longitude: -75.8219 });
  });
  it('drops a point outside Cuba', () => {
    expect(cubaProximity({ latitude: -25.4572, longitude: -54.5894 })).toBeNull(); // Paraguay
    expect(cubaProximity({ latitude: 25.7617, longitude: -80.1918 })).toBeNull();  // Miami
    expect(cubaProximity({ latitude: 23.71, longitude: -82.36 })).toBeNull();      // just north of the bbox
  });
  it('keeps the bbox edge', () => {
    expect(cubaProximity({ latitude: 23.7, longitude: -85.2 })).toEqual({ latitude: 23.7, longitude: -85.2 });
  });
  it('rejects what is not a finite point', () => {
    expect(cubaProximity(null)).toBeNull();
    expect(cubaProximity(undefined)).toBeNull();
    expect(cubaProximity('23,-82')).toBeNull();
    expect(cubaProximity({ latitude: '23.1', longitude: -82.3 })).toBeNull();
    expect(cubaProximity({ latitude: Number.NaN, longitude: -82.3 })).toBeNull();
  });
});

describe('national Google request', () => {
  it('restricts autocomplete to Cuba when there is no proximity', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ suggestions: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await googlePlacesAutocomplete('capitolio', CONFIG, undefined);
    const init = vi.mocked(fetch).mock.calls[0]?.[1];
    const body = JSON.parse(String(init?.body));
    expect(body.locationRestriction).toEqual({
      rectangle: { low: { latitude: 19.5, longitude: -85 }, high: { latitude: 23.5, longitude: -74 } },
    });
    expect(body).not.toHaveProperty('locationBias');
  });
});

// TG-105 (screen audit 2026-12-08): Plus codes and Google's international
// address order reached the search list and Recientes.
describe('googlePlacesAutocomplete cleans the address (TG-105)', () => {
  it('drops the Plus code and flags the row for a street line', async () => {
    stubGoogle([
      { placeId: 'fortuna', mainText: 'Café Fortuna', types: ['cafe'], address: '4JG2+X45, La Habana, Cuba' },
    ]);
    const [r] = await googlePlacesAutocomplete('fortuna', CONFIG);
    expect(r?.address).toBe('La Habana');
    expect(r?.place_name).toBe('Café Fortuna');
    expect(r?.addressNeedsStreet).toBe(true);
  });

  it('a result that is only a Plus code waits for its street line: named by the corner, or dropped without one', async () => {
    stubGoogle([
      { placeId: 'pc', mainText: '4JVC+HR3', types: ['plus_code'], address: '4JVC+HR3' },
      { placeId: 'nacional', mainText: 'Hotel Nacional', types: ['lodging'], address: 'Calle O, La Habana, Cuba' },
    ]);
    const rows = await googlePlacesAutocomplete('4jvc', CONFIG);
    const corner = await withCubanStreetLines(rows, async () => ({ main_street: 'Calle 23', cross_streets: ['Calle L'], municipality: 'Plaza de la Revolución' }));
    expect(corner.map((r) => [r.place_name, r.address])).toEqual([
      ['Calle 23 y Calle L, Plaza de la Revolución', 'Calle 23 y Calle L, Plaza de la Revolución'],
      ['Hotel Nacional', 'Calle O, La Habana'],
    ]);
    const none = await withCubanStreetLines(rows, async () => null);
    expect(none.map((r) => r.place_name)).toEqual(['Hotel Nacional']);
    expect(JSON.stringify([corner, none])).not.toContain('HR3');
  });

  it('writes "402 Cuba" the Cuban way', async () => {
    stubGoogle([{ placeId: 'c402', mainText: '402 Cuba', types: ['street_address'], address: '402 Cuba, La Habana, Cuba' }]);
    const [r] = await googlePlacesAutocomplete('cuba 402', CONFIG);
    expect(r?.address).toBe('Calle Cuba #402, La Habana');
    expect(r?.addressNeedsStreet).toBeUndefined();
  });

  // Cross-review round 1, R1: the name of an address row is its address.
  it('names a street-address row by its Cuban address, never "402 Cuba"', async () => {
    stubGoogle([{ placeId: 'c402', mainText: '402 Cuba', types: ['street_address'], address: '402 Cuba, La Habana, Cuba' }]);
    const out = await googlePlacesAutocomplete('cuba 402', CONFIG);
    expect(out[0]?.place_name).toBe('Calle Cuba #402');
    expect(JSON.stringify(out)).not.toContain('402 Cuba');
  });

  it("keeps the name of a venue named after its number (304 O'Reilly)", async () => {
    stubGoogle([{ placeId: 'oreilly', mainText: "304 O'Reilly", types: ['restaurant', 'food'], address: "304 O'Reilly, La Habana, Cuba" }]);
    const [r] = await googlePlacesAutocomplete('oreilly', CONFIG);
    expect(r?.place_name).toBe("304 O'Reilly");
    expect(r?.address).toBe("Calle O'Reilly #304, La Habana");
  });

  // Cross-review round 2, R1: a municipality with a number is no street.
  it('writes "402 Santa Catalina, 10 de Octubre" the Cuban way, name and address', async () => {
    stubGoogle([{ placeId: 'sc402', mainText: '402 Santa Catalina', types: ['street_address'], address: '402 Santa Catalina, 10 de Octubre, La Habana, Cuba' }]);
    const [r] = await googlePlacesAutocomplete('santa catalina 402', CONFIG);
    expect(r?.place_name).toBe('Calle Santa Catalina #402');
    expect(r?.address).toBe('Calle Santa Catalina #402, 10 de Octubre, La Habana');
  });

  // Cross-review round 3, R1: a barrio that is also a street ("San Rafael") does not keep Google's order,
  // and the name of an address row is the head of its own cleaned address.
  it('writes "402 Santa Catalina, San Rafael" the Cuban way, with the same name and address head', async () => {
    stubGoogle([
      { placeId: 'sr402', mainText: '402 Santa Catalina', types: ['street_address'], address: '402 Santa Catalina, San Rafael, La Habana, Cuba' },
      { placeId: 'ob210', mainText: '210 Obispo', types: ['premise'], address: '210 Obispo, San Isidro, La Habana, Cuba', lat: 23.14 },
    ]);
    const out = await googlePlacesAutocomplete('santa catalina 402', CONFIG);
    expect(out.map((r) => [r.place_name, r.address])).toEqual([
      ['Calle Santa Catalina #402', 'Calle Santa Catalina #402, San Rafael, La Habana'],
      ['Calle Obispo #210', 'Calle Obispo #210, San Isidro, La Habana'],
    ]);
  });

  // Cross-review round 4: the Edge Function cleans provider text, so a bare name after the head is the
  // barrio and the head is an address, even when the same text stored by the app would be a venue label.
  it('reads "212 Café, Obispo" from Google as an address', async () => {
    stubGoogle([{ placeId: 'c212', mainText: '212 Café', types: ['street_address'], address: '212 Café, Obispo, La Habana, Cuba' }]);
    const [r] = await googlePlacesAutocomplete('cafe 212', CONFIG);
    expect(r?.place_name).toBe('Calle Café #212');
    expect(r?.address).toBe('Calle Café #212, Obispo, La Habana');
  });

  // Cross-review round 2, R3: a named street, or a street after a neighbourhood, is kept.
  it('keeps San Rafael and Calle 100 after a Plus code, and flags a row with only places', async () => {
    stubGoogle([
      { placeId: 'sr', mainText: 'Tienda La Época', types: ['store'], address: '4JG2+X45, San Rafael, La Habana, Cuba' },
      { placeId: 'vc', mainText: 'Café Cien', types: ['cafe'], address: '4JG2+X45, Vedado, Calle 100, La Habana, Cuba', lat: 23.14 },
      { placeId: 'pz', mainText: 'Café Plaza', types: ['cafe'], address: '4JG2+X45, Plaza de la Revolución, La Habana, Cuba', lat: 23.15 },
    ]);
    const out = await googlePlacesAutocomplete('tienda', CONFIG);
    expect(out.map((r) => [r.address, r.addressNeedsStreet ?? false])).toEqual([
      ['San Rafael, La Habana', false],
      ['Vedado, Calle 100, La Habana', false],
      ['Plaza de la Revolución, La Habana', true],
    ]);
  });

  // Cross-review round 1, R3: a Plus code before a street does not lose it.
  it('keeps the street that follows a Plus code, and does not flag the row', async () => {
    stubGoogle([{ placeId: 'c100', mainText: 'Taller Calle 100', types: ['car_repair'], address: '4JG2+X45, Calle 100, La Habana 10100, Cuba' }]);
    const [r] = await googlePlacesAutocomplete('calle 100', CONFIG);
    expect(r?.address).toBe('Calle 100, La Habana');
    expect(r?.addressNeedsStreet).toBeUndefined();
  });
});

describe('withCubanStreetLines (TG-105)', () => {
  const plusRow = (over: Partial<SearchBoxResult> = {}): SearchBoxResult => ({
    latitude: 23.13, longitude: -82.39, address: 'La Habana', place_name: 'Café Fortuna',
    source: 'google', addressNeedsStreet: true, ...over,
  });

  it('builds the corner from street_intersections and keeps the venue name', async () => {
    const [r] = await withCubanStreetLines([plusRow()], async () => ({
      main_street: 'Línea',
      cross_streets: ['Avenida de los Presidentes (Calle G)', 'Avenida de los Presidentes'],
      municipality: 'Plaza de la Revolución',
    }));
    expect(r?.address).toBe('Línea y Avenida de los Presidentes (Calle G), Plaza de la Revolución');
    expect(r?.place_name).toBe('Café Fortuna');
    expect(r?.addressNeedsStreet).toBeUndefined();
  });

  it('names a row without a venue name by its street line', async () => {
    const [r] = await withCubanStreetLines([plusRow({ place_name: 'La Habana' })], async () => ({
      main_street: 'Calle 23', cross_streets: ['Calle L', 'Calle M'], municipality: null,
    }));
    expect(r?.address).toBe('Calle 23 e/ Calle L y Calle M');
    expect(r?.place_name).toBe('Calle 23 e/ Calle L y Calle M');
  });

  it('leaves the row flagged when no corner is found, and never asks for rows that have a street', async () => {
    const lookup = vi.fn(async () => null);
    const plain = plusRow({ addressNeedsStreet: undefined, address: 'Calle O, La Habana' });
    const out = await withCubanStreetLines([plusRow(), plain], lookup);
    expect(out[0]?.addressNeedsStreet).toBe(true);
    // Cross-review round 5: never the town alone, which the ride would keep.
    // "Cerca de …" is what the server turns into the corner (00546).
    expect(out[0]?.address).toBe('Cerca de La Habana');
    expect(out[0]?.place_name).toBe('Café Fortuna');
    expect(out[1]).toEqual(plain);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('a failed lookup keeps the row', async () => {
    const [r] = await withCubanStreetLines([plusRow()], async () => { throw new Error('boom'); });
    expect(r?.address).toBe('Cerca de La Habana');
  });

  it('a row without a name is "Cerca de <town>" in both fields, and a venue without an address keeps its name there', async () => {
    stubGoogle([
      { placeId: 'a', mainText: '4JG2+X45', types: ['plus_code'], address: '4JG2+X45, Baracoa, Cuba' },
      { placeId: 'b', mainText: '4JG2+X46', types: ['plus_code'], address: '4JG2+X46, El Jamal, Cuba' },
      { placeId: 'c', mainText: 'Finca El Mangal', types: ['restaurant'], address: '4JG2+X47' },
    ]);
    const out = await withCubanStreetLines(await googlePlacesAutocomplete('baracoa', CONFIG), async () => null);
    expect(out.map((r) => [r.place_name, r.address])).toEqual([
      ['Cerca de Baracoa', 'Cerca de Baracoa'],
      ['Cerca de El Jamal', 'Cerca de El Jamal'],
      ['Finca El Mangal', 'Finca El Mangal'],
    ]);
    expect(out.every((r) => r.addressNeedsStreet)).toBe(true);
  });
});

describe('address-text.ts stays the same as @tricigo/utils (TG-105 mirror)', () => {
  const CASES = [
    '4JG2+X45, El Jamal, Cuba', '4JVC+HR3 La Habana 10100', 'Taller Paco 4JG2+X45', 'Vedado, 4JG2+X45, La Habana', 'Cerca de Baracoa', 'Casa de Ana, Avenida 51 No. 12207, Marianao', 'Avenida 51, 12207, Marianao',
    '23 No. 1206 e/ 12 y 14, Vedado', '402 Cuba e/ Obrapía y Lamparilla', '250 C. Jesús María', '80 (K)', '6 Oeste entre 14 y 15 Norte', '1830',
    '4JG2+X45', '4JG2+X45, La Habana, Cuba', '4JVC+HR3 La Habana', '4MP2+X42, Calle 100, La Habana 10100, Cuba',
    '402 Cuba, La Habana, Cuba', '1060 Calle 23, La Habana', 'Carlos lll, La Habana', 'Belascoain. 409e/ S.Jose, y, Zanja',
    '37.42200, -122.08406', '23 y 12, Vedado', '10 de Octubre #456', 'Cuba', '9', "304 O'Reilly", '',
    'Línea e/ Avenida de los Presidentes (Calle G) y Avenida de los Presidentes',
    "304 O'Reilly, Calle O'Reilly #304, La Habana", '5 Esquinas, Habana 104, La Habana, Cuba',
    '4JG2+X45, Plaza de la Revolución, La Habana', '4JG2+X45, Vedado, La Habana 10400, Cuba', '4JG2+X45 Calle 100',
    '402 Santa Catalina, 10 de Octubre, La Habana, Cuba', '4JG2+X45, San Rafael, La Habana, Cuba',
    '4JG2+X45, Vedado, Calle 100, La Habana, Cuba', '4JG2+X45, Reparto Eléctrico, Arroyo Naranjo', 'Cerro', 'San Rafael',
    '402 Santa Catalina, San Rafael, La Habana, Cuba', '210 Obispo, San Isidro, La Habana', "304 O'Reilly, Calle O'Reilly #304, La Habana",
    '5 Esquinas, Habana 104, La Habana',
    '212 Café, Obispo, La Habana', '212 Café, Obispo, La Habana, Cuba',
  ];
  it('cleans every case the same way', () => {
    for (const c of CASES) {
      expect(efText.cleanProviderAddress(c)).toBe(appText.cleanProviderAddress(c));
      expect(efText.cleanStoredAddress(c)).toBe(appText.cleanStoredAddress(c));
      expect(efText.cleanPlaceName(c)).toBe(appText.cleanPlaceName(c));
      expect(efText.addressLostItsStreet(c)).toBe(appText.addressLostItsStreet(c));
      expect(efText.isValidStreetLine(c)).toBe(appText.isValidStreetLine(c));
      expect(efText.isCubanPlaceName(c)).toBe(appText.isCubanPlaceName(c));
    }
    expect(efText.cubanStreetLine('Línea', ['Avenida de los Presidentes (Calle G)', 'Avenida de los Presidentes']))
      .toBe(appText.cubanStreetLine('Línea', ['Avenida de los Presidentes (Calle G)', 'Avenida de los Presidentes']));
    for (const type of ['street_address', 'route', 'restaurant', null]) {
      for (const [name, address] of [['402 Cuba', '402 Cuba, La Habana, Cuba'], ["304 O'Reilly", "304 O'Reilly, La Habana, Cuba"], ['9', 'Calle 23'], ['Café Fortuna', '4JG2+X45, La Habana']] as const) {
        expect(efText.cleanResultName(name, address, type)).toBe(appText.cleanResultName(name, address, type));
      }
    }
  });

  it('is the same code apart from the header', () => {
    const body = (src: string) => src.slice(src.indexOf('/**\n * One Open Location Code'));
    const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
    expect(body(read('./address-text.ts'))).toBe(body(read('../../../../packages/utils/src/addressText.ts')));
  });
});

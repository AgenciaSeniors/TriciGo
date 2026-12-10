import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeCacheKey, cubaProximity, cubanPlaceText, googlePlacesAutocomplete, withCubanStreetLines, type AddressComponent, type SearchBoxResult } from './google.ts';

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
  /** Google's address components. Only the ones the function reads. */
  components?: AddressComponent[];
  lat?: number;
  lng?: number;
}

/** The components of a house on a street, as Google sends them. */
const house = (number: string, route: string, short = route): AddressComponent[] => [
  { longText: number, shortText: number, types: ['street_number'] },
  ...street(route, short),
];
const street = (route: string, short = route): AddressComponent[] => [
  { longText: route, shortText: short, types: ['route'] },
  { longText: 'La Habana', shortText: 'La Habana', types: ['locality', 'political'] },
  { longText: 'Cuba', shortText: 'CU', types: ['country', 'political'] },
];
const postalCode = (code: string): AddressComponent => ({ longText: code, shortText: code, types: ['postal_code'] });

function stubGoogle(places: FakePlace[]) {
  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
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
        // Google answers only the fields of the mask.
        ...(new Headers(init?.headers).get('X-Goog-FieldMask')?.split(',').includes('addressComponents')
          ? { addressComponents: place.components ?? [] } : {}),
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

  it('writes "402 Cuba" the Cuban way, name and address, because Google says Cuba is the street', async () => {
    stubGoogle([{ placeId: 'c402', mainText: '402 Cuba', types: ['street_address', 'geocode'], address: '402 Cuba, La Habana, Cuba', components: house('402', 'Cuba') }]);
    const out = await googlePlacesAutocomplete('cuba 402', CONFIG);
    expect(out[0]?.place_name).toBe('Calle Cuba #402');
    expect(out[0]?.address).toBe('Calle Cuba #402, La Habana');
    expect(out[0]?.addressNeedsStreet).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain('402 Cuba');
  });

  it('keeps the street that follows a Plus code, and does not flag the row', async () => {
    stubGoogle([{ placeId: 'c100', mainText: 'Taller Calle 100', types: ['car_repair', 'point_of_interest', 'establishment'], address: '4JG2+X45, Calle 100, La Habana 10100, Cuba', components: [...street('Calle 100'), postalCode('10100')] }]);
    const [r] = await googlePlacesAutocomplete('calle 100', CONFIG);
    expect(r?.address).toBe('Calle 100, La Habana');
    expect(r?.addressNeedsStreet).toBeUndefined();
  });
});

// Cross-review rounds 1 to 6 each found a text that a rule read wrongly. The
// text does not say whether "N NAME" is a house or a name; Google does.
describe('cubanPlaceText: only Google says which word is the street (TG-105)', () => {
  const VENUE = ['cafe', 'food', 'point_of_interest', 'establishment'];
  const ADDRESS = ['premise', 'geocode'];
  const text = (mainText: string, formattedAddress: string, types: string[], addressComponents: AddressComponent[]) => {
    const { name, address } = cubanPlaceText({ mainText, formattedAddress, types, addressComponents });
    return [name, address];
  };

  it('a venue keeps its name, and its own house number (round 6: "212 Cafe" on Obispo 55)', () => {
    expect(text('212 Cafe', '55 Obispo, La Habana, Cuba', VENUE, house('55', 'Obispo'))).toEqual(['212 Cafe', 'Calle Obispo #55, La Habana']);
    expect(text('212 Cafe', '212 Cafe, Obispo, La Habana, Cuba', VENUE, street('Obispo'))).toEqual(['212 Cafe', '212 Cafe, Obispo, La Habana']);
    expect(text("304 O'Reilly", "304 O'Reilly, La Habana, Cuba", VENUE, house('304', "O'Reilly"))).toEqual(["304 O'Reilly", "Calle O'Reilly #304, La Habana"]);
    expect(text('1910 Restaurante & Bar', '143 Mártires, Holguín, Cuba', VENUE, house('143', 'Mártires'))).toEqual(['1910 Restaurante & Bar', 'Calle Mártires #143, Holguín']);
  });

  it('a building called by a number is not a house number, though Google gives both the same types', () => {
    // Two rows of the real cache, both typed `geocode`.
    expect(text('18 Plantas', '18 Plantas, Avenida XX Aniversario, Holguín, Cuba', ADDRESS, street('Avenida XX Aniversario')))
      .toEqual(['18 Plantas', '18 Plantas, Avenida XX Aniversario, Holguín']);
    expect(text('161 Neptuno', '161 Neptuno, La Habana', ADDRESS, house('161', 'Neptuno'))).toEqual(['Calle Neptuno #161', 'Calle Neptuno #161, La Habana']);
  });

  it('a barrio or a municipality after the house changes nothing', () => {
    expect(text('402 Santa Catalina', '402 Santa Catalina, San Rafael, La Habana, Cuba', ADDRESS, house('402', 'Santa Catalina')))
      .toEqual(['Calle Santa Catalina #402', 'Calle Santa Catalina #402, San Rafael, La Habana']);
    expect(text('402 Santa Catalina', '402 Santa Catalina, 10 de Octubre, La Habana, Cuba', ADDRESS, house('402', 'Santa Catalina')))
      .toEqual(['Calle Santa Catalina #402', 'Calle Santa Catalina #402, 10 de Octubre, La Habana']);
    expect(text('283 Carretera del Wajay', 'Calle 264 Entre 269 Y, 283 Carr. del Wajay, La Habana, Cuba', ADDRESS, house('283', 'Carretera del Wajay', 'Carr. del Wajay')))
      .toEqual(['Carretera del Wajay #283', 'Calle 264 Entre 269 Y, Carretera del Wajay #283, La Habana']);
  });

  it('the number the rider typed, when Google only found the street', () => {
    expect(text("10 O'Reilly", "O'Reilly, La Habana", ['route'], street("O'Reilly"))).toEqual(["Calle O'Reilly #10", "O'Reilly, La Habana"]);
    expect(text('28 Calle 49-C', 'C. 49-C, La Habana', ['route'], street('Calle 49-C', 'C. 49-C'))).toEqual(['Calle 49-C #28', 'Calle 49-C, La Habana']);
  });

  it('a street with a number in its own name stays as it is', () => {
    for (const name of ['10 de Octubre', '17 D', '229 A', '5ta Avenida']) {
      expect(text(name, `${name}, La Habana, Cuba`, ['route'], street(name))).toEqual([name, `${name}, La Habana`]);
    }
    expect(text('674 Avenida 10 de Octubre', '674 Av. 10 de Octubre, La Habana', ADDRESS, house('674', 'Avenida 10 de Octubre', 'Av. 10 de Octubre')))
      .toEqual(['Avenida 10 de Octubre #674', 'Avenida 10 de Octubre #674, La Habana']);
    expect(text('402 5ta Avenida', '402 5ta Avenida, La Habana', ADDRESS, house('402', '5ta Avenida'))).toEqual(['5ta Avenida #402', '5ta Avenida #402, La Habana']);
  });

  it('without components nothing moves', () => {
    expect(text('402 Cuba', '402 Cuba, La Habana, Cuba', ADDRESS, [])).toEqual(['402 Cuba', '402 Cuba, La Habana']);
  });

  it('only the postal code Google names goes out, never a five-digit house', () => {
    expect(text('54 San Ignacio', '4JRX+G4W, 54 San Ignacio, La Habana 10100, Cuba', ADDRESS, [...house('54', 'San Ignacio'), postalCode('10100')]))
      .toEqual(['Calle San Ignacio #54', 'Calle San Ignacio #54, La Habana']);
    expect(text('Casa de Ana', 'Avenida 51 No. 12207, Marianao, 11500, Cuba', VENUE, [...street('Avenida 51'), postalCode('11500')]))
      .toEqual(['Casa de Ana', 'Avenida 51 No. 12207, Marianao']);
  });

  it('a Plus code without a street component needs its street line; one with it does not', () => {
    const needs = (formattedAddress: string, addressComponents: AddressComponent[]) =>
      cubanPlaceText({ mainText: 'Café Fortuna', formattedAddress, types: VENUE, addressComponents }).needsStreet;
    expect(needs('4JG2+X45, La Habana, Cuba', [])).toBe(true);
    expect(needs('4JG2+X45, Plaza de la Revolución, La Habana, Cuba', [])).toBe(true);
    expect(needs('4JG2+X45, San Rafael, La Habana, Cuba', street('San Rafael'))).toBe(false);
    expect(needs('Calle O, La Habana, Cuba', street('Calle O'))).toBe(false);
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
    expect(r?.address).toBe('Línea y Avenida de los Presidentes (Calle G), Plaza de la Revolución, La Habana');
    expect(r?.place_name).toBe('Café Fortuna');
    expect(r?.addressNeedsStreet).toBeUndefined();
  });

  it('names a row without a venue name by its street line', async () => {
    const [r] = await withCubanStreetLines([plusRow({ place_name: 'La Habana' })], async () => ({
      main_street: 'Calle 23', cross_streets: ['Calle L', 'Calle M'], municipality: null,
    }));
    expect(r?.address).toBe('Calle 23 e/ Calle L y Calle M, La Habana');
    expect(r?.place_name).toBe('Calle 23 e/ Calle L y Calle M, La Habana');
  });

  it('goes in front of what the address did say, and repeats no town', async () => {
    const lookup = async () => ({ main_street: 'Martí', cross_streets: ['Maceo'], municipality: 'Baracoa' });
    const out = await withCubanStreetLines([plusRow({ address: 'Edificio Azul, Baracoa' }), plusRow({ address: 'El Jamal' })], lookup);
    expect(out.map((r) => r.address)).toEqual(['Martí y Maceo, Edificio Azul, Baracoa', 'Martí y Maceo, Baracoa, El Jamal']);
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
  it('is the same code apart from the header', () => {
    const body = (src: string) => src.slice(src.indexOf('/**\n * One Open Location Code'));
    const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
    expect(body(read('./address-text.ts')).length).toBeGreaterThan(1000);
    expect(body(read('./address-text.ts'))).toBe(body(read('../../../../packages/utils/src/addressText.ts')));
  });
});

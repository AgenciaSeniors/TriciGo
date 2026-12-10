import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { asReceived, bareStreetName, dedupeSearchResults, searchAddressGoogle, searchAddressSearchBox, type SearchBoxResult } from '../geo';
import { capSearchResults, isProviderStreetResult, isZoneLevelResult, rankSearchResults, usableStoredAddress } from '../addressSearch';
import { addressLostItsStreet, shownAddress, shownName } from '../addressPlaces';

// TG-105 (screen audit 2026-12-08): what Google returned reached the search
// list and Recientes as it came. These tests drive the real wiring of the
// providers and of the texts the app had stored.

function supabaseReturning(rows: unknown[]) {
  return {
    functions: {
      invoke: async () => ({ data: { data: rows }, error: null }),
    },
  };
}

describe('searchAddressGoogle cleans what Google returns (TG-105)', () => {
  it('never hands back a Plus code, and flags the row for a street line', async () => {
    const out = await searchAddressGoogle('fortuna', supabaseReturning([
      { address: '4JG2+X45, La Habana, Cuba', place_name: 'Café Fortuna', latitude: 23.13, longitude: -82.39, matchedCategory: 'cafe' },
    ]));
    expect(out).toHaveLength(1);
    // Never the bare town either: the ride would keep it (cross-review round 5).
    expect(out[0]!.address).toBe('Cerca de Universidad de La Habana');
    expect(out[0]!.full_address).toBe('Cerca de Universidad de La Habana');
    expect(out[0]!.place_name).toBe('Café Fortuna');
    expect(out[0]!.addressNeedsStreet).toBe(true);
    expect(JSON.stringify({ ...out[0], received: undefined })).not.toMatch(/\+X45/);
  });

  it('a row that is only a Plus code keeps its point, named by what is near', async () => {
    const out = await searchAddressGoogle('4jg2', supabaseReturning([
      { address: '4JG2+X45', place_name: '4JG2+X45', latitude: 23.13, longitude: -82.39, matchedCategory: 'plus_code' },
      { address: '4MP2+X42, Baracoa, Cuba', place_name: '4MP2+X42', latitude: 20.35, longitude: -74.5, matchedCategory: 'plus_code' },
      { address: '4MP2+X42 Baracoa', place_name: '4MP2+X42 Baracoa', latitude: 20.35, longitude: -74.5, matchedCategory: 'plus_code' },
      { address: '4MP2+X42, Cuba', place_name: '4MP2+X42', latitude: 20.35, longitude: -74.5, matchedCategory: 'plus_code' },
    ]));
    expect(out.map((r) => r.address)).toEqual([
      'Cerca de Universidad de La Habana', 'Cerca de Baracoa', 'Cerca de Baracoa', '20.35000, -74.50000',
    ]);
    // No name of its own: the dropdown shows one line and asks for the pin.
    for (const r of out) {
      expect(r.place_name).toBe(r.address);
      expect(r.addressNeedsStreet).toBe(true);
    }
  });

  it('keeps the name and the address as two fields, every word of them', async () => {
    const rows = [
      // As the Edge Function answers: it had Google's own street name.
      { place_name: 'Calle Cuba #402', address: 'Calle Cuba #402, La Habana', matchedCategory: 'street_address' },
      { place_name: '212 Cafe', address: 'Calle Obispo #55, La Habana', matchedCategory: 'cafe' },
      // Texts of the real cache. Nothing in the last two tells the name from the house.
      { place_name: '1910 Restaurante & Bar', address: '143 Mártires, Holguín', matchedCategory: 'restaurant' },
      { place_name: '18 Plantas', address: '18 Plantas, Avenida XX Aniversario, Holguín', matchedCategory: 'geocode' },
      { place_name: '161 Neptuno', address: '161 Neptuno, La Habana', matchedCategory: 'geocode' },
    ];
    const out = await searchAddressGoogle('cafe', supabaseReturning(rows.map((r, i) => ({ ...r, address: `${r.address}, Cuba`, latitude: 20.5 + i, longitude: -76 }))));
    expect(out.map((r) => [r.place_name, r.address])).toEqual(rows.map((r) => [r.place_name, r.address]));
  });

  it('writes Carlos III with its numeral, and the number of an address is no name', async () => {
    const out = await searchAddressGoogle('carlos', supabaseReturning([
      { address: 'Carlos lll, La Habana, Cuba', place_name: 'Carlos lll', latitude: 23.13, longitude: -82.38, matchedCategory: 'route' },
      { address: 'Calle 23, La Habana', place_name: '9', latitude: 23.12, longitude: -82.39, matchedCategory: 'street_address' },
      { address: '1830 Malecón, La Habana, Cuba', place_name: '1830', latitude: 23.13, longitude: -82.41, matchedCategory: 'restaurant' },
      // The new Edge Function knows every type Google gave: the app takes its word.
      { address: 'Malecón #1830, La Habana', place_name: '1830', latitude: 23.13, longitude: -82.41, matchedCategory: 'premise', received: { place_name: '1830', address: '1830 Malecón, La Habana, Cuba' } },
    ]));
    expect(out[0]!.place_name).toBe('Carlos III');
    expect(out[0]!.address).toBe('Carlos III, La Habana');
    expect(out[1]!.place_name).toBe('Calle 23, La Habana');
    expect(out.slice(2).map((r) => [r.place_name, r.address])).toEqual([['1830', '1830 Malecón, La Habana'], ['1830', 'Malecón #1830, La Habana']]);
  });
});

describe('stored places (TG-105)', () => {
  it('"Home" shows as Casa and "Work" as Trabajo; a label the rider wrote stays', async () => {
    const { savedPlaceLabel } = await import('../savedPlaces');
    const names = { home: 'Casa', work: 'Trabajo' };
    expect(savedPlaceLabel({ label: 'Home' }, names)).toBe('Casa');
    expect(savedPlaceLabel({ label: 'home', kind: 'home' }, names)).toBe('Casa');
    expect(savedPlaceLabel({ label: '', kind: 'home' }, names)).toBe('Casa');
    expect(savedPlaceLabel({ label: 'Work' }, names)).toBe('Trabajo');
    expect(savedPlaceLabel({ label: 'Casa de mamá', kind: 'home' }, names)).toBe('Casa de mamá');
    expect(savedPlaceLabel({ label: 'Gimnasio' }, names)).toBe('Gimnasio');
  });

  it('a stored Plus code or coordinate is never committed as the address', async () => {
    // A Plus code near a preset: the "Cerca de" sentinel the ride backstop (00539) upgrades.
    expect(usableStoredAddress('4JG2+X45, La Habana, Cuba', { latitude: 23.13, longitude: -82.39 })).toMatch(/^Cerca de /);
    // Far from every preset: the same sentinel with the town, never the code
    // and never the town alone (cross-review round 5, R2: the reviewer's probe).
    expect(usableStoredAddress('4JG2+X45, Baracoa, Cuba', { latitude: 20.35, longitude: -74.5 })).toBe('Cerca de Baracoa');
    // A named place keeps its name.
    expect(usableStoredAddress('Café Fortuna, 4JG2+X45, La Habana', { latitude: 23.13, longitude: -82.39 })).toBe('Café Fortuna, La Habana');
    expect(usableStoredAddress('402 Cuba, La Habana', { latitude: 23.138, longitude: -82.35 })).toBe('402 Cuba, La Habana');
    // Near a preset: the "Cerca de" sentinel the ride backstop (00539) upgrades.
    expect(usableStoredAddress('23.13520, -82.35970', { latitude: 23.1352, longitude: -82.3597 })).toMatch(/^Cerca de /);
    // Far from every preset (the emulator's California fix): kept as before.
    expect(usableStoredAddress('37.42200, -122.08406', { latitude: 37.422, longitude: -122.08406 })).toBe('37.42200, -122.08406');
  });
});

// Cross-review round 1 (TG-105): three ways the old text came back.
describe('cross-review round 1 (TG-105)', () => {
  it('R3: a Plus code followed by a street keeps the street', async () => {
    const raw = '4JG2+X45, Calle 100, La Habana 10100, Cuba';
    expect(addressLostItsStreet(raw)).toBe(false);
    // Near the University preset, with a street of its own: the street stays.
    expect(usableStoredAddress(raw, { latitude: 23.1355, longitude: -82.3828 })).toBe('Calle 100, La Habana');
    const out = await searchAddressGoogle('calle 100', supabaseReturning([
      { address: raw, place_name: 'Taller Calle 100', latitude: 23.07, longitude: -82.43, matchedCategory: 'car_repair' },
    ]));
    expect(out[0]!.address).toBe('Calle 100, La Habana');
    expect(out[0]!.addressNeedsStreet).toBeUndefined();
  });

  it('R3: a Plus code followed only by the town still needs its street', async () => {
    expect(addressLostItsStreet('4JG2+X45, La Habana, Cuba')).toBe(true);
    expect(addressLostItsStreet('4JVC+HR3 La Habana')).toBe(true);
    expect(addressLostItsStreet('4JG2+X45, Plaza de la Revolución, La Habana')).toBe(true);
    expect(addressLostItsStreet('4JG2+X45, Vedado, La Habana 10400, Cuba')).toBe(true);
    expect(usableStoredAddress('4JG2+X45, La Habana, Cuba', { latitude: 23.1355, longitude: -82.3828 })).toMatch(/^Cerca de /);
  });
});

// Cross-review round 2 (TG-105): the text marks ("a digit is a street") failed
// both ways. A municipality, a province or a neighbourhood is never a street;
// everything else after the first segment is.
describe('cross-review round 2 (TG-105)', () => {
  it('R3: a named street after a Plus code is kept: San Rafael', async () => {
    const raw = '4JG2+X45, San Rafael, La Habana, Cuba';
    expect(addressLostItsStreet(raw)).toBe(false);
    expect(usableStoredAddress(raw, { latitude: 23.1355, longitude: -82.3828 })).toBe('San Rafael, La Habana');
    const out = await searchAddressGoogle('san rafael', supabaseReturning([
      { address: raw, place_name: 'Tienda La Época', latitude: 23.137, longitude: -82.364, matchedCategory: 'store' },
    ]));
    expect(out[0]!.address).toBe('San Rafael, La Habana');
    expect(out[0]!.addressNeedsStreet).toBeUndefined();
  });

  it('R3: a street after a neighbourhood is kept: Vedado, Calle 100', async () => {
    const raw = '4JG2+X45, Vedado, Calle 100, La Habana, Cuba';
    expect(addressLostItsStreet(raw)).toBe(false);
    expect(usableStoredAddress(raw, { latitude: 23.1355, longitude: -82.3828 })).toBe('Vedado, Calle 100, La Habana');
  });

  it('R3: a Plus code followed only by places still needs its street', () => {
    for (const raw of [
      '4JG2+X45, La Habana, Cuba', '4JVC+HR3 La Habana', '4JG2+X45, Vedado, La Habana 10400, Cuba',
      '4JG2+X45, Plaza de la Revolución, La Habana', '4JG2+X45, Cerro, La Habana', '4JG2+X45, 10 de Octubre, La Habana',
      '4JG2+X45, Centro Habana, La Habana', '4JG2+X45, Reparto Eléctrico, Arroyo Naranjo', '4JG2+X45, Santos Suárez, Diez de Octubre',
      '4JG2+X45, Guanabo, La Habana', '4JG2+X45, Baracoa, Guantánamo',
    ]) {
      expect(addressLostItsStreet(raw), raw).toBe(true);
    }
  });
});

// Mapbox answers when Google cannot. It gives the street apart from the number too.
describe('searchAddressSearchBox writes the house behind its street (TG-105)', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  const search = async (features: Array<Record<string, unknown>>) => {
    vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', 'pk.test');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      features: features.map((properties) => ({ properties, geometry: { coordinates: [-82.35, 23.138] } })),
    }), { status: 200 })));
    return (await searchAddressSearchBox(`q${Math.random()}`)).map((r) => [r.place_name, r.address]);
  };

  it('an address row, name and address', async () => {
    expect(await search([{
      name: '402 Cuba', feature_type: 'address', full_address: '402 Cuba, La Habana, Cuba',
      context: { address: { name: '402 Cuba', address_number: '402', street_name: 'Cuba' }, street: { name: 'Cuba' } },
    }])).toEqual([['Calle Cuba #402', 'Calle Cuba #402, La Habana']]);
  });

  it('a venue keeps its name, and a text that is not its street stays', async () => {
    expect(await search([
      { name: '212 Cafe', feature_type: 'poi', full_address: '55 Obispo, La Habana, Cuba', context: { address: { address_number: '55', street_name: 'Obispo' } } },
      { name: '212 Cafe', feature_type: 'poi', full_address: '212 Cafe, La Habana, Cuba', context: { street: { name: 'Obispo' } } },
      { name: '402 Cuba', feature_type: 'address', full_address: '402 Cuba, La Habana, Cuba' },
    ])).toEqual([['212 Cafe', 'Calle Obispo #55, La Habana'], ['212 Cafe', '212 Cafe, La Habana'], ['402 Cuba', '402 Cuba, La Habana']]);
  });
});

// Cross-review round 5: two ways to lose the only precise thing a row or a
// text had. Being close is not being the same address, and what is left of a
// cleaned text must still reach the real corner.
describe('cross-review round 5 (TG-105): the ride backstop recognises what cleaning leaves', () => {
  // The server's own rule, read from the newest migration that defines it.
  const dir = fileURLToPath(new URL('../../../../supabase/migrations/', import.meta.url));
  const defines = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
    .filter((f) => /CREATE OR REPLACE FUNCTION\s+(?:public\.)?_ride_address_is_placeholder/i.test(readFileSync(dir + f, 'utf8')));
  const sql = readFileSync(dir + defines[defines.length - 1]!, 'utf8');
  const body = sql.slice(sql.search(/CREATE OR REPLACE FUNCTION\s+(?:public\.)?_ride_address_is_placeholder/i));
  const near = body.match(/p_addr\s+LIKE\s+'([^'%]+)%'/)![1]!;
  const coordinate = new RegExp(body.match(/p_addr\s+~\s+'([^']+)'/)![1]!);
  const backstopResolves = (address: string) => address.trim() === '' || address.startsWith(near) || coordinate.test(address);

  it('reads the rule of the migration', () => {
    expect(near).toBe('Cerca de ');
    expect(backstopResolves('20.35000, -74.50000')).toBe(true);
    expect(backstopResolves('Baracoa')).toBe(false);
    expect(backstopResolves('4JG2+X45')).toBe(false);
  });

  const FAR = { latitude: 20.35, longitude: -74.5 };
  const HAVANA = { latitude: 23.1355, longitude: -82.3828 };
  const LOST = [
    '4JG2+X45, Baracoa, Cuba', '4JG2+X45 Baracoa, Cuba', '4JG2+X45', '4JG2+X45, Cuba', 'Cuba',
    // Towns the place list does not have.
    '4JG2+X45, El Jamal, Cuba', '4JG2+X45 El Jamal',
    'Baracoa, 4JG2+X45, Guantánamo, Cuba', 'Reparto Paraíso, Baracoa, 4JG2+X45', '20.35000, -74.50000', 'Cerca de Baracoa',
  ];

  it('a stored text that lost its street is sent as something the server resolves, near a preset or far from all', () => {
    for (const raw of LOST) {
      for (const point of [FAR, HAVANA]) {
        const sent = usableStoredAddress(raw, point);
        expect(backstopResolves(sent), `${raw} → ${sent}`).toBe(true);
        expect(sent).not.toContain('+');
      }
    }
    expect(usableStoredAddress('4JG2+X45', FAR)).toBe('20.35000, -74.50000');
    expect(usableStoredAddress('Baracoa, 4JG2+X45, Guantánamo, Cuba', FAR)).toBe('Cerca de Baracoa, Guantánamo');
    expect(usableStoredAddress('4JVC+HR3 Baracoa 97310', FAR)).toBe('Cerca de Baracoa');
    // A name the list does not know may be the street: it is never swapped for a preset.
    expect(usableStoredAddress('4JG2+X45, El Jamal, Cuba', FAR)).toBe('Cerca de El Jamal');
    expect(usableStoredAddress('4JG2+X45, San Rafael', HAVANA)).toBe('Cerca de San Rafael');
  });

  it('a Google row without a street is too, whoever commits it before the street line arrives', async () => {
    const out = await searchAddressGoogle('baracoa', supabaseReturning([
      ...['4JG2+X45, Baracoa, Cuba', '4JG2+X45', '4JG2+X45, Cuba'].map((address) => ({ address, place_name: '4JG2+X45', ...FAR, matchedCategory: 'plus_code' })),
      // What the Edge Function answers when it found no corner.
      { address: 'Cerca de Baracoa', place_name: 'Cerca de Baracoa', ...FAR, matchedCategory: 'plus_code', addressNeedsStreet: true },
    ]));
    expect(out).toHaveLength(4);
    for (const r of out) {
      expect(backstopResolves(r.address), r.address).toBe(true);
      expect(r.full_address).toBe(r.address);
    }
  });

  it('what still names a street, a house or a place is sent as it is', () => {
    for (const [raw, sent] of [
      ['4JG2+X45, San Rafael, La Habana, Cuba', 'San Rafael, La Habana'],
      ['Café Fortuna, 4JG2+X45, La Habana', 'Café Fortuna, La Habana'],
      ['Café Fortuna, 4JG2+X45', 'Café Fortuna'],
      ['Taller Paco 4JG2+X45, El Jamal', 'Taller Paco, El Jamal'],
      ['4JG2+X45 Calle 100', 'Calle 100'],
      ['4JG2+X45, Martí 12, El Jamal', 'Martí 12, El Jamal'],
      ['402 Cuba, La Habana', '402 Cuba, La Habana'],
      ['212 Café, Obispo, La Habana', '212 Café, Obispo, La Habana'],
      ['Baracoa, Guantánamo', 'Baracoa, Guantánamo'],
    ] as const) {
      expect(usableStoredAddress(raw, FAR)).toBe(sent);
    }
  });

  it('a venue with no address but a Plus code keeps its name as the address', async () => {
    const [r] = await searchAddressGoogle('baracoa', supabaseReturning([
      { address: '4JG2+X45', place_name: 'Finca El Mangal', ...FAR, matchedCategory: 'restaurant' },
    ]));
    expect(r!.address).toBe('Finca El Mangal');
    expect(r!.place_name).toBe('Finca El Mangal');
    expect(r!.addressNeedsStreet).toBe(true);
    // The Edge Function answers it like this already, and it stays the same.
    const [again] = await searchAddressGoogle('baracoa', supabaseReturning([
      { address: 'Finca El Mangal', place_name: 'Finca El Mangal', ...FAR, matchedCategory: 'restaurant', addressNeedsStreet: true },
    ]));
    expect([again!.place_name, again!.address]).toEqual(['Finca El Mangal', 'Finca El Mangal']);
  });

  it('a place called like a town is sent as a point, not as the town', async () => {
    const [r] = await searchAddressGoogle('barbosa', supabaseReturning([
      { address: '4JG2+X45', place_name: 'Reparto Barbosa', ...FAR, matchedCategory: 'apartment_building' },
    ]));
    expect([r!.place_name, r!.address]).toEqual(['Reparto Barbosa', 'Cerca de Reparto Barbosa']);
  });
});

describe('bareStreetName', () => {
  it('a house, a point or a corner is an answer, not a street that still needs its corner', () => {
    for (const label of ['Calle Cuba #402, La Habana', 'Cerca de Baracoa', '20.35000, -74.50000', '23 y 12, Vedado']) {
      expect(bareStreetName(label), label).toBeNull();
    }
    expect(bareStreetName('Avenida 51, Marianao')).toBe('Avenida 51');
    expect(bareStreetName('Calzada del Cerro')).toBe('Calzada del Cerro');
  });
});

// Cleaning changes what the rider reads, never which rows there are nor their
// order: "402 Santa Catalina" written "Calle Santa Catalina #402" shares 3 of 4
// words with the street "Calle Santa Catalina", and was dropped as the same place.
describe('the rows are compared and ranked by the text that came (TG-105)', () => {
  const at = (place_name: string, address: string, matchedCategory: string, meters = 0) =>
    ({ place_name, address, matchedCategory, latitude: 23.13 + meters / 111_195, longitude: -82.39 });
  const GOOGLE = [
    at('402 Santa Catalina', '402 Santa Catalina, La Habana, Cuba', 'street_address', 900),
    at('4JG2+X45', '4JG2+X45, La Habana, Cuba', 'plus_code'),
    at('4JG3+X45', '4JG3+X45, La Habana, Cuba', 'plus_code', 200),
    at('230', '230, La Habana, Cuba', 'route', 40),
    at('Vedado', 'Vedado, La Habana, Cuba', 'sublocality_level_1', 300),
    at('1830', '1830 Malecón, La Habana, Cuba', 'restaurant', 500),
    at('Calle 5 #100', 'Calle 5 #100, La Habana, Cuba', 'street_address', 600),
    at('Avenida 5 #100', 'Avenida 5 #100, La Habana, Cuba', 'street_address', 611),
  ];
  const OURS = [at('Calle Santa Catalina', 'Calle Santa Catalina y Mayía Rodríguez', 'street'), at('Calle 5', 'Calle 5 y Calle 2', 'street', 600), at('Calle 230', 'Calle 230 y Avenida 15', 'street', 60)]
    .map((r): SearchBoxResult => ({ ...r, full_address: r.address, category: 'street', source: 'supabase', specificity: 0.9 }));
  const asItCame = (r: (typeof GOOGLE)[number]): SearchBoxResult =>
    ({ ...r, full_address: r.address, category: r.matchedCategory, source: 'google', specificity: 0.95 });
  /** What the search boxes do with the rows, as positions in the two lists. */
  const listOf = (google: SearchBoxResult[], query: string) => {
    const all = [...google, ...OURS];
    const kept = [...dedupeSearchResults(OURS, google), ...dedupeSearchResults(google, OURS)];
    const ranked = rankSearchResults(kept, query, { latitude: 23.13, longitude: -82.39 });
    return {
      list: capSearchResults(ranked, 6, OURS, true).map((r) => all.indexOf(r)),
      streets: google.map(isProviderStreetResult),
      zones: google.map(isZoneLevelResult),
    };
  };

  it('the same rows in the same order as with the raw text, with the Edge Function of today and with the new one', async () => {
    const raw = GOOGLE.map(asItCame);
    const today = await searchAddressGoogle('x1', supabaseReturning(GOOGLE));
    const next = await searchAddressGoogle('x2', supabaseReturning(GOOGLE.map((r) => ({
      ...r,
      place_name: r.place_name === '402 Santa Catalina' ? 'Calle Santa Catalina #402' : r.place_name,
      address: r.address.replace('402 Santa Catalina', 'Calle Santa Catalina #402'),
      received: { place_name: r.place_name, address: r.address },
    }))));
    expect(next[0]!.place_name).toBe('Calle Santa Catalina #402');
    for (const query of ['402 santa catalina', 'calle 5', '230', 'vedado', '1830', 'calle']) {
      const before = listOf(raw, query);
      expect(listOf(today, query), query).toEqual(before);
      expect(listOf(next, query), query).toEqual(before);
    }
    expect(today.map(asReceived).map((r) => [r.place_name, r.address])).toEqual(GOOGLE.map((r) => [r.place_name, r.address]));
  });
});

describe('shownAddress and shownName: what the rider reads (TG-105, cross-review of the reduced scope)', () => {
  const shown = (text: string | null | undefined) => shownAddress(text, 'Punto en el mapa');

  it('never a coordinate nor a Plus code', () => {
    for (const raw of ['20.35000, -74.50000', '20.35,-74.5', ' 23.1352, -82.3597 ', '4JG2+X45', '4JG2+X45, Cuba', '76FM4JG2+X45']) {
      expect(shown(raw)).toBe('Punto en el mapa');
    }
    expect(shown('4JG2+X45, Baracoa, Cuba')).toBe('Cerca de Baracoa');
    expect(shown('4JG2+X45, Vedado, La Habana 10400, Cuba')).toBe('Cerca de Vedado, La Habana');
    expect(shown('Café Fortuna, 4JG2+X45, La Habana')).toBe('Café Fortuna, La Habana');
  });

  it('leaves any other address as it is, also one it wrote before', () => {
    for (const text of ['Calle 23 e/ L y M, Vedado, La Habana', 'Calle Cuba #402, La Habana', 'Cerca de Baracoa', 'Punto en el mapa', '1830, Malecón 1252', '402 Cuba, La Habana', 'Baracoa', 'Cuba']) {
      expect(shown(text)).toBe(text);
      expect(shown(shown(text))).toBe(text);
    }
  });

  it('no address stays empty, so the placeholder of the screen shows', () => {
    for (const none of [null, undefined, '', '   ']) {
      expect(shown(none)).toBe('');
      expect(shownName(none, 'Punto en el mapa')).toBe('');
    }
  });

  it('a name keeps every word', () => {
    expect(shownName('Banco Popular de Ahorro, Cuba', 'x')).toBe('Banco Popular de Ahorro, Cuba');
    expect(shownName('1830', 'x')).toBe('1830');
    expect(shownName('4JG2+X45', 'Punto en el mapa')).toBe('Punto en el mapa');
    expect(shownName('20.35000, -74.50000', 'Punto en el mapa')).toBe('Punto en el mapa');
  });
});

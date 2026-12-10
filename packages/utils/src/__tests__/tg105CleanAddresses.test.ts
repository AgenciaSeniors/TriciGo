import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bareStreetName, composeStructuredAddress, dedupeSearchResults, hasHouseNumber, namesCorner, namesDifferentAddresses, searchAddressGoogle, searchAddressSearchBox } from '../geo';
import { usableStoredAddress } from '../addressSearch';
import { addressLostItsStreet } from '../addressPlaces';
import { pinConfidence } from '../mapPicker';

// TG-105 (screen audit 2026-12-08): what Google returned reached the search
// list and Recientes as it came, and the picker called a block that does not
// exist "Dirección exacta". These tests drive the real wiring: the Google
// provider mapping, the reverse-geocode composer and the pin confidence.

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
    expect(JSON.stringify(out)).not.toMatch(/\+X45/);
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

  it('writes Carlos III with its numeral, and a name that is only a number is no name', async () => {
    const out = await searchAddressGoogle('carlos', supabaseReturning([
      { address: 'Carlos lll, La Habana, Cuba', place_name: 'Carlos lll', latitude: 23.13, longitude: -82.38, matchedCategory: 'route' },
      { address: 'Calle 23, La Habana', place_name: '9', latitude: 23.12, longitude: -82.39, matchedCategory: 'street_address' },
    ]));
    expect(out[0]!.place_name).toBe('Carlos III');
    expect(out[0]!.address).toBe('Carlos III, La Habana');
    expect(out[1]!.place_name).toBe('Calle 23, La Habana');
  });
});

describe('the picker never calls a block that does not exist exact (TG-105)', () => {
  const cross = {
    mainStreet: 'Línea',
    crossStreets: ['Avenida de los Presidentes (Calle G)', 'Avenida de los Presidentes'],
  };

  it('composes the corner of Línea and G, not a block between G and G', () => {
    const s = composeStructuredAddress({ cross, overpass: null, metadata: null, nearestStreet: null, poi: null });
    expect(s!.street).toBe('Línea y Avenida de los Presidentes (Calle G)');
  });

  it('marks the old block line not exact, and the real corner exact', () => {
    expect(pinConfidence('cross_streets', 'Línea e/ Avenida de los Presidentes (Calle G) y Avenida de los Presidentes')).toBe('near');
    expect(pinConfidence('cross_streets', 'Línea y Avenida de los Presidentes (Calle G)')).toBe('exact');
    expect(pinConfidence('cross_streets', 'Calle 23 e/ Calle L')).toBe('near');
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

describe('cross-review round 5 (TG-105): reading an address to compare rows', () => {
  it('hasHouseNumber', () => {
    for (const label of ['Calle Cuba #402, La Habana', '402 Cuba, La Habana, Cuba', 'Avenida 51, 12207, Marianao', 'Calle 23 No. 100 e/ L y M, Vedado',
      'No. 12204, Avenida 51, Marianao', 'Avenida 5ta e/ 18 y 20 #3038', 'Casa de Ana, Calle 23 #100', 'Neptuno 556']) {
      expect(hasHouseNumber(label), label).toBe(true);
    }
    for (const label of ['Calle 23, Vedado', 'Avenida 51', '23 y 12', '10 de Octubre', '212 Café, Obispo, La Habana', 'Cerca de 190 e/ A y B', '']) {
      expect(hasHouseNumber(label), label).toBe(false);
    }
  });

  it('namesCorner looks at every part of a label, and a municipality is no corner', () => {
    for (const label of ['23 y 12', 'Cafetería La Pelota, Calle 23 #104, Calle 23 e/ Calle L y Calle M, Plaza de la Revolución', '72 & Av. 41, Playa']) {
      expect(namesCorner(label), label).toBe(true);
    }
    for (const label of ['Calle 23 #104, Vedado', 'Martí 12, San Juan y Martínez, Pinar del Río', 'Café Entre Amigos', '']) {
      expect(namesCorner(label), label).toBe(false);
    }
  });

  it('a numbered address is an answer, not a street that still needs its corner', () => {
    for (const label of ['Calle Cuba #402, La Habana', 'Neptuno 556', 'Cerca de Baracoa', '20.35000, -74.50000']) {
      expect(bareStreetName(label), label).toBeNull();
    }
    expect(bareStreetName('Avenida 51, Marianao')).toBe('Avenida 51');
    expect(bareStreetName('Calzada del Cerro')).toBe('Calzada del Cerro');
  });
});

describe('cross-review round 5 (TG-105): words and distance never fold two addresses', () => {
  const at = (place_name: string, meters = 0) => ({ place_name, latitude: 23.13 + meters / 111_195, longitude: -82.39 });

  it('the exact house Google found survives the street we know', () => {
    // "Calle" in front of both made them share 3 of 4 words, enough up to 5 km.
    const house = at('Calle Santa Catalina #402', 900);
    expect(dedupeSearchResults([at('Calle Santa Catalina')], [house])).toEqual([house]);
    expect(dedupeSearchResults([at('Calle Cuba y Obrapía')], [at('Calle Cuba #402', 40)])).toHaveLength(1);
    expect(dedupeSearchResults([at('Calle 23 #100')], [at('Calle 23 #110', 11)])).toHaveLength(1);
    expect(dedupeSearchResults([at('Calle L')], [at('Calle M', 100)])).toHaveLength(1);
  });

  it('the same place from two sources is still one', () => {
    for (const [a, b] of [
      ['Hotel Nacional de Cuba', 'Hotel Nacional'], ['Calle 23', 'Calle 23 y L'], ['Calle 23 #100', 'Calle 23 No. 100'],
      ['Hotel Boutique Malecón 663', 'Hotel Boutique Malecón'], ['Cine 23 y 12', 'Cine 23 y 12'],
    ]) {
      expect(dedupeSearchResults([at(a!)], [at(b!, 30)]), `${a} | ${b}`).toEqual([]);
    }
  });

  it('namesDifferentAddresses only says what the texts say', () => {
    for (const [a, b] of [
      ['Casa de Ana, Calle 23 #100, Vedado', 'Casa de Pepe, Calle 23 #110, Vedado'],
      ['Calle 23 #100, Vedado', 'Calle 23 e/ L y M, Vedado'],
      ['Calle 23 e/ L y M, Vedado', 'Calle 21 e/ L y M, Vedado'],
      ['Casa de Ana, 100 Calle 23, Vedado', 'Casa de Pepe, 110 Calle 23, Vedado'],
      ['Neptuno 556', 'Neptuno'],
    ]) {
      expect(namesDifferentAddresses(a!, b!), `${a} | ${b}`).toBe(true);
      expect(namesDifferentAddresses(b!, a!), `${b} | ${a}`).toBe(true);
    }
    for (const [a, b] of [
      ['Hotel X, Calle 23 #100, Vedado', 'Hotel X, Calle 23 e/ L y M, Vedado'],
      ['402 Cuba, La Habana', 'Calle Cuba #402, Cuba e/ Obrapía y Lamparilla, La Habana Vieja'],
      ['Calle 23 e/ L y M', 'Calle 23 e/ M y N'],
      ['Calle 23', 'Calle 23 e/ L y M'],
      ['Hotel Nacional', 'Calle O'],
      ['Café Entre Amigos', 'Cafetería Entre Amigos'],
      ['', 'Calle 23'],
    ]) {
      expect(namesDifferentAddresses(a!, b!), `${a} | ${b}`).toBe(false);
      expect(namesDifferentAddresses(b!, a!), `${b} | ${a}`).toBe(false);
    }
  });
});

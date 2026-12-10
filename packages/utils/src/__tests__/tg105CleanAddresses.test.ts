import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bareStreetName, composeStructuredAddress, dedupeSearchResults, namesDifferentAddresses, numberedAddress, searchAddressGoogle } from '../geo';
import { usableStoredAddress } from '../addressSearch';
import { addressLostItsStreet, cleanProviderAddress, cleanResultName, cleanStoredAddress } from '../addressText';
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

  it('writes "402 Cuba" the Cuban way, so it does not read as the country', async () => {
    const out = await searchAddressGoogle('cuba 402', supabaseReturning([
      { address: '402 Cuba, La Habana, Cuba', place_name: '402 Cuba', latitude: 23.138, longitude: -82.35, matchedCategory: 'street_address' },
    ]));
    expect(out[0]!.address).toBe('Calle Cuba #402, La Habana');
    expect(out[0]!.addressNeedsStreet).toBeUndefined();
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
    expect(usableStoredAddress('402 Cuba, La Habana', { latitude: 23.138, longitude: -82.35 })).toBe('Calle Cuba #402, La Habana');
    // Near a preset: the "Cerca de" sentinel the ride backstop (00539) upgrades.
    expect(usableStoredAddress('23.13520, -82.35970', { latitude: 23.1352, longitude: -82.3597 })).toMatch(/^Cerca de /);
    // Far from every preset (the emulator's California fix): kept as before.
    expect(usableStoredAddress('37.42200, -122.08406', { latitude: 37.422, longitude: -122.08406 })).toBe('37.42200, -122.08406');
  });
});

// Cross-review round 1 (TG-105): three ways the old text came back.
describe('cross-review round 1 (TG-105)', () => {
  it('R1: a street-address row is named by its Cuban address, never "402 Cuba"', async () => {
    const out = await searchAddressGoogle('cuba 402', supabaseReturning([
      { address: '402 Cuba, La Habana, Cuba', place_name: '402 Cuba', latitude: 23.138, longitude: -82.35, matchedCategory: 'street_address' },
    ]));
    expect(out[0]!.place_name).toBe('Calle Cuba #402');
    expect(out[0]!.address).toBe('Calle Cuba #402, La Habana');
    expect(JSON.stringify(out)).not.toContain('402 Cuba');
  });

  it('R1: a row with no type whose name is the head of its address is an address too', async () => {
    const out = await searchAddressGoogle('cuba 402', supabaseReturning([
      { address: '402 Cuba, La Habana, Cuba', place_name: '402 Cuba', latitude: 23.138, longitude: -82.35 },
    ]));
    expect(out[0]!.place_name).toBe('Calle Cuba #402');
    expect(JSON.stringify(out)).not.toContain('402 Cuba');
  });

  it("R1: a venue named after its number keeps its name (304 O'Reilly)", async () => {
    const out = await searchAddressGoogle('oreilly', supabaseReturning([
      { address: "304 O'Reilly, La Habana, Cuba", place_name: "304 O'Reilly", latitude: 23.1406, longitude: -82.3507, matchedCategory: 'restaurant' },
    ]));
    expect(out[0]!.place_name).toBe("304 O'Reilly");
    expect(out[0]!.address).toBe("Calle O'Reilly #304, La Habana");
  });

  it('R1: a stored label that is a venue name and its address keeps the venue name', () => {
    expect(cleanStoredAddress("304 O'Reilly, Calle O'Reilly #304, La Habana")).toBe("304 O'Reilly, Calle O'Reilly #304, La Habana");
    expect(cleanStoredAddress('5 Esquinas, Habana 104, La Habana, Cuba')).toBe('5 Esquinas, Habana 104, La Habana');
    // An address alone still reads the Cuban way.
    expect(cleanStoredAddress('402 Cuba, La Habana, Cuba')).toBe('Calle Cuba #402, La Habana');
  });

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
  it('R1: a municipality with a number is no street: "402 Santa Catalina, 10 de Octubre" reads the Cuban way', async () => {
    expect(cleanProviderAddress('402 Santa Catalina, 10 de Octubre, La Habana, Cuba')).toBe('Calle Santa Catalina #402, 10 de Octubre, La Habana');
    expect(cleanProviderAddress('402 Santa Catalina, Diez de Octubre, La Habana')).toBe('Calle Santa Catalina #402, Diez de Octubre, La Habana');
    expect(cleanProviderAddress('15 Calzada, Plaza de la Revolución, La Habana')).toBe('Calzada #15, Plaza de la Revolución, La Habana');
    expect(cleanProviderAddress('305 Calle B, Cerro, La Habana')).toBe('Calle B #305, Cerro, La Habana');
    expect(cleanProviderAddress('12 Martí, San Juan y Martínez, Pinar del Río')).toBe('Calle Martí #12, San Juan y Martínez, Pinar del Río');
    const out = await searchAddressGoogle('santa catalina 402', supabaseReturning([
      { address: '402 Santa Catalina, 10 de Octubre, La Habana, Cuba', place_name: '402 Santa Catalina', latitude: 23.1, longitude: -82.37, matchedCategory: 'street_address' },
    ]));
    expect(out[0]!.place_name).toBe('Calle Santa Catalina #402');
    expect(out[0]!.address).toBe('Calle Santa Catalina #402, 10 de Octubre, La Habana');
    expect(JSON.stringify(out)).not.toContain('402 Santa Catalina');
  });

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

describe('cross-review round 3 (TG-105)', () => {
  it('R1: a barrio that is also a street name does not keep Google\'s order', () => {
    expect(cleanProviderAddress('402 Santa Catalina, San Rafael, La Habana, Cuba')).toBe('Calle Santa Catalina #402, San Rafael, La Habana');
    expect(cleanProviderAddress('210 Obispo, San Isidro, La Habana, Cuba')).toBe('Calle Obispo #210, San Isidro, La Habana');
    expect(cleanProviderAddress('58 Lealtad, Cayo Hueso, Centro Habana, La Habana')).toBe('Calle Lealtad #58, Cayo Hueso, Centro Habana, La Habana');
    expect(cleanProviderAddress('7 Calle B, Jesús María, Habana Vieja')).toBe('Calle B #7, Jesús María, Habana Vieja');
  });

  it('R1: a name written in front of a numbered or corner street line is still a name', () => {
    expect(cleanProviderAddress("304 O'Reilly, Calle O'Reilly #304, La Habana")).toBe("304 O'Reilly, Calle O'Reilly #304, La Habana");
    expect(cleanProviderAddress('5 Esquinas, Habana 104, La Habana')).toBe('5 Esquinas, Habana 104, La Habana');
    expect(cleanProviderAddress('402 Cuba, Cuba e/ Obrapía y Lamparilla, La Habana')).toBe('Calle Cuba #402, Cuba e/ Obrapía y Lamparilla, La Habana');
  });

  it('R1: an address row is named by the head of its own cleaned address, so name and address never differ', async () => {
    const cases: Array<[string, string, string | undefined]> = [
      ['402 Santa Catalina', '402 Santa Catalina, San Rafael, La Habana, Cuba', 'street_address'],
      ['402 Santa Catalina', '402 Santa Catalina, San Rafael, La Habana, Cuba', undefined],
      ['210 Obispo', '210 Obispo, San Isidro, La Habana, Cuba', 'premise'],
      ['402 Santa Catalina', '402 Santa Catalina, 10 de Octubre, La Habana, Cuba', 'street_address'],
      ['402 Cuba', '402 Cuba, La Habana, Cuba', 'street_address'],
      ['4JG2+X45 Calle 100', '4JG2+X45 Calle 100, La Habana, Cuba', 'plus_code'],
    ];
    for (const [name, address, type] of cases) {
      const cleanName = cleanResultName(name, address, type);
      const head = cleanProviderAddress(address).split(',')[0];
      expect(cleanName, `${name} | ${address}`).toBe(head);
    }
    expect(cleanResultName('4JG2+X45', '4JG2+X45, La Habana, Cuba', 'plus_code')).toBe('');
    expect(cleanResultName("304 O'Reilly", "304 O'Reilly, La Habana, Cuba", 'restaurant')).toBe("304 O'Reilly");

    const out = await searchAddressGoogle('santa catalina 402', supabaseReturning([
      { address: '402 Santa Catalina, San Rafael, La Habana, Cuba', place_name: '402 Santa Catalina', latitude: 23.1, longitude: -82.37, matchedCategory: 'street_address' },
    ]));
    expect(out[0]!.place_name).toBe('Calle Santa Catalina #402');
    expect(out[0]!.address).toBe('Calle Santa Catalina #402, San Rafael, La Habana');
    expect(JSON.stringify(out)).not.toContain('402 Santa Catalina');
  });
});

describe('cross-review round 4 (TG-105): the rule depends on who wrote the text', () => {
  it('a stored label "212 Café, Obispo" keeps the venue name; the same text from a provider is an address', () => {
    expect(cleanStoredAddress('212 Café, Obispo, La Habana')).toBe('212 Café, Obispo, La Habana');
    expect(cleanStoredAddress('212 Café, Obispo, La Habana, Cuba')).toBe('212 Café, Obispo, La Habana');
    expect(cleanProviderAddress('212 Café, Obispo, La Habana, Cuba')).toBe('Calle Café #212, Obispo, La Habana');
  });

  it('the cost: a raw Google text already in history whose barrio is also a street keeps Google\'s order', () => {
    expect(cleanStoredAddress('402 Santa Catalina, San Rafael, La Habana, Cuba')).toBe('402 Santa Catalina, San Rafael, La Habana');
    expect(cleanProviderAddress('402 Santa Catalina, San Rafael, La Habana, Cuba')).toBe('Calle Santa Catalina #402, San Rafael, La Habana');
  });

  it('both rules agree when the text says it: only places after the head, or a numbered or corner street line', () => {
    for (const [raw, out] of [
      ['402 Cuba, La Habana, Cuba', 'Calle Cuba #402, La Habana'],
      ['402 Santa Catalina, 10 de Octubre, La Habana, Cuba', 'Calle Santa Catalina #402, 10 de Octubre, La Habana'],
      ["304 O'Reilly, Calle O'Reilly #304, La Habana", "304 O'Reilly, Calle O'Reilly #304, La Habana"],
      ['5 Esquinas, Habana 104, La Habana', '5 Esquinas, Habana 104, La Habana'],
      ['402 Cuba, Cuba e/ Obrapía y Lamparilla, La Habana', 'Calle Cuba #402, Cuba e/ Obrapía y Lamparilla, La Habana'],
    ]) {
      expect(cleanStoredAddress(raw), `stored ${raw}`).toBe(out);
      expect(cleanProviderAddress(raw), `provider ${raw}`).toBe(out);
    }
  });

  it('an address the app committed from a provider row shows unchanged when read back from history', () => {
    for (const raw of ['402 Santa Catalina, San Rafael, La Habana, Cuba', '212 Café, Obispo, La Habana, Cuba', '402 Cuba, La Habana, Cuba', '210 Obispo, San Isidro, La Habana']) {
      const committed = cleanProviderAddress(raw);
      expect(cleanStoredAddress(committed), raw).toBe(committed);
    }
  });

  it('picking a stored "212 Café, Obispo" keeps it (usableStoredAddress)', async () => {
    expect(usableStoredAddress('212 Café, Obispo, La Habana', { latitude: 23.1395, longitude: -82.351 })).toBe('212 Café, Obispo, La Habana');
    expect(usableStoredAddress('212 Café, Obispo, La Habana', { latitude: 23.07, longitude: -82.43 })).toBe('212 Café, Obispo, La Habana');
  });

  it('the same text as a provider row is named and addressed the Cuban way', async () => {
    const out = await searchAddressGoogle('cafe 212', supabaseReturning([
      { address: '212 Café, Obispo, La Habana, Cuba', place_name: '212 Café', latitude: 23.1395, longitude: -82.351, matchedCategory: 'street_address' },
    ]));
    expect(out[0]!.place_name).toBe('Calle Café #212');
    expect(out[0]!.address).toBe('Calle Café #212, Obispo, La Habana');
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
      ['402 Cuba, La Habana', 'Calle Cuba #402, La Habana'],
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
  });
});

describe('cross-review round 5 (TG-105): cleaning keeps the house number', () => {
  it('five digits after a street are the house, not a postal code', () => {
    for (const [raw, out] of [
      ['Casa de Ana, Avenida 51 No. 12207, Marianao', 'Casa de Ana, Avenida 51 No. 12207, Marianao'],
      ['Casa de Ana, Avenida 51 12207, Marianao, La Habana 11500, Cuba', 'Casa de Ana, Avenida 51 12207, Marianao, La Habana'],
      ['Casa de Ana, 51 #12207, Marianao', 'Casa de Ana, 51 #12207, Marianao'],
      ['Avenida 51, 12207, Marianao', 'Avenida 51, 12207, Marianao'],
      ['Avenida 51, No. 12207, Marianao', 'Avenida 51, No. 12207, Marianao'],
      ['12207 Avenida 51, Marianao, La Habana 11500', 'Avenida 51 #12207, Marianao, La Habana'],
      // Postal codes still go.
      ['Calle 23, La Habana 10400, Cuba', 'Calle 23, La Habana'],
      ['Calle 23, La Habana, 10400', 'Calle 23, La Habana'],
      ['Santa Catalina 5, 10 de Octubre 10700, La Habana', 'Santa Catalina 5, 10 de Octubre, La Habana'],
      ['Calle B, Reparto Eléctrico 10900, La Habana', 'Calle B, Reparto Eléctrico, La Habana'],
      ['Obispo, San Isidro 10100', 'Obispo, San Isidro'],
    ] as const) {
      expect(cleanStoredAddress(raw), `stored ${raw}`).toBe(out);
      expect(cleanProviderAddress(raw), `provider ${raw}`).toBe(out);
    }
  });

  it('a numbered street with its house is already the Cuban way, not "N STREET"', () => {
    for (const address of [
      '23 No. 1206 e/ 12 y 14, Vedado', '23 #1206 e/ 12 y 14, Vedado', '23 Nº 1206, Vedado', '23 Núm. 1206, Vedado',
      '41 1820 e/ 18 y 20, Playa', '26 B e/ 23 y 25, Nuevo Vedado', '17 esq. K, Vedado', '23 Vedado, La Habana',
      // As our own places write them.
      '80 (K)', '17 (Avenida Casablanca)', '86 / 107 y 109', '62 / 7ma A y 7ma B', '72 & Av. 41', '310 % 31 y 33, La Lisa',
      '6 Oeste entre 14 y 15 Norte', '10 sur', '1 Avenida', '98 No. 703 bajos entre 7ma y 7ma A, Playa',
    ]) {
      expect(cleanStoredAddress(address), `stored ${address}`).toBe(address);
      expect(cleanProviderAddress(address), `provider ${address}`).toBe(address);
    }
    // Google's order still turns around.
    expect(cleanProviderAddress('402 Cuba e/ Obrapía y Lamparilla, La Habana')).toBe('Calle Cuba #402 e/ Obrapía y Lamparilla, La Habana');
    expect(cleanProviderAddress('402 5ta Avenida, Miramar, La Habana')).toBe('Calle 5ta Avenida #402, Miramar, La Habana');
    expect(cleanProviderAddress('358 Av. 23, La Habana')).toBe('Av. 23 #358, La Habana');
    expect(cleanProviderAddress('250 C. Jesús María, La Habana')).toBe('Calle Jesús María #250, La Habana');
    expect(cleanProviderAddress('173 Cjón. del Aguacate, Camagüey')).toBe('Cjón. del Aguacate #173, Camagüey');
    expect(cleanProviderAddress('12 Nueva, Holguín')).toBe('Calle Nueva #12, Holguín');
    expect(cleanProviderAddress('2 Norte América, Holguín')).toBe('2 Norte América, Holguín');
  });

  it('a venue called by a number keeps its name; the number of its own house is none', () => {
    expect(cleanResultName('1830', 'Malecón y 22, La Habana, Cuba', 'restaurant')).toBe('1830');
    expect(cleanResultName('402', '402 Cuba, La Habana, Cuba', 'store')).toBe('');
    expect(cleanResultName('9', 'Calle 23, La Habana', 'restaurant')).toBe('');
    expect(cleanResultName('1830', '1830, La Habana', 'street_address')).toBe('');
  });

  it('numberedAddress gives the part the street line cannot rebuild', () => {
    expect(numberedAddress('Calle Cuba #402, La Habana')).toEqual({ text: 'Calle Cuba #402', hasCrossStreets: false });
    expect(numberedAddress('402 Cuba, La Habana, Cuba')).toEqual({ text: 'Calle Cuba #402', hasCrossStreets: false });
    expect(numberedAddress('Avenida 51, 12207, Marianao')).toEqual({ text: 'Avenida 51, 12207', hasCrossStreets: false });
    expect(numberedAddress('Calle 23 No. 100 e/ L y M, Vedado')).toEqual({ text: 'Calle 23 No. 100 e/ L y M', hasCrossStreets: true });
    expect(numberedAddress('No. 12204, Avenida 51, Marianao')).toEqual({ text: 'No. 12204, Avenida 51', hasCrossStreets: false });
    expect(numberedAddress('Avenida 5ta e/ 18 y 20 #3038')).toEqual({ text: 'Avenida 5ta e/ 18 y 20 #3038', hasCrossStreets: true });
    for (const label of ['Calle 23, Vedado', 'Avenida 51', '23 y 12', '10 de Octubre', 'Hotel Boutique Malecón 663', 'Casa de Ana, Calle 23 #100', 'Cerca de 190 e/ A y B', '']) {
      expect(numberedAddress(label), label).toBeNull();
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

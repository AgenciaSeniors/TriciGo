import { describe, expect, it } from 'vitest';
import { composeStructuredAddress, searchAddressGoogle } from '../geo';
import { addressLostItsStreet, cleanAddressText, cleanResultName } from '../addressText';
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
    expect(out[0]!.address).toBe('La Habana');
    expect(out[0]!.full_address).toBe('La Habana');
    expect(out[0]!.place_name).toBe('Café Fortuna');
    expect(out[0]!.addressNeedsStreet).toBe(true);
    expect(JSON.stringify(out)).not.toMatch(/\+X45/);
  });

  it('drops a row that is only a Plus code', async () => {
    const out = await searchAddressGoogle('4jg2', supabaseReturning([
      { address: '4JG2+X45', place_name: '4JG2+X45', latitude: 23.13, longitude: -82.39 },
      { address: '4MP2+X42, La Habana 10100, Cuba', place_name: '4MP2+X42', latitude: 23.14, longitude: -82.38 },
    ]));
    expect(out.map((r) => r.place_name)).toEqual(['La Habana']);
    expect(out[0]!.address).toBe('La Habana');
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
    const { usableStoredAddress } = await import('../addressSearch');
    // A Plus code near a preset: the "Cerca de" sentinel the ride backstop (00539) upgrades.
    expect(usableStoredAddress('4JG2+X45, La Habana, Cuba', { latitude: 23.13, longitude: -82.39 })).toMatch(/^Cerca de /);
    // Far from every preset: the cleaned town, never the code.
    expect(usableStoredAddress('4JG2+X45, Baracoa, Cuba', { latitude: 20.35, longitude: -74.5 })).toBe('Baracoa');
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
    expect(cleanAddressText("304 O'Reilly, Calle O'Reilly #304, La Habana")).toBe("304 O'Reilly, Calle O'Reilly #304, La Habana");
    expect(cleanAddressText('5 Esquinas, Habana 104, La Habana, Cuba')).toBe('5 Esquinas, Habana 104, La Habana');
    // An address alone still reads the Cuban way.
    expect(cleanAddressText('402 Cuba, La Habana, Cuba')).toBe('Calle Cuba #402, La Habana');
  });

  it('R3: a Plus code followed by a street keeps the street', async () => {
    const raw = '4JG2+X45, Calle 100, La Habana 10100, Cuba';
    expect(addressLostItsStreet(raw)).toBe(false);
    const { usableStoredAddress } = await import('../addressSearch');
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
    const { usableStoredAddress } = await import('../addressSearch');
    expect(usableStoredAddress('4JG2+X45, La Habana, Cuba', { latitude: 23.1355, longitude: -82.3828 })).toMatch(/^Cerca de /);
  });
});

// Cross-review round 2 (TG-105): the text marks ("a digit is a street") failed
// both ways. A municipality, a province or a neighbourhood is never a street;
// everything else after the first segment is.
describe('cross-review round 2 (TG-105)', () => {
  it('R1: a municipality with a number is no street: "402 Santa Catalina, 10 de Octubre" reads the Cuban way', async () => {
    expect(cleanAddressText('402 Santa Catalina, 10 de Octubre, La Habana, Cuba')).toBe('Calle Santa Catalina #402, 10 de Octubre, La Habana');
    expect(cleanAddressText('402 Santa Catalina, Diez de Octubre, La Habana')).toBe('Calle Santa Catalina #402, Diez de Octubre, La Habana');
    expect(cleanAddressText('15 Calzada, Plaza de la Revolución, La Habana')).toBe('Calzada #15, Plaza de la Revolución, La Habana');
    expect(cleanAddressText('305 Calle B, Cerro, La Habana')).toBe('Calle B #305, Cerro, La Habana');
    expect(cleanAddressText('12 Martí, San Juan y Martínez, Pinar del Río')).toBe('Calle Martí #12, San Juan y Martínez, Pinar del Río');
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
    const { usableStoredAddress } = await import('../addressSearch');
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
    const { usableStoredAddress } = await import('../addressSearch');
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
    expect(cleanAddressText('402 Santa Catalina, San Rafael, La Habana, Cuba')).toBe('Calle Santa Catalina #402, San Rafael, La Habana');
    expect(cleanAddressText('210 Obispo, San Isidro, La Habana, Cuba')).toBe('Calle Obispo #210, San Isidro, La Habana');
    expect(cleanAddressText('58 Lealtad, Cayo Hueso, Centro Habana, La Habana')).toBe('Calle Lealtad #58, Cayo Hueso, Centro Habana, La Habana');
    expect(cleanAddressText('7 Calle B, Jesús María, Habana Vieja')).toBe('Calle B #7, Jesús María, Habana Vieja');
  });

  it('R1: a name written in front of a numbered or corner street line is still a name', () => {
    expect(cleanAddressText("304 O'Reilly, Calle O'Reilly #304, La Habana")).toBe("304 O'Reilly, Calle O'Reilly #304, La Habana");
    expect(cleanAddressText('5 Esquinas, Habana 104, La Habana')).toBe('5 Esquinas, Habana 104, La Habana');
    expect(cleanAddressText('402 Cuba, Cuba e/ Obrapía y Lamparilla, La Habana')).toBe('Calle Cuba #402, Cuba e/ Obrapía y Lamparilla, La Habana');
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
      const head = cleanAddressText(address).split(',')[0];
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

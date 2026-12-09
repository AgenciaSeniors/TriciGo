import { describe, expect, it } from 'vitest';
import { composeStructuredAddress, searchAddressGoogle } from '../geo';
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

import { describe, expect, it } from 'vitest';
import { selectSearchRows, type SearchRow } from '../searchRowSelection';

// QA R7-02: a place the rider had visited showed twice in the search, once
// as the recent row and once as the search result. The cases marked R1-01 and
// R1-02 come from the plan review: a merge must never hide the searched place
// and must never fold two different places into one.

// Around El Capitolio; 0.0001° of latitude ≈ 11 m.
const LAT = 23.1352;
const LNG = -82.3597;

function at(metersNorth: number): { latitude: number; longitude: number } {
  return { latitude: LAT + metersNorth / 111_320, longitude: LNG };
}

const recent = (address: string, m = 0): SearchRow => ({ address, ...at(m), priority: 3, source: 'recent' });
const saved = (address: string, m = 0): SearchRow => ({ address, ...at(m), priority: 2, source: 'saved' });
const poi = (displayName: string, m = 0, address = `${displayName}, La Habana`): SearchRow => ({
  address,
  displayName,
  ...at(m),
  priority: 4,
  source: 'poi',
});
const street = (address: string, m = 0): SearchRow => ({ address, ...at(m), priority: 4, source: 'api' });

const labels = (rows: SearchRow[]) => rows.map((r) => `${r.source}:${r.displayName ?? r.address}`);

describe('selectSearchRows', () => {
  it('shows a recent place once, as the search result (R7-02)', () => {
    const rows = [
      recent('Capitolio Nacional de Cuba., 66 Cienfuegos, La Habana 10200'),
      poi('Capitolio Nacional de Cuba.', 10),
    ];
    expect(labels(selectSearchRows(rows, 6))).toEqual(['poi:Capitolio Nacional de Cuba.']);
  });

  it('never hides the searched place behind the history cap (R1-01)', () => {
    const rows = [
      recent('Hotel Alfa, Vedado', 400),
      recent('Hotel Beta, Vedado', 800),
      recent('Hotel Gamma, Vedado', 1200),
      poi('Hotel Gamma', 1205),
      poi('Hotel Delta', 1600),
    ];
    const visible = labels(selectSearchRows(rows, 6));
    expect(visible.filter((l) => l.includes('Gamma'))).toEqual(['poi:Hotel Gamma']);
    expect(visible).toContain('poi:Hotel Delta');
  });

  it('keeps two close places with similar names apart (R1-02)', () => {
    const rows = [recent('Bar 21, Vedado'), poi('Bar 23', 30)];
    expect(labels(selectSearchRows(rows, 6))).toEqual(['recent:Bar 21, Vedado', 'poi:Bar 23']);
  });

  it('keeps a hotel and the street of its entrance', () => {
    const rows = [poi('Hotel Bruzón'), street('Calle 25, Plaza', 5)];
    expect(labels(selectSearchRows(rows, 6))).toEqual(['poi:Hotel Bruzón', 'api:Calle 25, Plaza']);
  });

  it('keeps a corner and the hotel on it', () => {
    const rows = [recent('Calle 21 y O, Vedado'), poi('Hotel Nacional de Cuba', 30)];
    expect(labels(selectSearchRows(rows, 6))).toEqual(['recent:Calle 21 y O, Vedado', 'poi:Hotel Nacional de Cuba']);
  });

  it('keeps two places with the same name 150 m apart', () => {
    const rows = [recent('Cafetería El Rápido, Centro Habana'), poi('Cafetería El Rápido', 150)];
    expect(selectSearchRows(rows, 6)).toHaveLength(2);
  });

  it('keeps a history row whose search result the cap cuts', () => {
    const rows = [
      saved('Casa de Ana, Playa', 2000),
      poi('Museo A', 500),
      poi('Museo B', 1000),
      poi('Museo C', 1500),
      poi('Casa de Ana', 2010),
    ];
    // cap 3: the saved row and two search rows; "Casa de Ana" as a POI is cut,
    // so the saved row is the only way to see that place.
    expect(labels(selectSearchRows(rows, 3))).toEqual(['saved:Casa de Ana, Playa', 'poi:Museo A', 'poi:Museo B']);
  });

  it('keeps the whole history when there are no search results', () => {
    const rows = [recent('Uno, Vedado', 0), recent('Dos, Vedado', 500), recent('Tres, Vedado', 1000)];
    expect(selectSearchRows(rows, 6)).toHaveLength(3);
  });

  it('still merges two history rows of the same place', () => {
    const rows = [saved('Casa, Calle 23 #456, Vedado'), recent('Casa, Calle 23 #456, Vedado', 5)];
    expect(labels(selectSearchRows(rows, 6))).toEqual(['saved:Casa, Calle 23 #456, Vedado']);
  });
});

// TG-105, cross-review round 5: two addresses share most of their words.
describe('selectSearchRows keeps two different addresses (TG-105)', () => {
  it('in the history and in the search results', () => {
    for (const [a, b] of [
      ['Calle 23 #100, Vedado, La Habana', 'Calle 23 #110, Vedado, La Habana'],
      ['Casa de Ana, Calle 23 #100, Vedado', 'Casa de Pepe, Calle 23 #110, Vedado'],
      ['Calle 21 y L, Vedado', 'Calle 23 y L, Vedado'],
      ['Calle 23, Vedado', 'Calle 23 #100, Vedado'],
    ] as const) {
      expect(labels(selectSearchRows([recent(a), recent(b, 11)], 6))).toEqual([`recent:${a}`, `recent:${b}`]);
      expect(labels(selectSearchRows([street(a), street(b, 11)], 6))).toEqual([`api:${a}`, `api:${b}`]);
      expect(labels(selectSearchRows([poi(a), poi(b, 11)], 6))).toEqual([`poi:${a}`, `poi:${b}`]);
    }
  });

  it('and still shows one address written two ways once', () => {
    expect(labels(selectSearchRows([recent('Calle 23 #100, Vedado'), recent('Calle 23 No. 100 e/ L y M, Vedado', 11)], 6)))
      .toEqual(['recent:Calle 23 #100, Vedado']);
  });
});

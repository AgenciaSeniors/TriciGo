import { describe, expect, it } from 'vitest';
import { searchRowKeys, selectSearchRows, visibleRowCap, type SearchRow } from '../searchRowSelection';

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

// TG-105 cleans what a row shows. The list merges by the text that came, so it
// keeps the rows it kept before.
describe('selectSearchRows compares the text that came (TG-105)', () => {
  const cleaned = (row: SearchRow, address: string, displayName?: string): SearchRow => ({
    ...row, address, displayName, source: displayName ? 'poi' : 'api', received: { address: row.address, displayName: row.displayName },
  });

  it('two Plus codes that now read the same are still two points', () => {
    const rows = [poi('4JG2+X45', 0, '4JG2+X45, La Habana'), poi('4JG3+X47', 60, '4JG3+X47, La Habana')];
    const shown = rows.map((r) => cleaned(r, 'Cerca de Vedado'));
    expect(selectSearchRows(rows, 6)).toHaveLength(2);
    expect(selectSearchRows(shown, 6)).toEqual(shown);
  });

  it('a number that stopped being a name does not become a street that swallows another', () => {
    const rows = [poi('230', 0, '230, La Habana'), street('230 y 15, La Habana', 20)];
    const shown = [cleaned(rows[0]!, '230, La Habana'), rows[1]!];
    expect(selectSearchRows(rows, 6)).toHaveLength(2);
    expect(selectSearchRows(shown, 6)).toEqual(shown);
  });

  it('a place of the history shows once, kept with the text of before or of after', () => {
    const house = cleaned(poi('402 Cuba', 10), 'Calle Cuba #402, La Habana', 'Calle Cuba #402');
    for (const kept of ['402 Cuba, La Habana', 'Calle Cuba #402, Cuba e/ Obrapía y Lamparilla, La Habana Vieja']) {
      expect(selectSearchRows([recent(kept), house], 6), kept).toEqual([house]);
    }
    expect(selectSearchRows([recent('Calle Cuba #404, La Habana'), house], 6)).toHaveLength(2);
  });
});

describe('visibleRowCap (TG-408)', () => {
  const found = Array.from({ length: 6 }, (_, i) => poi(`Lugar ${i}`, i * 500));

  it.each([
    ['no history', 0, 6],
    ['one match in the history', 1, 7],
    ['two', 2, 8],
    ['more than the history slots', 5, 8],
  ])('a national search gives the history its own rows: %s', (_, count, cap) => {
    const history = Array.from({ length: count }, (__, i) => recent(`Reciente ${i}`, 10_000 + i * 500));
    const rows = [...history, ...found];
    expect(visibleRowCap(rows, 'reparto bahia', true)).toBe(cap);
    // Every row the search chose is on the list, the reserved last one too.
    expect(selectSearchRows(rows, cap).filter((row) => row.source === 'poi')).toHaveLength(6);
  });

  it('keeps the length of the list with an origin in Cuba or with history alone', () => {
    expect(visibleRowCap([recent('Reciente'), ...found], 'hotel nacional', false)).toBe(6);
    expect(visibleRowCap([recent('Reciente'), ...found], 'hotel nacional habana', false)).toBe(8);
    expect(visibleRowCap([recent('Uno'), recent('Dos', 500)], 'calle nueva larga', true)).toBe(6);
    expect(visibleRowCap([], 'hotel', true)).toBe(6);
  });
});

describe('searchRowKeys', () => {
  it('gives each row its own key: same door, and completions without a point', () => {
    const completion = (address: string): SearchRow => ({ address, latitude: NaN, longitude: NaN, needsResolution: true, priority: 4, source: 'poi' });
    const rows = [poi('Bar Uno'), poi('Tienda Uno'), recent('Bar Uno, Vedado'), completion('Línea e/ L'), completion('Línea e/ M')];
    const keys = searchRowKeys(rows);
    expect(new Set(keys).size).toBe(rows.length);
    // The key of a row does not depend on the rows of other places around it.
    expect(searchRowKeys([poi('Otro', 900), rows[3]!])[1]).toBe(keys[3]);
  });
});

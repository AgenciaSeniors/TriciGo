import { describe, expect, it } from 'vitest';
import { categoryQueryCategories, filterCategoryQueryResults } from '../categoryQuery';
import { isSamePlace, withoutPlacesShown } from '../samePlace';
import { searchResultEmoji } from '../addressSearch';

// TG-105, part 2. The rows are the ones of the 6/12 capture of "Bancos"
// (pas2/12) and of the repeated "23 y 12" (pas/11, pas/02).

describe('categoryQueryCategories', () => {
  it('reads each quick search of the rider sheet, singular, plural and accents', () => {
    expect(categoryQueryCategories('banco')).toEqual(new Set(['bank']));
    expect(categoryQueryCategories('  Bancos ')).toEqual(new Set(['bank']));
    expect(categoryQueryCategories('cafetería')).toEqual(new Set(['cafe']));
    expect(categoryQueryCategories('Terminal de Ómnibus')).toEqual(new Set(['transport']));
    expect(categoryQueryCategories('restaurante')).toEqual(new Set(['restaurant', 'paladar']));
    for (const term of ['hospital', 'farmacia', 'hotel', 'parque']) {
      expect(categoryQueryCategories(term)).not.toBeNull();
    }
  });

  it('leaves any other query alone', () => {
    expect(categoryQueryCategories('banco de sangre')).toBeNull();
    expect(categoryQueryCategories('Banco Metropolitano')).toBeNull();
    expect(categoryQueryCategories('blanco')).toBeNull();
    expect(categoryQueryCategories('')).toBeNull();
    expect(categoryQueryCategories(null)).toBeNull();
  });

  // Codex R3 on #1467: the words were the keys of a plain object, so a query
  // that names one of its inherited properties read a function and threw.
  it('is null for a query that names a property every object has, and never throws', () => {
    for (const word of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', 'isPrototypeOf', 'Constructor ']) {
      expect(() => categoryQueryCategories(word)).not.toThrow();
      expect(categoryQueryCategories(word)).toBeNull();
    }
  });
});

describe('filterCategoryQueryResults', () => {
  const rows = [
    { name: 'Banco Central de Cuba', tricigoCategory: 'bank', category: 'bank' },
    { name: 'Banco de Crédito y Comercio', tricigoCategory: 'bank', category: 'bank' },
    { name: 'Banco de Sangre Provincial', tricigoCategory: null, category: 'health' },
    { name: 'Banco Financiero Internacional', tricigoCategory: 'bank', category: 'finance' },
    { name: 'Banco de Sangre Municipal', tricigoCategory: 'hospital', category: 'hospital' },
    { name: 'Blanco e/ Virtudes', tricigoCategory: null, category: 'street' },
  ];

  it('keeps only the banks for "banco", in their order', () => {
    expect(filterCategoryQueryResults(rows, 'banco').map((r) => r.name)).toEqual([
      'Banco Central de Cuba',
      'Banco de Crédito y Comercio',
      'Banco Financiero Internacional',
    ]);
  });

  it('leaves a query that is not only a category word as it came', () => {
    expect(filterCategoryQueryResults(rows, 'banco de sangre')).toEqual(rows);
  });

  // Codex on #1467: what is listed in a category search respects the
  // category, the case with no row of it included. The places of other
  // kinds that came back by name ("Banco de Sangre Municipal") stay out.
  it('with no row of the category keeps nothing', () => {
    const noBank = rows.filter((r) => r.tricigoCategory !== 'bank');
    expect(filterCategoryQueryResults(noBank, 'banco')).toEqual([]);
  });

  it('leaves the rows as they came for a query that names an inherited property', () => {
    for (const word of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(filterCategoryQueryResults(rows, word)).toEqual(rows);
    }
  });
});

describe('searchResultEmoji of a blood bank', () => {
  it('is a health place, not a bank', () => {
    expect(searchResultEmoji({ place_name: 'Banco de Sangre Provincial', category: 'health', address: 'La Habana' })).toBe('🏥');
    expect(searchResultEmoji({ place_name: 'Banco Metropolitano', category: '', address: 'La Habana' })).toBe('🏦');
  });
});

describe('isSamePlace', () => {
  const recent = { address: '23 y 12, 4JG2+X45, La Habana', latitude: 23.13921, longitude: -82.39537 };

  it('is the same place with the same clean text a few metres away', () => {
    expect(isSamePlace(recent, { address: '23 y 12, La Habana', latitude: 23.13925, longitude: -82.3954 })).toBe(true);
    expect(isSamePlace(recent, { address: '23 Y 12 ,  la habana', latitude: 23.13921, longitude: -82.39537 })).toBe(true);
  });

  it('is never the same place by distance alone', () => {
    const a = { address: 'Calle 23 #100, Vedado, La Habana', latitude: 23.1400, longitude: -82.3900 };
    const b = { address: 'Calle 23 #110, Vedado, La Habana', latitude: 23.14009, longitude: -82.3900 };
    expect(isSamePlace(a, b)).toBe(false);
  });

  it('is never the same place by text alone', () => {
    const far = { address: '23 y 12, La Habana', latitude: 23.1500, longitude: -82.3954 };
    expect(isSamePlace(recent, far)).toBe(false);
  });

  it('is not the same place without a real point', () => {
    expect(isSamePlace(recent, { address: '23 y 12, La Habana', latitude: NaN, longitude: NaN })).toBe(false);
    expect(isSamePlace({ ...recent, latitude: 0, longitude: 0 }, { address: '23 y 12, La Habana', latitude: 0, longitude: 0 })).toBe(false);
  });

  it('withoutPlacesShown drops only the rows already shown', () => {
    const predictions = [
      { address: '23 y 12, La Habana', latitude: 23.13925, longitude: -82.3954 },
      { address: 'Hotel Nacional, La Habana', latitude: 23.1430, longitude: -82.3830 },
    ];
    expect(withoutPlacesShown(predictions, [recent]).map((p) => p.address)).toEqual(['Hotel Nacional, La Habana']);
  });
});

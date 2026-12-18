import { describe, expect, it } from 'vitest';
import { SEARCH_CATEGORIES } from '../searchCategories';
import { categoryQueryCategories } from '../categoryQuery';

describe('shared category shortcuts', () => {
  it('preserves the rider order and Spanish queries in every UI language', () => {
    expect(SEARCH_CATEGORIES).toEqual([
      { key: 'hospitals', term: 'hospital' },
      { key: 'pharmacies', term: 'farmacia' },
      { key: 'restaurants', term: 'restaurante' },
      { key: 'hotels', term: 'hotel' },
      { key: 'parks', term: 'parque' },
      { key: 'terminals', term: 'terminal de ómnibus' },
      { key: 'banks', term: 'banco' },
      { key: 'cafes', term: 'cafetería' },
    ]);
    for (const { term } of SEARCH_CATEGORIES) expect(categoryQueryCategories(term)).not.toBeNull();
  });
});

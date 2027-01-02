import { describe, expect, it } from 'vitest';
import { capSearchResults, rankSearchResults, searchResultCap } from '../addressSearch';
import { dedupeSearchResults } from '../geo';

// QA round 7 (2026-11-22): R6-01 happened again. Our best local row can be
// deduped away by a provider row of the same place; the provider row (a zone)
// then ranks past the cap and neither is shown.

interface Row {
  place_name: string;
  address?: string;
  latitude: number;
  longitude: number;
  source?: string;
  category?: string;
  matchedCategory?: string;
  specificity?: number;
}

describe('capSearchResults: the row that absorbed ours (R6-01, round 7)', () => {
  const at = (place_name: string, latitude: number, longitude: number): Row => ({ place_name, latitude, longitude });
  const ranked = [
    at('Alfa', 21.52, -77.78),
    at('Beta', 23.03, -81.53),
    at('Gamma', 23.04, -81.57),
    at('Delta', 23.13, -82.34),
    at('Epsilon', 23.14, -82.35),
    at('Zeta', 23.03, -81.54),
    at('Reparto Bahía', 23.1441, -82.3099), // provider row of the same place, outside the cap
  ];
  const ours = at('Reparto Bahia', 23.1425, -82.3104); // deduped away, ~180 m from it

  it('national search: the ranked row that stands for our deduped best row takes the last slot', () => {
    const out = capSearchResults(ranked, 6, [ours, ranked[1]!], true);
    expect(out).toHaveLength(6);
    expect(out.slice(0, 5)).toEqual(ranked.slice(0, 5));
    expect(out[5]).toBe(ranked[6]);
  });

  it('nothing moves when the row that stands for ours is already inside the cap', () => {
    const inside = [ranked[6]!, ...ranked.slice(0, 6)];
    expect(capSearchResults(inside, 6, [ours], true)).toEqual(inside.slice(0, 6));
  });

  it('a far row with the same name does not stand for ours', () => {
    const far = [...ranked.slice(0, 6), at('Reparto Bahía', 21.52, -77.78)];
    expect(capSearchResults(far, 6, [ours], true)).toEqual(far.slice(0, 6));
  });

  it('a near row with an unrelated name does not stand for ours', () => {
    const unrelated = [...ranked.slice(0, 6), at('Policlínico Docente', 23.1426, -82.3105)];
    expect(capSearchResults(unrelated, 6, [ours], true)).toEqual(unrelated.slice(0, 6));
  });
});

describe('search merge replay with the real "reparto bahia" rows (R6-01, round 7)', () => {
  // google_places_cache, national key, 2026-11-22.
  const google: Row[] = [
    { source: 'google', place_name: 'Reparto Bahía', address: 'Reparto Antonio Güiteras, La Habana', latitude: 23.1440833, longitude: -82.3099154, specificity: 0.95, matchedCategory: 'sublocality', category: 'sublocality' },
    { source: 'google', place_name: 'Reparto Bahia Habana del este', address: 'G6C9+PG4, Camagüey', latitude: 21.521757, longitude: -77.781167, specificity: 0.95, matchedCategory: 'apartment_building', category: 'apartment_building' },
  ];
  // search_pois_smart('reparto bahia', NULL, NULL, 30000, 6), in server order.
  const pois: Row[] = ([
    ['Reparto Bahia', 'Habana del Este, La Habana', 23.1425, -82.3104],
    ['Chef Bahía', 'Calle 129, Matanzas', 23.0388, -81.5349],
    ['Villa BahÍA Real', 'Calle 196, Matanzas', 23.0481, -81.5756],
    ['BAHIA Rooftop', '402 Oficios, La Habana Vieja, La Habana', 23.1339, -82.3482],
    ['Hostal Morro_Bahia', 'genios 57, La Habana Vieja, La Habana', 23.143, -82.3573],
    ['El Bahía', 'Peñas altas, Matanzas', 23.0385, -81.538],
  ] as const).map(([place_name, address, latitude, longitude]) => ({
    source: 'cuba_pois', place_name, address, latitude, longitude, category: 'other',
  }));

  it('shows a Habana del Este "Reparto Bahía" within the visible results', () => {
    const deduped = dedupeSearchResults(google, pois);
    const ranked = rankSearchResults([...google, ...deduped] as never[], 'reparto bahia', null as never, []) as Row[];
    const out = capSearchResults(ranked, searchResultCap('reparto bahia'), pois, true);
    const habanaDelEste = out.filter((r) => /reparto bah[ií]a$/i.test(r.place_name) && r.longitude < -82);
    expect(habanaDelEste).toHaveLength(1);
  });
});

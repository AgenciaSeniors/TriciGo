import { describe, expect, it } from 'vitest';
import { capSearchResults, rankSearchResults, searchResultCap } from '../addressSearch';
import { dedupeSearchResults } from '../geo';

// TG-43 (2027-01-01): from Havana, "reparto bahia" showed six places with "Bahía" in their name and not the
// neighbourhood. Google's zone row absorbs ours, loses points for being a zone and falls past the cap.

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

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };

// google_places_cache, key "23.14,-82.36", and search_pois_smart from El Capitolio, both read on 2027-01-01.
const google: Row[] = [
  { source: 'google', place_name: 'Reparto Bahía', address: 'Reparto Antonio Güiteras, La Habana', latitude: 23.1440833, longitude: -82.3099154, specificity: 0.95, matchedCategory: 'sublocality_level_1', category: 'sublocality_level_1' },
  { source: 'google', place_name: 'Reparto Bahia Habana del este', address: 'Cerca de Camagüey', latitude: 21.521757, longitude: -77.781167, specificity: 0.95, matchedCategory: 'establishment', category: 'establishment' },
];
const ours: Row[] = ([
  ['Reparto Bahia', 23.1425, -82.3103],
  ['BAHIA Rooftop', 23.1339, -82.3482],
  ['Hostal Morro_Bahia', 23.143, -82.3573],
  ['Restaurante La Bahia', 23.144, -82.3579],
  ['Bahia', 23.1414, -82.3488],
  ['Policlínico del Bahía', 23.1477, -82.3052],
  ['Cafe Bahia', 23.121, -82.4178],
  ['Reparto Nuñez', 23.0888, -82.3151],
] as const).map(([place_name, latitude, longitude]) => ({ source: 'supabase', place_name, latitude, longitude, category: 'other' }));

const list = (query: string, pois: Row[], provider: Row[] = google): string[] => {
  const ranked = rankSearchResults([...provider, ...dedupeSearchResults(provider, pois)] as never[], query, CAPITOLIO) as Row[];
  return capSearchResults(ranked, searchResultCap(query), pois, false, query).map((r) => r.place_name);
};

describe('a place written by its whole name stays in the list', () => {
  it.each(['reparto bahia', 'Reparto Bahía', '  REPARTO   bahía '])('%s, from El Capitolio', (query) => {
    const out = list(query, ours);
    expect(out).toContain('Reparto Bahía');
    expect(out).toHaveLength(6);
  });

  it('half a name changes nothing: the list is only cut', () => {
    const query = 'bahi';
    const ranked = rankSearchResults([...google, ...dedupeSearchResults(google, ours)] as never[], query, CAPITOLIO) as Row[];
    expect(list(query, ours)).toEqual(ranked.slice(0, searchResultCap(query)).map((r) => r.place_name));
  });

  it('the word of a category is not the name of a place', () => {
    const far = { source: 'supabase', place_name: 'Parque', latitude: 23.06, longitude: -82.25, category: 'other' };
    const near = Array.from({ length: 8 }, (_, i) => ({ source: 'supabase', place_name: `Parque ${i}`, latitude: 23.135 + i / 1000, longitude: -82.36, category: 'park' }));
    const ranked = [...near, far];
    expect(capSearchResults(ranked, 6, [far, ...near], false, 'parque')).toEqual(near.slice(0, 6));
  });
});

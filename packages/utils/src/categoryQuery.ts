// ============================================================
// TG-105 (part 2): a search that is only the word of a category.
//
// "Bancos" in the rider's search sheet searches "banco", and every source
// answers it by NAME: Google returned "Banco de Sangre Provincial" and
// "Banco de Sangre Municipal", the street search returned the street
// "Blanco" (fuzzy), and search_pois_smart ranks a place whose name starts
// with the word above a bank whose name does not say it (BANDEC, BPA).
//
// When the query is nothing but the word of a category, the rider asked for
// that kind of place: the list keeps the rows whose category is that one,
// and drops streets and places of any other kind. A row's category is its
// `tricigoCategory`: search_pois_smart's effective category for our places,
// and Google's own type mapped by mapExternalCategoryToTricigo. Any other
// query ("banco de sangre", "Banco Metropolitano Obispo") is left alone.
// ============================================================

import { stripAccents } from './fuzzyMatch';
import type { TricigoCategory } from './geo';

/**
 * The categories each category word asks for, singular and plural. The
 * keys are lowercase and without accents; the quick searches of the rider's
 * search sheet (SEARCH_CATEGORIES) send the singular.
 */
const CATEGORY_WORDS: Readonly<Record<string, readonly TricigoCategory[]>> = {
  hospital: ['hospital'],
  hospitales: ['hospital'],
  farmacia: ['pharmacy'],
  farmacias: ['pharmacy'],
  restaurante: ['restaurant', 'paladar'],
  restaurantes: ['restaurant', 'paladar'],
  hotel: ['hotel'],
  hoteles: ['hotel'],
  parque: ['park'],
  parques: ['park'],
  'terminal de omnibus': ['transport'],
  'terminales de omnibus': ['transport'],
  banco: ['bank'],
  bancos: ['bank'],
  cafeteria: ['cafe'],
  cafeterias: ['cafe'],
};

function normalizeQuery(query: string): string {
  return stripAccents(query.toLowerCase()).replace(/\s+/g, ' ').trim();
}

/** The categories a query asks for when it is only a category word, else null. */
export function categoryQueryCategories(query: string | null | undefined): ReadonlySet<string> | null {
  if (!query) return null;
  const cats = CATEGORY_WORDS[normalizeQuery(query)];
  return cats ? new Set<string>(cats) : null;
}

/**
 * The rows of a category search that are of that category, in their order.
 * Any other query returns the rows as they came. When no row is of the
 * category, the places with any known category stay (never the streets, which
 * have none): an empty list would send the sheet to its last-resort geocoder,
 * which answers by name too.
 */
export function filterCategoryQueryResults<T extends { tricigoCategory?: string | null; category?: string | null }>(
  rows: readonly T[],
  query: string | null | undefined,
): T[] {
  const cats = categoryQueryCategories(query);
  if (!cats) return [...rows];
  const ofCategory = rows.filter((r) => !!r.tricigoCategory && cats.has(r.tricigoCategory));
  if (ofCategory.length > 0) return ofCategory;
  return rows.filter((r) => !!r.tricigoCategory);
}

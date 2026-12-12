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
// and drops streets and places of any other kind, also when no row is of the
// category (Codex on #1467: what is listed in a category search respects the
// category). A row's category is its `tricigoCategory`: search_pois_smart's
// effective category for our places, and Google's own type mapped by
// mapExternalCategoryToTricigo. Any other query ("banco de sangre", "Banco
// Metropolitano Obispo") is left alone.
// ============================================================

import { stripAccents } from './fuzzyMatch';
import type { TricigoCategory } from './geo';

/**
 * The categories each category word asks for, singular and plural. The
 * keys are lowercase and without accents; the quick searches of the rider's
 * search sheet (SEARCH_CATEGORIES) send the singular. A Map and not an
 * object: the query is what the rider typed, and on an object "constructor"
 * or "toString" read an inherited function (Codex R3 on #1467).
 */
const CATEGORY_WORDS: ReadonlyMap<string, readonly TricigoCategory[]> = new Map<string, readonly TricigoCategory[]>([
  ['hospital', ['hospital']],
  ['hospitales', ['hospital']],
  ['farmacia', ['pharmacy']],
  ['farmacias', ['pharmacy']],
  ['restaurante', ['restaurant', 'paladar']],
  ['restaurantes', ['restaurant', 'paladar']],
  ['hotel', ['hotel']],
  ['hoteles', ['hotel']],
  ['parque', ['park']],
  ['parques', ['park']],
  ['terminal de omnibus', ['transport']],
  ['terminales de omnibus', ['transport']],
  ['banco', ['bank']],
  ['bancos', ['bank']],
  ['cafeteria', ['cafe']],
  ['cafeterias', ['cafe']],
]);

function normalizeQuery(query: string): string {
  return stripAccents(query.toLowerCase()).replace(/\s+/g, ' ').trim();
}

/** The categories a query asks for when it is only a category word, else null. */
export function categoryQueryCategories(query: string | null | undefined): ReadonlySet<string> | null {
  if (!query) return null;
  const cats = CATEGORY_WORDS.get(normalizeQuery(query));
  return cats ? new Set<string>(cats) : null;
}

/**
 * The rows of a category search that are of that category, in their order.
 * Any other query returns the rows as they came. With no row of the category
 * the result is empty: a place of another kind, or a street, came back by
 * its name, and that is what the rider did not ask for. Run it on each
 * source BEFORE any dedupe: a copy it would drop must not hide the same
 * place from a source that knows its category.
 */
export function filterCategoryQueryResults<T extends { tricigoCategory?: string | null }>(
  rows: readonly T[],
  query: string | null | undefined,
): T[] {
  const cats = categoryQueryCategories(query);
  if (!cats) return [...rows];
  return rows.filter((r) => !!r.tricigoCategory && cats.has(r.tricigoCategory));
}

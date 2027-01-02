import { haversineDistance, searchResultCap, tokenOverlapRatio } from '@tricigo/utils';

/**
 * The rows the address search dropdown shows, from the history (predictions,
 * saved places, recents: priority 1-3) and the search results (priority 4).
 *
 * QA R7-02: a place the rider had visited showed twice, as the recent row and
 * as the search result, because the dedupe never compared a history row with
 * a POI. The plan review set two limits on fixing it (cross-plan R1-01,
 * R1-02): a merge must never hide the searched place, and word overlap must
 * never fold two different places ("Bar 21" and "Bar 23") into one.
 */

export interface SearchRow {
  address: string;
  /** Set on POI search results; history rows carry none. */
  displayName?: string;
  /** A cross-street completion still needs a point before selection. */
  needsResolution?: boolean;
  latitude: number;
  longitude: number;
  /** 1 prediction, 2 saved, 3 recent, 4 search result. */
  priority: number;
  /** 'poi' for a named search result, 'api' for a street, else a history source. */
  source: string;
  /** A search result as it was before TG-105 cleaned its text. Rows are told apart by it; it is never shown. */
  received?: { address: string; displayName?: string };
}

/** The row with the text it had before TG-105, so the list merges what it merged then. */
function asReceived(row: SearchRow): SearchRow {
  const { received } = row;
  return received ? { ...row, address: received.address, displayName: received.displayName, source: received.displayName ? 'poi' : 'api' } : row;
}

/** History rows kept above the search results while there are any. */
export const HISTORY_SLOTS = 2;

const isHistory = (row: SearchRow) => row.priority < 4;

/**
 * How many rows the dropdown shows (the `cap` of selectSearchRows).
 *
 * TG-408: without an origin in Cuba the search keeps its last slot for our
 * best local row (capSearchResults, QA R6-01), so the history gets slots of
 * its own there. Counted inside the same cap it pushed that row out again and
 * left only a namesake in another province. With an origin the best rows come
 * first and the list keeps its length, unless one of its last rows is the place
 * that the rider wrote by its whole name (TG-510); history alone keeps 6.
 * `historyApart` says which of the two it is.
 */
export function visibleRowCap(rows: readonly SearchRow[], query: string, historyApart: boolean): number {
  const history = rows.filter(isHistory).length;
  if (history === rows.length) return 6;
  return searchResultCap(query) + (historyApart ? Math.min(HISTORY_SLOTS, history) : 0);
}

/**
 * A React key per visible row. A place is its source and its point; a street
 * completion has no point, so it is its text. Two rows can still be the same
 * by that (two businesses at one door), so a repeat gets its number.
 */
export function searchRowKeys(rows: readonly SearchRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const key = `${row.source}-${isTextChoice(row) ? row.address : `${row.latitude}-${row.longitude}`}`;
    const repeats = seen.get(key) ?? 0;
    seen.set(key, repeats + 1);
    return repeats ? `${key}-${repeats}` : key;
  });
}

// Match AddressSearchInput.handleSelectMerged. A missing point would otherwise
// count as zero metres from every place.
function isTextChoice(row: SearchRow): boolean {
  return !!row.needsResolution || !Number.isFinite(row.latitude) || !Number.isFinite(row.longitude);
}

function distanceM(a: SearchRow, b: SearchRow): number {
  return haversineDistance({ latitude: a.latitude, longitude: a.longitude }, { latitude: b.latitude, longitude: b.longitude });
}

/**
 * Two rows of the same group (history with history, search with search) as
 * the dropdown merged them before: under 100 m and with overlapping words,
 * except a POI and a street, which are different things even at the same
 * spot (the entrance of "Hotel Bruzón" is on "Calle 25").
 */
function sameGroupDuplicate(rowA: SearchRow, rowB: SearchRow): boolean {
  const textA = isTextChoice(rowA);
  const textB = isTextChoice(rowB);
  if (textA || textB) return textA && textB && rowA.address === rowB.address;

  const a = asReceived(rowA);
  const b = asReceived(rowB);
  if ((a.source === 'poi') !== (b.source === 'poi')) return false;
  if (distanceM(a, b) >= 100) return false;
  const label = (x: SearchRow) => x.displayName || x.address || '';
  return tokenOverlapRatio(label(a), label(b)) >= 0.3;
}

/** A row's place name: the POI name, else the address up to its first comma, normalized. */
function placeName(row: SearchRow): string {
  const raw = (row.displayName || row.address || '').split(',')[0] ?? '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * A history row and a search result are the same place: under 100 m and the
 * same name. The history may hold the text of before TG-105 or of after it.
 */
export function sameHistoryAndSearchPlace(history: SearchRow, search: SearchRow): boolean {
  if (isTextChoice(history) || isTextChoice(search)) return false;
  const name = placeName(history);
  return name !== '' && [search, asReceived(search)].some((x) => name === placeName(x)) && distanceM(history, search) < 100;
}

/**
 * The visible rows, in order, at most `cap`. With search results the history
 * takes at most HISTORY_SLOTS rows, so what the rider types keeps the rest.
 * A history row whose place is also a visible search result is dropped, and
 * the list is rebuilt: dropping a history row only makes room for search
 * rows, so that search result stays visible and the place shows once.
 */
export function selectSearchRows<T extends SearchRow>(rows: readonly T[], cap: number): T[] {
  const deduped: T[] = [];
  for (const row of rows) {
    const duplicate = deduped.some((d) => isHistory(d) === isHistory(row) && sameGroupDuplicate(d, row));
    if (!duplicate) deduped.push(row);
  }
  deduped.sort((a, b) => a.priority - b.priority);

  let history = deduped.filter(isHistory);
  const search = deduped.filter((row) => !isHistory(row));
  const build = (): T[] =>
    (search.length > 0 ? [...history.slice(0, HISTORY_SLOTS), ...search] : history).slice(0, cap);

  let visible = build();
  for (;;) {
    const visibleSearch = visible.filter((row) => !isHistory(row));
    const repeated = visible.find((row) => isHistory(row) && visibleSearch.some((s) => sameHistoryAndSearchPlace(row, s)));
    if (!repeated) return visible;
    history = history.filter((row) => row !== repeated);
    visible = build();
  }
}

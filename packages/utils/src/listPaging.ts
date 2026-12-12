// ============================================================
// TriciGo — Appending offset pages to a list
// ============================================================

/**
 * `next` after `prev`, leaving out the rows `prev` already shows (same id).
 *
 * Offset pages shift when a row lands on top between two "load more" reads (a
 * ride that just ended, a new movement): the next page then starts with a row
 * already on screen, and a list keyed by id shows it twice. Decide whether
 * another page may follow from the length of the page that came back, not
 * from the length of the merged list, which can be shorter.
 */
export function appendNewById<T extends { id: string }>(prev: readonly T[], next: readonly T[]): T[] {
  const shown = new Set(prev.map((row) => row.id));
  const merged = [...prev];
  for (const row of next) {
    if (shown.has(row.id)) continue;
    shown.add(row.id);
    merged.push(row);
  }
  return merged;
}

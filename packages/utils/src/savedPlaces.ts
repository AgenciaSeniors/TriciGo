// ============================================================
// TriciGo — The rider's fixed places: Casa and Trabajo.
//
// Saved places used to be a flat list where "home" meant "a label that
// contains the word casa". `kind` makes it explicit; the label heuristic
// stays as a fallback for rows saved before the field existed.
// ============================================================

import { stripAccents } from './fuzzyMatch';

export type FixedPlaceKind = 'home' | 'work';

export interface FixedPlaces<T> {
  home?: T;
  work?: T;
  /** Everything that is not the home or the work slot, in original order. */
  others: T[];
}

function kindOf(place: { label: string; kind?: string | null }): FixedPlaceKind | null {
  if (place.kind === 'home' || place.kind === 'work') return place.kind;
  if (place.kind === 'other') return null;
  const label = stripAccents((place.label ?? '').toLowerCase().trim());
  if (/\bcasa\b/.test(label) || label === 'home') return 'home';
  if (/\btrabajo\b/.test(label) || /\boficina\b/.test(label) || label === 'work') return 'work';
  return null;
}

/**
 * Split saved places into the two fixed slots and the rest. An explicit
 * `kind` wins; legacy rows fall back to the label. The first match keeps a
 * slot — duplicates go to `others` so nothing the rider saved disappears.
 */
export function resolveFixedPlaces<T extends { label: string; kind?: string | null }>(
  saved: ReadonlyArray<T>,
): FixedPlaces<T> {
  let home: T | undefined;
  let work: T | undefined;
  const others: T[] = [];
  for (const place of saved) {
    const kind = kindOf(place);
    if (kind === 'home' && !home) home = place;
    else if (kind === 'work' && !work) work = place;
    else others.push(place);
  }
  return { home, work, others };
}

/**
 * The label to show for a saved place (TG-105). A Casa / Trabajo slot whose
 * stored label is empty or the English default ("Home", "Work") shows the
 * slot's name in the app's language; any label the rider wrote ("Casa de
 * mamá", "Oficina") shows as written.
 */
export function savedPlaceLabel(
  place: { label: string; kind?: string | null },
  names: { home: string; work: string },
): string {
  const label = (place.label ?? '').trim();
  const norm = stripAccents(label.toLowerCase());
  if (!label || norm === 'home' || norm === 'work') {
    const kind = kindOf(place);
    if (kind === 'home') return names.home;
    if (kind === 'work') return names.work;
  }
  return label;
}

/**
 * The fixed slot that row `index` holds today in `saved`, by the same rule as
 * `resolveFixedPlaces` (explicit kind, else the label; the first match keeps
 * the slot). `null` for a row in "Otros" or an index out of range.
 */
export function heldFixedSlot<T extends { label: string; kind?: string | null }>(
  saved: ReadonlyArray<T>,
  index: number,
): FixedPlaceKind | null {
  let homeTaken = false;
  let workTaken = false;
  for (let i = 0; i < saved.length; i++) {
    const kind = kindOf(saved[i]!);
    let held: FixedPlaceKind | null = null;
    if (kind === 'home' && !homeTaken) { homeTaken = true; held = 'home'; }
    else if (kind === 'work' && !workTaken) { workTaken = true; held = 'work'; }
    if (i === index) return held;
  }
  return null;
}

/**
 * The `kind` to save after the rider edits a saved place (TG-175).
 * - A chip the rider tapped (`chosen`) wins: picking "Otro" on a legacy
 *   "Casa" is an intentional Otros.
 * - Otherwise an explicit kind stays as it was, `'other'` included.
 * - A legacy row (no kind) that holds a slot gets that slot written down, so
 *   it keeps the shortcut whatever the label says after the edit.
 * - A legacy row that holds no slot (a duplicate "Casa") stays without a
 *   kind: it does not take the slot over, and keeps today's label fallback.
 * - Unless the edit renames it to a label that reads as Casa or Trabajo
 *   ("Oficina"): then it is written as `'other'`, so the label fallback
 *   cannot hand it a shortcut that another row holds, or an empty one. Only a
 *   chip promotes a row (Codex TG175-01).
 */
export function kindAfterEdit(
  original: { label?: string; kind?: string | null },
  held: FixedPlaceKind | null,
  chosen: 'home' | 'work' | 'other' | null,
  newLabel?: string,
): 'home' | 'work' | 'other' | undefined {
  if (chosen) return chosen;
  if (original.kind === 'home' || original.kind === 'work' || original.kind === 'other') return original.kind;
  if (held) return held;
  const renamed = newLabel !== undefined && newLabel.trim() !== (original.label ?? '').trim();
  if (renamed && kindOf({ label: newLabel ?? '' })) return 'other';
  return undefined;
}

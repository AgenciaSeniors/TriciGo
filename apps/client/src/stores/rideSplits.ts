import type { RideSplit } from '@tricigo/types';

/**
 * Adds a split to the list, or merges it into the one with the same id. The
 * requester's own invite result and the realtime INSERT for it both arrive;
 * listed twice, the split would also be subtracted twice from "Tu parte".
 */
export function upsertSplit(splits: RideSplit[], split: RideSplit): RideSplit[] {
  if (!splits.some((s) => s.id === split.id)) return [...splits, split];
  return splits.map((s) => (s.id === split.id ? { ...s, ...stripUndefined(split) } : s));
}

/**
 * The splits as just read from the server, keeping the name and the typed
 * phone the screen already had for each one (the read only carries names).
 */
export function withKnownNames(fresh: RideSplit[], known: RideSplit[]): RideSplit[] {
  const byId = new Map(known.map((s) => [s.id, s] as const));
  return fresh.map((s) => {
    const k = byId.get(s.id);
    if (!k) return s;
    const merged = { ...s, user_name: s.user_name ?? k.user_name, user_phone: s.user_phone ?? k.user_phone };
    return stripUndefined(merged);
  });
}

/**
 * Why an invite failed, for the sheet's message. split_insert refuses the
 * insert with 42501 once the trip has started: the app's copy of the ride can
 * lag the server by a few seconds, so the button may still be on screen.
 */
export function splitInviteErrorKind(err: unknown): 'only_tricicoin' | 'too_late' | 'other' {
  const e = err as { message?: unknown; code?: unknown } | null;
  if (e?.message === 'SPLIT_ONLY_TRICICOIN') return 'only_tricicoin';
  if (e?.code === '42501') return 'too_late';
  return 'other';
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

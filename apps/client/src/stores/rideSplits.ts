import type { RideSplit } from '@tricigo/types';

interface SplitReadState {
  activeRide: { id: string } | null;
  splits: RideSplit[];
}

/**
 * One reader per store, shared by every screen. Only the last read started
 * may land. Store mutations replace rows immutably, so a snapshot lets us
 * preserve inserts, removals and updates made while that read was pending.
 * No retries: every call makes exactly one request.
 *
 * A read still lands after the screen that started it closes: the list lives
 * in the store, and the ride check below is what matters. Dropping it would
 * also drop the older read it superseded, and nothing would refresh the list.
 */
export function createSplitReader(
  getState: () => SplitReadState,
  apply: (splits: RideSplit[]) => void,
) {
  let sequence = 0;
  return {
    invalidate: () => { sequence += 1; },
    read: async (rideId: string, fetch: () => Promise<RideSplit[]>): Promise<void> => {
      if (getState().activeRide?.id !== rideId) return;
      const turn = ++sequence;
      const before = new Map(getState().splits.map((s) => [s.id, s] as const));
      const fresh = await fetch();
      const state = getState();
      if (turn !== sequence || state.activeRide?.id !== rideId) return;

      const current = new Map(state.splits.map((s) => [s.id, s] as const));
      const merged = fresh.filter((s) => !before.has(s.id) || current.has(s.id));
      // A changed row wins over the read, even if that read omitted it. The
      // read still fills what the row lacks: a realtime row has no name.
      for (const split of state.splits) {
        if (before.get(split.id) !== split) {
          const index = merged.findIndex((s) => s.id === split.id);
          if (index === -1) merged.push(split);
          else merged[index] = { ...merged[index], ...stripUndefined(split) };
        }
      }
      apply(withKnownNames(merged, state.splits));
    },
  };
}

/** Mirror a successful add_tip response in the current ride only. */
export function withConfirmedTip<T extends { id: string; tip_amount?: number | null }>(
  ride: T | null,
  rideId: string,
  amount: number,
): T | null {
  return ride?.id === rideId ? { ...ride, tip_amount: (ride.tip_amount ?? 0) + amount } : ride;
}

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

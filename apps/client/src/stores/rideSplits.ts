import type { RideSplit } from '@tricigo/types';

interface SplitReadState {
  activeRide: { id: string; status?: string | null } | null;
  splits: RideSplit[];
}

/**
 * The last read of the splits that landed: of which ride, and whether it started with the ride
 * already closed. A list read before the close may miss an invite accepted and charged after it,
 * so it cannot say what the requester paid (TG-109).
 */
export interface SplitsRead {
  rideId: string;
  closed: boolean;
}

/** A closed ride: its splits do not change any more. */
export function isClosedRide(status: string | null | undefined): boolean {
  return status === 'completed' || status === 'disputed';
}

/**
 * One reader per store, shared by every screen. Only the last read started
 * may land, and each read says whether it did: one dropped for a newer one is
 * no proof that the list is on screen, because the newer one may fail (TG-109). Store mutations replace rows immutably, so a snapshot lets us
 * preserve inserts, removals and updates made while that read was pending.
 * No retries: every call makes exactly one request.
 *
 * A read still lands after the screen that started it closes: the list lives
 * in the store, and the ride check below is what matters. Dropping it would
 * also drop the older read it superseded, and nothing would refresh the list.
 *
 * Comparing the list at the start and at the end does not see a row that
 * arrived and was withdrawn in between, so the store reports each withdrawal
 * (`noteRemoved`) and a read does not bring back one made after it started.
 */
export function createSplitReader(
  getState: () => SplitReadState,
  apply: (splits: RideSplit[], read: SplitsRead) => void,
) {
  let sequence = 0;
  let removals = 0;
  const removedAt = new Map<string, number>();
  return {
    invalidate: () => {
      sequence += 1;
      removedAt.clear();
    },
    noteRemoved: (splitId: string) => {
      removals += 1;
      removedAt.set(splitId, removals);
    },
    read: async (rideId: string, fetch: () => Promise<RideSplit[]>): Promise<boolean> => {
      const ride = getState().activeRide;
      if (ride?.id !== rideId) return false;
      const closed = isClosedRide(ride.status);
      const turn = ++sequence;
      const removalsAtStart = removals;
      const before = new Map(getState().splits.map((s) => [s.id, s] as const));
      const fresh = await fetch();
      const state = getState();
      if (turn !== sequence || state.activeRide?.id !== rideId) return false;

      const current = new Map(state.splits.map((s) => [s.id, s] as const));
      const withdrawnMeanwhile = (id: string) => (removedAt.get(id) ?? 0) > removalsAtStart;
      // A row the store no longer has stays out if it was there when the read
      // started or was withdrawn after that; a row the store has again is kept.
      const merged = fresh.filter((s) =>
        current.has(s.id) || (!before.has(s.id) && !withdrawnMeanwhile(s.id)));
      // A changed row wins over the read, even if that read omitted it, but it
      // cannot take the split back: a realtime acceptance that arrives while
      // the read brings the payment keeps the payment (cross-review R1-01).
      // The read still fills what the row lacks: a realtime row has no name.
      for (const split of state.splits) {
        if (before.get(split.id) !== split) {
          const index = merged.findIndex((s) => s.id === split.id);
          const fromRead = index === -1 ? undefined : merged[index];
          if (!fromRead) merged.push(split);
          else merged[index] = reconcileSplit(fromRead, split);
        }
      }
      apply(withKnownNames(merged, state.splits), { rideId, closed });
      return true;
    },
  };
}

/**
 * The tip that the server says the ride has, in the current ride only. It is a total and never goes down,
 * so an answer that arrives after a newer one changes nothing.
 */
export function withConfirmedTip<T extends { id: string; tip_amount?: number | null }>(
  ride: T | null,
  rideId: string,
  amount: number,
): T | null {
  return ride?.id === rideId ? { ...ride, tip_amount: Math.max(ride.tip_amount ?? 0, amount) } : ride;
}

/**
 * Adds a split to the list, or merges it into the one with the same id. The
 * requester's own invite result and the realtime INSERT for it both arrive;
 * listed twice, the split would also be subtracted twice from "Tu parte".
 */
export function upsertSplit(splits: RideSplit[], split: RideSplit): RideSplit[] {
  if (!splits.some((s) => s.id === split.id)) return [...splits, split];
  return splits.map((s) => (s.id === split.id ? reconcileSplit(s, split) : s));
}

/** How far a split went: 0 invited, 1 accepted, 2 charged (paid or failed). */
function splitProgress(s: Pick<RideSplit, 'accepted_at' | 'paid_at' | 'payment_status'>): number {
  if (s.paid_at || s.payment_status === 'paid' || s.payment_status === 'failed') return 2;
  return s.accepted_at ? 1 : 0;
}

/**
 * A split as a newer copy says, except that it never goes back. On the
 * server an acceptance and a charge are one-way (00612: the invitee accepts
 * once; complete_ride_and_pay marks the charge), so a copy that is behind the
 * known one is a late event or read: it keeps the known acceptance and charge.
 */
export function reconcileSplit(known: RideSplit, incoming: Partial<RideSplit>): RideSplit {
  const merged: RideSplit = { ...known, ...stripUndefined(incoming) };
  if (splitProgress(known) > splitProgress(merged)) {
    merged.accepted_at = known.accepted_at;
    merged.payment_status = known.payment_status;
    merged.amount_trc = known.amount_trc;
    merged.paid_at = known.paid_at;
  } else if (!merged.accepted_at && known.accepted_at) {
    merged.accepted_at = known.accepted_at;
  }
  return merged;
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

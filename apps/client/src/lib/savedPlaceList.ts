import { customerService } from '@tricigo/api';
import type { SavedLocation } from '@tricigo/types';

type Change = (current: SavedLocation[]) => SavedLocation[] | null;

interface Server {
  load(): Promise<{ profileId: string; places: SavedLocation[] }>;
  save(profileId: string, places: SavedLocation[]): Promise<unknown>;
}

interface SavedPlaces {
  /** Null until a read brings them. */
  places: SavedLocation[] | null;
  /** How many changes were saved: each one makes the reads on their way old. */
  saved: number;
}

type ReadResult = { shown: boolean } | { error: unknown };

const samePlace = (a: SavedLocation, b: SavedLocation) =>
  a.label === b.label && a.address === b.address && a.latitude === b.latitude && a.longitude === b.longitude
  && (a.kind ?? null) === (b.kind ?? null) && (a.details ?? null) === (b.details ?? null);

/** How many places `version` and `got` do not have in common, two equal ones counted as two. */
function apart(version: SavedLocation[], got: SavedLocation[]): number {
  const left = [...version];
  const shared = got.filter((place) => {
    const at = left.findIndex((old) => samePlace(old, place));
    return at >= 0 && left.splice(at, 1).length > 0;
  }).length;
  return version.length + got.length - 2 * shared;
}

/**
 * The saved places of one account, as the server last had them, and the changes to them (TG-458).
 *
 * Every change sends the whole list. Worked out from the list on the screen, the second of two
 * changes that crossed on a slow connection undid the first. Here a change waits for the one before
 * it and starts from the list that one left. It never starts from a list nobody read, nor from one
 * in doubt: after a write that failed the server may have it or not, so the next change reads first.
 *
 * Places have no id, so each one gets a key in memory, never stored. An edit keeps it, and so does a
 * place that comes back in a new read, also when that read is ahead of the write's own answer.
 *
 * Two devices at once, or the app and the web, can still undo each other: that needs the server.
 */
export function createSavedPlaceList(server: Server) {
  let state: SavedPlaces = { places: null, saved: 0 };
  let profileId = '';
  const listeners = new Set<() => void>();
  const show = (next: SavedPlaces) => {
    state = next;
    listeners.forEach((listener) => listener());
  };

  let lastKey = 0;
  const keys = new WeakMap<SavedLocation, number>();
  const keyOf = (place: SavedLocation): number => {
    const known = keys.get(place);
    if (known !== undefined) return known;
    keys.set(place, ++lastKey);
    return lastKey;
  };

  // Reads are numbered as they start. One older than the newest that answered, or than the last
  // change saved, holds the places of before (TG-390).
  let started = 0;
  let newest = 0;
  // What the last write sent, while its answer is pending or in doubt: the server may have it.
  let sent: SavedLocation[] | null = null;
  let failedAt: number | null = null;
  let writing = 0;
  let lastWrite: Promise<unknown> = Promise.resolve();

  /** `first`: the screen waits for this read, so the ones before it no longer count, answered or not. */
  const read = async ({ first = false } = {}): Promise<ReadResult> => {
    const mine = ++started;
    if (first) newest = mine;
    let got: Awaited<ReturnType<Server['load']>>;
    try {
      got = await server.load();
    } catch (error) {
      return mine < newest ? { shown: false } : { error };
    }
    if (mine < newest) return { shown: false };
    newest = mine;
    // The server had the list on the screen or the one on its way: the one this read is closest to gives
    // its keys first, in its order. Two equal places are told apart only by that order.
    const shown = state.places ?? [];
    let known = sent && apart(sent, got.places) <= apart(shown, got.places) ? [...sent, ...shown] : [...shown, ...(sent ?? [])];
    for (const place of got.places) {
      const same = known.find((old) => samePlace(old, place));
      if (!same) continue;
      const key = keyOf(same);
      known = known.filter((old) => keyOf(old) !== key);
      keys.set(place, key);
    }
    if (failedAt !== null && mine > failedAt) {
      failedAt = null;
      sent = null;
    }
    profileId = got.profileId;
    show({ ...state, places: got.places });
    return { shown: true };
  };

  return {
    keyOf,
    read,
    current: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** Nobody looks at it and nothing is on its way. */
    idle: () => listeners.size === 0 && writing === 0,

    /**
     * Sends one change, after the ones before it. `change` gets the list they left and returns the
     * new one, that same one when it already has the change, or null when its place is gone.
     * Resolves with the list the server has, or null. Throws when a read or the write fails.
     */
    write(change: Change): Promise<SavedLocation[] | null> {
      writing += 1;
      const run = lastWrite.then(async () => {
        while (state.places === null || failedAt !== null) {
          const result = await read();
          if ('error' in result) throw result.error;
        }
        const next = change(state.places);
        if (!next || next === state.places) return next;
        sent = next;
        try {
          await server.save(profileId, next);
        } catch (error) {
          failedAt = started;
          throw error;
        }
        sent = null;
        newest = ++started;
        show({ places: next, saved: state.saved + 1 });
        return next;
      }).finally(() => { writing -= 1; });
      lastWrite = run.catch(() => undefined);
      return run;
    },

    /** The list with `entry` at the end. The same place is not added twice: a retry may find it there. */
    adding(entry: SavedLocation): Change {
      return (current) => (current.some((place) => samePlace(place, entry)) ? current : [...current, entry]);
    },

    /** `entry` in the place of the one with this key, which it keeps. Null when it is gone. */
    replacing(key: number, entry: (current: SavedLocation[], index: number) => SavedLocation): Change {
      return (current) => {
        const index = current.findIndex((place) => keyOf(place) === key);
        if (index < 0) return null;
        const next = entry(current, index);
        keys.set(next, key);
        return current.map((place, i) => (i === index ? next : place));
      };
    },

    /** The list without the place with this key. Null when it is gone already. */
    without(key: number): Change {
      return (current) => {
        const next = current.filter((place) => keyOf(place) !== key);
        return next.length < current.length ? next : null;
      };
    },
  };
}

export type SavedPlaceList = ReturnType<typeof createSavedPlaceList>;

const lists = new Map<string, SavedPlaceList>();

/** The list of this account: the same one while a screen shows it or a change is on its way. */
export function savedPlaceListOf(userId: string): SavedPlaceList {
  for (const [id, list] of lists) if (list.idle()) lists.delete(id);
  const known = lists.get(userId);
  if (known) return known;
  const list = createSavedPlaceList({
    load: async () => {
      const profile = await customerService.ensureProfile(userId);
      return { profileId: profile.id, places: profile.saved_locations ?? [] };
    },
    save: (profileId, places) => customerService.updateProfile(profileId, { saved_locations: places }),
  });
  lists.set(userId, list);
  return list;
}

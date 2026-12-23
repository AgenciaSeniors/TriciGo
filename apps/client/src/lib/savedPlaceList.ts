import type { SavedLocation } from '@tricigo/types';

type Change = (current: SavedLocation[]) => SavedLocation[] | null;

const samePlace = (a: SavedLocation, b: SavedLocation) =>
  a.label === b.label && a.address === b.address && a.latitude === b.latitude && a.longitude === b.longitude
  && (a.kind ?? null) === (b.kind ?? null) && (a.details ?? null) === (b.details ?? null);

/**
 * The rider's saved places, as the server last had them, and the changes to them (TG-458).
 *
 * Every change sends the whole list. Worked out from the list on the screen, the second of two
 * changes that crossed on a slow connection undid the first. Here a change waits for the one before
 * it and starts from the list that one left. The web does the same (TG-135).
 *
 * Places have no id, so each one gets a key in memory, never stored. An edit keeps it, and so does a
 * place that comes back unchanged in a new read.
 *
 * Two devices at once, or the app and the web, can still undo each other: that needs the server.
 */
export function createSavedPlaceList() {
  let list: SavedLocation[] = [];
  let lastWrite: Promise<unknown> = Promise.resolve();
  let lastKey = 0;
  const keys = new WeakMap<SavedLocation, number>();

  const keyOf = (place: SavedLocation): number => {
    const known = keys.get(place);
    if (known !== undefined) return known;
    keys.set(place, ++lastKey);
    return lastKey;
  };

  return {
    keyOf,

    /** The list a read brought. */
    read(places: SavedLocation[]): void {
      const left = [...list];
      for (const place of places) {
        const at = left.findIndex((old) => samePlace(old, place));
        if (at >= 0) keys.set(place, keyOf(left.splice(at, 1)[0]!));
      }
      list = places;
    },

    /**
     * Sends one change, after the ones before it. `change` gets the list they left and returns the
     * new one, or null to send nothing. Resolves with the list that was saved, or null. Throws when
     * `send` does, and the list stays as it was.
     */
    write(change: Change, send: (next: SavedLocation[]) => Promise<unknown>): Promise<SavedLocation[] | null> {
      const run = lastWrite.catch(() => undefined).then(async () => {
        const next = change(list);
        if (!next) return null;
        await send(next);
        list = next;
        return next;
      });
      lastWrite = run;
      return run;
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

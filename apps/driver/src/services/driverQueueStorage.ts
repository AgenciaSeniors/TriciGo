import AsyncStorage from '@react-native-async-storage/async-storage';
import type { QueuedMutation } from '@tricigo/api';
import { getPendingRideCloses, loadPendingRideCloses, savePendingRideClose, setDriverQueueReady, setLegacyCloseRetirer } from './pendingRideClose';
import { withActionTimeout } from '@/utils/rideActionOutcome';

const QUEUE_KEY = '@tricigo/offline-queue';

/** Quarantine old payments before the shared queue can put them in its replay list. */
export function createDriverQueueStorage(storage = AsyncStorage) {
  let writes: Promise<unknown> = Promise.resolve();
  let held: QueuedMutation[] = [];
  // The list is there and is not a list. Nothing in it can be told apart, and trips do not close
  // meanwhile: the next piece of work that is stored takes its place, as it always did.
  let unreadable = false;
  setDriverQueueReady(false, false);
  const ordered = <T,>(run: () => Promise<T>): Promise<T> => {
    const result = writes.then(run);
    writes = result.catch(() => {});
    return result;
  };
  const split = (entries: QueuedMutation[]) => {
    for (const entry of entries.filter((m) => m.action === 'ride.complete')) {
      if (!held.some((m) => m.id === entry.id)) held.push(entry);
    }
    return entries.filter((m) => m.action !== 'ride.complete');
  };
  const convert = async () => {
    await Promise.all([...held].map(async (source) => {
      const payload = source.params?.[0] as { driverId?: unknown; rideId?: unknown } | undefined;
      if (typeof payload?.driverId !== 'string' || typeof payload.rideId !== 'string') {
        setDriverQueueReady(false);
        return;
      }
      const { driverId, rideId } = payload as { driverId: string; rideId: string };
      const saved = await withActionTimeout((async () => {
        if (!await loadPendingRideCloses(driverId)) return false;
        const existing = getPendingRideCloses(driverId).find((m) => m.rideId === rideId);
        return savePendingRideClose(existing ?? {
          driverId, rideId, attemptId: `legacy:${source.id}`, path: 'regular',
          fromStatus: 'arrived_at_destination', phase: 'checking',
        }, existing?.attemptId ?? null);
      })(), 2000).catch(() => false);
      if (saved) held = held.filter((m) => m.id !== source.id);
    }));
    // Known source entries are safely quarantined even if one account cannot save its check.
    // Only unreadable ownership blocks the whole phone; storage failures belong to that account.
    setDriverQueueReady(held.every((m) => {
      const p = m.params?.[0] as { driverId?: unknown; rideId?: unknown } | undefined;
      return typeof p?.driverId === 'string' && typeof p.rideId === 'string';
    }));
  };
  setLegacyCloseRetirer((driverId, rideId) => ordered(async () => {
    const belongs = (m: QueuedMutation) => {
      const p = m.params?.[0] as { driverId?: unknown; rideId?: unknown } | undefined;
      return m.action === 'ride.complete' && p?.driverId === driverId && p.rideId === rideId;
    };
    const raw = await storage.getItem(QUEUE_KEY);
    const persisted: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(persisted)) throw new Error('Invalid offline queue');
    const remaining = (persisted as QueuedMutation[]).filter((m) => !belongs(m));
    if (remaining.length !== persisted.length) await storage.setItem(QUEUE_KEY, JSON.stringify(remaining));
    held = held.filter((m) => !belongs(m));
  }));
  const read = (raw: string | null): QueuedMutation[] => {
    let list: unknown;
    try { list = raw ? JSON.parse(raw) : []; } catch { /* below */ }
    unreadable = !Array.isArray(list);
    if (unreadable) throw new Error('Invalid offline queue');
    return (list as unknown[]).filter((m): m is QueuedMutation => typeof m === 'object' && m !== null);
  };
  /** Convert what the list has and leave in it only what could not be. Returns the rest. */
  const quarantine = async () => {
    const raw = await storage.getItem(QUEUE_KEY);
    const entries = read(raw);
    const replay = split(entries);
    await convert();
    // Source entries remain on disk until their checks have been durably saved.
    const sources = new Set(held.map((m) => m.id));
    await store(raw, entries.filter((m) => m.action !== 'ride.complete' || sources.has(m.id)));
    return replay;
  };
  /** The list again without what left it. Not written when nothing did: a full phone can still be read. */
  const store = async (raw: string | null, entries: unknown[]) => {
    const next = JSON.stringify(entries);
    if (next !== (raw ?? '[]')) await storage.setItem(QUEUE_KEY, next);
  };
  // The shared queue keeps each piece of work at its own key, which goes straight through. The list
  // is what earlier versions left: it is read once, moved out, and then removed.
  return {
    getAllKeys: () => storage.getAllKeys(),
    setItem: async (key: string, value: string): Promise<void> => {
      await storage.setItem(key, value);
      if (!key.startsWith(`${QUEUE_KEY}:`) || !(unreadable || held.length)) return;
      // Every save tries again what the start could not do. Nobody waits for it.
      void ordered(async () => {
        if (unreadable) await storage.removeItem(QUEUE_KEY);
        if (unreadable || held.length) await quarantine();
      }).catch(() => {});
    },
    getItem: (key: string): Promise<string | null> => key !== QUEUE_KEY ? storage.getItem(key) : ordered(async () => {
      try {
        return JSON.stringify(await quarantine());
      } catch (error) { setDriverQueueReady(false); throw error; }
    }),
    removeItem: (key: string): Promise<void> => key !== QUEUE_KEY ? storage.removeItem(key) : ordered(async () => {
      // What could not be converted stays in the list for the next start.
      if (held.length) await store(await storage.getItem(key), held);
      else await storage.removeItem(key);
    }),
  };
}

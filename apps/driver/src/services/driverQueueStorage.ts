import AsyncStorage from '@react-native-async-storage/async-storage';
import type { QueuedMutation } from '@tricigo/api';
import { getPendingRideCloses, loadPendingRideCloses, savePendingRideClose, setDriverQueueReady, setLegacyCloseRetirer } from './pendingRideClose';
import { withActionTimeout } from '@/utils/rideActionOutcome';

const QUEUE_KEY = '@tricigo/offline-queue';

/** Quarantine old payments before the shared queue can put them in its replay list. */
export function createDriverQueueStorage(storage = AsyncStorage) {
  let writes: Promise<unknown> = Promise.resolve();
  let held: QueuedMutation[] = [];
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
  return {
    getItem: (key: string): Promise<string | null> => key !== QUEUE_KEY ? storage.getItem(key) : ordered(async () => {
      try {
        const raw = await storage.getItem(key);
        const entries: unknown = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(entries)) throw new Error('Invalid offline queue');
        const replay = split(entries);
        await convert();
        // Source entries remain on disk until their checks have been durably saved.
        await storage.setItem(key, JSON.stringify([...replay, ...held]));
        return JSON.stringify(replay);
      } catch (error) { setDriverQueueReady(false); throw error; }
    }),
    setItem: (key: string, value: string): Promise<void> => key !== QUEUE_KEY ? storage.setItem(key, value) : ordered(async () => {
      const replay = split(JSON.parse(value) as QueuedMutation[]);
      await convert();
      // Every save, including an unrelated handler's, carries any unconverted source forward.
      await storage.setItem(key, JSON.stringify([...replay, ...held]));
    }),
    removeItem: (key: string): Promise<void> => key !== QUEUE_KEY ? storage.removeItem(key) : ordered(async () => {
      await convert();
      if (held.length) await storage.setItem(key, JSON.stringify(held));
      else await storage.removeItem(key);
    }),
  };
}

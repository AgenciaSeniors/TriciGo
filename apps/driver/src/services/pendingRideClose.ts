import AsyncStorage from '@react-native-async-storage/async-storage';
import { driverService } from '@tricigo/api';
import type { Ride, RideStatus } from '@tricigo/types';
import { useDriverRideStore, DRIVER_ACTIVE_STATUSES } from '@/stores/ride.store';
import { ownsTrip, tripOwner, type TripOwner } from '@/stores/tripOwner';
import { getDriverOnlineStatus, recheckConnectivity } from '@/lib/connectivity';
import { withActionTimeout, REREAD_TIMEOUT_MS, isConnectionFailure } from '@/utils/rideActionOutcome';
import { rememberOpenTrip } from './openTrip';

export interface PendingRideClose {
  driverId: string;
  rideId: string;
  attemptId: string;
  path: 'regular' | 'gps';
  fromStatus: RideStatus;
  phase: 'checking' | 'awaiting_rider' | 'continuing';
  requestedAt?: string;
}
interface Account {
  markers: PendingRideClose[];
  stored: Set<string>;
  loaded: boolean;
  error: boolean;
  loading?: Promise<boolean>;
  writes: Promise<unknown>;
}
const accounts = new Map<string, Account>();
const key = (driverId: string) => `@tricigo/pending-ride-close:${driverId}`;
const listeners = new Set<() => void>();
let revision = 0;
export const closeRevision = () => revision;
export const subscribeRideClose = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
function changed() { revision++; listeners.forEach((notify) => notify()); }
function account(driverId: string): Account {
  let a = accounts.get(driverId);
  if (!a) { a = { markers: [], stored: new Set(), loaded: false, error: false, writes: Promise.resolve() }; accounts.set(driverId, a); }
  return a;
}
function valid(v: unknown, driverId: string): v is PendingRideClose {
  const m = v as PendingRideClose | null;
  return !!m && m.driverId === driverId && typeof m.rideId === 'string' && typeof m.attemptId === 'string'
    && ['regular', 'gps'].includes(m.path) && typeof m.fromStatus === 'string'
    && ['checking', 'awaiting_rider', 'continuing'].includes(m.phase);
}
export function loadPendingRideCloses(driverId: string): Promise<boolean> {
  const a = account(driverId);
  if (a.loaded) return Promise.resolve(true);
  a.loading ??= (async () => {
    try {
      const raw = await AsyncStorage.getItem(key(driverId));
      const stored: unknown = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(stored) || !stored.every((m) => valid(m, driverId))) throw new Error('Invalid close checks');
      // Hydration always precedes mutation, including legacy conversion.
      a.markers = stored;
      a.stored = new Set(stored.map((m) => m.attemptId));
      a.loaded = true;
      a.error = false;
      changed();
      return true;
    } catch {
      a.error = true;
      a.loading = undefined;
      changed();
      return false;
    }
  })();
  return a.loading;
}
function persist(driverId: string): Promise<boolean> {
  const a = account(driverId);
  const write = a.writes.then(async () => {
    const markers = [...a.markers];
    const snapshot = JSON.stringify(markers);
    try {
      await AsyncStorage.setItem(key(driverId), snapshot);
      a.stored = new Set(markers.map((m) => m.attemptId));
      a.error = false;
      changed();
      return true;
    } catch { a.error = true; changed(); return false; }
  });
  a.writes = write;
  return write;
}
export const getPendingRideCloses = (driverId: string): readonly PendingRideClose[] => account(driverId).markers;
export const closeStorageReady = (driverId: string) => account(driverId).loaded && !account(driverId).error && queueReady;
export const sameClose = (m: PendingRideClose) => account(m.driverId).markers.some((v) => v.attemptId === m.attemptId && v.rideId === m.rideId);
export async function savePendingRideClose(marker: PendingRideClose, expectedAttemptId?: string | null): Promise<boolean> {
  if (!await loadPendingRideCloses(marker.driverId)) return false;
  const a = account(marker.driverId);
  const existing = a.markers.find((m) => m.rideId === marker.rideId);
  if (expectedAttemptId !== undefined && (existing?.attemptId ?? null) !== expectedAttemptId) return false;
  a.markers = [...a.markers.filter((m) => m.rideId !== marker.rideId), marker];
  changed();
  return persist(marker.driverId);
}
let retireLegacySources: ((driverId: string, rideId: string) => Promise<void>) | null = null;
export function setLegacyCloseRetirer(retire: (driverId: string, rideId: string) => Promise<void>) {
  retireLegacySources = retire;
}

export async function clearPendingRideClose(marker: PendingRideClose): Promise<boolean> {
  const a = account(marker.driverId);
  if (!sameClose(marker)) return false;
  if (!a.stored.has(marker.attemptId) || a.error) {
    const saved = await withActionTimeout(persist(marker.driverId), 2000).catch(() => false);
    if (!saved || !sameClose(marker)) return false;
  }
  // Remove a quarantined source before removing its check. Otherwise a restart could recreate
  // an already dismissed summary after a slow conversion eventually saved its marker.
  if (retireLegacySources) {
    try { await withActionTimeout(retireLegacySources(marker.driverId, marker.rideId), 2000); }
    catch { a.error = true; changed(); return false; }
  }
  if (!sameClose(marker)) return false;
  a.markers = a.markers.filter((m) => m.attemptId !== marker.attemptId);
  reviews.delete(marker.attemptId);
  changed();
  return persist(marker.driverId);
}

// Handles are intentionally not durable. A restart must read and ask for a new decision.
const outstanding = new Set<string>();
const reviews = new Map<string, { version: number | undefined; status: RideStatus }>();
export const canReviewClose = (m: PendingRideClose) => reviews.has(m.attemptId) && !outstanding.has(m.attemptId);
export const closeCallOutstanding = (m: PendingRideClose) => outstanding.has(m.attemptId);
const reads = new Map<string, Promise<Ride | null>>();
export function readPendingRideClose(marker: PendingRideClose): Promise<Ride | null> {
  const readKey = `${marker.driverId}|${marker.rideId}|${marker.attemptId}`;
  const running = reads.get(readKey);
  if (running) return running;
  const owner = tripOwner(marker.driverId, useDriverRideStore.getState().activeTrip?.id ?? null);
  const settledBeforeRead = !outstanding.has(marker.attemptId);
  const read = (async () => {
    try {
      if (account(marker.driverId).error) await withActionTimeout(persist(marker.driverId), 2000);
      const row = await withActionTimeout(driverService.getTripById(marker.rideId), REREAD_TIMEOUT_MS);
      if (!row || row.id !== marker.rideId || !ownsTrip(owner) || !sameClose(marker)) return null;
      const screen = useDriverRideStore.getState().activeTrip;
      if (screen?.id === row.id) {
        if (typeof row.version === 'number' && typeof screen.version === 'number') {
          if (row.version < screen.version || (row.version === screen.version && row.status !== screen.status)) return null;
        } else if (!useDriverRideStore.getState().isFreshEmptyAnswer(owner)) return null;
      }
      if (row.driver_id === marker.driverId && DRIVER_ACTIVE_STATUSES.includes(row.status) && settledBeforeRead && !outstanding.has(marker.attemptId)) {
        reviews.set(marker.attemptId, { version: row.version, status: row.status });
      }
      changed();
      return row;
    } catch (err) { if (isConnectionFailure(err)) recheckConnectivity(); return null; }
  })();
  reads.set(readKey, read);
  void read.finally(() => { if (reads.get(readKey) === read) reads.delete(readKey); });
  return read;
}

/** Read once more after the explicit review decision, then permit only that unchanged active ride. */
export async function authorizeCloseRetry(marker: PendingRideClose): Promise<boolean> {
  const review = reviews.get(marker.attemptId);
  if (!review || !canReviewClose(marker) || !getDriverOnlineStatus()) return false;
  const row = await readPendingRideClose(marker);
  const screen = useDriverRideStore.getState().activeTrip;
  if (!row || !screen || screen.id !== marker.rideId || row.driver_id !== marker.driverId
      || row.status !== review.status || row.status !== screen.status || row.version !== review.version
      || outstanding.has(marker.attemptId) || !sameClose(marker)) return false;
  // This only removes a payment block after an explicit decision. It never submits a charge.
  return clearPendingRideClose(marker);
}

export type CloseRun<T> = { kind: 'result'; value: T; marker: PendingRideClose }
  | { kind: 'pending'; marker: PendingRideClose } | { kind: 'blocked' } | { kind: 'not_saved' }
  | { kind: 'refused'; error: unknown; marker: PendingRideClose };

/** The shared claim is taken synchronously, before hydration, storage, distance or any network await. */
export async function runRideClose<T>(owner: TripOwner, path: PendingRideClose['path'],
  dispatch: (deadline: number, canDispatch: () => boolean) => Promise<T>, options?: { continuation?: PendingRideClose; requestedAt?: string },
): Promise<CloseRun<T>> {
  const store = useDriverRideStore.getState();
  const local = store.activeTrip;
  if (!local || !ownsTrip(owner) || !getDriverOnlineStatus() || store.isDriverCanceling) return { kind: 'blocked' };
  const attemptId = store.claimClose(owner.driverId, local.id);
  if (!attemptId) return { kind: 'blocked' };
  const deadline = performance.now() + 25_000;
  let dispatchOpen = true;
  let marker: PendingRideClose | undefined;
  try {
    const loaded = await withActionTimeout(loadPendingRideCloses(owner.driverId), 2000).catch(() => false);
    if (!loaded || !queueReady) return { kind: 'not_saved' };
    const existing = getPendingRideCloses(owner.driverId).find((m) => m.rideId === local.id);
    if (existing && (!options?.continuation || existing.attemptId !== options.continuation.attemptId || existing.phase !== 'awaiting_rider')) return { kind: 'blocked' };
    marker = { driverId: owner.driverId, rideId: local.id, attemptId, path, fromStatus: local.status,
      phase: options?.continuation ? 'continuing' : 'checking', ...(options?.requestedAt ? { requestedAt: options.requestedAt } : {}) };
    // The continuation consumes the approval durably before it can issue the one agreed write.
    const saved = await withActionTimeout(savePendingRideClose(marker, existing?.attemptId ?? null), 2000).catch(() => false);
    if (!saved) return { kind: 'not_saved' };
    await withActionTimeout(rememberOpenTrip(owner.driverId, local.id), Math.max(1, deadline - performance.now()));
    if (!ownsTrip(owner) || !sameClose(marker) || performance.now() >= deadline
        || !getDriverOnlineStatus() || useDriverRideStore.getState().activeTrip?.status !== local.status) return { kind: 'pending', marker };
    const activeMarker = marker;
    outstanding.add(attemptId);
    // Dispatch includes preparation, and must check its supplied deadline before its write.
    const canDispatch = () => dispatchOpen && performance.now() < deadline && ownsTrip(owner) && sameClose(activeMarker)
      && useDriverRideStore.getState().closeClaims[`${owner.driverId}|${local.id}`] === attemptId;
    const call = Promise.resolve().then(() => dispatch(deadline, canDispatch));
    void call.then(() => { outstanding.delete(attemptId); changed(); }, () => { outstanding.delete(attemptId); changed(); });
    try {
      const value = await withActionTimeout(call, Math.max(1, deadline - performance.now()), 'FINISH_TIMEOUT');
      if (!ownsTrip(owner) || !sameClose(activeMarker)) return { kind: 'pending', marker: activeMarker };
      return { kind: 'result', value, marker: activeMarker };
    } catch (error) {
      if (isConnectionFailure(error)) recheckConnectivity();
      // Server refusals that definitively did not charge. Every other answer needs a read.
      const code = (error as { code?: string })?.code;
      if (code && ['FINISH_NO_TRAIL_PROOF', 'FINISH_RIDER_REJECTED', 'FINISH_CHARGE_FAILED', 'FINISH_NEEDS_RIDER',
        'FINISH_CARGO_NOT_SUPPORTED', 'FINISH_SPLIT_NOT_SUPPORTED', 'FINISH_TOO_SOON'].includes(code)) {
        return { kind: 'refused', error, marker: activeMarker };
      }
      return { kind: 'pending', marker: activeMarker };
    }
  } catch {
    return marker ? { kind: 'pending', marker } : { kind: 'not_saved' };
  } finally { dispatchOpen = false; store.releaseClose(owner.driverId, local.id, attemptId); }
}

let queueReady = true;
let queueError = false;
export const closeStorageHasError = (driverId: string) => account(driverId).error || queueError;
export function setDriverQueueReady(ready: boolean, error = !ready) { queueReady = ready; queueError = error; changed(); }
export function __forgetPendingRideCloses() { accounts.clear(); reviews.clear(); outstanding.clear(); reads.clear(); queueReady = true; queueError = false; retireLegacySources = null; changed(); }

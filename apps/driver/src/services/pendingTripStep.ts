// ============================================================
// TriciGo — the trip step a dropped tap left unconfirmed (TG-96)
// ============================================================
//
// When "Voy en camino", "Llegué", "Iniciar viaje" or "Llegué al destino" gets no answer, the
// screen stays where the server is and useDriverRide sends the step again on its own when the
// line comes back. It matters for money: the server's pickup_at, set by "Iniciar viaje", ends the
// wait the passenger pays (00660), so a step that waited for another tap would bill that time.
//
// The step is kept here and not in a component: the trip screen mounts and unmounts as the
// driver moves between tabs, and the app can be closed or killed while there is no coverage. It
// lives in memory for the mounted screens and in AsyncStorage for a restart. It is tied to the
// driver, the ride and the status the tap left from: useDriverRide sends it again only while the
// trip is still at that status, so it can never jump steps.
//
// This is not the old status buffer (statusTransitionBuffer), which replayed a step later and
// moved the screen first. Nothing here moves the screen: the resend is an ordinary step whose
// answer moves it.

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RideStatus } from '@tricigo/types';

const STORAGE_KEY = '@tricigo/pending-trip-step';
// A step older than this is not sent again: the trip is long over one way or another.
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

export interface PendingTripStep {
  driverId: string;
  rideId: string;
  /** The status the trip was at when the tap was made. */
  fromStatus: RideStatus;
  /** Epoch ms of the tap. */
  at: number;
  /** "El pasajero ya llegó" (00537): the driver confirmed the arrival far from the pin. */
  confirmFar?: boolean;
}

let pending: PendingTripStep | null = null;
/** When the step was last sent, by a tap or by the automatic resend. Shared by every screen. */
let lastSendAt = 0;
let loading: Promise<void> | null = null;
let writes: Promise<void> = Promise.resolve();

function isPendingTripStep(v: unknown): v is PendingTripStep {
  const p = v as Partial<PendingTripStep> | null;
  return !!p && typeof p.driverId === 'string' && typeof p.rideId === 'string'
    && typeof p.fromStatus === 'string' && typeof p.at === 'number';
}

/** Each write stores the state at the time it runs, in order, so the last one always wins. */
function persist(): void {
  writes = writes.then(async () => {
    try {
      if (pending) await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(pending));
      else await AsyncStorage.removeItem(STORAGE_KEY);
    } catch {
      // Best effort: the step is still in memory for this run of the app.
    }
  });
}

/** Read the step a previous run of the app left. Safe to call from every screen. */
export function loadPendingTripStep(): Promise<void> {
  if (!loading) {
    loading = (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (!raw || pending) return; // a tap of this run wins over the stored one
        const stored: unknown = JSON.parse(raw);
        if (isPendingTripStep(stored) && Date.now() - stored.at <= MAX_AGE_MS) {
          pending = stored;
        } else {
          persist();
        }
      } catch {
        // An unreadable entry is dropped on the next write.
      }
    })();
  }
  return loading;
}

/** The step waiting for this driver, if any. */
export function getPendingTripStep(driverId: string): PendingTripStep | null {
  if (!pending) return null;
  if (pending.driverId !== driverId || Date.now() - pending.at > MAX_AGE_MS) {
    clearPendingTripStep();
    return null;
  }
  return pending;
}

/** Keep a step that got no answer, to send it again when the line is back. */
export function setPendingTripStep(step: Omit<PendingTripStep, 'at'>): void {
  pending = { ...step, at: Date.now() };
  lastSendAt = Date.now();
  persist();
}

/**
 * The step got its answer, or there is nothing left to send. With `owner`, only the step of that
 * ride left from that status is cleared: a late answer of another trip, or of an earlier step,
 * must not drop the step this trip is still waiting to send.
 */
export function clearPendingTripStep(owner?: { rideId: string; fromStatus: RideStatus }): void {
  if (!pending) return;
  if (owner && (pending.rideId !== owner.rideId || pending.fromStatus !== owner.fromStatus)) return;
  pending = null;
  persist();
}

export function lastTripStepSendAt(): number {
  return lastSendAt;
}

export function markTripStepSent(): void {
  lastSendAt = Date.now();
}

/** Test seam: forget what is in memory, as a restart of the app does. AsyncStorage stays. */
export async function __forgetPendingTripStepInMemory(): Promise<void> {
  await writes;
  pending = null;
  lastSendAt = 0;
  loading = null;
}

/** Test seam: forget everything, AsyncStorage included. */
export async function __resetPendingTripStep(): Promise<void> {
  await writes;
  pending = null;
  lastSendAt = 0;
  loading = null;
  try {
    await AsyncStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

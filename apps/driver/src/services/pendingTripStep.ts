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
// trip is still at that status, so it can never jump steps. Each tap is a step of its own, with
// its own id: the same ride can come back to the same status (released and given back, 00686), and
// the answer of the earlier tap must not drop the later one.
//
// No step goes out before it is on the phone, so a process that dies right after still finds it. A
// phone that cannot save it (no space, a stuck storage) must not stop the trip either: the app keeps
// trying and sends the step once it is saved, and the driver can choose to send it without saving
// (allowUnsavedTripStep), knowing that closing the app would lose it. canSendPendingTripStep is that
// rule.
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
  /** This tap. The automatic resend keeps it: it is the same step. */
  id: string;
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
/** The step that is in AsyncStorage: written by this run, or read from it after a restart. */
let storedId: string | null = null;
/** The step the driver chose to send although the phone did not save it. */
let unsavedOkId: string | null = null;
/** The write that is running, if any. */
let running: Promise<boolean> | null = null;
/** When the step was last sent, by a tap or by the automatic resend. Shared by every screen. */
let lastSendAt = 0;
let loading: Promise<void> | null = null;
let writes: Promise<void> = Promise.resolve();

function isPendingTripStep(v: unknown): v is PendingTripStep {
  const p = v as Partial<PendingTripStep> | null;
  return !!p && typeof p.id === 'string' && typeof p.driverId === 'string' && typeof p.rideId === 'string'
    && typeof p.fromStatus === 'string' && typeof p.at === 'number';
}

/**
 * Each write stores the state at the time it runs, in order, so the last one always wins. The answer
 * says whether this write reached the phone's storage; without it the step is only in memory.
 */
function persist(): Promise<boolean> {
  const write: Promise<boolean> = writes.then(async () => {
    const step = pending;
    try {
      if (step) await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(step));
      else await AsyncStorage.removeItem(STORAGE_KEY);
      storedId = step?.id ?? null;
      return true;
    } catch {
      return false;
    }
  });
  running = write;
  writes = write.then(() => {
    if (running === write) running = null;
  });
  return write;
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
          storedId = stored.id;
        } else {
          void persist();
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

/**
 * Keep the step of a tap, to send it again when the line is back if it gets no answer. `stored`
 * resolves once it is on the phone (false if it could not be written).
 */
export function setPendingTripStep(
  step: Omit<PendingTripStep, 'id' | 'at'>,
): { id: string; stored: Promise<boolean> } {
  const at = Date.now();
  const id = `${at.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  pending = { ...step, id, at };
  return { id, stored: persist().then(() => storedId === id) };
}

/** The step may go out: it is on the phone, or the driver chose to send it without saving. */
export function canSendPendingTripStep(stepId: string): boolean {
  return pending?.id === stepId && (storedId === stepId || unsavedOkId === stepId);
}

/** Try again to save a step the phone did not save. True once it is saved; false if not, or if a write is running. */
export async function savePendingTripStep(): Promise<boolean> {
  const step = pending;
  if (!step || running) return false;
  if (storedId !== step.id) await persist();
  return storedId === step.id;
}

/** The driver chose to send this step although the phone did not save it. */
export function allowUnsavedTripStep(stepId: string): void {
  if (pending?.id === stepId) unsavedOkId = stepId;
}

/**
 * The step got its answer, or there is nothing left to send. With `stepId`, only that tap's step is
 * cleared: a late answer of another trip, or of an earlier tap on this one, must not drop the step
 * that is still waiting to be sent.
 */
export function clearPendingTripStep(stepId?: string): void {
  if (!pending) return;
  if (stepId !== undefined && pending.id !== stepId) return;
  pending = null;
  void persist();
}

export function lastTripStepSendAt(): number {
  return lastSendAt;
}

export function markTripStepSent(): void {
  lastSendAt = Date.now();
}

/**
 * Test seam: forget what is in memory, as a process that dies does. It waits for no write: what is
 * not in AsyncStorage by then is lost.
 */
export function __forgetPendingTripStepInMemory(): void {
  pending = null;
  storedId = null;
  unsavedOkId = null;
  running = null;
  lastSendAt = 0;
  loading = null;
  writes = Promise.resolve();
}

/** Test seam: forget everything, AsyncStorage included. */
export async function __resetPendingTripStep(): Promise<void> {
  __forgetPendingTripStepInMemory();
  try {
    await AsyncStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

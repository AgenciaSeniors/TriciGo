// ============================================================
// TriciGo — the trips whose end this driver has not seen yet (TG-76)
// ============================================================
//
// The trip on screen lives in memory. If the app is closed while a trip is open, and the trip ends
// meanwhile (the driver's own "Terminar" was charged and its answer lost, the passenger canceled), the
// server has no active trip by the time the app opens again, and nothing says there was one. This keeps
// which ones they were, so useDriverRideInit can read how each ended and tell the driver: the summary with
// the amount to collect, or why the trip left.
//
// A trip is written when it comes on screen and dropped when the driver has SEEN how it ended: the summary
// in front of him (TripCompleteView), the notice said with the app in the foreground, or his own answered
// cancellation. Knowing it in memory is not enough: the poll also runs in the background, and the process
// can die there.
//
// It is a list because another trip can come before he sees the end of the last one (support assigns it):
// the new one must not take its place. Each account has its own: another driver can sign in on this phone.

import AsyncStorage from '@react-native-async-storage/async-storage';

const storageKey = (driverId: string) => `@tricigo/open-trips:${driverId}`;

export interface OpenTrip {
  rideId: string;
  /** Another trip came on screen after this one. */
  replaced?: boolean;
}

// One after the other: "there is a new trip" and "the last one was seen" must land in the order they happened.
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  const result = queue.then(run).catch(() => fallback);
  queue = result;
  return result;
}

async function read(driverId: string): Promise<OpenTrip[]> {
  const raw = await AsyncStorage.getItem(storageKey(driverId));
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((t): t is OpenTrip => typeof (t as OpenTrip | null)?.rideId === 'string') : [];
  } catch {
    return [];
  }
}

async function write(driverId: string, trips: OpenTrip[]): Promise<void> {
  if (trips.length) await AsyncStorage.setItem(storageKey(driverId), JSON.stringify(trips));
  else await AsyncStorage.removeItem(storageKey(driverId));
}

/** This trip came on the driver's screen. The ones before it are kept until he sees how they ended. */
export function rememberOpenTrip(driverId: string, rideId: string): Promise<void> {
  return inOrder(async () => {
    const before = (await read(driverId)).filter((t) => t.rideId !== rideId);
    await write(driverId, [...before.map((t) => ({ ...t, replaced: true })), { rideId }]);
  }, undefined);
}

/** The driver has seen how this trip ended. */
export function forgetOpenTrip(driverId: string, rideId: string): Promise<void> {
  return inOrder(async () => {
    const trips = await read(driverId);
    const left = trips.filter((t) => t.rideId !== rideId);
    if (left.length !== trips.length) await write(driverId, left);
  }, undefined);
}

/** The trips whose end the driver has not seen, the oldest first. */
export function getOpenTrips(driverId: string): Promise<OpenTrip[]> {
  return inOrder(() => read(driverId), []);
}

// ============================================================
// TriciGo — the trip this driver has open, kept for a restart (TG-76)
// ============================================================
//
// The trip on screen lives in memory. If the app is closed while a trip is open, and the trip ends
// meanwhile (the driver's own "Terminar" was charged and its answer lost, the passenger canceled), the
// server has no active trip by the time the app opens again, and nothing says there was one. This keeps
// which one it was, so useDriverRideInit can read how it ended and tell the driver: the summary with the
// amount to collect, or why the trip left.
//
// It is written when a trip comes on screen and dropped as soon as the driver has been told how it ended,
// so he is told once. Each account has its own: another driver can sign in on this phone.

import AsyncStorage from '@react-native-async-storage/async-storage';

const storageKey = (driverId: string) => `@tricigo/open-trip:${driverId}`;

// One after the other: "there is a new trip" and "the last one is told" must land in the order they happened.
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  const result = queue.then(run).catch(() => fallback);
  queue = result;
  return result;
}

/** This trip came on the driver's screen. */
export function rememberOpenTrip(driverId: string, rideId: string): Promise<void> {
  return inOrder(() => AsyncStorage.setItem(storageKey(driverId), rideId), undefined);
}

/** The driver knows how this trip ended. Another trip opened since is kept. */
export function forgetOpenTrip(driverId: string, rideId: string): Promise<void> {
  return inOrder(async () => {
    if ((await AsyncStorage.getItem(storageKey(driverId))) === rideId) await AsyncStorage.removeItem(storageKey(driverId));
  }, undefined);
}

/** The trip the driver had open and was not told the end of, if any. */
export function getOpenTrip(driverId: string): Promise<string | null> {
  return inOrder(() => AsyncStorage.getItem(storageKey(driverId)), null);
}

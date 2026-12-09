// ============================================================
// TriciGo Driver — the position to send the moment the driver goes online (TG-77)
//
// Dispatch only offers a ride to a driver whose driver_profiles.current_location
// is set and near the pickup. The foreground watcher (watchPositionAsync) only
// calls back after the driver moves `distanceInterval` metres, so a driver
// waiting at his stop has to be seeded with one fix when he connects.
//
// The old seed read getLastKnownPositionAsync first and then made ONE
// getCurrentPositionAsync call. On iOS that call rejects at once with
// kCLErrorDomain Code=0 (kCLErrorLocationUnknown) while CoreLocation is still
// warming up (expo-location 55.1.8, ios/Providers/LocationRequester.swift: it
// resumes the continuation with LocationUnavailable on any didFailWithError),
// and the OS cache is empty right after launch. Seen 2026-12-06 on the iOS
// simulator with QA Triciclo: "En línea · Buscando viajes", heartbeat fresh,
// current_location NULL, no offer for a ride a few metres away until the GPS
// moved.
//
// So: ask for the current position a few times, each with a time limit
// (Android's getCurrentPositionAsync can wait forever without a fix), and fall
// back to the last known one. Null means there is no position at all.
// ============================================================

import * as Location from 'expo-location';

export interface AcquirePositionOptions {
  /** getCurrentPositionAsync calls before falling back to the last known position. */
  attempts?: number;
  /** Time limit of each call. */
  attemptTimeoutMs?: number;
  /** Pause after a call that failed fast (iOS kCLErrorLocationUnknown), before the next one. */
  retryDelayMs?: number;
  /** Oldest cached fix accepted as the fallback. */
  lastKnownMaxAgeMs?: number;
  /** Stops between attempts once true (the driver went offline meanwhile). */
  isCancelled?: () => boolean;
}

export const ACQUIRE_DEFAULTS = {
  attempts: 3,
  attemptTimeoutMs: 10_000,
  retryDelayMs: 2_000,
  lastKnownMaxAgeMs: 60 * 60 * 1000,
} as const;

const TIMED_OUT = Symbol('timed-out');

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isUsable(loc: Location.LocationObject | null | undefined): loc is Location.LocationObject {
  return (
    !!loc &&
    Number.isFinite(loc.coords?.latitude) &&
    Number.isFinite(loc.coords?.longitude)
  );
}

/**
 * The driver's position right now, or the last one the OS knows, or null.
 * Never throws.
 */
export async function acquireCurrentPosition(
  options: AcquirePositionOptions = {},
): Promise<Location.LocationObject | null> {
  const attempts = options.attempts ?? ACQUIRE_DEFAULTS.attempts;
  const attemptTimeoutMs = options.attemptTimeoutMs ?? ACQUIRE_DEFAULTS.attemptTimeoutMs;
  const retryDelayMs = options.retryDelayMs ?? ACQUIRE_DEFAULTS.retryDelayMs;
  const lastKnownMaxAgeMs = options.lastKnownMaxAgeMs ?? ACQUIRE_DEFAULTS.lastKnownMaxAgeMs;
  const cancelled = options.isCancelled ?? (() => false);

  for (let attempt = 0; attempt < attempts; attempt++) {
    if (cancelled()) return null;
    let timedOut = false;
    try {
      const result = await withTimeout(
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        attemptTimeoutMs,
      );
      if (result === TIMED_OUT) timedOut = true;
      else if (isUsable(result)) return result;
    } catch (err) {
      console.warn(
        '[current-position] getCurrentPositionAsync failed',
        String((err as { message?: string })?.message ?? err),
      );
    }
    // A call that already used its whole time limit has waited long enough.
    if (!timedOut && attempt < attempts - 1) await sleep(retryDelayMs);
  }

  if (cancelled()) return null;
  try {
    const last = await Location.getLastKnownPositionAsync({
      maxAge: lastKnownMaxAgeMs,
      requiredAccuracy: 1000,
    });
    if (isUsable(last)) return last;
  } catch {
    // no cached fix either
  }
  return null;
}

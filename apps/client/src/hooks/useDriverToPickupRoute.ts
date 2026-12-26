import { useEffect, useReducer, useState, useRef } from 'react';
import { onDeviceReconnect } from '@tricigo/api';
import { fetchRoute, fetchMultiStopRoute, haversineDistance, distanceToPolyline } from '@tricigo/utils';
import type { GeoPoint, TripRoute } from '@tricigo/utils';

/**
 * BUG-279 — live driver route with deviation detection.
 *
 * Old behavior (BUG): the polyline only refetched on a 30-second throttle
 * AND a 100 m minimum movement gate. When the driver took a parallel
 * street or made an unexpected turn, the line stayed glued to the original
 * route until the timer ticked. The user sees a marker "off the line".
 *
 * New behavior:
 *   1. Refetch IMMEDIATELY when the driver is more than DEVIATION_M from
 *      the current polyline (i.e. they took a different street).
 *   2. Light min-interval (MIN_INTERVAL_MS) only to avoid hammering OSRM
 *      while the driver moves along the existing route — once the route
 *      is correct, we don't need to refetch.
 *   3. Skip the fetch entirely when the driver is within NEAR_TARGET_M
 *      of the destination (e.g. arriving — the line would be useless).
 */

/**
 * Re-fetch immediately when driver is this many meters off the current polyline.
 * BUG-298: lowered from 50 to 35m. Cuban urban driving has many parallel
 * streets 30-40m apart; the previous 50m threshold missed real deviations
 * onto a parallel street. Aligned with the driver `REROUTE_THRESHOLD_M = 35`.
 */
const DEVIATION_M = 35;
/**
 * Minimum time between fetches when driver is on-route (just to avoid spam).
 * BUG-298: lowered from 5_000 to 3_000ms. Combined with the lower
 * `DEVIATION_M`, this cuts the worst-case "deviation detected → new route
 * visible" latency from ~14s to ~7s for the rider's view of the driver.
 */
const MIN_INTERVAL_MS = 3_000;
/** Skip route fetch if driver is very close to the target. */
const NEAR_TARGET_M = 50;
/** The longest wait before a route that failed is asked again, whether the driver moves or not. */
const MAX_RETRY_MS = 30_000;
/** A request that was open when the signal went may never end: from here on it failed. */
const OPEN_MS = 30_000;

/**
 * Live OSRM route from the driver to a target (pickup or dropoff),
 * automatically refetched when the driver deviates more than ~50 m
 * from the previous polyline.
 *
 * Pass `enabled=false` to clear and not fetch (e.g. when status is not
 * appropriate for showing this route).
 *
 * Optional `waypoints` are intermediate stops the rider added mid-ride
 * (in visit order). When present the live route threads driver → wp₁ → …
 * → target via fetchMultiStopRoute, instead of pointing straight at the
 * target — so a newly added stop is actually drawn on the rider's map.
 * A change in the waypoint list forces an immediate refetch.
 *
 * The route comes with the stops it was asked to go through: until the new one
 * answers, the one returned is still the previous route, which skips a stop
 * just added.
 */
export function useLiveDriverRoute(
  driverPosition: GeoPoint | null,
  target: GeoPoint | null,
  enabled: boolean,
  waypoints?: GeoPoint[],
): TripRoute | null {
  const [route, setRoute] = useState<TripRoute | null>(null);
  const lastFetchTimeRef = useRef(0);
  const currentRouteRef = useRef<GeoPoint[] | null>(null);
  const inFlightRef = useRef(false);
  /** Counts the requests: only the last one is heard. */
  const requestRef = useRef(0);
  const mountedRef = useRef(true);
  /** The line the last request was for, and how many failed since the last answer. */
  const askedKeyRef = useRef<string>('');
  const failuresRef = useRef(0);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Looks again whether a route is needed. Without it only a new position did, and a driver who
  // waits at a light says the same one for a minute (TG-8).
  const [looked, lookAgain] = useReducer((n: number) => n + 1, 0);
  /** The line the map needs now: this target through these stops. '' when it needs none. */
  const wantedRef = useRef<string>('');

  useEffect(() => {
    mountedRef.current = true;
    const forgetReconnect = onDeviceReconnect(() => {
      // What was asked during the cut is asked again at once, also if it is still open.
      if (inFlightRef.current || failuresRef.current > 0) {
        requestRef.current += 1;
        inFlightRef.current = false;
        failuresRef.current = 0;
        lastFetchTimeRef.current = 0;
      }
      lookAgain();
    });
    return () => {
      mountedRef.current = false;
      forgetReconnect();
      if (retryRef.current) clearTimeout(retryRef.current);
    };
  }, []);

  // Clear route when disabled
  useEffect(() => {
    if (!enabled) {
      setRoute(null);
      currentRouteRef.current = null;
      lastFetchTimeRef.current = 0;
    }
  }, [enabled]);

  useEffect(() => {
    wantedRef.current = '';
    if (!enabled || !driverPosition || !target) return;

    // When the rider adds/removes a stop, the waypoint list changes — force
    // a fresh fetch so the route re-threads through it immediately (the
    // driver may still be "on" the old polyline, so deviation alone wouldn't
    // trigger a refetch).
    const wanted = [target, ...(waypoints ?? [])].map(w => `${w.latitude},${w.longitude}`).join('|');
    if (wanted !== askedKeyRef.current) {
      askedKeyRef.current = wanted;
      currentRouteRef.current = null;
      lastFetchTimeRef.current = 0;
      failuresRef.current = 0;
    }

    // Skip if already very close to target
    const distToTarget = haversineDistance(driverPosition, target);
    if (distToTarget < NEAR_TARGET_M) {
      setRoute(null);
      currentRouteRef.current = null;
      return;
    }

    wantedRef.current = wanted;

    // Skip if a fetch is already in flight (avoid duplicate concurrent OSRM calls)
    if (inFlightRef.current) return;

    const now = Date.now();
    const sinceLastFetch = now - lastFetchTimeRef.current;
    const isFirstFetch = lastFetchTimeRef.current === 0;
    const currentRoute = currentRouteRef.current;
    // One that failed waits longer each time, or a driver on the move asks three services every three seconds.
    const waitMs = Math.min(MAX_RETRY_MS, MIN_INTERVAL_MS * 2 ** Math.max(0, failuresRef.current - 1));

    // Decide whether to refetch:
    //   - First fetch: yes
    //   - Driver deviated > DEVIATION_M from current polyline: yes (unless we just fetched < MIN_INTERVAL_MS ago)
    //   - Otherwise: no (the existing route is still valid)
    let shouldFetch = false;
    let reason: 'first' | 'deviation' | 'stale-no-cache' | 'skip' = 'skip';
    let offRouteM = 0;

    if (isFirstFetch) {
      shouldFetch = true;
      reason = 'first';
    } else if (currentRoute && currentRoute.length >= 2) {
      offRouteM = distanceToPolyline(driverPosition, currentRoute);
      if (offRouteM > DEVIATION_M && sinceLastFetch >= waitMs) {
        shouldFetch = true;
        reason = 'deviation';
      }
    } else if (sinceLastFetch >= waitMs) {
      // No current polyline cached but it's been a while — try again
      shouldFetch = true;
      reason = 'stale-no-cache';
    }

    if (!shouldFetch) return;

    // BUG-279 — diagnostic log so the user (and Metro) can see when a
    // refetch fires. Useful while testing: open the client app, watch
    // Metro logs, drive a parallel street with Lockito and confirm a
    // `[useLiveDriverRoute] refetch reason=deviation off=78m` line.
    if (__DEV__) {
      // eslint-disable-next-line no-console
      console.log('[useLiveDriverRoute] refetch', {
        reason,
        off_m: Math.round(offRouteM),
        since_last_ms: sinceLastFetch,
        target: { lat: target.latitude.toFixed(5), lng: target.longitude.toFixed(5) },
      });
    }

    inFlightRef.current = true;
    const request = ++requestRef.current;
    if (retryRef.current) clearTimeout(retryRef.current);

    (async () => {
      const asked = (waypoints && waypoints.length > 0)
        ? fetchMultiStopRoute([
            { lat: driverPosition.latitude, lng: driverPosition.longitude },
            ...waypoints.map(w => ({ lat: w.latitude, lng: w.longitude })),
            { lat: target.latitude, lng: target.longitude },
          ])
        : fetchRoute(
            { lat: driverPosition.latitude, lng: driverPosition.longitude },
            { lat: target.latitude, lng: target.longitude },
          );
      let open: ReturnType<typeof setTimeout> | undefined;
      const result = await Promise.race([
        asked.catch(() => null),
        new Promise<null>((resolve) => { open = setTimeout(() => resolve(null), OPEN_MS); }),
      ]);
      clearTimeout(open);
      if (request !== requestRef.current) return;

      // TG-8: an answer is dropped when the ride asks for another line, not when the driver moved
      // meanwhile. Positions come once a second: on a slower network no answer was ever used.
      inFlightRef.current = false;
      if (!mountedRef.current) return;
      if (wantedRef.current !== wanted) {
        // The other line was not asked while this one was on its way.
        if (wantedRef.current) lookAgain();
        return;
      }

      lastFetchTimeRef.current = Date.now();
      if (!result) {
        failuresRef.current += 1;
        retryRef.current = setTimeout(lookAgain, Math.min(MAX_RETRY_MS, MIN_INTERVAL_MS * 2 ** (failuresRef.current - 1)));
        return;
      }
      failuresRef.current = 0;
      const coords = result.coordinates.map(([lat, lng]) => ({ latitude: lat, longitude: lng }));
      currentRouteRef.current = coords;
      setRoute({ coordinates: coords, stops: waypoints ?? [] });
      if (__DEV__) {
        // eslint-disable-next-line no-console
        console.log('[useLiveDriverRoute] route updated', { points: coords.length, distance_m: result.distance_m });
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    enabled,
    driverPosition?.latitude,
    driverPosition?.longitude,
    target?.latitude,
    target?.longitude,
    // Re-thread the live route when the rider's stop list changes (by value).
    JSON.stringify(waypoints),
    looked,
  ]);

  return route;
}

/**
 * @deprecated Use `useLiveDriverRoute` instead. Kept as a thin wrapper for
 * backward compatibility with existing callers in RideActiveView.
 */
export function useDriverToPickupRoute(
  driverPosition: GeoPoint | null,
  pickupLocation: GeoPoint | null,
  rideStatus: string | null,
): GeoPoint[] | null {
  const route = useLiveDriverRoute(
    driverPosition,
    pickupLocation,
    rideStatus === 'accepted' || rideStatus === 'driver_en_route',
  );
  return route?.coordinates ?? null;
}

// ============================================================
// The routes of a ride (TG-8): the trip, the driver's way to the pickup, and
// from the driver to the destination once the trip has started.
//
// Each request goes to a paid service, so a route is asked for once and again
// only when the driver leaves it. The answer that counts is the one of the last
// request: it used to be thrown away every time the driver moved, and on a slow
// connection the line never came.
// ============================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchCarRoute, fetchVehicleRoute } from '@tricigo/api';
import { haversineDistance, type GeoPoint } from '@tricigo/utils';
import { joinedTo, placeOnPath, routePath, type RoutePath } from './path';

export interface RideRoute {
  path: RoutePath;
  /** What the router says it takes from end to end. */
  durationS: number | null;
  /** The router did not answer: straight lines between the points. */
  straight: boolean;
}

/** Further than this from its route, the driver took another street. */
const OFF_ROUTE_M = 50;
const ASK_AGAIN_MS = 5_000;
/** After a request that failed. While the driver does not move, twice as long each time, up to 80 s. */
const RETRY_MS = 10_000;
/** A request that has not answered by now is given up. */
const LOST_MS = 20_000;

const lineOf = (points: readonly GeoPoint[]) => points.map((p) => `${p.latitude},${p.longitude}`).join('|');

function straightRoute(points: readonly GeoPoint[]): RideRoute | null {
  const path = routePath(points);
  return path && { path, durationS: null, straight: true };
}

const stopsOf = (points: readonly GeoPoint[]) => points.map((p) => ({ lat: p.latitude, lng: p.longitude }));

/** The route through some points for the vehicle of the ride (TG-89), or null when nobody could tell. */
async function askRoute(
  points: readonly GeoPoint[],
  service: string | null | undefined,
  car?: ReturnType<typeof fetchCarRoute>,
): Promise<RideRoute | null> {
  let answer: Awaited<ReturnType<typeof fetchVehicleRoute>> = null;
  try {
    answer = await fetchVehicleRoute(stopsOf(points), service, car);
  } catch {
    // The same as no answer.
  }
  if (!answer || answer.coordinates.length < 2) return null;
  const line = answer.coordinates.map(([latitude, longitude]) => ({ latitude, longitude }));
  // The router stops at the nearest street: the line goes on to the pins.
  const path = routePath(joinedTo(points[0]!, line, points[points.length - 1]!));
  return path && { path, durationS: answer.duration_s > 0 ? answer.duration_s : null, straight: false };
}

/** Goes up when the connection comes back, while `wanted`. */
function useBackOnline(wanted: boolean): number {
  const [times, setTimes] = useState(0);
  useEffect(() => {
    if (!wanted) return;
    const onOnline = () => setTimes((n) => n + 1);
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [wanted]);
  return times;
}

/** The planned trip, through its stops. */
export function usePlannedRoute(points: readonly GeoPoint[], active: boolean, service?: string | null): RideRoute | null {
  const [route, setRoute] = useState<(RideRoute & { key: string }) | null>(null);
  const asked = useRef<string | null>(null);
  const line = lineOf(points);
  const online = useBackOnline(active && !!route?.straight);
  const way = `${line}#${online}`;
  const key = `${way}#${service ?? ''}`;
  const latest = useRef(points);
  latest.current = points;
  const request = useRef(0);
  /** What the router said for a car, also on its way: support can change the vehicle of a ride that searches. */
  const car = useRef<{ way: string; route: ReturnType<typeof fetchCarRoute> } | null>(null);

  useEffect(() => {
    if (!active || asked.current === key) return;
    asked.current = key;
    const from = latest.current;
    const id = ++request.current;
    if (car.current?.way !== way) car.current = { way, route: fetchCarRoute(stopsOf(from)).catch(() => null) };
    void askRoute(from, service, car.current.route).then((answer) => {
      if (request.current !== id) return;
      const found = answer ?? straightRoute(from);
      setRoute(found && { ...found, key: line });
    });
  }, [active, key, way, line, service]);

  // The route of other points is not this trip.
  return route?.key === line ? route : null;
}

interface DriverRouteOptions {
  active: boolean;
  driver: GeoPoint | null;
  /** The stops still to visit, in order. */
  via: readonly GeoPoint[];
  to: GeoPoint;
  /** Changes when the way itself changes (a stop was added), not when the driver leaves one behind. */
  wayKey: string;
  /** Nearer than this to the end there is nothing to draw. */
  arrivedM: number;
  /** The ride's service. */
  service?: string | null;
}

/** From the driver to a point, asked again when the driver takes another street. */
export function useDriverRoute({ active, driver, via, to, wayKey, arrivedM, service }: DriverRouteOptions): RideRoute | null {
  const [route, setRoute] = useState<(RideRoute & { wayKey: string }) | null>(null);
  const request = useRef({ id: 0, at: 0, waiting: false, way: '', alongM: null as number | null, failed: 0 });
  const online = useBackOnline(active && !!route && (route.straight || route.wayKey !== wayKey));
  // A driver who waits says nothing new, and the route is still to come.
  const [looks, setLooks] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lookAgainIn = (ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setLooks((n) => n + 1), ms);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const way = `${wayKey}#${online}#${service ?? ''}`;
  const latest = useRef({ driver, via, to, route, wayKey });
  latest.current = { driver, via, to, route, wayKey };

  useEffect(() => {
    const now = Date.now();
    const state = request.current;
    const { driver: from, via: stops, to: end, route: drawn, wayKey: goes } = latest.current;
    if (!active) {
      clearTimeout(timer.current);
      request.current = { id: state.id + 1, at: 0, waiting: false, way: '', alongM: null, failed: 0 };
      setRoute(null);
      return;
    }
    if (!from) return;
    const newWay = state.way !== way;
    if (newWay) {
      state.way = way;
      state.alongM = null;
      state.failed = 0;
    }
    if (stops.length === 0 && haversineDistance(from, end) < arrivedM) return;

    let due = newWay || state.at === 0;
    if (!due && !(state.waiting && now - state.at < LOST_MS)) {
      if (drawn && !drawn.straight && drawn.wayKey === goes) {
        const { alongM, offM } = placeOnPath(drawn.path, from, state.alongM);
        state.alongM = alongM;
        due = offM > OFF_ROUTE_M && now - state.at >= ASK_AGAIN_MS;
      } else {
        due = now - state.at >= RETRY_MS;
      }
    }
    if (!due) return;

    const id = state.id + 1;
    Object.assign(state, { id, at: now, waiting: true });
    lookAgainIn(LOST_MS);
    void askRoute([from, ...stops, end], service).then((answer) => {
      if (request.current.id !== id) return;
      const failed = answer ? 0 : request.current.failed + 1;
      Object.assign(request.current, { at: Date.now(), waiting: false, alongM: null, failed });
      if (answer) clearTimeout(timer.current);
      else lookAgainIn(RETRY_MS * 2 ** Math.min(failed - 1, 3));
      // The route of this same way, good a moment ago, is better than a straight line.
      setRoute((shown) => {
        if (!answer && shown && !shown.straight && shown.wayKey === goes) return shown;
        const found = answer ?? straightRoute([from, ...stops, end]);
        return found && { ...found, wayKey: goes };
      });
    });
  }, [active, driver?.latitude, driver?.longitude, way, arrivedM, looks, service]);

  // The route of before a stop was added does not go by it. Until the new one comes, straight through what is left.
  const line = lineOf([...via, to]);
  const old = active && !!route && route.wayKey !== wayKey;
  const provisional = useMemo(() => {
    const { driver: from, via: stops, to: end } = latest.current;
    return old && from ? straightRoute([from, ...stops, end]) : null;
  }, [old, line, driver?.latitude, driver?.longitude]);
  if (!active) return null;
  return old ? provisional : route;
}

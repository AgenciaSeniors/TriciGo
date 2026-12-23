import {
  checkRoute,
  dropSilentStops,
  fetchMultiStopRoute,
  fetchNavigationRoute,
  fetchRoute,
  waypointsAround,
  type NavigationRouteResult,
  type RouteResult,
} from '@tricigo/utils';
import { getSupabaseClient } from './client';

/**
 * TG-89: the route for a vehicle. Every provider answers with a car's; a tricycle, a motorbike or
 * a bicycle may not use all of it (the tunnel of the bay). The car's route is checked against
 * VEHICLE_ROUTE_RULES and, only when it uses a forbidden stretch, another one is asked for through
 * a point that leaves it out, and checked too: a router can come back to the tunnel after it.
 *
 * It never stops a ride. With the switch off or unreadable the answer is today's route, and when no
 * other route comes it is today's route too, marked `unavoidable` so the screens say it.
 */
export const VEHICLE_ROUTES_FLAG = 'vehicle_routes_enabled';

const FLAG_TTL_MS = 5 * 60 * 1000;
const FLAG_RETRY_MS = 30 * 1000;
const FLAG_WAIT_MS = 3000;
const AROUND_WAIT_MS = 10 * 1000;
const AROUND_TTL_MS = 30 * 60 * 1000;
const AROUND_MAX = 50;

export interface RoutePoint {
  lat: number;
  lng: number;
}

/** From the first point to the last through the ones between, for the map and the price. */
export async function fetchVehicleRoute(points: RoutePoint[], service: string | null | undefined): Promise<RouteResult | null> {
  const base = points.length > 2 ? await fetchMultiStopRoute(points) : await fetchRoute(points[0]!, points[1]!);
  return routeForVehicle(base, points, service);
}

/** The same with the steps the voice says. */
export async function fetchVehicleNavigationRoute(
  points: RoutePoint[],
  service: string | null | undefined,
): Promise<NavigationRouteResult | null> {
  const ask = (via: RoutePoint[]) => fetchNavigationRoute(via[0]!, via.at(-1)!, via.slice(1, -1));
  const base = await ask(points);
  return avoid(base, points, service, async (via, silent) => {
    const route = await ask(via);
    return route && dropSilentStops(route, silent);
  });
}

/** For who already has the car's route (the quote asks for it once for every service). */
export function routeForVehicle(
  base: RouteResult | null,
  points: RoutePoint[],
  service: string | null | undefined,
): Promise<RouteResult | null> {
  return avoid(base, points, service, fetchAround);
}

async function avoid<R extends RouteResult>(
  base: R | null,
  points: RoutePoint[],
  service: string | null | undefined,
  ask: (via: RoutePoint[], silent: number[]) => Promise<R | null>,
): Promise<R | null> {
  const place = base ? checkRoute(base.coordinates, service).stretches[0]?.name : undefined;
  if (!base || !place || !(await isVehicleRoutesOn())) return base;
  try {
    const route = await within(AROUND_WAIT_MS, (async () => {
      const around = await pointsAround(points, service);
      return around && ask(around.via, around.silent);
    })());
    if (route && checkRoute(route.coordinates, service).status === 'allowed') {
      return { ...route, vehicle_route: { status: 'avoided', place } };
    }
  } catch { /* no other route: today's, marked */ }
  return { ...base, vehicle_route: { status: 'unavoidable', place } };
}

/** The points of the trip plus the ones that go round, each in the leg that needs it. */
async function pointsAround(
  points: RoutePoint[],
  service: string | null | undefined,
): Promise<{ via: RoutePoint[]; silent: number[] } | null> {
  const via = [points[0]!];
  const silent: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const leg = await fetchRoute(points[i - 1]!, points[i]!);
    const around = leg && waypointsAround(checkRoute(leg.coordinates, service).stretches);
    if (!around) return null;
    for (const point of around) {
      silent.push(via.length - 1); // position among the waypoints: the origin is not one
      via.push(point);
    }
    via.push(points[i]!);
  }
  return silent.length ? { via, silent } : null;
}

const aroundCache = new Map<string, { at: number; route: Promise<RouteResult | null> }>();

/** One request for every vehicle and screen that needs the same way round. */
function fetchAround(via: RoutePoint[]): Promise<RouteResult | null> {
  const key = via.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(';');
  const cached = aroundCache.get(key);
  if (cached && Math.abs(Date.now() - cached.at) < AROUND_TTL_MS) return cached.route;
  const route = fetchMultiStopRoute(via);
  aroundCache.set(key, { at: Date.now(), route });
  if (aroundCache.size > AROUND_MAX) aroundCache.delete(aroundCache.keys().next().value!);
  const forget = () => { if (aroundCache.get(key)?.route === route) aroundCache.delete(key); };
  route.then((r) => { if (!r) forget(); }, forget);
  return route;
}

let flag: { until: number; value: Promise<boolean> } | null = null;

/** The switch (`feature_flags`). No row, an error or no answer in 3 seconds: off. */
export function isVehicleRoutesOn(): Promise<boolean> {
  const now = Date.now();
  if (flag && now < flag.until && flag.until - now <= FLAG_TTL_MS) return flag.value;
  const mine = { until: now + FLAG_TTL_MS, value: Promise.resolve(false) };
  flag = mine;
  mine.value = readFlag().catch(() => {
    mine.until = Date.now() + FLAG_RETRY_MS;
    return false;
  });
  return mine.value;
}

async function readFlag(): Promise<boolean> {
  const { data, error } = await within(FLAG_WAIT_MS, Promise.resolve(
    getSupabaseClient().from('feature_flags').select('value').eq('key', VEHICLE_ROUTES_FLAG).maybeSingle(),
  ));
  if (error) throw error;
  return data?.value === true || data?.value === 'true';
}

async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), ms);
  });
  work.catch(() => {}); // a late failure of the abandoned work is not an unhandled rejection
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** For tests: forget the switch and the routes. */
export function resetVehicleRoutes(): void {
  flag = null;
  aroundCache.clear();
}

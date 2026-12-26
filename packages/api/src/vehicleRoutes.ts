import {
  bayDetourM,
  checkRoute,
  dropSilentStops,
  fetchMultiStopRoute,
  fetchNavigationRoute,
  fetchRoute,
  tunnelBetween,
  waypointsAround,
  type NavigationRouteResult,
  type RouteResult,
} from '@tricigo/utils';
import type { FareEstimate, VehicleRouteNotice } from '@tricigo/types';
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
const AROUND_KEEP_WAITING_MS = 20 * 1000;
const AROUND_MAX = 50;

export interface RoutePoint {
  lat: number;
  lng: number;
}

/** From the first point to the last through the ones between, for the map and the price. */
export async function fetchVehicleRoute(points: RoutePoint[], service: string | null | undefined): Promise<RouteResult | null> {
  readFlagAhead(points, service);
  return routeForVehicle(await fetchCarRoute(points), points, service);
}

/** What the router answers for a car: the start for every vehicle. A map keeps it to change vehicle without asking again. */
export function fetchCarRoute(points: RoutePoint[]): Promise<RouteResult | null> {
  return points.length > 2 ? fetchMultiStopRoute(points) : fetchRoute(points[0]!, points[1]!);
}

export function routeForVehicle(
  base: RouteResult | null,
  points: RoutePoint[],
  service: string | null | undefined,
): Promise<RouteResult | null> {
  return avoid(base, points, service, (via) => fetchAround(via, service));
}

/** The same with the steps the voice says. */
export async function fetchVehicleNavigationRoute(
  points: RoutePoint[],
  service: string | null | undefined,
): Promise<NavigationRouteResult | null> {
  const ask = (via: RoutePoint[]) => fetchNavigationRoute(via[0]!, via.at(-1)!, via.slice(1, -1));
  readFlagAhead(points, service);
  const base = await ask(points);
  return avoid(base, points, service, async (via, silent) => {
    const route = await ask(via);
    return route && dropSilentStops(route, silent);
  });
}

/**
 * The quote has the car's routes already, asked for once for every service: `through` with the
 * stops and, when there are stops, `direct` without them, which sets the price (00633). The
 * distance, the price and the note have to tell one story, so the vehicle's routes are used only
 * when both came. If one did not, or a router gave no route for a trip across the bay, both stay
 * as today and the note says the trip may be longer.
 */
export async function quoteRoutes(
  through: RouteResult | null,
  direct: RouteResult | null,
  points: RoutePoint[],
  service: string | null | undefined,
): Promise<{ route: RouteResult | null; directRoute: RouteResult | null; notice?: VehicleRouteNotice; quoted?: FareEstimate['quoted_route'] }> {
  const ends = [points[0]!, points.at(-1)!];
  const asked = points.length > 2
    ? [{ base: through, points }, { base: direct, points: ends }]
    : [{ base: through, points }];
  const found = await Promise.all(asked.map((r) => avoid(r.base, r.points, service, (via) => fetchAround(via, service))));
  const lost = found.find((r) => r?.vehicle_route?.status === 'unavoidable')?.vehicle_route;
  if (lost) return { route: through, directRoute: direct, notice: lost };
  const unseen = asked.find((r) => checkRoute(r.base?.coordinates, service).status === 'unknown');
  const place = unseen ? tunnelBetween(unseen.points, service) : null;
  if (place && (await isVehicleRoutesOn())) {
    return { route: through, directRoute: direct, notice: { status: 'unavoidable', place } };
  }
  const route = found[0] ?? null;
  const notice = found[0]?.vehicle_route ?? found[1]?.vehicle_route;
  return {
    route,
    directRoute: found[1] ?? direct,
    notice,
    quoted: notice && route
      ? { trip: tripOf(points), coordinates: route.coordinates, distance_m: route.distance_m, duration_s: route.duration_s }
      : undefined,
  };
}

const tripOf = (points: RoutePoint[]) => points.map((p) => `${p.lat},${p.lng}`).join(';');

/**
 * The line and the distance of a booking are those of its price. The quote decides once, with both of
 * its routes; the map asks for the car's (`car`) and may find a way round the quote did not (`own`),
 * so it draws that one only while there is no price.
 */
export function routeOfQuote(
  quote: Pick<FareEstimate, 'quoted_route'> | null | undefined,
  points: RoutePoint[],
  own: RouteResult | null,
  car: RouteResult | null,
): RouteResult | null {
  if (!quote) return own;
  if (quote.quoted_route?.trip === tripOf(points)) return quote.quoted_route;
  return own?.vehicle_route?.status === 'avoided' ? car : own;
}

/**
 * What the way round adds to the detour of the stops, in metres in a straight line: for the price
 * on the device when the server's (00829) does not come.
 */
export async function stopsDetourM(points: RoutePoint[], service: string | null | undefined): Promise<number> {
  // Below zero when the stops go round the bay already: the direct trip has the way round too, and it is not paid twice.
  const more = bayDetourM(points, service) - bayDetourM([points[0]!, points.at(-1)!], service);
  return more !== 0 && (await isVehicleRoutesOn()) ? more : 0;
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
      const around = await pointsAround(base, points, service);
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
  base: RouteResult,
  points: RoutePoint[],
  service: string | null | undefined,
): Promise<{ via: RoutePoint[]; silent: number[] } | null> {
  // At the same time: one after the other, two stops on a slow network used up the whole wait.
  const legs = points.length > 2
    ? await Promise.all(points.slice(1).map((to, i) => fetchRoute(points[i]!, to)))
    : [base];
  const via = [points[0]!];
  const silent: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const leg = legs[i - 1];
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

/** One request for every vehicle and screen that needs the same way round. A failure is not kept, nor one this vehicle may not take. */
function fetchAround(via: RoutePoint[], service: string | null | undefined): Promise<RouteResult | null> {
  const key = via.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(';');
  const cached = aroundCache.get(key);
  if (cached && Math.abs(Date.now() - cached.at) < AROUND_TTL_MS) return cached.route;
  // A stalled answer would keep everyone who shares it waiting.
  const route = within(AROUND_KEEP_WAITING_MS, fetchMultiStopRoute(via)).catch(() => null);
  aroundCache.set(key, { at: Date.now(), route });
  if (aroundCache.size > AROUND_MAX) aroundCache.delete(aroundCache.keys().next().value!);
  const forget = () => { if (aroundCache.get(key)?.route === route) aroundCache.delete(key); };
  route.then((r) => { if (checkRoute(r?.coordinates, service).status !== 'allowed') forget(); }, forget);
  return route;
}

/** Reads the switch while the router answers, for a trip that may need it: nobody waits for it after the route. */
export function readFlagAhead(points: RoutePoint[], service: string | null | undefined): void {
  if (tunnelBetween(points, service)) void isVehicleRoutesOn();
}

let flag: { until: number; value: Promise<boolean> } | null = null;

/**
 * The switch (`feature_flags`), kept for 5 minutes. No row is off. An error, or no answer in 3
 * seconds, is off too, whatever the server said before: turning it off has to reach everybody. It
 * is asked again in 30 seconds.
 */
export function isVehicleRoutesOn(): Promise<boolean> {
  const now = Date.now();
  if (flag && now < flag.until && flag.until - now <= FLAG_TTL_MS) return flag.value;
  const mine = { until: now + FLAG_TTL_MS, value: Promise.resolve(false) };
  flag = mine;
  const answer = readFlag().then((on) => {
    if (flag === mine) { // also when it comes late: it counts from then on
      mine.value = Promise.resolve(on);
      mine.until = Date.now() + FLAG_TTL_MS;
    }
    return on;
  });
  mine.value = within(FLAG_WAIT_MS, answer).catch(() => {
    mine.until = Date.now() + FLAG_RETRY_MS;
    return false;
  });
  return mine.value;
}

async function readFlag(): Promise<boolean> {
  const { data, error } = await getSupabaseClient()
    .from('feature_flags').select('value').eq('key', VEHICLE_ROUTES_FLAG).maybeSingle();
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

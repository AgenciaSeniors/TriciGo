import type { NavigationRouteResult, NavigationStep } from './geo';
import { BAY_CUT, BAY_JUNCTION, VEHICLE_ROUTE_RULES, type VehicleRouteRule } from './vehicleRouteRules';

/**
 * TG-89: does a route use a stretch its vehicle may not use? Pure: no network, no clock.
 * Who asks for another route is `vehicleRoutes.ts` of @tricigo/api.
 */
export type RouteVehicle = 'auto' | 'moto' | 'triciclo' | 'bicicleta';

export interface ForbiddenStretch {
  /** Id of the rule in VEHICLE_ROUTE_RULES. */
  rule: string;
  name: string;
  /** The side it goes to; null inside an area or against the drawn direction. */
  toward: string | null;
  /** Metres from the start of the route. */
  fromM: number;
  toM: number;
}

export interface RouteCheck {
  /** 'unknown': the points are not a road route. It is not a yes. */
  status: 'allowed' | 'forbidden' | 'unknown';
  stretches: ForbiddenStretch[];
}

type LatLng = [number, number];

const STEP_M = 10; // how finely the route is read next to a rule
const JOIN_M = 40; // a gap this short does not split a stretch in two
const MAX_ANGLE = 40; // a street that crosses a stretch is not the stretch
const LONGEST_GAP_M = 3000; // real routes have 900 m at most between two points
const STRAIGHT_LINE_M = 500; // two points further apart than this are a line on a map, not a route
const ALREADY_IN_M = 30; // a route that starts on the stretch: the driver is on it, let them out
const CUBA = { south: 19.3, north: 23.7, west: -85.2, east: -73.8 };

const VEHICLE_OF = new Map<string, RouteVehicle>(Object.entries({
  auto_standard: 'auto',
  auto_confort: 'auto',
  moto_standard: 'moto',
  moto_deportiva: 'moto',
  triciclo_basico: 'triciclo',
  triciclo_premium: 'triciclo',
  triciclo_cargo: 'triciclo',
  bicicleta_envio: 'bicicleta',
} as const));

/** Null for a service that does not name a vehicle (the old `mensajeria`): it keeps today's route. */
export function routeVehicle(service: string | null | undefined): RouteVehicle | null {
  return (service && VEHICLE_OF.get(service)) || null;
}

export function checkRoute(
  coordinates: LatLng[] | null | undefined,
  service: string | null | undefined,
  rules: readonly VehicleRouteRule[] = VEHICLE_ROUTE_RULES,
): RouteCheck {
  if (!isRoute(coordinates)) return { status: 'unknown', stretches: [] };
  const vehicle = routeVehicle(service);
  const stretches = rules
    .filter((rule) => vehicle !== null && rule.state === 'confirmed' && rule.denied.includes(vehicle))
    .flatMap((rule) => passes(coordinates, rule))
    .filter((stretch) => stretch.fromM > ALREADY_IN_M)
    .sort((a, b) => a.fromM - b.fromM);
  return { status: stretches.length ? 'forbidden' : 'allowed', stretches };
}

/** Whether the two points are on different sides of the channel: only those trips can meet the tunnel. */
export function crossesBay(from: { lat: number; lng: number }, to: { lat: number; lng: number }): boolean {
  let crossings = 0;
  for (let i = 1; i < BAY_CUT.length; i++) {
    if (cross([from.lat, from.lng], [to.lat, to.lng], BAY_CUT[i - 1]!, BAY_CUT[i]!)) crossings += 1;
  }
  return crossings % 2 === 1;
}

/** The tunnel a trip through these points would meet, or null: for when there is no route to check. */
export function tunnelBetween(points: { lat: number; lng: number }[], service: string | null | undefined): string | null {
  const vehicle = routeVehicle(service);
  const tunnel = VEHICLE_ROUTE_RULES.find((rule) => rule.id === 'bay-tunnel');
  if (!tunnel || vehicle === null || !tunnel.denied.includes(vehicle)) return null;
  return points.some((p, i) => i > 0 && crossesBay(points[i - 1]!, p)) ? tunnel.name : null;
}

/**
 * How much longer than the straight line a path through these points is for a vehicle that goes
 * round the bay, in metres. A copy of _vehicle_path_m (00829), which prices the stops: change both.
 */
export function bayDetourM(points: { lat: number; lng: number }[], service: string | null | undefined): number {
  if (!tunnelBetween(points, service)) return 0;
  const [head, junction] = [BAY_CUT.at(-1)!, BAY_JUNCTION];
  const fromHead = ({ lat, lng }: { lat: number; lng: number }) => {
    // The far shore north of the junction is reached by it.
    const acrossLng = head[1] + ((lng - head[1]) * (junction[0] - head[0])) / (lat - head[0]);
    const byJunction = lat >= junction[0] && acrossLng <= junction[1]
      && !crossesBay({ lat, lng }, { lat: junction[0], lng: junction[1] });
    return byJunction ? metres(head, junction) + metres(junction, [lat, lng]) : metres(head, [lat, lng]);
  };
  return points.reduce((sum, to, i) => {
    const from = points[i - 1];
    if (!from || !crossesBay(from, to)) return sum;
    const extra = fromHead(from) + fromHead(to) - metres([from.lat, from.lng], [to.lat, to.lng]);
    return sum + Math.min(Math.max(extra, 0), 15_000);
  }, 0);
}

/** Where to pass to leave out each stretch, in order; null when one of them has no way round written. */
export function waypointsAround(stretches: ForbiddenStretch[]): { lat: number; lng: number }[] | null {
  const points = stretches.map((s) => VEHICLE_ROUTE_RULES
    .find((rule) => rule.id === s.rule)?.lines?.find((line) => line.toward === s.toward)?.around);
  return points.every((p) => p !== undefined) ? points.map((p) => ({ lat: p![0], lng: p![1] })) : null;
}

/**
 * The points a route was sent through only to choose the road are not stops: their arrival and the
 * departure after it are taken out, and the metres go to the step before. `silent` are positions
 * among the waypoints; the passenger's stops that remain keep their own number.
 */
export function dropSilentStops<R extends NavigationRouteResult>(route: R, silent: number[]): R {
  if (silent.length === 0) return route;
  const steps: NavigationStep[] = [];
  let afterSilent = false;
  for (const step of route.steps) {
    const index = step.waypoint_index;
    if (index !== undefined && silent.includes(index)) {
      afterSilent = true;
      continue;
    }
    const before = steps.at(-1);
    if (afterSilent && before) {
      steps[steps.length - 1] = {
        ...before,
        distance_m: before.distance_m + step.distance_m,
        duration_s: before.duration_s + step.duration_s,
        geometry: [...before.geometry, ...step.geometry],
      };
    } else {
      steps.push(index === undefined ? step : { ...step, waypoint_index: index - silent.filter((i) => i < index).length });
    }
    afterSilent = false;
  }
  return { ...route, steps };
}

function isRoute(points: LatLng[] | null | undefined): points is LatLng[] {
  if (!Array.isArray(points) || points.length < 2 || !points.every(isInCuba)) return false;
  if (points.length === 2) return metres(points[0]!, points[1]!) <= STRAIGHT_LINE_M;
  return points.every((p, i) => i === 0 || metres(points[i - 1]!, p) <= LONGEST_GAP_M);
}

function isInCuba(point: LatLng): boolean {
  if (!Array.isArray(point)) return false;
  const [lat, lng] = point; // NaN fails every comparison
  return lat >= CUBA.south && lat <= CUBA.north && lng >= CUBA.west && lng <= CUBA.east;
}

/** Every time the route goes along the rule, in order: there and back is two. */
function passes(route: LatLng[], rule: VehicleRouteRule): ForbiddenStretch[] {
  const near = nearBox(rule);
  const found: ForbiddenStretch[] = [];
  let doneM = 0;
  for (let i = 1; i < route.length; i++) {
    const [a, b] = [route[i - 1]!, route[i]!];
    const lengthM = metres(a, b);
    if (lengthM > 0 && near(a, b)) {
      const steps = Math.ceil(lengthM / STEP_M);
      const heading = bearing(a, b);
      for (let k = 0; k < steps; k++) {
        const f = (k + 0.5) / steps;
        const hit = touches(rule, [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], heading);
        if (!hit) continue;
        const [fromM, toM] = [doneM + (k / steps) * lengthM, doneM + ((k + 1) / steps) * lengthM];
        const last = found.at(-1);
        if (last && last.toward === hit.toward && fromM - last.toM <= JOIN_M) last.toM = toM;
        else found.push({ rule: rule.id, name: rule.name, toward: hit.toward, fromM, toM });
      }
    }
    doneM += lengthM;
  }
  return found.filter((s) => s.toM - s.fromM >= (rule.minRunM ?? STEP_M));
}

function touches(rule: VehicleRouteRule, point: LatLng, heading: number): { toward: string | null } | null {
  if (rule.area) return isInside(point, rule.area) ? { toward: null } : null;
  let best: { along: boolean; distanceM: number; toward: string | null } | null = null;
  for (const line of rule.lines ?? []) {
    for (let i = 1; i < line.points.length; i++) {
      const [a, b] = [line.points[i - 1]!, line.points[i]!];
      const turn = Math.abs(((heading - bearing(a, b) + 540) % 360) - 180);
      const along = turn <= MAX_ANGLE;
      if (!along && turn < 180 - MAX_ANGLE) continue;
      const distanceM = metresToSegment(point, a, b);
      if (distanceM > (rule.toleranceM ?? STEP_M)) continue;
      // Two tubes side by side: the one that goes the same way names the direction.
      if (!best || (along && !best.along) || (along === best.along && distanceM < best.distanceM)) {
        best = { along, distanceM, toward: along ? line.toward : null };
      }
    }
  }
  return best;
}

function nearBox(rule: VehicleRouteRule): (a: LatLng, b: LatLng) => boolean {
  const points = rule.area ?? (rule.lines ?? []).flatMap((line) => line.points);
  const margin = (rule.toleranceM ?? STEP_M) / 100_000; // a little more than the tolerance, in degrees
  const lat = points.map((p) => p[0]);
  const lng = points.map((p) => p[1]);
  const [south, north] = [Math.min(...lat) - margin, Math.max(...lat) + margin];
  const [west, east] = [Math.min(...lng) - margin, Math.max(...lng) + margin];
  return (a, b) => Math.max(a[0], b[0]) >= south && Math.min(a[0], b[0]) <= north
    && Math.max(a[1], b[1]) >= west && Math.min(a[1], b[1]) <= east;
}

// ── Geometry on a flat sheet, exact enough for a city ──
const RAD = Math.PI / 180;
const EARTH_M = 6_371_008.8;

function flat([lat, lng]: LatLng, [lat0, lng0]: LatLng): LatLng {
  return [(lng - lng0) * Math.cos(lat0 * RAD) * EARTH_M * RAD, (lat - lat0) * EARTH_M * RAD];
}

function metres([lat1, lng1]: LatLng, [lat2, lng2]: LatLng): number {
  const h = Math.sin(((lat2 - lat1) * RAD) / 2) ** 2
    + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lng2 - lng1) * RAD) / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bearing(a: LatLng, b: LatLng): number {
  const [x, y] = flat(b, a);
  return Math.atan2(x, y) / RAD;
}

function metresToSegment(point: LatLng, a: LatLng, b: LatLng): number {
  const [px, py] = flat(point, a);
  const [bx, by] = flat(b, a);
  const t = Math.max(0, Math.min(1, (px * bx + py * by) / (bx * bx + by * by || 1)));
  return Math.hypot(px - bx * t, py - by * t);
}

function side(a: LatLng, b: LatLng, p: LatLng): number {
  return Math.sign((b[1] - a[1]) * (p[0] - a[0]) - (b[0] - a[0]) * (p[1] - a[1]));
}

/** Half-open on the cut, so a trip through one of its corners counts once. */
function cross(a: LatLng, b: LatLng, c: LatLng, d: LatLng): boolean {
  return side(a, b, c) >= 0 !== side(a, b, d) >= 0 && side(c, d, a) !== side(c, d, b);
}

function isInside([lat, lng]: LatLng, ring: LatLng[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[yi, xi], [yj, xj]] = [ring[i]!, ring[j]!];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

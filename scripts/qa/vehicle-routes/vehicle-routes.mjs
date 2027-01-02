// TG-89 prototype. Pure functions: no network, no clock of their own, nothing from the product.
//
//   checkRoute(coordinates, service) says whether a route uses a stretch that vehicle may not use.
//
// `coordinates` is what fetchRoute returns today: [lat, lng] pairs, in order.
import { BAY, RULES } from './rules.mjs';

const STEP_M = 10; // how finely the route is read next to a rule
const JOIN_M = 40; // a gap this short does not split a stretch in two
const MAX_ANGLE = 40; // a street that crosses a stretch is not the stretch
const LONGEST_GAP_M = 3000; // real traces here have 900 m at most between two points
const STRAIGHT_LINE_M = 500; // two points further apart than this are a line on a map, not a route
const CUBA = { south: 19.3, north: 23.7, west: -85.2, east: -73.8 }; // the box the product uses

const CLASS_OF = {
  auto_standard: 'auto',
  auto_confort: 'auto',
  moto_standard: 'moto',
  moto_deportiva: 'moto',
  triciclo_basico: 'triciclo',
  triciclo_premium: 'triciclo',
  triciclo_cargo: 'triciclo',
  bicicleta_envio: 'bicicleta',
};

/** The class a restriction names. An old delivery without a vehicle, or a new service, is 'unknown'. */
export function vehicleClass(service) {
  return typeof service === 'string' && Object.hasOwn(CLASS_OF, service) ? CLASS_OF[service] : 'unknown';
}

/**
 * status 'allowed'   nothing on the route is forbidden to this vehicle
 *        'forbidden' `stretches` says which rule, toward where and between which metres
 *        'unknown'   the points are not a road route. Do not offer it: it is not a yes.
 *
 * An unknown vehicle gets every restriction. `proposed` also applies the rules nobody has confirmed.
 */
export function checkRoute(coordinates, service, { rules = RULES, at = new Date(), proposed = false } = {}) {
  if (!isRoute(coordinates)) return { status: 'unknown', stretches: [] };
  const vehicle = vehicleClass(service);
  const stretches = rules
    .filter((rule) => vehicle === 'unknown' || rule.denied.includes(vehicle))
    .filter((rule) => proposed || rule.state === 'confirmed')
    .filter((rule) => (!rule.from || at >= new Date(rule.from)) && (!rule.until || at < new Date(rule.until)))
    .flatMap((rule) => passes(coordinates, rule))
    .sort((a, b) => a.fromM - b.fromM);
  return { status: stretches.length ? 'forbidden' : 'allowed', stretches };
}

/**
 * The least a trip can measure for a vehicle that cannot cross the channel, or null when both ends
 * are on the same side of the bay. It needs no router, so the server can refuse a shorter quote.
 */
export function overlandFloorM(from, to) {
  let crossings = 0;
  for (let i = 1; i < BAY.cut.length; i++) if (cross(from, to, BAY.cut[i - 1], BAY.cut[i])) crossings += 1;
  return crossings % 2 ? metres(from, BAY.head) + metres(BAY.head, to) : null;
}

function isRoute(points) {
  if (!Array.isArray(points) || points.length < 2) return false;
  if (!points.every(isInCuba)) return false;
  if (points.length === 2) return metres(points[0], points[1]) <= STRAIGHT_LINE_M;
  return points.every((p, i) => i === 0 || metres(points[i - 1], p) <= LONGEST_GAP_M);
}

function isInCuba(point) {
  if (!Array.isArray(point)) return false;
  const [lat, lng] = point; // NaN fails every comparison
  return lat >= CUBA.south && lat <= CUBA.north && lng >= CUBA.west && lng <= CUBA.east;
}

/** Every time the route goes along the rule, in order: there and back with a stop is two. */
function passes(route, rule) {
  const near = nearBox(rule);
  const found = [];
  let doneM = 0;
  for (let i = 1; i < route.length; i++) {
    const [a, b] = [route[i - 1], route[i]];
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
  return found
    .filter((s) => s.toM - s.fromM >= (rule.minRunM ?? STEP_M))
    .map((s) => ({ ...s, fromM: Math.round(s.fromM), toM: Math.round(s.toM) }));
}

function touches(rule, point, heading) {
  if (rule.area) return isInside(point, rule.area) ? { toward: null } : null;
  let best = null;
  for (const line of rule.lines) {
    for (let i = 1; i < line.points.length; i++) {
      const [a, b] = [line.points[i - 1], line.points[i]];
      const turn = Math.abs(((heading - bearing(a, b) + 540) % 360) - 180);
      const along = turn <= MAX_ANGLE;
      const against = turn >= 180 - MAX_ANGLE && !rule.oneDirection;
      if (!along && !against) continue;
      const distanceM = metresToSegment(point, a, b);
      if (distanceM > rule.toleranceM) continue;
      // Two tubes side by side: the one that goes the same way names the direction.
      if (!best || (along && !best.along) || (along === best.along && distanceM < best.distanceM)) {
        best = { along, distanceM, toward: along ? line.toward : null };
      }
    }
  }
  return best;
}

function nearBox(rule) {
  const points = rule.area ?? rule.lines.flatMap((line) => line.points);
  const margin = (rule.toleranceM ?? 0) / 100_000; // a little more than the tolerance, in degrees
  const lat = points.map((p) => p[0]);
  const lng = points.map((p) => p[1]);
  const [south, north] = [Math.min(...lat) - margin, Math.max(...lat) + margin];
  const [west, east] = [Math.min(...lng) - margin, Math.max(...lng) + margin];
  return (a, b) =>
    Math.max(a[0], b[0]) >= south && Math.min(a[0], b[0]) <= north && Math.max(a[1], b[1]) >= west && Math.min(a[1], b[1]) <= east;
}

// ── Geometry on a flat sheet, exact enough for a city ────────────────────────────────────────────
const RAD = Math.PI / 180;
const DEGREE_M = 6_371_008.8 * RAD;

function flat([lat, lng], [lat0, lng0]) {
  return [(lng - lng0) * Math.cos(lat0 * RAD) * DEGREE_M, (lat - lat0) * DEGREE_M];
}

export function metres([lat1, lng1], [lat2, lng2]) {
  const h = Math.sin(((lat2 - lat1) * RAD) / 2) ** 2
    + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lng2 - lng1) * RAD) / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bearing(a, b) {
  const [x, y] = flat(b, a);
  return Math.atan2(x, y) / RAD;
}

function metresToSegment(point, a, b) {
  const [px, py] = flat(point, a);
  const [bx, by] = flat(b, a);
  const t = Math.max(0, Math.min(1, (px * bx + py * by) / (bx * bx + by * by || 1)));
  return Math.hypot(px - bx * t, py - by * t);
}

function side(a, b, p) {
  return Math.sign((b[1] - a[1]) * (p[0] - a[0]) - (b[0] - a[0]) * (p[1] - a[1]));
}

/** Half-open on the cut, so a trip through one of its corners counts once. */
function cross(a, b, c, d) {
  const [sc, sd] = [side(a, b, c) >= 0, side(a, b, d) >= 0];
  return sc !== sd && side(c, d, a) !== side(c, d, b);
}

function isInside([lat, lng], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[yi, xi], [yj, xj]] = [ring[i], ring[j]];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

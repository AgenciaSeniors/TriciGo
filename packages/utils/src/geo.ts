// ============================================================
// TriciGo — Geo Utilities
// Haversine distance, road estimates, and Havana location presets
// ============================================================

import { localizeMapboxAddress } from './mapboxAddress';
import { joinAddressParts } from './addressParts';
import { cleanPlaceName, houseBehindStreet, isCoordinateText, isNearText, isSameText, nearText, withoutNearText } from './addressText';
import { addressLostItsStreet, cleanAddress, isCubanPlaceName } from './addressPlaces';
import type { ServiceTypeSlug } from '@tricigo/types';
// PR G — categorised debug logger; see packages/utils/src/mapLogger.ts.
import { mapLogger, formatBbox } from './mapLogger';

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface LocationPreset {
  label: string;
  address: string;
  latitude: number;
  longitude: number;
}

/**
 * Popular places of Havana, to choose without searching.
 *
 * Each point is on a street that a car reaches next to the place, and the address names
 * that street. They were checked one by one (TG-460): the sources and the distances are in
 * `__tests__/presetPlaces.test.ts`, which fails if a place moves more than 60 m.
 */
export const HAVANA_PRESETS: readonly LocationPreset[] = [
  { label: 'Hotel Nacional', address: 'Calle O esq. 21, Vedado', latitude: 23.14338, longitude: -82.38085 },
  { label: 'Capitolio', address: 'Paseo del Prado esq. Teniente Rey, La Habana Vieja', latitude: 23.13525, longitude: -82.35878 },
  { label: 'Plaza de la Catedral', address: 'Empedrado esq. San Ignacio, La Habana Vieja', latitude: 23.1409, longitude: -82.3523 },
  { label: 'Miramar Trade Center', address: '3ra Avenida esq. 78, Miramar', latitude: 23.10874, longitude: -82.44152 },
  { label: 'Universidad de La Habana', address: 'San Lázaro esq. L, Vedado', latitude: 23.13734, longitude: -82.38105 },
  { label: 'Malecón', address: 'Malecón y Crespo, Centro Habana', latitude: 23.14359, longitude: -82.36145 },
  { label: 'Parque Central', address: 'Paseo del Prado esq. San Rafael, La Habana Vieja', latitude: 23.13745, longitude: -82.35905 },
  { label: 'Plaza de la Revolución', address: 'Avenida Paseo, frente al Memorial José Martí', latitude: 23.12378, longitude: -82.38631 },
] as const;

/**
 * Popular places of other cities. Same rule as HAVANA_PRESETS.
 */
export const CUBA_CITY_PRESETS: readonly LocationPreset[] = [
  // Santiago de Cuba
  { label: 'Parque Céspedes', address: 'Heredia e/ San Pedro y Santo Tomás, Santiago de Cuba', latitude: 20.02121, longitude: -75.82944 },
  { label: 'Hotel Casa Granda', address: 'Heredia 201 esq. San Pedro, Santiago de Cuba', latitude: 20.02128, longitude: -75.8292 },
  // Camagüey
  { label: 'Plaza del Carmen', address: 'Carmen esq. Hermanos Agüero, Camagüey', latitude: 21.3799, longitude: -77.92356 },
  // Holguín
  { label: 'Plaza de la Marqueta', address: 'Mártires e/ Martí y Luz Caballero, Holguín', latitude: 20.88548, longitude: -76.25965 },
  // Trinidad: the streets around the square are for people on foot
  { label: 'Plaza Mayor', address: 'Boca esq. Peña, Trinidad', latitude: 21.80552, longitude: -79.9858 },
  // Varadero: the Hotel Internacional was built again with this name
  { label: 'Hotel Meliá Internacional', address: 'Avenida Las Américas, Varadero', latitude: 23.15843, longitude: -81.23996 },
  // Cienfuegos
  { label: 'Parque Martí', address: 'Avenida 54 esq. Calle 27, Cienfuegos', latitude: 22.14561, longitude: -80.45311 },
  // Santa Clara
  { label: 'Monumento Che Guevara', address: 'Avenida de los Desfiles, Santa Clara', latitude: 22.40226, longitude: -79.97945 },
  // Pinar del Río
  { label: 'Centro Histórico', address: 'Calle Martí esq. Rafael Morales, Pinar del Río', latitude: 22.41635, longitude: -83.69825 },
  // Matanzas
  { label: 'Parque de la Libertad', address: 'Milanés e/ Ayuntamiento y Santa Teresa, Matanzas', latitude: 23.04666, longitude: -81.57834 },
] as const;

/** All presets: Havana + rest of Cuba */
export const ALL_PRESETS: readonly LocationPreset[] = [...HAVANA_PRESETS, ...CUBA_CITY_PRESETS];

/** Center of Havana (used as default for Havana-specific features). */
export const HAVANA_CENTER: GeoPoint = { latitude: 23.1136, longitude: -82.3666 };

/** Center of Cuba (used as default map center for all-Cuba view). */
export const CUBA_CENTER: GeoPoint = { latitude: 21.5, longitude: -79.5 };

/** Default map zoom for Cuba-wide view */
export const CUBA_DEFAULT_ZOOM = 7;

/**
 * Offset a coordinate by a random amount within the given radius.
 * Used to protect driver privacy during ride search — passengers
 * see an approximate position (~200 m) rather than exact location.
 *
 * @param lat  — latitude in degrees
 * @param lng  — longitude in degrees
 * @param radiusMeters — maximum offset (default 200 m)
 * @returns jittered { latitude, longitude }
 */
export function jitterLocation(
  lat: number,
  lng: number,
  radiusMeters = 200,
): GeoPoint {
  // Random angle in radians (0 – 2 PI)
  const angle = Math.random() * 2 * Math.PI;
  // Random distance between 50 % and 100 % of radius
  const dist = radiusMeters * (0.5 + Math.random() * 0.5);
  // 1 degree ≈ 111 320 m at the equator
  const metersPerDegreeLat = 111_320;
  const metersPerDegreeLng = 111_320 * Math.cos((lat * Math.PI) / 180);

  return {
    latitude: lat + (dist * Math.sin(angle)) / metersPerDegreeLat,
    longitude: lng + (dist * Math.cos(angle)) / (metersPerDegreeLng || 1),
  };
}

/**
 * A position that can be measured, shown or sent, or null. 0,0 is not a place of any
 * ride: it is where a missing position falls when code writes `?? 0` (a stop at 0,0
 * read «23992 km», an SOS without a GPS fix sent a map link to the Gulf of Guinea).
 * Write `usablePosition(p?.latitude, p?.longitude)`, never `p?.latitude ?? 0`.
 * Same rule as `validCoordinates` in supabase/functions/_shared/sos-message.ts (the SOS
 * Edge Function, which cannot import this package): keep them in sync.
 */
export function usablePosition(latitude: unknown, longitude: unknown): GeoPoint | null {
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  if (latitude === 0 && longitude === 0) return null;
  return { latitude, longitude };
}

/**
 * Haversine distance between two points in meters.
 */
export function haversineDistance(from: GeoPoint, to: GeoPoint): number {
  if (!from || !to ||
      !Number.isFinite(from.latitude) || !Number.isFinite(from.longitude) ||
      !Number.isFinite(to.latitude) || !Number.isFinite(to.longitude)) {
    return 0;
  }
  const R = 6_371_000; // Earth radius in meters
  const toRad = (deg: number) => (deg * Math.PI) / 180;

  const dLat = toRad(to.latitude - from.latitude);
  const dLon = toRad(to.longitude - from.longitude);
  const lat1 = toRad(from.latitude);
  const lat2 = toRad(to.latitude);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
}

/**
 * Estimate road distance from straight-line distance.
 * Urban areas typically have a 1.3x factor.
 */
export function estimateRoadDistance(straightLineM: number): number {
  return straightLineM * 1.3;
}

/** TG-106: how much shorter than the straight line a road route may be
 *  before it is taken for a bad answer (pins off the road, inside a block). */
export const ROUTE_SNAP_TOLERANCE_M = 100;

/**
 * TG-106: a road route shorter than the straight line through its points is
 * not a route. The router can snap both points onto the same street segment
 * (a one-way street, swapped points) and answer ~0 m: "0.0 km · ~1 min" for a
 * trip that read "0.5 km" the other way round.
 *
 * Such an answer is lifted, never dropped: its distance becomes the straight
 * line through the same points (stops included), and its duration the larger
 * of the router's and the estimate for that distance. Both only grow, so a
 * fare computed from the result is never lower than from the router's answer.
 * The lift goes to the straight line itself and not to the 1.3x road estimate,
 * so crossing the tolerance moves the distance by at most the tolerance: a
 * real route 101 m short of the line is not quoted 30 % longer (zone review of
 * #1462). A plausible route, or one through a point that is not a usable
 * position (0,0, out of range, NaN), comes back unchanged.
 */
export function plausibleRoute<R extends { distance_m: number; duration_s: number }>(
  route: R,
  points: { latitude: number; longitude: number }[],
): R & { lifted: boolean } {
  if (points.some((p) => !usablePosition(p.latitude, p.longitude))) return { ...route, lifted: false };
  let lineM = 0;
  for (let i = 0; i < points.length - 1; i++) lineM += haversineDistance(points[i]!, points[i + 1]!);
  if (route.distance_m + ROUTE_SNAP_TOLERANCE_M >= lineM) return { ...route, lifted: false };
  const distance_m = Math.max(route.distance_m, lineM);
  const duration_s = Math.max(route.duration_s, estimateDuration(distance_m, 'auto_standard'));
  return { ...route, distance_m, duration_s, lifted: true };
}

/**
 * Perpendicular distance from a point to a polyline (meters).
 * Returns the shortest distance from the point to any segment of the line.
 * Used for "is the driver still on the planned route?" checks (BUG-279):
 * if the result exceeds a threshold (~50 m), the driver has deviated and
 * the polyline should be re-fetched from the new origin.
 *
 * Returns Infinity if the polyline has fewer than 2 points.
 */
export function distanceToPolyline(point: GeoPoint, polyline: GeoPoint[]): number {
  if (polyline.length < 2) return Infinity;
  const projection = projectPointOnPolyline(point, polyline);
  return haversineDistance(point, projection.projectedPoint);
}

/**
 * Project a point onto a polyline and return the position along the route.
 * Used for trip progress calculation (Uber-style progress bar).
 *
 * @param point  — current driver position
 * @param polyline — route geometry from OSRM/Mapbox
 * @returns segment index, projected point, and cumulative distance from route start
 */
export function projectPointOnPolyline(
  point: GeoPoint,
  polyline: GeoPoint[],
): { segmentIndex: number; projectedPoint: GeoPoint; distanceAlongRouteM: number } {
  if (polyline.length < 2) {
    return { segmentIndex: 0, projectedPoint: point, distanceAlongRouteM: 0 };
  }

  let bestDist = Infinity;
  let bestSegment = 0;
  let bestProjected: GeoPoint = polyline[0]!;
  let bestT = 0;

  // For each segment, find closest point on line segment to the given point
  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i]!;
    const b = polyline[i + 1]!;

    // Convert to approximate planar coords (meters) for projection
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const midLat = (a.latitude + b.latitude) / 2;
    const mPerDegLat = 111_320;
    const mPerDegLng = 111_320 * Math.cos(toRad(midLat));

    const ax = a.longitude * mPerDegLng;
    const ay = a.latitude * mPerDegLat;
    const bx = b.longitude * mPerDegLng;
    const by = b.latitude * mPerDegLat;
    const px = point.longitude * mPerDegLng;
    const py = point.latitude * mPerDegLat;

    // Compute parameter t = dot(AP, AB) / dot(AB, AB), clamped to [0, 1]
    const abx = bx - ax;
    const aby = by - ay;
    const apx = px - ax;
    const apy = py - ay;
    const dotAB = abx * abx + aby * aby;

    let t = 0;
    if (dotAB > 0) {
      t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / dotAB));
    }

    // Projected point in planar coords
    const projX = ax + t * abx;
    const projY = ay + t * aby;

    // Distance from point to projected
    const dx = px - projX;
    const dy = py - projY;
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (dist < bestDist) {
      bestDist = dist;
      bestSegment = i;
      bestT = t;
      bestProjected = {
        latitude: projY / mPerDegLat,
        longitude: projX / mPerDegLng,
      };
    }
  }

  // Calculate cumulative distance from route start to projected point
  let cumulativeM = 0;
  for (let i = 0; i < bestSegment; i++) {
    cumulativeM += haversineDistance(polyline[i]!, polyline[i + 1]!);
  }
  // Add partial segment distance
  cumulativeM += haversineDistance(polyline[bestSegment]!, bestProjected);

  return {
    segmentIndex: bestSegment,
    projectedPoint: bestProjected,
    distanceAlongRouteM: cumulativeM,
  };
}

/**
 * Where on a route to look for a point, in metres along it.
 *
 * A route that passes a place twice (out to a stop and back the same way, a loop that
 * crosses itself) has two points at the same distance from the driver, and the projection
 * over the whole line takes the first. On the way back it put the driver, and the arrival
 * maneuver, on the way out: what was left jumped back to the whole route, and the
 * navigation stopped at the turnaround as if it had arrived (TG-78 cross-review). The
 * navigation knows where the driver can be (from the current step on, not far past the
 * next one) and looks only there.
 */
export interface RouteWindow {
  /** Default: the start of the line. Nothing before it is looked at. */
  fromM?: number;
  /** Default: the end of the line. */
  toM?: number;
  /**
   * If the point is further than this from the window, the rest of the line after it is
   * looked at too: a GPS fix that skipped past the window (the app was in the background)
   * is followed on the route instead of read as a detour. Default: never.
   */
  nearM?: number;
  /**
   * Where the vehicle had got to along the line. The stretch from `fromM` to a little past
   * it is looked at first, and a point on that stretch is there, even if a later pass over
   * the same street is nearer: with a fix every few metres, the two passes of a street
   * differ by less than the GPS error (TG-78 dispatch review). A point on the stretch just
   * before `fromM` went back (a GPS jump ahead that ended, a driver who reverses) if that is
   * clearly less far along the line than a later pass: it stays at the window's start, as
   * far from it as it is. At a turnaround both are as far, and it went on. Default: nothing
   * first.
   */
  lastM?: number;
}

/** How far past `lastM` a vehicle can be one GPS fix later. */
const ROUTE_NEXT_FIX_M = 60;
/** A point this near to the stretch around `lastM` is on it: GPS error plus a carriageway. */
const ROUTE_SAME_PASS_M = 15;
/** How far behind `lastM` a vehicle that went back is recognised. */
const ROUTE_WENT_BACK_M = 300;
/** How much less far than the later pass going back has to be. */
const ROUTE_WENT_BACK_MARGIN_M = 30;

/**
 * projectPointOnPolyline, only over the window (see RouteWindow). A point outside it
 * projects onto its nearest end, unless `nearM` lets the rest of the line ahead count.
 */
export function projectPointOnPolylineWithin(
  point: GeoPoint,
  polyline: GeoPoint[],
  window: RouteWindow = {},
): { segmentIndex: number; projectedPoint: GeoPoint; distanceAlongRouteM: number } {
  const { fromM = 0, lastM } = window;
  if (lastM == null || !Number.isFinite(lastM)) return projectInWindow(point, polyline, window);

  const next = projectOnPart(point, polyline, fromM, lastM + ROUTE_NEXT_FIX_M);
  if (haversineDistance(point, next.projectedPoint) <= ROUTE_SAME_PASS_M) return next;

  const onward = projectInWindow(point, polyline, window);
  const behind = projectOnPart(point, polyline, lastM - ROUTE_WENT_BACK_M, fromM);
  const wentBack =
    haversineDistance(point, behind.projectedPoint) <= (window.nearM ?? ROUTE_SAME_PASS_M) &&
    lastM - behind.distanceAlongRouteM + ROUTE_WENT_BACK_MARGIN_M < onward.distanceAlongRouteM - lastM;
  return wentBack ? projectOnPart(point, polyline, fromM, fromM) : onward;
}

/** The window, then the rest of the line ahead if the point is further than `nearM` from it. */
function projectInWindow(
  point: GeoPoint,
  polyline: GeoPoint[],
  window: RouteWindow,
): { segmentIndex: number; projectedPoint: GeoPoint; distanceAlongRouteM: number } {
  const fromM = window.fromM ?? 0;
  const inWindow = projectOnPart(point, polyline, fromM, window.toM ?? Number.POSITIVE_INFINITY);
  const nearM = window.nearM;
  if (nearM == null || !(haversineDistance(point, inWindow.projectedPoint) > nearM)) return inWindow;
  const ahead = projectOnPart(point, polyline, fromM, Number.POSITIVE_INFINITY);
  return haversineDistance(point, ahead.projectedPoint) < haversineDistance(point, inWindow.projectedPoint)
    ? ahead
    : inWindow;
}

/** projectPointOnPolyline over the part of the line between `fromAlongM` and `toAlongM`. */
function projectOnPart(
  point: GeoPoint,
  polyline: GeoPoint[],
  fromAlongM: number,
  toAlongM: number,
): { segmentIndex: number; projectedPoint: GeoPoint; distanceAlongRouteM: number } {
  if (polyline.length < 2) return projectPointOnPolyline(point, polyline);
  // Length along the line at each vertex.
  const at: number[] = [0];
  for (let i = 0; i < polyline.length - 1; i++) {
    at.push(at[i]! + haversineDistance(polyline[i]!, polyline[i + 1]!));
  }
  const total = at[at.length - 1]!;
  const from = Math.min(total, Math.max(0, Number.isFinite(fromAlongM) ? fromAlongM : 0));
  const to = Math.max(from, Math.min(total, Number.isNaN(toAlongM) ? total : toAlongM));
  if (from === 0 && to === total) return projectPointOnPolyline(point, polyline);

  // The point at `m` metres along the line, and the segment it is on.
  const pointAt = (m: number): { index: number; point: GeoPoint } => {
    if (m <= 0) return { index: 0, point: polyline[0]! };
    if (m >= total) return { index: polyline.length - 2, point: polyline[polyline.length - 1]! };
    let i = 0;
    while (i < polyline.length - 2 && at[i + 1]! <= m) i++;
    const a = polyline[i]!;
    const b = polyline[i + 1]!;
    const length = at[i + 1]! - at[i]!;
    const f = length > 0 ? (m - at[i]!) / length : 0;
    return {
      index: i,
      point: {
        latitude: a.latitude + (b.latitude - a.latitude) * f,
        longitude: a.longitude + (b.longitude - a.longitude) * f,
      },
    };
  };

  const start = pointAt(from);
  if (to - from < 1e-6) {
    return { segmentIndex: start.index, projectedPoint: start.point, distanceAlongRouteM: from };
  }
  const end = pointAt(to);
  const part = [start.point, ...polyline.slice(start.index + 1, end.index + 1), end.point];
  const projection = projectPointOnPolyline(point, part);
  return {
    segmentIndex: start.index + projection.segmentIndex,
    projectedPoint: projection.projectedPoint,
    distanceAlongRouteM: from + projection.distanceAlongRouteM,
  };
}

/**
 * Initial spherical bearing from `from` to `to` in degrees
 * (0=N, 90=E, 180=S, 270=W).
 *
 * Promoted from `apps/driver/src/hooks/useDriverLocation.ts` (BUG-267 v3)
 * so client RideMapView can reuse it for snap-to-road bearing (BUG-293).
 * The old copy in useDriverLocation took `(lat1, lng1, lat2, lng2)` positional
 * args; this exported version takes GeoPoint objects for consistency with
 * the other geo helpers (haversineDistance, projectPointOnPolyline, etc).
 */
export function bearingBetween(from: GeoPoint, to: GeoPoint): number {
  if (!from || !to) return 0;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const phi1 = toRad(from.latitude);
  const phi2 = toRad(to.latitude);
  const dLambda = toRad(to.longitude - from.longitude);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Default smoothing factor for heading EMA. Lower = more inertia (smoother
 * but laggier on real turns); higher = more responsive (snappier but
 * noisier). 0.4 is calibrated for 1 Hz GPS updates in Cuban urban driving.
 */
// BUG-marker-lag (verified on-device with live console.log instrumentation
// on 2026-05-24): alpha=0.4 + DOUBLE EMA application (useDriverLocation
// hook + RideMapView component) produced 5-8s of visible lag in sharp
// turns — driver going NNW (338°) → ENE (72°), real heading was already
// 72° but renderized marker was still showing 10° for ~7 seconds.
// Raised to 0.7 so that:
//   - small jitter (≤5°) still softens (visually similar)
//   - medium changes (10-45°) converge in ~3 iters (3s) instead of 7
// Combined with the new snap-to-target branch in `smoothHeading` for
// large deltas (>45°), the perceptible lag drops to <1s.
export const HEADING_SMOOTHING_ALPHA = 0.7;

/**
 * Exponential moving average for heading angle, handling the 359° → 1°
 * wrap case via signed shortest-path delta.
 *
 * Used to dampen:
 *   - GPS heading jitter on slow / stationary drivers
 *   - Noise from short-distance bearing calcs (a bearing between two
 *     coords 2m apart has ±20° noise at typical urban GPS accuracy of
 *     5-10m — EMA smooths that into a stable signal).
 *   - Discrete jumps when `snapDriverToRoute` switches segments along a
 *     curved polyline (each segment has a fixed bearing; the jump
 *     between consecutive segments is visible as a "tick" in the marker
 *     rotation without smoothing).
 *
 * Promoted from `apps/driver/src/hooks/useDriverLocation.ts` (BUG-267 v3)
 * so RideMapView (driver + client) can reuse it to smooth `snapDriverToRoute`
 * bearings between segment changes (BUG-298).
 *
 * @param raw   incoming heading in degrees [0, 360)
 * @param prev  previous smoothed heading, or null for first sample
 * @param alpha smoothing factor in (0, 1]; defaults to `HEADING_SMOOTHING_ALPHA`
 * @returns smoothed heading in degrees [0, 360)
 */
export function smoothHeading(
  raw: number,
  prev: number | null,
  alpha: number = HEADING_SMOOTHING_ALPHA,
): number {
  if (prev === null || !Number.isFinite(prev)) return raw;
  let delta = raw - prev;
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  // BUG-marker-lag: when the change is large (>45° in a single iter),
  // the driver clearly took a sharp turn — snap directly to the target
  // instead of interpolating across 7+ iterations. This eliminates the
  // visible "marker pointing wrong way" lag during sharp turns without
  // affecting the smoothness of small GPS jitter (≤45° still uses EMA).
  // Threshold 45° rationale: a 4-way intersection turn is 90°, so 45°
  // catches it cleanly; lane drift / GPS noise rarely exceeds 30°.
  if (Math.abs(delta) > 45) return raw;
  return (prev + alpha * delta + 360) % 360;
}

/**
 * BUG-293: snap a driver position to the nearest point on a route polyline
 * and return that segment's bearing.
 *
 * Used by client RideMapView (rider sees the driver) and driver RideMapView
 * (driver sees their own marker) so the vehicle icon visually tracks the
 * actual road, even when GPS drifts off-road. Common causes of drift:
 *   - Lockito Journey emits linear interpolation between journey points
 *     without following street geometry (mock GPS for QA).
 *   - Real GPS in dense urban areas under tree cover, near tall buildings,
 *     or in tunnels can be 10-30m off the real position.
 *   - Cuban GPS units, especially older Android devices, often have
 *     5-15m of static drift on stationary positions.
 *
 * The snap is purely display-side: `ride_location_events.{latitude,longitude}`
 * still stores the raw GPS for audit/analytics.
 *
 * If the driver is more than `maxDriftM` away from the polyline they have
 * genuinely departed the route (detour, reroute pending) — return `null`
 * so the caller falls back to the raw GPS coord (don't lie about where
 * the driver is when they really are elsewhere).
 */
export function snapDriverToRoute(
  driver: GeoPoint,
  polyline: GeoPoint[] | null | undefined,
  maxDriftM: number = 30,
): { latitude: number; longitude: number; bearing: number } | null {
  if (!polyline || polyline.length < 2) return null;
  if (!driver || !Number.isFinite(driver.latitude) || !Number.isFinite(driver.longitude)) return null;
  const proj = projectPointOnPolyline(driver, polyline);
  const drift = haversineDistance(driver, proj.projectedPoint);
  if (drift > maxDriftM) return null;
  const a = polyline[proj.segmentIndex]!;
  const b = polyline[proj.segmentIndex + 1] ?? a;
  return {
    latitude: proj.projectedPoint.latitude,
    longitude: proj.projectedPoint.longitude,
    bearing: bearingBetween(a, b),
  };
}

/**
 * Average speeds in km/h per service type.
 * Calibrated for Cuban urban conditions:
 * - Narrow streets, potholes, long traffic lights
 * - Dense traffic in Havana center
 * - Triciclos limited to ~10-12 km/h actual
 */
export const AVG_SPEEDS: Record<ServiceTypeSlug, number> = {
  triciclo_basico: 10,
  triciclo_premium: 10,
  triciclo_cargo: 8,
  moto_standard: 22,
  moto_deportiva: 22,
  auto_standard: 18,
  auto_confort: 20,
  bicicleta_envio: 12,
  mensajeria: 15,
};

/**
 * Estimate trip duration in seconds from road distance.
 * Only used as fallback when Mapbox/OSRM route fetch fails.
 * Includes 15% buffer for traffic lights, stops, and urban delays.
 */
export function estimateDuration(
  roadDistanceM: number,
  serviceType: ServiceTypeSlug,
): number {
  const speedKmh = AVG_SPEEDS[serviceType] ?? 10;
  const speedMs = (speedKmh * 1000) / 3600;
  const rawDuration = roadDistanceM / speedMs;
  // 15% buffer for traffic lights, stops, and urban delays
  const URBAN_DELAY_FACTOR = 1.15;
  return Math.round(rawDuration * URBAN_DELAY_FACTOR);
}

/**
 * Speed profiles (km/h) by distance tier for more accurate duration estimates.
 * - urban: dense city streets, traffic lights, narrow roads
 * - suburban: wider avenues, fewer stops, less congestion
 * - intercity: highways and main roads between cities
 * - null means vehicle type is not available for that tier (falls back to suburban)
 *
 * TG-107: the urban speeds of triciclo, moto and auto come from 35 completed rides
 * (2026-08-16 to 2026-12-14, test accounts left out, road distance over the duration the
 * server measured): median 16.3 km/h triciclo (12 rides), 19.0 moto (17), 23.3 auto (6).
 * Each urban figure is that median times TRAFFIC_DELAY_FACTOR, so a city trip comes out
 * at the measured speed. They were 10, 25 and 20: the triciclo took about half the time
 * promised and the moto a quarter more. Confort and Moto Deportiva follow their vehicle;
 * cargo and mensajeria had no rides to measure and keep their figures. The rider sees these
 * minutes when booking and, from the same function, during the trip (`vehicleTripMinutes`).
 * They never set the fare: that uses the router's neutral duration.
 */
export const SPEED_PROFILES: Record<ServiceTypeSlug, { urban: number; suburban: number; intercity: number | null }> = {
  triciclo_basico:  { urban: 18, suburban: 20, intercity: null },
  triciclo_premium: { urban: 18, suburban: 20, intercity: null },
  triciclo_cargo:   { urban: 8,  suburban: 10, intercity: null },
  moto_standard:    { urban: 21, suburban: 40, intercity: 55 },
  moto_deportiva:   { urban: 21, suburban: 40, intercity: 55 },
  auto_standard:    { urban: 26, suburban: 35, intercity: 50 },
  auto_confort:     { urban: 26, suburban: 38, intercity: 55 },
  bicicleta_envio:  { urban: 12, suburban: 14, intercity: null },
  mensajeria:       { urban: 15, suburban: 25, intercity: 40 },
};

/** Distance thresholds for speed tier blending */
const URBAN_THRESHOLD_M = 8_000;      // first 0-8 km at urban speed
const SUBURBAN_THRESHOLD_M = 35_000;  // next 8-35 km at suburban speed
const TRAFFIC_DELAY_FACTOR = 1.10;    // 10% buffer for stops, lights, congestion

/**
 * Calculate trip duration in seconds using tiered speed profiles.
 * Uses the REAL road distance from the routing API and splits it across
 * urban/suburban/intercity speed tiers for accurate estimates.
 *
 * Example (100 km, moto_standard):
 *   - First 8 km at 25 km/h (urban) = 1152s
 *   - Next 27 km at 40 km/h (suburban) = 2430s
 *   - Last 65 km at 55 km/h (intercity) = 4255s
 *   - Total: 7837s × 1.10 delay = 8621s (~144 min)
 */
export function calculateTripDuration(
  distanceM: number,
  serviceType: ServiceTypeSlug,
): number {
  if (distanceM <= 0) return 0;

  const profile = SPEED_PROFILES[serviceType] ?? SPEED_PROFILES.triciclo_basico;
  const urbanSpeedMs = (profile.urban * 1000) / 3600;
  const suburbanSpeedMs = (profile.suburban * 1000) / 3600;
  const intercitySpeed = profile.intercity ?? profile.suburban;
  const intercitySpeedMs = (intercitySpeed * 1000) / 3600;

  let totalSeconds = 0;
  let remaining = distanceM;

  // Tier 1: Urban (first 8 km)
  const urbanDist = Math.min(remaining, URBAN_THRESHOLD_M);
  totalSeconds += urbanDist / urbanSpeedMs;
  remaining -= urbanDist;

  // Tier 2: Suburban (8-35 km)
  if (remaining > 0) {
    const suburbanDist = Math.min(remaining, SUBURBAN_THRESHOLD_M - URBAN_THRESHOLD_M);
    totalSeconds += suburbanDist / suburbanSpeedMs;
    remaining -= suburbanDist;
  }

  // Tier 3: Intercity (35 km+)
  if (remaining > 0) {
    totalSeconds += remaining / intercitySpeedMs;
  }

  return Math.round(totalSeconds * TRAFFIC_DELAY_FACTOR);
}

/**
 * Whole minutes a vehicle takes to cover a road distance, with the booking's speed model
 * (`calculateTripDuration`), rounded up like the booking card. Under a minute is 0, shown as
 * "less than a minute". Null without a usable distance.
 *
 * TG-107: the rider's trip shows these minutes in every state, so booking and the trip in
 * progress give the same figure for the same distance. A router's own driving time is a
 * car's; a triciclo or a moto does not go at that speed.
 */
export function vehicleTripMinutes(
  distanceM: number | null | undefined,
  serviceType: ServiceTypeSlug,
): number | null {
  if (distanceM == null || !Number.isFinite(distanceM) || distanceM < 0) return null;
  const seconds = calculateTripDuration(distanceM, serviceType);
  return seconds < 60 ? 0 : Math.ceil(seconds / 60);
}

/**
 * TG-353: the minutes a stop adds to a trip, as the rider will see them. The server sets the trip's
 * duration with the same model (`_vehicle_trip_duration_s`, migration 00795) from the distance
 * plus the stop's detour, so this is the difference between the two totals the trip shows
 * (each rounded up like `vehicleTripMinutes`), never negative. Null without a usable distance.
 * `shownSeconds` is the duration the trip has now; without it, the vehicle's minutes for `distanceM`.
 */
export function addedTripMinutes(
  distanceM: number | null | undefined,
  addedM: number | null | undefined,
  serviceType: ServiceTypeSlug,
  shownSeconds?: number | null,
): number | null {
  const fromVehicle = vehicleTripMinutes(distanceM, serviceType);
  if (fromVehicle == null || addedM == null || !Number.isFinite(addedM)) return null;
  // No detour: the server keeps the trip's minutes as they are (00795), whatever their source.
  if (addedM <= 0) return 0;
  // The trip shows the minutes it has stored, which can come from another vehicle (a service change
  // keeps them) or from the old 25 km/h measure: count from those when there are some.
  const before =
    shownSeconds != null && Number.isFinite(shownSeconds) && shownSeconds > 0
      ? Math.ceil(shownSeconds / 60)
      : fromVehicle;
  const after = vehicleTripMinutes((distanceM as number) + Math.max(0, addedM), serviceType);
  return after == null ? null : Math.max(0, after - before);
}

/** Assumed average speed (km/h) of Mapbox/OSRM driving profile in urban Havana */
const MAPBOX_URBAN_AVG_KMH = 25;

/**
 * Adjust a raw car-based ETA (from Mapbox Matrix API) for a specific vehicle type.
 * Since pickup ETAs are short urban routes, uses the urban speed tier only.
 */
export function adjustETAForVehicle(
  rawDurationS: number,
  serviceType: ServiceTypeSlug,
): number {
  if (rawDurationS <= 0) return 0;
  const profile = SPEED_PROFILES[serviceType] ?? SPEED_PROFILES.triciclo_basico;
  const ratio = MAPBOX_URBAN_AVG_KMH / profile.urban;
  return Math.round(rawDurationS * ratio);
}

/**
 * Assumed average speed (km/h) of the Mapbox/OSRM "driving" profile.
 * Based on typical urban routing results for Havana (~30 km/h).
 * @deprecated Use calculateTripDuration() instead for accurate tiered duration.
 */
const ROUTING_API_ASSUMED_SPEED_KMH = 30;

/**
 * Adjust a route duration returned by a car-based routing API
 * to account for the actual average speed of a given vehicle type.
 * @deprecated Use calculateTripDuration(distanceM, serviceType) instead.
 */
export function adjustRouteDuration(
  routeDurationS: number,
  serviceType: ServiceTypeSlug,
): number {
  const vehicleSpeedKmh = AVG_SPEEDS[serviceType] ?? 10;
  const ratio = ROUTING_API_ASSUMED_SPEED_KMH / vehicleSpeedKmh;
  return Math.round(routeDurationS * ratio);
}

/**
 * Format a Nominatim address into a Cuban-style street address.
 * Example outputs:
 * - "Calle 23 #302 e/ 2 y 4, Vedado"
 * - "Obispo e/ Mercaderes y San Ignacio, Habana Vieja"
 * - "Calle L, Vedado"
 */
export function formatCubanAddress(address: {
  road?: string;
  suburb?: string;
  city?: string;
  city_district?: string;
  neighbourhood?: string;
  house_number?: string;
  // Nominatim sometimes provides these for intersections
  'addr:street'?: string;
  display_name?: string;
}): string {
  const parts: string[] = [];

  // Road + house number
  if (address.road) {
    let road = address.road;
    if (address.house_number) {
      road += ` #${address.house_number}`;
    }
    parts.push(road);
  }

  // Neighborhood / suburb — prefer suburb (barrio)
  const area = address.suburb || address.neighbourhood || address.city_district;
  if (area && area !== address.road) {
    parts.push(area);
  }

  // If we only got a neighborhood with no road, use it as the main part
  if (parts.length === 0 && area) {
    parts.push(area);
  }

  return parts.join(', ');
}

/**
 * Find the nearest HAVANA_PRESET to a given coordinate.
 * Returns the preset if within `thresholdM` meters, otherwise null.
 */
export function findNearestPreset(
  point: GeoPoint,
  thresholdM = 500,
): LocationPreset | null {
  let nearest: LocationPreset | null = null;
  let minDist = Infinity;

  for (const preset of ALL_PRESETS) {
    const dist = haversineDistance(point, {
      latitude: preset.latitude,
      longitude: preset.longitude,
    });
    if (dist < minDist) {
      minDist = dist;
      nearest = preset;
    }
  }

  return minDist <= thresholdM ? nearest : null;
}

/** How near a preset has to be to name a point without a street after it. */
const NEAR_PRESET_RADIUS_M = 5000;

/**
 * The text for a point whose address names no street (TG-105): cleaning took
 * out a Plus code or a coordinate, and at best a town is left. Every form is
 * one the server's ride backstop (`_ride_address_is_placeholder`, 00546)
 * replaces with the real corner or place of the coordinates, anywhere in Cuba:
 *  1. "Cerca de <preset>", the nearest preset within 5 km, when only known
 *     places are left (a town says less than the preset);
 *  2. "Cerca de <what is left>" ("Cerca de Baracoa", "Cerca de El Jamal");
 *  3. the coordinate, when nothing is left. The search lists show it as
 *     "Punto en el mapa".
 * The town alone ("Baracoa") must never be sent: it is a valid address for the
 * backstop, so the ride would keep it and the driver would have no street.
 */
export function pointAddressText(left: string, point: GeoPoint): string {
  const finite = Number.isFinite(point.latitude) && Number.isFinite(point.longitude);
  const text = withoutNearText(left).trim();
  const place = isCoordinateText(text) ? '' : text;
  const onlyPlaces = !place || place.split(',').every((s) => isCubanPlaceName(s));
  const preset = finite && onlyPlaces ? findNearestPreset(point, NEAR_PRESET_RADIUS_M) : null;
  if (preset) return nearText(preset.label);
  if (place) return nearText(place);
  return finite ? `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}` : left;
}

// ============================================================
// OSRM Routing + Nominatim Geocoding (shared across all apps)
// ============================================================

/* ─── Types ─── */

export interface RouteResult {
  /** Array of [lat, lng] pairs for polyline rendering */
  coordinates: [number, number][];
  /** Route distance in meters */
  distance_m: number;
  /** Route duration in seconds */
  duration_s: number;
}

/** A single navigation step from OSRM */
export interface NavigationStep {
  /** Distance of this step in meters */
  distance_m: number;
  /** Duration of this step in seconds */
  duration_s: number;
  /** Street name */
  name: string;
  /** Maneuver type (turn, depart, arrive, continue, etc.) */
  maneuver_type: string;
  /** Maneuver modifier (left, right, straight, etc.) */
  maneuver_modifier: string;
  /** Maneuver location [lat, lng] */
  maneuver_location: [number, number];
  /**
   * Roundabout/rotary exit number (1-based) when the provider supplies it.
   * Lets the voice say "toma la salida 2" instead of a plain "gira".
   * Undefined for non-roundabout maneuvers.
   */
  maneuver_exit?: number;
  /** Step geometry as [lat, lng] pairs */
  geometry: [number, number][];
  /**
   * 0-based index of the passenger waypoint this step ARRIVES at — the
   * "arrive" maneuver ending a non-final leg in a multi-stop route. Used to
   * name the stop ("Estás llegando a la Parada N", "Llegada a la parada N")
   * instead of the destination.
   * Undefined for normal turn steps and for the final dropoff arrival.
   */
  waypoint_index?: number;
}

/** Route result with turn-by-turn navigation steps */
export interface NavigationRouteResult extends RouteResult {
  /** Turn-by-turn steps */
  steps: NavigationStep[];
}

export interface AddressSearchResult {
  /** Formatted address string */
  address: string;
  /** Latitude */
  latitude: number;
  /** Longitude */
  longitude: number;
  /**
   * Display label for the row. When set and different from `address` it
   * means the result is a POI with both a name (this field) AND a street
   * address (`address`); the dropdown renders two-line "Name / Address"
   * for that case. When omitted, the row is a plain street/intersection
   * and the dropdown renders single-line `address` only.
   */
  displayName?: string;
  /**
   * `tricigo_category` of the underlying POI when it came from
   * `search_pois_smart`. The dropdown uses this to pick a category
   * emoji icon. Optional — undefined for street rows and Mapbox
   * fallback rows.
   */
  tricigoCategory?: string | null;
  /** Raw provider/OSM category (e.g. "street", "public_transport") — used by the emoji resolver as a fallback. */
  category?: string;
  /**
   * 00544: the row is a CROSS-STREET NAME SUGGESTION, not a place. It has no
   * geometry — `suggest_cross_streets` returns street names only — so
   * `latitude`/`longitude` are NaN and must never be committed as a pickup or
   * dropoff. Selecting such a row completes the text in the search box so the
   * full-address branch can resolve it properly.
   *
   * Before this flag existed these rows were filled with the rider's own GPS
   * position, or the hardcoded Havana centre (23.1136, -82.3666) when there
   * was no fix. Nothing re-resolved them on select and the background reverse
   * geocode then relabelled them with the address of that fake point, so a
   * destination silently became "somewhere near where I'm standing". It
   * reached production: rides 44149a25 (dropoff) and d137cf8b (pickup) sit
   * exactly on the hardcoded centre.
   */
  needsResolution?: boolean;
  /**
   * The row is a ZONE (neighbourhood / municipality / province) from an
   * external provider, not a place — see `isZoneLevelResult`. Measured in
   * prod: 13 % of dropoffs were a bare zone committed at its centroid. A zone
   * row must go through pin confirmation before it can become a destination.
   */
  zoneLike?: boolean;
  /**
   * TG-105: the provider's address was a Plus code or a coordinate, so the
   * row has no street line of its own. The dropdown builds one from the row's
   * coordinates (the Cuban "X e/ Y y Z" form) instead of showing the code.
   */
  addressNeedsStreet?: boolean;
  /**
   * TG-105: the row as it was before its text was cleaned. The dropdown tells
   * repeated rows apart by it (see `asReceived`); it is never shown.
   */
  received?: { address: string; displayName?: string };
}

/* ─── Nominatim throttle ─── */

const NOMINATIM_MIN_INTERVAL_MS = 1100; // >1s to respect Nominatim rate limit
let lastNominatimCall = 0;

async function throttledFetch(url: string, headers?: Record<string, string>): Promise<Response> {
  const now = Date.now();
  const wait = NOMINATIM_MIN_INTERVAL_MS - (now - lastNominatimCall);
  // Set timestamp BEFORE awaiting to prevent concurrent calls from bypassing throttle
  lastNominatimCall = now + Math.max(wait, 0);
  if (wait > 0) {
    await new Promise<void>((r) => setTimeout(r, wait));
  }
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3000);
  try {
    return await fetch(url, { headers, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

const NOMINATIM_HEADERS: Record<string, string> = {
  'User-Agent': 'TriciGo/1.0 (https://tricigo.com)',
};

/** Cuba bounding box for Nominatim search (SW lng, SW lat, NE lng, NE lat) */
const CUBA_VIEWBOX = '-85.0,19.5,-74.0,23.5';

/**
 * Cuba as the search stack sees it: the bbox of search-places-google's
 * post-fetch check, of search_pois_smart (00696) and of the dispatch
 * geofence (00526). 0.2° wider than CUBA_VIEWBOX so cayos and coastal
 * venues stay inside.
 */
export const CUBA_SEARCH_BBOX = { minLat: 19.3, maxLat: 23.7, minLng: -85.2, maxLng: -73.8 } as const;

/**
 * The origin a search should be biased to: the rider's position when it is
 * inside Cuba, otherwise null. A position outside Cuba (a relative booking
 * from Miami, a phone whose GPS is abroad) means the same as no position:
 * a nationwide search. Every provider call goes through this (QA R5-07).
 */
export function searchOriginInCuba(
  p: { latitude: number; longitude: number } | null | undefined,
): { latitude: number; longitude: number } | null {
  if (!p) return null;
  const { latitude, longitude } = p;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const b = CUBA_SEARCH_BBOX;
  if (latitude < b.minLat || latitude > b.maxLat || longitude < b.minLng || longitude > b.maxLng) return null;
  return { latitude, longitude };
}

/* ─── Shared Mapbox Token Helper ─── */

function getMapboxToken(): string {
  return (typeof process !== 'undefined' && (
    process.env?.EXPO_PUBLIC_MAPBOX_TOKEN ??
    process.env?.NEXT_PUBLIC_MAPBOX_TOKEN
  )) || '';
}

/* ─── Geo Metadata (road, municipality, province, POI) ─── */

interface GeoMetadata {
  road: string;
  municipality: string;
  province: string;
  poiName: string;
}

/**
 * Strip common province prefixes: "provincia de La Habana" → "La Habana"
 * "Provincia de Santiago de Cuba" → "Santiago de Cuba"
 */
function cleanProvinceName(name: string): string {
  return name.replace(/^[Pp]rovincia\s+de\s+/i, '');
}

/**
 * Fetch address metadata from Mapbox Geocoding v6 reverse.
 * ~50-100ms, no throttle. Primary metadata source.
 */
async function fetchMetadataMapbox(lat: number, lng: number): Promise<GeoMetadata | null> {
  const token = getMapboxToken();
  if (!token) return null;

  const url =
    `https://api.mapbox.com/search/geocode/v6/reverse` +
    // Bug 2a: include neighborhood/locality/place so a sparse provincial pin
    // still yields a municipality/locality even when no street/address matches.
    `?longitude=${lng}&latitude=${lat}&language=es&types=address,street,neighborhood,locality,place&limit=1` +
    `&access_token=${token}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    const feature = data?.features?.[0];
    if (!feature) return null;

    const props = feature.properties || {};
    const ctx = props.context || {};

    // Road name: street context > address street_name > feature name
    const road = ctx.street?.name || ctx.address?.street_name || '';
    // Municipality: locality (barrio/municipio) > place (city)
    const municipality = ctx.locality?.name || ctx.neighborhood?.name || ctx.place?.name || '';
    // Province: region, strip "provincia de" prefix
    const province = cleanProvinceName(ctx.region?.name || '');

    // Validate the result is geographically close to the query point (<500m),
    // but ONLY for a precise street/address feature. A locality/place match
    // (road === '') can legitimately sit far from its centroid and is our only
    // signal outside dense areas — keep it instead of discarding (Bug 2a).
    const geom = feature.geometry;
    if (road && geom?.type === 'Point' && geom.coordinates) {
      const [resLng, resLat] = geom.coordinates;
      const distM = haversineDistance({ latitude: lat, longitude: lng }, { latitude: resLat, longitude: resLng });
      if (distM > 500) return null; // Precise feature too far — discard
    }

    return { road, municipality, province, poiName: '' };
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * The Nominatim fallback POI name, gated by the same proximity rule as the
 * primary cuba_pois source. Nominatim reverse matches the nearest prominent
 * element, so an UNGATED name here labeled plain street pins with the most
 * famous venue on the block — the primary path had the 20 m gate, this
 * fallback didn't. A name whose element can't be placed is dropped: an
 * unplaceable label must not name the pin.
 */
export function nominatimPoiName(
  data:
    | {
        name?: string | null;
        lat?: string | number | null;
        lon?: string | number | null;
        address?: Record<string, string | undefined> | null;
      }
    | null
    | undefined,
  queryLat: number,
  queryLng: number,
): string {
  const addr = data?.address || {};
  const name = data?.name || addr.amenity || addr.building || addr.tourism || addr.leisure || '';
  if (!name) return '';
  const lat = Number(data?.lat);
  const lon = Number(data?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '';
  const distM = haversineDistance(
    { latitude: queryLat, longitude: queryLng },
    { latitude: lat, longitude: lon },
  );
  return distM <= POI_INCLUSION_THRESHOLD_M ? name : '';
}

/**
 * Fetch address metadata from Nominatim reverse geocode.
 * ~200ms + 1.1s throttle. Fallback when Mapbox is unavailable.
 */
async function fetchMetadataNominatim(lat: number, lng: number): Promise<GeoMetadata | null> {
  const url =
    `https://nominatim.openstreetmap.org/reverse` +
    `?lat=${lat}&lon=${lng}&format=json&addressdetails=1&accept-language=es&zoom=18`;
  try {
    const res = await throttledFetch(url, NOMINATIM_HEADERS);
    if (!res.ok) return null;
    const data = await res.json();
    const addr = data?.address || {};
    return {
      road: addr.road || addr.pedestrian || addr.footway || '',
      municipality: addr.city_district || addr.suburb || addr.neighbourhood || '',
      province: cleanProvinceName(addr.state || ''),
      poiName: nominatimPoiName(data, lat, lng),
    };
  } catch {
    return null;
  }
}

/* ─── OSRM Routing ─── */

/** Route cache: avoids re-fetching the same route within the TTL window. */
const routeCache = new Map<string, { result: RouteResult; ts: number }>();
// 30 min covers a single ride lifecycle (quote → pickup → active → complete)
// without re-fetching, since traffic in Cuba doesn't shift fast enough to
// invalidate a route polyline within that window.
const ROUTE_CACHE_TTL = 30 * 60 * 1000;
const ROUTE_CACHE_MAX = 500;

function routeCacheKey(from: { lat: number; lng: number }, to: { lat: number; lng: number }): string {
  // ~1m precision (toFixed(5)). The previous setting was toFixed(3) (~110m
  // precision) which intentionally collapsed pickup points within the same
  // block — but that same collapse silently returned a STALE route when
  // the user switched the destination to a nearby POI (e.g. "Hospital
  // Hermanos Ameijeiras" → "Hotel Bruzón" in Centro Habana, ~80m apart).
  // The cached route from the first destination would come back, and so
  // would the fare estimate (since `getLocalFareEstimate` calls
  // `fetchRoute` for distance/duration). Result: changing the destination
  // appeared to do nothing.
  //
  // POI coords from `cuba_pois` are stable to the meter, saved locations
  // are stable, and GPS jitter on pickup is well below the 30-min TTL
  // anyway — so the lost cache hits from tighter precision are negligible
  // compared to the correctness fix.
  return `${(from.lat ?? 0).toFixed(5)},${(from.lng ?? 0).toFixed(5)}_${(to.lat ?? 0).toFixed(5)},${(to.lng ?? 0).toFixed(5)}`;
}

/**
 * Clear the in-memory route cache. Call this when the user explicitly
 * resets a ride draft (cancel, reset) or when you want to force the next
 * `fetchRoute` to hit OSRM/Mapbox fresh. Defense-in-depth on top of the
 * 1m-precision cache key.
 */
export function clearRouteCache(): void {
  const sizeBefore = routeCache.size;
  routeCache.clear();
  mapLogger.route({ event: 'cache_clear', endpoint: 'cache' });
  // Hint to QA: log size so we know whether the clear actually had impact.
  if (sizeBefore > 0 && typeof console !== 'undefined') {
    console.log('[clearRouteCache] cleared', sizeBefore, 'entries');
  }
}

/**
 * EXPERIMENT (flag-gated): fetch a route from the `directions-google` Edge
 * Function (Google Directions, server-side key + cache + daily cap, gated by
 * the `routing_google_enabled` platform_config flag). Returns null whenever
 * Google is unavailable (flag off, not configured, over the daily cap, error,
 * or no Supabase env) so the caller falls back to Mapbox/OSRM. Points are in
 * order: [origin, ...waypoints, destination]. Coordinates come back already as
 * [lat, lng] pairs (decoded server-side), matching RouteResult.
 */
export async function fetchGoogleRoute(
  points: { lat: number; lng: number }[],
): Promise<RouteResult | null> {
  if (points.length < 2) return null;
  const baseUrl =
    (typeof process !== 'undefined' && (
      process.env?.EXPO_PUBLIC_SUPABASE_URL ??
      process.env?.NEXT_PUBLIC_SUPABASE_URL
    )) || '';
  const anonKey =
    (typeof process !== 'undefined' && (
      process.env?.EXPO_PUBLIC_SUPABASE_ANON_KEY ??
      process.env?.NEXT_PUBLIC_SUPABASE_ANON_KEY
    )) || '';
  if (!baseUrl || !anonKey) return null;

  const origin = points[0]!;
  const destination = points[points.length - 1]!;
  const waypoints = points.slice(1, -1);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`${baseUrl}/functions/v1/directions-google`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
      },
      body: JSON.stringify({
        origin: { latitude: origin.lat, longitude: origin.lng },
        destination: { latitude: destination.lat, longitude: destination.lng },
        waypoints: waypoints.map((p) => ({ latitude: p.lat, longitude: p.lng })),
        mode: 'driving',
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json() as {
      coordinates?: [number, number][];
      distance_m?: number;
      duration_s?: number;
      fallback?: string;
    };
    if (data.fallback || !Array.isArray(data.coordinates) || data.coordinates.length < 2) {
      return null;
    }
    return {
      coordinates: data.coordinates,
      distance_m: Math.round(data.distance_m ?? 0),
      duration_s: Math.round(data.duration_s ?? 0),
    };
  } catch {
    return null;
  }
}

/**
 * Fetch route via Mapbox Directions (primary) with OSRM public infra as a
 * free fallback when Mapbox is unreachable, unconfigured, or returns no
 * route.
 *
 * Order rationale (changed in PR C of routing fixes, 2026-05-25):
 *   OSRM public uses stock OSM data. Cuba's OSM coverage of one-way
 *   streets is incomplete — drivers reported the OSRM route taking them
 *   contra-flow on streets where the road signage clearly marks one
 *   direction. Mapbox Directions uses a proprietary data layer (OSM +
 *   HERE + manual corrections) that's significantly better-curated for
 *   Cuba, and the 30-min route cache keeps the marginal cost under
 *   ~$15/mo at 500 rides/day. OSRM remains as a hot fallback so a
 *   Mapbox outage or missing token doesn't kill the app entirely.
 */
export async function fetchRoute(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): Promise<RouteResult | null> {
  // Defensive: useEffect-driven route hooks (useRoutePolyline, etc.) can call
  // fetchRoute with a coord whose lat/lng is still undefined before the
  // location resolves. Bail gracefully instead of crashing with "Cannot read
  // property 'toFixed' of undefined" (Sentry TRICIGO-MOBILE-W / -10, an
  // unhandled rejection). Callers already handle a null route.
  if (
    !from || !to ||
    !Number.isFinite(from.lat) || !Number.isFinite(from.lng) ||
    !Number.isFinite(to.lat) || !Number.isFinite(to.lng)
  ) {
    return null;
  }
  const fromStr = `${from.lat.toFixed(4)},${from.lng.toFixed(4)}`;
  const toStr = `${to.lat.toFixed(4)},${to.lng.toFixed(4)}`;
  const key = routeCacheKey(from, to);
  const cached = routeCache.get(key);
  if (cached && Date.now() - cached.ts < ROUTE_CACHE_TTL) {
    mapLogger.route({
      event: 'cache_hit',
      endpoint: 'cache',
      distance_m: cached.result?.distance_m,
      duration_s: cached.result?.duration_s,
      from: fromStr,
      to: toStr,
    });
    return cached.result;
  }

  // Experiment: try Google Directions first (flag-gated server-side → returns
  // null when off / unconfigured / over the daily cap / error, falling through
  // to Mapbox below). Cache the result in the same local route cache.
  const googleResult = await fetchGoogleRoute([from, to]);
  if (googleResult) {
    if (routeCache.size >= ROUTE_CACHE_MAX) {
      const oldest = routeCache.keys().next().value;
      if (oldest) routeCache.delete(oldest);
    }
    routeCache.set(key, { result: googleResult, ts: Date.now() });
    return googleResult;
  }

  // Try Mapbox first (better Cuba one-way coverage)
  mapLogger.route({ event: 'fetch_start', endpoint: 'mapbox', from: fromStr, to: toStr });
  const startMapbox = Date.now();
  const mapboxResult = await fetchRouteMapbox(from, to);
  if (mapboxResult) {
    mapLogger.route({
      event: 'fetch_ok',
      endpoint: 'mapbox',
      latency_ms: Date.now() - startMapbox,
      distance_m: mapboxResult.distance_m,
      duration_s: mapboxResult.duration_s,
      from: fromStr,
      to: toStr,
    });
    if (routeCache.size >= ROUTE_CACHE_MAX) {
      const oldest = routeCache.keys().next().value;
      if (oldest) routeCache.delete(oldest);
    }
    routeCache.set(key, { result: mapboxResult, ts: Date.now() });
    return mapboxResult;
  }

  // Fallback to OSRM if Mapbox failed (no token, network, etc.)
  mapLogger.route({ event: 'fetch_start', endpoint: 'osrm', from: fromStr, to: toStr });
  const startOsrm = Date.now();
  const osrmResult = await fetchRouteOSRM(from, to);
  if (osrmResult) {
    mapLogger.route({
      event: 'fetch_ok',
      endpoint: 'osrm',
      latency_ms: Date.now() - startOsrm,
      distance_m: osrmResult.distance_m,
      duration_s: osrmResult.duration_s,
      from: fromStr,
      to: toStr,
    });
    if (routeCache.size >= ROUTE_CACHE_MAX) {
      const oldest = routeCache.keys().next().value;
      if (oldest) routeCache.delete(oldest);
    }
    routeCache.set(key, { result: osrmResult, ts: Date.now() });
  } else {
    mapLogger.route({
      event: 'fail',
      endpoint: 'unified',
      from: fromStr,
      to: toStr,
      error: 'both mapbox and osrm returned null',
    });
  }
  return osrmResult;
}

/**
 * Fetch route via Mapbox Directions API.
 * Requires EXPO_PUBLIC_MAPBOX_TOKEN or NEXT_PUBLIC_MAPBOX_TOKEN env var.
 */
export async function fetchRouteMapbox(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): Promise<RouteResult | null> {
  try {
    const token =
      (typeof process !== 'undefined' && (
        process.env?.EXPO_PUBLIC_MAPBOX_TOKEN ??
        process.env?.NEXT_PUBLIC_MAPBOX_TOKEN
      )) || '';
    if (!token) return null;

    const url =
      `https://api.mapbox.com/directions/v5/mapbox/driving/` +
      `${from.lng},${from.lat};${to.lng},${to.lat}` +
      `?overview=full&geometries=geojson&access_token=${token}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;

    const data = await res.json();
    const route = data?.routes?.[0];
    if (!route) return null;

    const coordinates: [number, number][] = route.geometry.coordinates.map(
      (c: [number, number]) => [c[1], c[0]] as [number, number],
    );

    return {
      coordinates,
      distance_m: Math.round(route.distance),
      duration_s: Math.round(route.duration),
    };
  } catch {
    return null;
  }
}

/**
 * Fetch route via OSRM public API (fallback, no auth needed).
 */
export async function fetchRouteOSRM(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): Promise<RouteResult | null> {
  try {
    const url =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${from.lng},${from.lat};${to.lng},${to.lat}` +
      `?overview=full&geometries=geojson`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;

    const data = await res.json();
    const route = data?.routes?.[0];
    if (!route) return null;

    const coordinates: [number, number][] = route.geometry.coordinates.map(
      (c: [number, number]) => [c[1], c[0]] as [number, number],
    );

    return {
      coordinates,
      distance_m: route.distance,
      duration_s: route.duration,
    };
  } catch {
    return null;
  }
}

/**
 * Fetch a multi-stop route via Mapbox Directions (better Cuba coverage).
 * Points in order: [origin, ...waypoints, destination]. Mapbox Directions
 * accepts up to 25 coordinates per request.
 */
export async function fetchMultiStopRouteMapbox(
  points: { lat: number; lng: number }[],
): Promise<RouteResult | null> {
  try {
    const token =
      (typeof process !== 'undefined' && (
        process.env?.EXPO_PUBLIC_MAPBOX_TOKEN ??
        process.env?.NEXT_PUBLIC_MAPBOX_TOKEN
      )) || '';
    if (!token) return null;

    const coordStr = points.map((p) => `${p.lng},${p.lat}`).join(';');
    const url =
      `https://api.mapbox.com/directions/v5/mapbox/driving/${coordStr}` +
      `?overview=full&geometries=geojson&access_token=${token}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;

    const data = await res.json();
    const route = data?.routes?.[0];
    if (!route) return null;

    return {
      coordinates: route.geometry.coordinates.map(
        (c: [number, number]) => [c[1], c[0]] as [number, number],
      ),
      distance_m: Math.round(route.distance),
      duration_s: Math.round(route.duration),
    };
  } catch {
    return null;
  }
}

/**
 * Fetch a route through multiple waypoints.
 * Points in order: [origin, waypoint1, waypoint2, ..., destination].
 *
 * Tries Mapbox Directions FIRST (reliable Cuba coverage — same reason
 * fetchRoute prefers Mapbox), then falls back to the public OSRM server.
 * Was OSRM-only with a 4s timeout, which failed often in Cuba → the
 * multi-stop polyline returned null and never re-routed through an added
 * stop. Mapbox-first fixes the add-stop route on both client + driver.
 */
export async function fetchMultiStopRoute(
  points: { lat: number; lng: number }[],
): Promise<RouteResult | null> {
  if (points.length < 2) return null;

  // Experiment: try Google Directions first (flag-gated server-side → returns
  // null when off / unconfigured / over the daily cap / error → Mapbox below).
  const googleResult = await fetchGoogleRoute(points);
  if (googleResult) return googleResult;

  // Mapbox first (reliable Cuba coverage).
  const mapboxResult = await fetchMultiStopRouteMapbox(points);
  if (mapboxResult) return mapboxResult;

  // Fallback: public OSRM (free, no auth).
  const coordStr = points
    .map((p) => `${p.lng},${p.lat}`)
    .join(';');

  const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`;

  try {
    const _ctrl = new AbortController();
    const _t = setTimeout(() => _ctrl.abort(), 8000);
    const res = await fetch(url, { signal: _ctrl.signal });
    clearTimeout(_t);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      routes?: Array<{
        geometry: { coordinates: number[][] };
        distance: number;
        duration: number;
      }>;
    };
    const route = data.routes?.[0];
    if (!route) return null;

    return {
      coordinates: route.geometry.coordinates.map(
        (c: number[]) => [c[1], c[0]] as [number, number],
      ),
      distance_m: Math.round(route.distance),
      duration_s: Math.round(route.duration),
    };
  } catch {
    return null;
  }
}

/* ─── ETA Matrix: multiple origins → single destination ─── */

/**
 * Calculate ETAs from multiple vehicle positions to a single pickup point.
 * Uses OSRM Table API (free, no auth) with Mapbox Matrix API as primary.
 * Returns array of { duration_s, distance_m } in same order as origins.
 */
export async function fetchETAsToPickup(
  origins: { lat: number; lng: number }[],
  destination: { lat: number; lng: number },
): Promise<Array<{ duration_s: number; distance_m: number } | null>> {
  if (origins.length === 0) return [];

  // Try Mapbox Matrix API first
  const mapboxResult = await fetchETAsMapbox(origins, destination);
  if (mapboxResult) return mapboxResult;

  // Fallback to OSRM Table API
  return fetchETAsOSRM(origins, destination);
}

async function fetchETAsMapbox(
  origins: { lat: number; lng: number }[],
  destination: { lat: number; lng: number },
): Promise<Array<{ duration_s: number; distance_m: number } | null> | null> {
  try {
    const token =
      (typeof process !== 'undefined' && (
        process.env?.EXPO_PUBLIC_MAPBOX_TOKEN ??
        process.env?.NEXT_PUBLIC_MAPBOX_TOKEN
      )) || '';
    if (!token) return null;

    // Coordinates: all origins + destination (last)
    const coords = origins.map((o) => `${o.lng},${o.lat}`).join(';') + `;${destination.lng},${destination.lat}`;
    const destIdx = origins.length; // index of destination
    const sourceIdxs = origins.map((_, i) => i).join(';');

    const url =
      `https://api.mapbox.com/directions-matrix/v1/mapbox/driving/${coords}` +
      `?sources=${sourceIdxs}&destinations=${destIdx}&annotations=duration,distance&access_token=${token}`;

    const _ctrl2 = new AbortController();
    const _t2 = setTimeout(() => _ctrl2.abort(), 10000);
    const res = await fetch(url, { signal: _ctrl2.signal });
    clearTimeout(_t2);
    if (!res.ok) return null;

    const data = await res.json();
    if (data.code !== 'Ok') return null;

    return origins.map((_, i) => {
      const dur = data.durations?.[i]?.[0];
      const dist = data.distances?.[i]?.[0];
      if (dur == null || dist == null) return null;
      return { duration_s: Math.round(dur), distance_m: Math.round(dist) };
    });
  } catch {
    return null;
  }
}

async function fetchETAsOSRM(
  origins: { lat: number; lng: number }[],
  destination: { lat: number; lng: number },
): Promise<Array<{ duration_s: number; distance_m: number } | null>> {
  try {
    // OSRM Table API: all origins + destination
    const coords = origins.map((o) => `${o.lng},${o.lat}`).join(';') + `;${destination.lng},${destination.lat}`;
    const destIdx = origins.length;
    const sourceIdxs = origins.map((_, i) => i).join(';');

    const url =
      `https://router.project-osrm.org/table/v1/driving/${coords}` +
      `?sources=${sourceIdxs}&destinations=${destIdx}&annotations=duration,distance`;

    const _ctrl3 = new AbortController();
    const _t3 = setTimeout(() => _ctrl3.abort(), 10000);
    const res = await fetch(url, { signal: _ctrl3.signal });
    clearTimeout(_t3);
    if (!res.ok) return origins.map(() => null);

    const data = await res.json();
    if (data.code !== 'Ok') return origins.map(() => null);

    return origins.map((_, i) => {
      const dur = data.durations?.[i]?.[0];
      const dist = data.distances?.[i]?.[0];
      if (dur == null || dist == null) return null;
      return { duration_s: Math.round(dur), distance_m: Math.round(dist) };
    });
  } catch {
    return origins.map(() => null);
  }
}

/* ─── OSRM Navigation Route (with steps) ─── */

/**
 * Fetch a driving route with turn-by-turn navigation steps using OSRM.
 * Returns the route geometry, distance, duration, and step-by-step instructions.
 */
/**
 * Parse a Directions route (Mapbox or OSRM — identical shape with
 * `geometries=geojson&steps=true`) into a NavigationRouteResult. The last step
 * of each NON-final leg is the "arrive" at passenger waypoint `legIndex`, so
 * it's tagged with `waypoint_index` for the "Estás llegando a la Parada N" voice cue.
 */
export function parseNavigationRoute(route: {
  geometry?: { coordinates?: [number, number][] };
  distance?: number;
  duration?: number;
  legs?: Array<{ steps?: Array<Record<string, unknown>> }>;
} | undefined | null): NavigationRouteResult | null {
  if (!route?.geometry?.coordinates) return null;

  // GeoJSON coordinates are [lng, lat] — convert to [lat, lng]
  const coordinates: [number, number][] = route.geometry.coordinates.map(
    (c: [number, number]) => [c[1], c[0]] as [number, number],
  );

  const legs = route.legs ?? [];
  const steps: NavigationStep[] = [];
  legs.forEach((leg, legIdx) => {
    const legSteps = leg.steps ?? [];
    legSteps.forEach((step: any, stepIdx: number) => {
      const stepCoords: [number, number][] = (step.geometry?.coordinates ?? []).map(
        (c: [number, number]) => [c[1], c[0]] as [number, number],
      );
      // Last step of a non-final leg = "arrive" at waypoint `legIdx`.
      const isWaypointArrival =
        stepIdx === legSteps.length - 1 && legIdx < legs.length - 1;
      steps.push({
        distance_m: step.distance ?? 0,
        duration_s: step.duration ?? 0,
        name: step.name ?? '',
        maneuver_type: step.maneuver?.type ?? '',
        maneuver_modifier: step.maneuver?.modifier ?? '',
        maneuver_location: step.maneuver?.location
          ? [step.maneuver.location[1], step.maneuver.location[0]]
          : [0, 0],
        geometry: stepCoords,
        ...(typeof step.maneuver?.exit === 'number' ? { maneuver_exit: step.maneuver.exit } : {}),
        ...(isWaypointArrival ? { waypoint_index: legIdx } : {}),
      });
    });
  });

  return {
    coordinates,
    distance_m: route.distance ?? 0,
    duration_s: route.duration ?? 0,
    steps,
  };
}

/** Per server. A request that never ends kept the navigation waiting for it. */
const NAVIGATION_ROUTE_TIMEOUT_MS = 8000;

/**
 * GET `url` and read its JSON within NAVIGATION_ROUTE_TIMEOUT_MS, the body included: a server
 * that sends the headers and stalls in the body kept a reroute waiting for good (TG-78
 * cross-review). The request is aborted at the limit, and the wait ends there even if the
 * body ignores the abort. Null when the answer is not OK.
 */
async function fetchJsonWithinLimit(url: string): Promise<unknown | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('route request timed out'));
    }, NAVIGATION_ROUTE_TIMEOUT_MS);
  });
  const read = (async () => {
    const res = await fetch(url, { signal: controller.signal });
    return res.ok ? ((await res.json()) as unknown) : null;
  })();
  // A late failure of the abandoned read is not an unhandled rejection.
  read.catch(() => {});
  try {
    return await Promise.race([read, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch a turn-by-turn navigation route (with steps) from `from` to `to`,
 * optionally through intermediate `waypoints` (in visit order). Tries Mapbox
 * Directions FIRST (same provider as the drawn map line → the spoken turns
 * match the polyline + better Cuba coverage), falling back to public OSRM.
 */
export async function fetchNavigationRoute(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  waypoints: { lat: number; lng: number }[] = [],
): Promise<NavigationRouteResult | null> {
  const points = [from, ...waypoints, to];
  const coordStr = points.map((p) => `${p.lng},${p.lat}`).join(';');

  // Mapbox first (consistency with fetchMultiStopRoute + Cuba quality).
  const token =
    (typeof process !== 'undefined' && (
      process.env?.EXPO_PUBLIC_MAPBOX_TOKEN ??
      process.env?.NEXT_PUBLIC_MAPBOX_TOKEN
    )) || '';
  if (token) {
    try {
      const url =
        `https://api.mapbox.com/directions/v5/mapbox/driving/${coordStr}` +
        `?overview=full&geometries=geojson&steps=true&access_token=${token}`;
      const data = (await fetchJsonWithinLimit(url)) as { routes?: unknown[] } | null;
      if (data) {
        const parsed = parseNavigationRoute(data.routes?.[0] as Parameters<typeof parseNavigationRoute>[0]);
        if (parsed && parsed.steps.length > 0) return parsed;
      }
    } catch {
      // fall through to OSRM
    }
  }

  // Fallback: public OSRM (free, no auth).
  try {
    const url =
      `https://router.project-osrm.org/route/v1/driving/${coordStr}` +
      `?overview=full&geometries=geojson&steps=true`;
    const data = (await fetchJsonWithinLimit(url)) as { routes?: unknown[] } | null;
    if (!data) return null;
    return parseNavigationRoute(data.routes?.[0] as Parameters<typeof parseNavigationRoute>[0]);
  } catch {
    return null;
  }
}

/* ─── Cross-Street Detection via Overpass API ─── */

// In-memory cache for cross-street results (streets don't change)
const crossStreetCache = new Map<string, { streets: string[]; main?: string; ts: number }>();
const CROSS_CACHE_TTL = 30 * 60 * 1000; // 30 minutes
const CROSS_CACHE_MAX = 200;

function crossCacheKey(lat: number, lng: number): string {
  // Round to ~11m precision — same block = same cross streets
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

/** See `setOverpassAllowed`. */
let overpassAllowed = true;

/**
 * Whether this app may ask the public Overpass servers for a street our own
 * data does not have. The website turns it off (apps/web/src/app/providers.tsx):
 * its Content-Security-Policy blocks them, and letting them through would send
 * the exact point a person marks to two more servers that are not providers of
 * ours. Off, no function here sends anything to Overpass, and
 * `reverseGeocodeStructured` goes on with our own streets and the road of
 * Mapbox or Nominatim.
 */
export function setOverpassAllowed(allowed: boolean): void {
  overpassAllowed = allowed;
}

// Overpass API mirrors — race for fastest response
const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

async function queryOverpassRace(query: string): Promise<{ elements?: Array<{ tags?: { name?: string }; center?: { lat: number; lon: number }; lat?: number; lon?: number; geometry?: Array<{ lat: number; lon: number }> }> }> {
  if (!overpassAllowed) return { elements: [] };
  const encoded = encodeURIComponent(query);
  const controller = new AbortController();

  const promises = OVERPASS_MIRRORS.map((mirror) =>
    fetch(`${mirror}?data=${encoded}`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'TriciGo/1.0 (https://tricigo.com)' },
    }).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    }),
  );

  try {
    // Promise.any resolves with the FIRST successful response
    const result = await Promise.any(promises);
    controller.abort(); // Cancel slower mirror
    return result;
  } catch {
    // All mirrors failed
    return { elements: [] };
  }
}

/**
 * Distance from a point to a line segment (in approximate meters).
 * Used to determine which street the user actually tapped on.
 * All inputs are (lat, lng). We convert to approximate meters BEFORE
 * computing the perpendicular projection so N-S and E-W distances
 * are weighted equally.
 */
function pointToSegmentDistanceM(
  px: number, py: number,
  ax: number, ay: number,
  bx: number, by: number,
): number {
  // Convert to meters relative to point P so the projection is isotropic
  const cosLat = Math.cos(px * Math.PI / 180);
  const mPerDegLat = 111000;
  const mPerDegLng = 111000 * cosLat;

  // P in meters (origin)
  const pmx = 0, pmy = 0;
  // A in meters relative to P
  const amx = (ax - px) * mPerDegLat;
  const amy = (ay - py) * mPerDegLng;
  // B in meters relative to P
  const bmx = (bx - px) * mPerDegLat;
  const bmy = (by - py) * mPerDegLng;

  const dx = bmx - amx;
  const dy = bmy - amy;
  if (dx === 0 && dy === 0) {
    return Math.sqrt(amx * amx + amy * amy);
  }
  let t = ((pmx - amx) * dx + (pmy - amy) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  const cx = amx + t * dx;
  const cy = amy + t * dy;
  return Math.sqrt(cx * cx + cy * cy);
}

/**
 * Minimum distance from a point to a way (polyline) in meters.
 */
function minDistToWay(lat: number, lng: number, geom: Array<{ lat: number; lon: number }>): number {
  let min = Infinity;
  for (let i = 0; i < geom.length - 1; i++) {
    const d = pointToSegmentDistanceM(lat, lng, geom[i]!.lat, geom[i]!.lon, geom[i + 1]!.lat, geom[i + 1]!.lon);
    if (d < min) min = d;
  }
  return min;
}

/**
 * Lookup pre-computed cross-streets from Supabase (instant, ~5-10ms).
 * Returns null if table is empty or no match within radius.
 */
export async function lookupCrossStreetsSupabase(
  lat: number,
  lng: number,
): Promise<{ mainStreet: string; crossStreets: string[]; municipality?: string; province?: string } | null> {
  try {
    const supabaseUrl =
      (typeof process !== 'undefined' && (
        process.env?.NEXT_PUBLIC_SUPABASE_URL ??
        process.env?.EXPO_PUBLIC_SUPABASE_URL
      )) || '';
    const supabaseKey =
      (typeof process !== 'undefined' && (
        process.env?.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
        process.env?.EXPO_PUBLIC_SUPABASE_ANON_KEY
      )) || '';
    if (!supabaseUrl || !supabaseKey) return null;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);

    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/get_nearest_cross_streets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': supabaseKey,
        'Authorization': `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify({ p_lat: lat, p_lng: lng, p_radius_m: 150 }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !Array.isArray(data) || data.length === 0) return null;

    const row = data[0];
    if (!row.main_street) return null;

    return {
      mainStreet: row.main_street,
      crossStreets: row.cross_streets || [],
      municipality: row.municipality || undefined,
      province: row.province || undefined,
    };
  } catch {
    return null; // Fallback to Overpass
  }
}

/**
 * Relaxed single-nearest-street lookup via the `get_nearest_main_street` RPC
 * (migration 00378). Unlike `get_nearest_cross_streets` it does NOT require two
 * intersections of the same street, so it resolves a street name in sparse
 * provincial areas where the cross-street pair lookup comes up empty (Bug 2a).
 * The RPC may not be applied to prod yet — on 404/absence this returns null and
 * reverse geocoding falls through to locality / POI-only.
 */
async function lookupNearestMainStreet(
  lat: number,
  lng: number,
): Promise<{ mainStreet: string; municipality?: string; province?: string } | null> {
  try {
    const supabaseUrl =
      (typeof process !== 'undefined' && (
        process.env?.NEXT_PUBLIC_SUPABASE_URL ??
        process.env?.EXPO_PUBLIC_SUPABASE_URL
      )) || '';
    const supabaseKey =
      (typeof process !== 'undefined' && (
        process.env?.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
        process.env?.EXPO_PUBLIC_SUPABASE_ANON_KEY
      )) || '';
    if (!supabaseUrl || !supabaseKey) return null;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);

    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/get_nearest_main_street`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': supabaseKey,
        'Authorization': `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify({ p_lat: lat, p_lng: lng, p_radius_m: 200 }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) return null; // 00378 not applied yet → caller falls through
    const data = await res.json();
    if (!data || !Array.isArray(data) || data.length === 0) return null;

    const row = data[0];
    if (!row.main_street) return null;

    return {
      mainStreet: row.main_street,
      municipality: row.municipality || undefined,
      province: row.province || undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Cache for `lookupNearestPoi`. POIs at a given location don't move; we
 * quantize input coords to a ~50m cell so a dragged pin that lands within
 * the same cell as a previous query reuses the result. TTL 24h covers the
 * case of admin edits or sync runs adding/closing POIs without holding
 * onto stale data forever.
 *
 * Bounded at NEAREST_POI_CACHE_MAX entries, evicted oldest-first when
 * full so a long session of pin dragging doesn't grow memory unbounded.
 *
 * BUG-292: cache now stores both name AND distance_m so the consumer
 * (reverseGeocode) can decide whether to include the POI in the
 * address text based on proximity, not just existence.
 */
interface NearestPoi {
  name: string;
  distance_m: number;
}
const nearestPoiCache = new Map<string, { value: NearestPoi | null; ts: number }>();
const NEAREST_POI_CACHE_TTL = 24 * 60 * 60 * 1000;
const NEAREST_POI_CACHE_MAX = 1000;

/**
 * Quantize a lat/lng to a ~11 m grid cell for POI cache keys.
 *
 * The cell size is load-bearing for correctness, not just hit rate: the
 * cached value carries `distance_m` measured from the ORIGINAL pin, and the
 * 20 m display gate is applied to that stale number. With the previous
 * ~55 m cells, "Cohiba Atmosphere at 5 m" cached at one corner passed the
 * gate for a pin 45 m away on the same building — the famous place hijacked
 * every address on the block. At ~11 m the worst stale-distance error is
 * ~8 m, below the display threshold.
 */
export function quantizeCell(lat: number, lng: number): string {
  // 1e-4 degrees ≈ 11 m.
  const cellLat = Math.round(lat * 10000);
  const cellLng = Math.round(lng * 10000);
  return `${cellLat},${cellLng}`;
}

/**
 * Find the nearest named POI from Supabase cuba_pois table (~5-10ms uncached,
 * 0ms on cache hit). Only returns user-recognizable POIs (shops, hotels,
 * restaurants, etc.) within 30m radius. Returns null if no POI nearby.
 *
 * BUG-292: returns BOTH name and distance_m (was returning just name).
 * `reverseGeocode` uses `distance_m` to decide whether to include the POI
 * in the final address text — the RPC `nearest_poi` has always returned
 * the column (see `supabase/migrations/00264_restore_dropped_geo_rpcs.sql:114`)
 * but we were discarding it, so any POI within 30m was being prefixed to
 * the address even when the pin clearly landed on the street.
 */
async function lookupNearestPoi(
  lat: number,
  lng: number,
): Promise<NearestPoi | null> {
  // Cache lookup: quantize to 50m cell so close pins share results
  const cacheKey = quantizeCell(lat, lng);
  const cached = nearestPoiCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < NEAREST_POI_CACHE_TTL) {
    return cached.value;
  }

  try {
    const supabaseUrl =
      (typeof process !== 'undefined' && (
        process.env?.NEXT_PUBLIC_SUPABASE_URL ??
        process.env?.EXPO_PUBLIC_SUPABASE_URL
      )) || '';
    const supabaseKey =
      (typeof process !== 'undefined' && (
        process.env?.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
        process.env?.EXPO_PUBLIC_SUPABASE_ANON_KEY
      )) || '';
    if (!supabaseUrl || !supabaseKey) return null;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2000);

    // 00264: nearest_poi was dropped in 00207's "dead RPC" sweep but the
    // helper kept calling it (404s in console). The newer
    // lookup_nearest_poi (00248) is NOT a transparent replacement: its
    // category whitelist drops healthcare, sport, craft, aeroway and
    // emergency — so hospitals, gyms, fire stations etc. would no
    // longer surface as POI labels in reverse geocoding. 00264 restores
    // the original nearest_poi function so we can keep using it here.
    const poiHeaders = {
      'Content-Type': 'application/json',
      'apikey': supabaseKey,
      'Authorization': `Bearer ${supabaseKey}`,
    };
    const poiBody = JSON.stringify({ p_lat: lat, p_lng: lng, p_radius_m: 30 });
    // Bug 2c: prefer the quality-ranked RPC (is_admin / confidence) so a real
    // landmark beats a nearby casa particular. `lookup_nearest_poi_ranked` ships
    // in migration 00378, which may not be applied yet — on any non-OK status we
    // retry the legacy distance-only `nearest_poi` so reverse geocoding keeps
    // working at today's quality until the migration lands.
    let res = await fetch(`${supabaseUrl}/rest/v1/rpc/lookup_nearest_poi_ranked`, {
      method: 'POST', headers: poiHeaders, body: poiBody, signal: controller.signal,
    });
    if (!res.ok) {
      res = await fetch(`${supabaseUrl}/rest/v1/rpc/nearest_poi`, {
        method: 'POST', headers: poiHeaders, body: poiBody, signal: controller.signal,
      });
    }
    clearTimeout(timeoutId);

    if (!res.ok) return null;
    const data = await res.json();
    const first = data && Array.isArray(data) && data.length > 0 ? data[0] : null;
    // PostgREST sometimes serialises numerics as strings — coerce + validate.
    const rawDist = first ? Number(first.distance_m) : NaN;
    const value: NearestPoi | null = (first && first.name && Number.isFinite(rawDist))
      ? { name: first.name as string, distance_m: rawDist }
      : null;

    // Evict oldest entry if cache is full (insertion-order LRU)
    if (nearestPoiCache.size >= NEAREST_POI_CACHE_MAX) {
      const oldest = nearestPoiCache.keys().next().value;
      if (oldest !== undefined) nearestPoiCache.delete(oldest);
    }
    nearestPoiCache.set(cacheKey, { value, ts: Date.now() });

    return value;
  } catch {
    return null;
  }
}

/**
 * Lookup intersection coordinates by street names from Supabase (~5ms).
 * Uses pre-computed street_intersections table instead of slow Overpass (~1-5s).
 * Returns null if no matching intersection found.
 */
export async function lookupIntersectionPoint(
  mainStreet: string,
  crossStreet1: string,
  crossStreet2?: string,
  proximity?: { latitude: number; longitude: number },
): Promise<{ address: string; latitude: number; longitude: number } | null> {
  const origin = searchOriginInCuba(proximity);
  try {
    const supabaseUrl =
      (typeof process !== 'undefined' && (
        process.env?.NEXT_PUBLIC_SUPABASE_URL ??
        process.env?.EXPO_PUBLIC_SUPABASE_URL
      )) || '';
    const supabaseKey =
      (typeof process !== 'undefined' && (
        process.env?.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
        process.env?.EXPO_PUBLIC_SUPABASE_ANON_KEY
      )) || '';
    if (!supabaseUrl || !supabaseKey) return null;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2000);

    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/find_intersection_point`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': supabaseKey,
        'Authorization': `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify({
        p_main: mainStreet,
        p_cross1: crossStreet1,
        p_cross2: crossStreet2 || null,
        p_lat: origin?.latitude ?? null, // Bug 1a: no Havana fallback (null → neutral)
        p_lng: origin?.longitude ?? null,
        p_radius_m: 5000,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !Array.isArray(data) || data.length === 0) return null;

    const row = data[0];
    if (!row.latitude || !row.longitude) return null;

    return {
      address: row.address || `${mainStreet} y ${crossStreet1}`,
      latitude: row.latitude,
      longitude: row.longitude,
    };
  } catch {
    return null;
  }
}

/* ─── Cuban Address Parsing ─── */

export interface CubanParsed {
  main: string;
  cross1: string;
  cross2?: string;
  partial?: 'waiting_cross1' | 'waiting_cross2';
}

/**
 * Parse a Cuban-format address query into structured parts.
 * Supports "e/" and "entre" separators.
 *
 * Examples:
 *   "Castillo e/ Fernandina y Pila"  → { main: "Castillo", cross1: "Fernandina", cross2: "Pila" }
 *   "Reina entre Campanario y Lealtad" → { main: "Reina", cross1: "Campanario", cross2: "Lealtad" }
 *   "Castillo e/ "                    → { main: "Castillo", cross1: "", partial: "waiting_cross1" }
 *   "Reina entre Campanario"          → { main: "Reina", cross1: "Campanario", partial: "waiting_cross2" }
 */
export function parseCubanAddress(input: string): CubanParsed | null {
  // A trailing space after "e/", "entre" or "y" must not match a street name.
  const query = input.trimEnd();
  let m: RegExpMatchArray | null;

  // COMPLETE: "X entre Y y Z" or "X e/ Y y Z"
  m = query.match(/^(.+?)\s+entre\s+(.+?)\s+y\s+(.+)$/i);
  if (m) return { main: m[1]!.trim(), cross1: m[2]!.trim(), cross2: m[3]!.trim() };
  m = query.match(/^(.+?)\s+e\/\s*(.+?)\s+y\s+(.+)$/i);
  if (m) return { main: m[1]!.trim(), cross1: m[2]!.trim(), cross2: m[3]!.trim() };

  // PARTIAL: "X entre Y y " or "X e/ Y y " (about to type cross2)
  m = query.match(/^(.+?)\s+entre\s+(.+?)\s+y\s*$/i);
  if (m) return { main: m[1]!.trim(), cross1: m[2]!.trim(), partial: 'waiting_cross2' };
  m = query.match(/^(.+?)\s+e\/\s*(.+?)\s+y\s*$/i);
  if (m) return { main: m[1]!.trim(), cross1: m[2]!.trim(), partial: 'waiting_cross2' };

  // PARTIAL: "X entre Y" or "X e/ Y" (user still typing, waiting for " y Z")
  m = query.match(/^(.+?)\s+entre\s+(.+)$/i);
  if (m) return { main: m[1]!.trim(), cross1: m[2]!.trim(), partial: 'waiting_cross2' };
  m = query.match(/^(.+?)\s+e\/\s*(.+)$/i);
  if (m) return { main: m[1]!.trim(), cross1: m[2]!.trim(), partial: 'waiting_cross2' };

  // PARTIAL: "X entre " or "X e/ " (waiting for cross1)
  m = query.match(/^(.+?)\s+entre\s*$/i);
  if (m) return { main: m[1]!.trim(), cross1: '', partial: 'waiting_cross1' };
  m = query.match(/^(.+?)\s+e\/\s*$/i);
  if (m) return { main: m[1]!.trim(), cross1: '', partial: 'waiting_cross1' };

  return null;
}

export interface CornerParsed {
  main: string;
  cross1: string;
  /** `strong` when either side is grid-like ("23", "5ta", "G", "Calle …");
   *  `weak` for two named streets. Both are only a hint: the server's
   *  `find_intersection_point` returning null is the real guard. */
  strength: 'strong' | 'weak';
}

/** Separator between the two streets of a corner. One of: "y", "esq.",
 *  "esq. a", "esquina", "esquina a". */
const CORNER_SEPARATOR = /\s+(?:y|esq\.?|esquina)(?:\s+a)?\s+/i;

/** Words that mark a business name rather than a corner ("Pan y Canela",
 *  "Sol y Mar", "Hnos. y Cía."). Compared accent-stripped, whole token. */
const CORNER_STOP_WORDS = new Set([
  'pan', 'tacos', 'cafe', 'pizza', 'ron', 'sol', 'mar', 'mas', 'cia', 'hnos',
  'hijos', 'co', 'asociados',
]);

/**
 * A query that STARTS with one of these is a venue, never a corner. The list comes
 * from running the parser over every active prod POI name (2026-09-06): 791 of
 * 19,939 parsed as a corner, and three quarters of them were "Hostal X y Y" /
 * "Casa X y Y" (a couple's name), institutions ("Banco de Crédito y Comercio",
 * "Facultad de Artes y Letras") or venues ("Cine 23 y 12"). Each would have cost
 * one find_intersection_point round-trip per keystroke for nothing.
 */
const CORNER_BUSINESS_START = /^(?:restaurante|restaurant|bar|cafeteria|cafe|hotel|hostal|hostel|hospedaje|motel|resort|casa|villa|apartamento|apto|rent|renta|paladar|pizzeria|pizza|panaderia|dulceria|heladeria|tienda|bodega|mercado|kiosko|farmacia|policlinico|hospital|clinica|instituto|facultad|escuela|universidad|banco|iglesia|seminario|palacio|parque|cine|teatro|museo|club|centro|empresa|ministerio|direccion|agencia|taller|salon|peluqueria|barberia|gimnasio|galeria|floristeria|hamburguesas)\b/;

/** Grid-like street token: "23", "5c", "5ta", "1ra", "G", "Calle 8", "Avenida 31". */
const CORNER_GRID_SIDE = /^(?:\d{1,3}[a-z]?|\d{1,2}(?:ra|da|ta|ma|va|na|ª|°)|[a-p]|(?:calle|calzada|avenida|ave?\.?|linea|paseo)\b.*)$/;

function stripAccentsLower(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Parse the Cuban CORNER form of an address — "23 y 12", "Infanta y San
 * Lázaro", "Línea esq. a G", "23 esquina 12" — into its two streets.
 *
 * Complements `parseCubanAddress`, which only understands the BLOCK form
 * ("X e/ Y y Z"). The server (`find_intersection_point` with cross2 NULL)
 * already resolves corners; until now the client never asked because this
 * form was not recognised, so "23 y 12" went to `search_streets` and came
 * back as two unrelated streets.
 *
 * Deliberately a cheap pre-filter, not a classifier: a false positive costs
 * one ~5 ms RPC that returns null; a false negative loses the corner. So the
 * guards only reject what is clearly NOT a corner — a comma, a block-form
 * separator, more than one "y", a venue word — and the caller must run the
 * lookup IN PARALLEL with the normal search, never instead of it, so a POI
 * literally named "Pan y Canela" keeps its row.
 */
/**
 * The street name of an address that names ONLY a street, or null.
 *
 * 78 % of real TriciGo destinations are a corner ("23 e/ L y K"), so a search
 * result that names just a street is the rider halfway to an address, not an
 * answer: committing it drops the pin somewhere along a street that can run for
 * kilometres. Callers use this to offer the cross streets instead.
 *
 * Returns null whenever the address already carries a corner — in either the
 * "e/" / "entre" form or the "X y Y" / "X esq. Y" form — because there is
 * nothing left to ask. The corner check runs on the head segment: an address
 * like "Calle 23 y 12, Vedado" carries a comma, which parseCornerQuery
 * deliberately rejects on a raw query. A house number ("Calle Cuba #402") is
 * an answer too, and "Cerca de …" or a coordinate names no street at all
 * (TG-105).
 */
export function bareStreetName(address: string): string | null {
  if (!address) return null;
  if (isNearText(address) || isCoordinateText(address)) return null;
  if (parseCubanAddress(address)) return null;
  const head = address.split(',')[0]?.trim() ?? '';
  if (!head) return null;
  if (parseCornerQuery(head)) return null;
  if (/#\s*\d/.test(address)) return null;
  return head;
}

export function parseCornerQuery(query: string): CornerParsed | null {
  const q = query.trim();
  if (!q || q.length > 60) return null;
  if (q.includes(',')) return null;
  const lower = stripAccentsLower(q);
  if (/\se\/\s*/.test(lower) || /\sentre\s/.test(lower)) return null;
  if (CORNER_BUSINESS_START.test(lower)) return null;

  const parts = q.split(CORNER_SEPARATOR);
  if (parts.length !== 2) return null;
  const [main, cross1] = parts.map((p) => p.trim()) as [string, string];
  if (!main || !cross1) return null;

  let strength: CornerParsed['strength'] = 'weak';
  for (const side of [main, cross1]) {
    const tokens = side.split(/\s+/);
    if (tokens.length > 4) return null;
    for (const tok of tokens) {
      if (tok.length > 20) return null;
      if (CORNER_STOP_WORDS.has(stripAccentsLower(tok).replace(/\.$/, ''))) return null;
    }
    if (CORNER_GRID_SIDE.test(stripAccentsLower(side))) strength = 'strong';
  }
  return { main, cross1, strength };
}

/**
 * Suggest cross-streets for a main street from Supabase (~5ms).
 * Uses pre-computed street_intersections table.
 * Replaces slow Overpass-based suggestCrossStreets() (~1-5s).
 */
export async function suggestCrossStreetsSupabase(
  mainStreet: string,
  proximity?: { latitude: number; longitude: number },
): Promise<string[]> {
  const origin = searchOriginInCuba(proximity);
  try {
    const supabaseUrl =
      (typeof process !== 'undefined' && (
        process.env?.NEXT_PUBLIC_SUPABASE_URL ??
        process.env?.EXPO_PUBLIC_SUPABASE_URL
      )) || '';
    const supabaseKey =
      (typeof process !== 'undefined' && (
        process.env?.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
        process.env?.EXPO_PUBLIC_SUPABASE_ANON_KEY
      )) || '';
    if (!supabaseUrl || !supabaseKey) return [];

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2000);

    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/suggest_cross_streets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': supabaseKey,
        'Authorization': `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify({
        p_main: mainStreet,
        p_lat: origin?.latitude ?? null, // Bug 1a: no Havana fallback (null → neutral)
        p_lng: origin?.longitude ?? null,
        p_radius_m: 3000,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) return [];
    const data = await res.json();
    if (!data || !Array.isArray(data)) return [];

    return data.map((r: { cross_street: string }) => r.cross_street).filter(Boolean);
  } catch {
    return [];
  }
}

/* ─── Cross-street enrichment for search results ─── */

const STREET_PREFIXES = /^(calle|avenida|ave?\.?|calzada|callejón|paseo|carretera|autopista|boulevard|blvd|camino|sendero|pasaje)\s/i;

/**
 * Returns true if the address looks like a generic street (safe to enrich with cross-streets).
 * Returns false for named POIs (hotels, airports, restaurants) to avoid losing the name.
 */
/**
 * Placeholder strings the UI shows while it has no real address yet. They are
 * NOT addresses and must never be sent as a ride's pickup/dropoff.
 *
 * Verified in prod: "Detectando dirección..." was stored as pickup_address on
 * real rides (b98666c6, 05ed38b0, 30fec440, 9d1cea91, 7e866819) — the driver
 * got an offer whose origin literally read "Detectando dirección...".
 *
 * MIRROR of the SQL `_ride_address_is_placeholder()` (migration 00546), which
 * is the server-side safety net for APKs already in the field. Keep the two
 * lists in sync when adding a new fallback string.
 */
const PLACEHOLDER_ADDRESSES: ReadonlySet<string> = new Set([
  // t('home.detecting_address') in es / en / pt
  'Detectando dirección...',
  'Detecting address...',
  'Detectando endereço...',
  'Ubicación seleccionada en el mapa',
  'Origen',
  'Destino',
  'Mi ubicación',
]);

/** True when `address` is empty, a raw "lat, lng" pair, or a UI placeholder. */
export function isPlaceholderAddress(address: string | null | undefined): boolean {
  if (!address) return true;
  const trimmed = address.trim();
  if (trimmed === '') return true;
  if (/^-?\d{1,3}\.\d+\s*,\s*-?\d{1,3}\.\d+$/.test(trimmed)) return true;
  return PLACEHOLDER_ADDRESSES.has(trimmed);
}

export function isGenericStreetAddress(address: string): boolean {
  const trimmed = address.trim();
  if (STREET_PREFIXES.test(trimmed)) return true;
  if (trimmed.includes(' e/ ') || trimmed.includes(' entre ')) return false;
  if (/^\d+\s/.test(trimmed)) return true;
  return false;
}

/** The street line of a point, in parts: what `completeAddress` adds to a picked address. */
export interface StreetLine {
  /** "Obispo e/ Cuba y San Ignacio", "Línea y Calle G", "Calle Martí" or "". */
  street: string;
  municipality?: string;
  province?: string;
}

/**
 * Fast enrichment: lookup cross-streets from Supabase (~5-10ms) and format as Cuban address.
 * Returns ONLY a label. Returns null if no cross-streets found (outside coverage, rural, etc.).
 * Use this instead of full reverseGeocode() when you only need cross-street enrichment.
 *
 * DOES NOT MOVE THE PIN — and must never start to again. Until 00544 this
 * function re-resolved the intersection through `find_intersection_point` and
 * returned THOSE coordinates, which callers wrote back over the row the user
 * was about to tap. That RPC searches a 5 km radius with fuzzy name matching
 * and returns the MIDPOINT of the two nearest matching rows, so it can hand
 * back a point that is on no street at all and belongs to streets nobody
 * asked for. Measured against prod:
 *
 *   find_intersection_point('Calle 9','Calle 11', NULL, 23.1136,-82.3666, 5000)
 *     → 23.1116341,-82.364713  "Calle Fomento y Calle Arango"
 *
 * Two completely different streets, returned with no error signal. Meanwhile
 * the row being "corrected" came from `search_streets`, whose coordinates are
 * already a REAL intersection of the matched street — strictly better than
 * anything this lookup could produce. So: enrich the label, keep the point.
 */
export async function enrichWithCrossStreets(
  lat: number,
  lng: number,
): Promise<(StreetLine & { address: string }) | null> {
  const result = await lookupCrossStreetsSupabase(lat, lng);
  if (!result || result.crossStreets.length === 0) return null;
  const { mainStreet, crossStreets, municipality, province } = result;
  const streetPart = buildStreetPart(mainStreet, distinctCrossStreets(mainStreet, crossStreets));
  const parts = [streetPart];
  if (municipality) parts.push(municipality);
  if (province && province !== municipality) parts.push(province);

  return { address: parts.join(', '), street: streetPart, municipality, province };
}

/**
 * Get the dominant bearing (angle in degrees) of a way's geometry near a point.
 * Used to determine if two streets are crossing (perpendicular) vs parallel.
 */
function wayBearingNear(
  lat: number,
  lng: number,
  geom: Array<{ lat: number; lon: number }>,
): number {
  // Find the segment closest to the point
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < geom.length - 1; i++) {
    const d = pointToSegmentDistanceM(lat, lng, geom[i]!.lat, geom[i]!.lon, geom[i + 1]!.lat, geom[i + 1]!.lon);
    if (d < bestDist) { bestDist = d; bestIdx = i; }
  }
  const cosLat = Math.cos(lat * Math.PI / 180);
  const dlat = (geom[bestIdx + 1]!.lat - geom[bestIdx]!.lat);
  const dlng = (geom[bestIdx + 1]!.lon - geom[bestIdx]!.lon) * cosLat;
  return Math.atan2(dlng, dlat) * 180 / Math.PI;
}

/**
 * Check if two bearings are "crossing" (angle difference > 25 degrees).
 * Bearings can be 0-360 or -180-180; we normalize the difference.
 */
function isCrossingAngle(bearing1: number, bearing2: number): boolean {
  let diff = Math.abs(bearing1 - bearing2) % 180;
  if (diff > 90) diff = 180 - diff;
  return diff > 25; // > 25° means they cross, not parallel
}

/**
 * Find the nearest street + cross streets using Overpass geometry.
 * Uses `out body geom` to get full way geometries, then calculates
 * which way is geometrically closest to the tap point = main street.
 * Cross streets must actually CROSS the main street (not be parallel).
 */
async function findNearestStreetAndCross(
  lat: number,
  lng: number,
): Promise<{ mainStreet: string; crossStreets: string[]; municipality?: string; province?: string } | null> {
  // 1. Check in-memory cache (0ms)
  const key = crossCacheKey(lat, lng);
  const cached = crossStreetCache.get(key);
  if (cached && cached.main && Date.now() - cached.ts < CROSS_CACHE_TTL) {
    return { mainStreet: cached.main, crossStreets: cached.streets };
  }

  // 2. Check Supabase pre-computed table (5-10ms)
  try {
    const supabaseResult = await lookupCrossStreetsSupabase(lat, lng);
    if (supabaseResult && supabaseResult.crossStreets.length > 0) {
      // Cache the Supabase result locally
      if (crossStreetCache.size >= CROSS_CACHE_MAX) {
        const oldest = crossStreetCache.keys().next().value;
        if (oldest) crossStreetCache.delete(oldest);
      }
      crossStreetCache.set(key, { main: supabaseResult.mainStreet, streets: supabaseResult.crossStreets, ts: Date.now() });
      return supabaseResult;
    }
  } catch { /* fallback to Overpass */ }

  // 3. Overpass fallback for areas not in pre-computed table (1-6s)
  const query = `[out:json][timeout:5];way(around:120,${lat},${lng})["highway"]["name"];out body geom;`;

  try {
    const data = await queryOverpassRace(query);
    if (!data?.elements?.length) return null;

    // Calculate distance and bearing from tap point to each way's geometry
    const waysWithInfo = data.elements
      .filter(el => el.tags?.name && el.geometry && el.geometry.length >= 2)
      .map(el => ({
        name: el.tags!.name!,
        dist: minDistToWay(lat, lng, el.geometry!),
        bearing: wayBearingNear(lat, lng, el.geometry!),
        geom: el.geometry!,
      }))
      .sort((a, b) => a.dist - b.dist);

    if (!waysWithInfo.length) return null;

    // Closest way = main street
    const mainWay = waysWithInfo[0]!;
    const mainStreet = mainWay.name;

    // Cross streets: different name AND crossing angle (not parallel)
    // First try strict crossing angle, then fall back to any different name
    const crossStreets: string[] = [];
    const seen = new Set<string>([mainStreet.toLowerCase()]);

    // Pass 1: Streets that truly cross (angle > 25°)
    for (const w of waysWithInfo) {
      if (crossStreets.length >= 2) break;
      const nameLower = w.name.toLowerCase();
      if (seen.has(nameLower)) continue;
      if (isCrossingAngle(mainWay.bearing, w.bearing)) {
        crossStreets.push(w.name);
        seen.add(nameLower);
      }
    }

    // Pass 2: If we still need more, accept any different name within 80m
    if (crossStreets.length < 2) {
      for (const w of waysWithInfo) {
        if (crossStreets.length >= 2) break;
        const nameLower = w.name.toLowerCase();
        if (seen.has(nameLower)) continue;
        if (w.dist <= 80) {
          crossStreets.push(w.name);
          seen.add(nameLower);
        }
      }
    }

    // Cache
    if (crossStreetCache.size >= CROSS_CACHE_MAX) {
      const oldest = crossStreetCache.keys().next().value;
      if (oldest) crossStreetCache.delete(oldest);
    }
    crossStreetCache.set(key, { main: mainStreet, streets: crossStreets, ts: Date.now() });

    return { mainStreet, crossStreets };
  } catch {
    return null;
  }
}

/**
 * Legacy: Find cross streets near a coordinate (used as fallback).
 */
async function findCrossStreets(
  lat: number,
  lng: number,
  mainRoad: string,
): Promise<string[]> {
  const key = crossCacheKey(lat, lng);
  const cached = crossStreetCache.get(key);
  if (cached && Date.now() - cached.ts < CROSS_CACHE_TTL) {
    return cached.streets;
  }
  const query = `[out:json][timeout:5];way(around:120,${lat},${lng})["highway"]["name"];out tags;`;
  try {
    const data = await queryOverpassRace(query);
    const mainLower = mainRoad.toLowerCase();
    const roads = (data.elements || [])
      .map((el) => el.tags?.name)
      .filter((name): name is string => !!name && name.toLowerCase() !== mainLower);
    const streets = [...new Set(roads)].slice(0, 2);
    if (crossStreetCache.size >= CROSS_CACHE_MAX) {
      const oldest = crossStreetCache.keys().next().value;
      if (oldest) crossStreetCache.delete(oldest);
    }
    crossStreetCache.set(key, { main: mainRoad, streets, ts: Date.now() });
    return streets;
  } catch {
    return [];
  }
}

/* ─── Nominatim Reverse Geocoding ─── */

/**
 * Structured reverse-geocode result. Separating the POI name from the street
 * line lets the picker render a two-line "POI / address" hierarchy (Bug 2b)
 * while `joinStructured` still produces the legacy single comma string for the
 * many `reverseGeocode` callers that expect `Promise<string>`.
 */
export interface StructuredAddress extends StreetLine {
  /** Recognizable POI name — only set when one sits within POI_INCLUSION_THRESHOLD_M. */
  poiName?: string;
  /** Which fallback layer produced this — for tests/telemetry, never rendered. */
  source: 'cross_streets' | 'overpass' | 'road' | 'nearest_street' | 'locality' | 'poi_only';
}

/** Ignore segments of the same street, including parenthesized aliases (TG-88). */
function distinctCrossStreets(main: string, crosses: string[]): string[] {
  const seen = sameStreetNames(main, true);
  const distinct: string[] = [];
  for (const cross of crosses) {
    const names = sameStreetNames(cross, true);
    if (!names.size || [...names].some((name) => [...seen].some((previous) => {
      const type = name.match(SAME_STREET_PREFIX)?.[1];
      const previousType = previous.match(SAME_STREET_PREFIX)?.[1];
      // An omitted type is compatible with either spelling. Two explicit
      // types must agree, including the common avenue/boulevard abbreviations.
      const canonicalType = (value: string) => value.replace(/^ave?\.?$/, 'avenida').replace(/^blvd$/, 'boulevard');
      if (type && previousType && canonicalType(type) !== canonicalType(previousType)) return false;
      return name.replace(SAME_STREET_PREFIX, '').trim() === previous.replace(SAME_STREET_PREFIX, '').trim();
    }))) continue;
    distinct.push(cross);
    for (const name of names) seen.add(name);
  }
  return distinct;
}

/** Format the Cuban "X e/ Y y Z" / "X y Y" / "X" street line from a main + crosses. */
function buildStreetPart(main: string, cross: string[]): string {
  if (cross.length >= 2) return `${main} e/ ${cross[0]} y ${cross[1]}`;
  if (cross.length === 1) return `${main} y ${cross[0]}`;
  return main;
}

/** Raw inputs gathered by `reverseGeocodeStructured`, fed to the pure composer. */
export interface ReverseGeocodeParts {
  cross: { mainStreet: string; crossStreets: string[]; municipality?: string; province?: string } | null;
  overpass: { mainStreet: string; crossStreets: string[] } | null;
  metadata: { road: string; municipality: string; province: string; poiName: string } | null;
  nearestStreet: { mainStreet: string; municipality?: string; province?: string } | null;
  poi: { name: string; distance_m: number } | null;
}

/**
 * Pure layered selection for reverse geocoding. First layer that yields a
 * street/locality wins; the proximity-gated POI is attached on top. Kept pure
 * (no I/O) so the layer order, the POI threshold gate, and the municipality
 * preference are unit-testable without mocking five network endpoints.
 *
 * Municipality/province PREFER the Mapbox/Nominatim value over the Supabase
 * one, because `street_intersections.municipality` is badly mislabeled in prod
 * (e.g. "Cojimar" stamped across Centro Habana).
 */
export function composeStructuredAddress(p: ReverseGeocodeParts): StructuredAddress | null {
  const poiName =
    (p.poi && p.poi.distance_m <= POI_INCLUSION_THRESHOLD_M ? p.poi.name : '') ||
    (p.metadata?.poiName ?? '');
  const poi = poiName || undefined;
  const metaMuni = p.metadata?.municipality || '';
  const metaProv = p.metadata?.province || '';

  // Layer 1 — Supabase pre-computed cross-streets
  if (p.cross && p.cross.crossStreets.length > 0) {
    const crosses = distinctCrossStreets(p.cross.mainStreet, p.cross.crossStreets);
    return {
      poiName: poi,
      street: buildStreetPart(p.cross.mainStreet, crosses),
      municipality: metaMuni || p.cross.municipality || undefined,
      province: metaProv || p.cross.province || undefined,
      // A duplicated segment is not evidence of an exact intersection.
      source: crosses.length === p.cross.crossStreets.length ? 'cross_streets' : 'nearest_street',
    };
  }
  // Layer 2 — Overpass-derived cross-streets
  if (p.overpass && p.overpass.mainStreet) {
    const crosses = distinctCrossStreets(p.overpass.mainStreet, p.overpass.crossStreets);
    return {
      poiName: poi,
      street: buildStreetPart(p.overpass.mainStreet, crosses),
      municipality: metaMuni || undefined,
      province: metaProv || undefined,
      source: crosses.length === p.overpass.crossStreets.length ? 'overpass' : 'nearest_street',
    };
  }
  // Layer 3 — Mapbox/Nominatim road name
  if (p.metadata?.road) {
    return {
      poiName: poi,
      street: p.metadata.road,
      municipality: metaMuni || undefined,
      province: metaProv || undefined,
      source: 'road',
    };
  }
  // Layer 4 — relaxed single nearest street (sparse provincial coverage)
  if (p.nearestStreet?.mainStreet) {
    return {
      poiName: poi,
      street: p.nearestStreet.mainStreet,
      municipality: metaMuni || p.nearestStreet.municipality || undefined,
      province: metaProv || p.nearestStreet.province || undefined,
      source: 'nearest_street',
    };
  }
  // Layer 5 — locality only (municipality / province, empty street)
  if (metaMuni || metaProv) {
    return { poiName: poi, street: '', municipality: metaMuni || undefined, province: metaProv || undefined, source: 'locality' };
  }
  // Layer 6 — POI only
  if (poiName) {
    return { poiName, street: '', source: 'poi_only' };
  }
  return null;
}

/**
 * Flatten a StructuredAddress into the legacy "POI, street, municipality,
 * province" comma string. Reproduces the old `buildEnrichedAddress` format so
 * every existing `reverseGeocode` caller keeps the exact string it had before.
 */
export function joinStructured(s: StructuredAddress): string {
  const parts: string[] = [];
  if (s.poiName && s.poiName !== s.street && !s.street.includes(s.poiName)) parts.push(s.poiName);
  if (s.street) parts.push(s.street);
  if (s.municipality) parts.push(s.municipality);
  if (s.province) parts.push(s.province);
  return parts.join(', ');
}

/**
 * Top-level cache for `reverseGeocode`. Keyed by ~50m cell so a dragged
 * pin that wobbles within the same cell skips the whole pipeline (Supabase
 * cross-streets + Mapbox metadata + nearest POI + Overpass fallback).
 * TTL 24h is short enough to pick up admin POI edits the next session and
 * long enough to absorb the chatter of a single ride confirmation flow.
 *
 * Note: the sub-functions (`lookupCrossStreetsSupabase`, `lookupNearestPoi`,
 * Mapbox metadata) each have their own caches at finer granularity, but
 * caching the merged final string saves the merge cost too.
 */
const reverseGeocodeCache = new Map<string, { result: StructuredAddress | null; ts: number }>();
const REVERSE_GEOCODE_CACHE_TTL = 24 * 60 * 60 * 1000;
const REVERSE_GEOCODE_CACHE_MAX = 1000;

/**
 * BUG-292 — POI proximity threshold for address-text inclusion.
 *
 * The `nearest_poi` RPC returns POIs within a 30m radius (radio del RPC
 * configurado en línea ~1218). Pero un usuario que arrastra la pin en
 * `ConfirmLocationScreen` típicamente NO quiere ver "Capitolio Nacional,
 * Calle Brasil" cuando marcó la calle Brasil enfrente del Capitolio.
 *
 * Solo incluimos el nombre del POI en el texto de address si el centro
 * de la pin está MUY cerca (≤15m). Para distancias entre 15-30m, el
 * RPC sigue devolviendo el POI pero acá lo descartamos: el usuario
 * apuntó a la calle, no al POI.
 *
 * Tuning notes (validado QA Round 3):
 *  - 10m: muy estricto, requiere estar literal en la puerta del POI.
 *  - 15m: balanceado, captura entrance + acera adyacente.
 *  - 20m: captura POIs grandes (Capitolio ~80m de largo, estadios) y la       ← actual
 *         acera de enfrente; el usuario que pidió "POI arriba + dirección"
 *         está justo en la puerta. Subir si en QA aparecen falsos negativos.
 */
export const POI_INCLUSION_THRESHOLD_M = 20;

/**
 * Reverse geocode coordinates to a STRUCTURED Cuban address (poiName + street +
 * municipality + province) via a layered fallback so a dropped pin almost
 * always yields at least a street, even in sparse provincial areas (Bug 2a):
 *
 *   1. Supabase pre-computed cross-streets         ─┐
 *   2. Overpass cross-streets (raced 6s; not on     │
 *      the web, see `setOverpassAllowed`)           │
 *   3. Mapbox/Nominatim road name                   ├─ first hit wins, with a
 *   4. Relaxed single nearest street (RPC 00378)    │   proximity-gated POI on top
 *   5. Locality (municipality / province) only      │
 *   6. Nearby POI name only                         ─┘
 *
 * Cached 24h on a ~50m grid cell. `reverseGeocode` wraps this and flattens to
 * the legacy comma string for the existing `Promise<string>` callers.
 */
export async function reverseGeocodeStructured(
  lat: number,
  lng: number,
): Promise<StructuredAddress | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const cacheKey = quantizeCell(lat, lng);
  const cached = reverseGeocodeCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < REVERSE_GEOCODE_CACHE_TTL) {
    return cached.result;
  }
  const cacheAndReturn = (result: StructuredAddress | null): StructuredAddress | null => {
    if (reverseGeocodeCache.size >= REVERSE_GEOCODE_CACHE_MAX) {
      const oldest = reverseGeocodeCache.keys().next().value;
      if (oldest !== undefined) reverseGeocodeCache.delete(oldest);
    }
    reverseGeocodeCache.set(cacheKey, { result, ts: Date.now() });
    return result;
  };

  try {
    // Supabase cross-streets + Mapbox/Nominatim metadata + nearest POI in parallel.
    const [cross, metadata, nearestPoi] = await Promise.all([
      lookupCrossStreetsSupabase(lat, lng).catch(() => null),
      fetchMetadataMapbox(lat, lng)
        .then(r => r || fetchMetadataNominatim(lat, lng))
        .catch(() => null),
      lookupNearestPoi(lat, lng).catch(() => null),
    ]);

    const poi = nearestPoi ? { name: nearestPoi.name, distance_m: nearestPoi.distance_m } : null;

    // Fast path: cross-streets present → compose immediately (skip Overpass).
    if (cross && cross.crossStreets.length > 0) {
      return cacheAndReturn(composeStructuredAddress({ cross, overpass: null, metadata, nearestStreet: null, poi }));
    }

    // Overpass fallback (raced 6s) for streets absent from the pre-computed table.
    // It asks our own table again first, which is the second try after a request
    // that failed: that is why it also runs where Overpass is not allowed.
    let overpass: { mainStreet: string; crossStreets: string[] } | null = null;
    try {
      let overpassTimer: ReturnType<typeof setTimeout>;
      overpass = await Promise.race([
        findNearestStreetAndCross(lat, lng).then(r => { clearTimeout(overpassTimer); return r; }),
        new Promise<null>(resolve => { overpassTimer = setTimeout(() => resolve(null), 6000); }),
      ]);
    } catch { overpass = null; }
    if (overpass && overpass.mainStreet) {
      return cacheAndReturn(composeStructuredAddress({ cross: null, overpass, metadata, nearestStreet: null, poi }));
    }

    // No cross-streets and no Mapbox road → try the relaxed single-nearest-street
    // RPC (00378; tolerates being unapplied → null) before locality / POI-only.
    let nearestStreet: { mainStreet: string; municipality?: string; province?: string } | null = null;
    if (!metadata?.road) {
      nearestStreet = await lookupNearestMainStreet(lat, lng).catch(() => null);
    }

    return cacheAndReturn(composeStructuredAddress({ cross: null, overpass: null, metadata, nearestStreet, poi }));
  } catch {
    return cacheAndReturn(null);
  }
}

/**
 * Reverse geocode to the legacy single-line Cuban address string. Thin wrapper
 * over `reverseGeocodeStructured` + `joinStructured`, so every existing caller
 * keeps the exact `Promise<string | null>` contract it had before.
 *
 * Format: "POI, Calle Principal e/ Cruz1 y Cruz2, Municipio, Provincia"
 */
export async function reverseGeocode(
  lat: number,
  lng: number,
): Promise<string | null> {
  const s = await reverseGeocodeStructured(lat, lng);
  return s ? joinStructured(s) : null;
}

/* ─── Predictive Pickup Optimization ─── */

/**
 * Suggest an optimized pickup point near a major intersection.
 * Snaps the user's location to the nearest road point
 * using the Mapbox Directions API.
 * Returns null if snapping fails or the snapped point is within 50m (already on road).
 */
export async function suggestPickupPoint(
  lat: number,
  lng: number,
): Promise<{ latitude: number; longitude: number; address: string } | null> {
  try {
    const token =
      (typeof process !== 'undefined' && (
        process.env?.EXPO_PUBLIC_MAPBOX_TOKEN ??
        process.env?.NEXT_PUBLIC_MAPBOX_TOKEN
      )) || '';
    if (!token) return null;

    // Use Mapbox Directions to snap to nearest road
    const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${lng},${lat};${lng + 0.001},${lat + 0.001}?access_token=${token}&geometries=geojson`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const waypoint = data?.waypoints?.[0];
    if (!waypoint) return null;

    const [snappedLng, snappedLat] = waypoint.location;

    // Check distance between original and snapped point
    const distanceM = haversineDistance(
      { latitude: lat, longitude: lng },
      { latitude: snappedLat, longitude: snappedLng },
    );

    // Only suggest if >50m from road (user is far from a drivable road)
    if (distanceM <= 50) return null;

    // Get address for the snapped point
    const address = await reverseGeocode(snappedLat, snappedLng);

    return {
      latitude: snappedLat,
      longitude: snappedLng,
      address: address || `${snappedLat.toFixed(4)}, ${snappedLng.toFixed(4)}`,
    };
  } catch {
    return null;
  }
}

/**
 * Snap a point to the nearest drivable road using Mapbox Directions API.
 * Always returns snapped coordinates (unlike suggestPickupPoint which has a 50m threshold).
 */
export async function snapToNearestRoad(
  lat: number,
  lng: number,
): Promise<{ latitude: number; longitude: number; distanceMoved: number; address: string | null }> {
  try {
    const token =
      (typeof process !== 'undefined' && (
        process.env?.EXPO_PUBLIC_MAPBOX_TOKEN ??
        process.env?.NEXT_PUBLIC_MAPBOX_TOKEN
      )) || '';
    if (!token) return { latitude: lat, longitude: lng, distanceMoved: 0, address: null };

    const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${lng},${lat};${lng + 0.001},${lat + 0.001}?access_token=${token}&geometries=geojson`;
    const _ctrl4 = new AbortController();
    const _t4 = setTimeout(() => _ctrl4.abort(), 5000);
    const res = await fetch(url, { signal: _ctrl4.signal });
    clearTimeout(_t4);
    if (!res.ok) return { latitude: lat, longitude: lng, distanceMoved: 0, address: null };
    const data = await res.json();
    const waypoint = data?.waypoints?.[0];
    if (!waypoint) return { latitude: lat, longitude: lng, distanceMoved: 0, address: null };

    const [snappedLng, snappedLat] = waypoint.location;
    const distanceMoved = haversineDistance(
      { latitude: lat, longitude: lng },
      { latitude: snappedLat, longitude: snappedLng },
    );

    const address = distanceMoved > 10 ? await reverseGeocode(snappedLat, snappedLng) : null;

    return {
      latitude: snappedLat,
      longitude: snappedLng,
      distanceMoved,
      address,
    };
  } catch {
    return { latitude: lat, longitude: lng, distanceMoved: 0, address: null };
  }
}

/* ─── Cuban Intersection Search ─── */

/**
 * Find the EXACT intersection point of two streets using shared OSM nodes.
 * In OpenStreetMap, when two streets cross, they share a NODE at the intersection.
 * This queries for nodes that belong to BOTH ways = the real intersection point.
 */
export async function findIntersection(
  mainStreet: string,
  crossStreet1: string,
  crossStreet2?: string,
  proximity?: { latitude: number; longitude: number },
): Promise<{ address: string; latitude: number; longitude: number } | null> {
  try {
    const lat = proximity?.latitude || 23.1136;
    const lng = proximity?.longitude || -82.3666;
    // Make regex accent-tolerant for Overpass: replace vowels with '.' wildcard
    // "Cadiz" → "C.d.z" matches "Cádiz"; "Suarez" → "S..r.z" matches "Suárez"
    // Only replaces vowels (not consonants) to keep regex specific enough
    const esc = (s: string) => s
      .replace(/[\\"/]/g, '')
      .replace(/[();\[\]~^$*+?{}|]/g, '') // Strip Overpass QL / regex metacharacters
      .replace(/[aáàâãä]/gi, '.')
      .replace(/[eéèêë]/gi, '.')
      .replace(/[iíìîï]/gi, '.')
      .replace(/[oóòôõö]/gi, '.')
      .replace(/[uúùûü]/gi, '.')
      .replace(/ñ/gi, '.');

    // For short street names (1-2 chars like "L", "M"), prefix with "Calle "
    // because in OSM Cuba, single-letter streets are named "Calle L", "Calle M", etc.
    const nameFilter = (s: string) => {
      const clean = s.replace(/"/g, '');
      if (clean.length <= 2) return `["name"~"(Calle |^)${clean}$",i]`;
      return `["name"~"${esc(s)}",i]`;
    };

    // Build ONE combined Overpass query that finds intersections with BOTH cross streets
    const mainF = nameFilter(mainStreet);
    const cross1F = nameFilter(crossStreet1);

    let query: string;
    if (crossStreet2) {
      const cross2F = nameFilter(crossStreet2);
      query = `[out:json][timeout:5];`
        + `way${mainF}["highway"](around:3000,${lat},${lng})->.main;`
        + `way${cross1F}["highway"](around:3000,${lat},${lng})->.c1;`
        + `way${cross2F}["highway"](around:3000,${lat},${lng})->.c2;`
        + `(node(w.main)(w.c1);node(w.main)(w.c2););out;`;
    } else {
      query = `[out:json][timeout:5];`
        + `way${mainF}["highway"](around:3000,${lat},${lng})->.main;`
        + `way${cross1F}["highway"](around:3000,${lat},${lng})->.c1;`
        + `node(w.main)(w.c1);out;`;
    }

    const data = await Promise.race([
      queryOverpassRace(query).catch(() => null),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 5000)),
    ]);

    // Fallback: If Overpass fails to find shared nodes, try Nominatim forward geocoding
    if (!data?.elements?.length) {
      try {
        const fullAddr = crossStreet2
          ? `${mainStreet} y ${crossStreet1}, Cuba`
          : `${mainStreet} y ${crossStreet1}, Cuba`;
        const nomUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(fullAddr)}&format=json&countrycodes=cu&limit=3&viewbox=${lng - 0.05},${lat - 0.05},${lng + 0.05},${lat + 0.05}&bounded=1`;
        const nomRes = await throttledFetch(nomUrl, { 'Accept-Language': 'es' });
        if (nomRes.ok) {
          const nomData = await nomRes.json();
          if (nomData?.length > 0) {
            const best = nomData[0];
            const bLat = parseFloat(best.lat);
            const bLng = parseFloat(best.lon);
            if (isFinite(bLat) && isFinite(bLng)) {
              const address = crossStreet2
                ? `${mainStreet} e/ ${crossStreet1} y ${crossStreet2}`
                : `${mainStreet} y ${crossStreet1}`;
              return { address, latitude: bLat, longitude: bLng };
            }
          }
        }
      } catch { /* continue to return null */ }
      return null;
    }

    // All returned nodes are intersections of main with either cross1 or cross2
    // We need to figure out which node belongs to which intersection
    // Strategy: find the node closest to the map center for each cross street
    // Since we can't distinguish nodes from the combined output, we use position:
    // - If we have 2+ nodes, the most separated ones are likely the two different intersections
    const nodes = data.elements.filter(n => n.lat != null && n.lon != null);
    if (!nodes.length) return null;

    let point1: { lat: number; lon: number };
    let point2: { lat: number; lon: number } | null = null;

    if (nodes.length === 1) {
      point1 = { lat: nodes[0]!.lat!, lon: nodes[0]!.lon! };
    } else if (crossStreet2 && nodes.length >= 2) {
      // With 2 cross streets, we expect 2 intersection groups
      // Sort by distance from map center, take the 2 most different positions
      const sorted = nodes
        .map(n => ({ lat: n.lat!, lon: n.lon! }))
        .sort((a, b) => {
          const da = haversineDistance({ latitude: lat, longitude: lng }, { latitude: a.lat, longitude: a.lon });
          const db = haversineDistance({ latitude: lat, longitude: lng }, { latitude: b.lat, longitude: b.lon });
          return da - db;
        });
      point1 = sorted[0]!;
      // Find the node that is farthest from point1 (= the other intersection)
      let maxDist = 0;
      point2 = sorted[1] ?? null;
      for (const n of sorted.slice(1)) {
        const d = haversineDistance({ latitude: point1.lat, longitude: point1.lon }, { latitude: n.lat, longitude: n.lon });
        if (d > maxDist) { maxDist = d; point2 = n; }
      }
    } else {
      // Just take the closest node
      point1 = { lat: nodes[0]!.lat!, lon: nodes[0]!.lon! };
    }

    if (!point1) return null;

    // Final coordinates: midpoint between two intersections, or the single intersection
    const finalLat = point2 ? (point1.lat + point2.lat) / 2 : point1.lat;
    const finalLng = point2 ? (point1.lon + point2.lon) / 2 : point1.lon;

    const address = crossStreet2
      ? `${mainStreet} e/ ${crossStreet1} y ${crossStreet2}`
      : `${mainStreet} y ${crossStreet1}`;

    return { address, latitude: finalLat, longitude: finalLng };
  } catch {
    return null;
  }
}

/* ─── Address Validation ─── */

/**
 * Validate that a pickup location is near a drivable road.
 * Returns { valid: true } if within 200m of a road, or { valid: false, suggested } with a snapped point.
 */
export async function validatePickupLocation(
  lat: number,
  lng: number,
): Promise<{ valid: boolean; suggestedAddress?: string; suggestedLocation?: GeoPoint }> {
  try {
    const token =
      (typeof process !== 'undefined' && (
        process.env?.EXPO_PUBLIC_MAPBOX_TOKEN ??
        process.env?.NEXT_PUBLIC_MAPBOX_TOKEN
      )) || '';
    if (!token) return { valid: true };

    const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${lng},${lat};${lng + 0.0001},${lat + 0.0001}?access_token=${token}&geometries=geojson&overview=false`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (!resp.ok) return { valid: true };
    const data = await resp.json();
    const waypoint = data?.waypoints?.[0];
    if (!waypoint) return { valid: true };

    const [snappedLng, snappedLat] = waypoint.location;
    const distanceToRoad = haversineDistance(
      { latitude: lat, longitude: lng },
      { latitude: snappedLat, longitude: snappedLng },
    );

    if (distanceToRoad <= 200) return { valid: true };

    const address = await reverseGeocode(snappedLat, snappedLng);
    return {
      valid: false,
      suggestedAddress: address ?? `${snappedLat.toFixed(5)}, ${snappedLng.toFixed(5)}`,
      suggestedLocation: { latitude: snappedLat, longitude: snappedLng },
    };
  } catch {
    return { valid: true };
  }
}

/* ─── Mapbox Geocoding v6 (Primary Forward Search) ─── */

/**
 * Geocoding cache. Addresses don't change, so keeping autocomplete results
 * for ~7 days is safe. The previous implementation had no cache at all and
 * fired one Mapbox request per keystroke → at TriciGo volume that was the
 * single biggest line on the Mapbox bill (~$225/mo at 500 rides/day).
 *
 * Key normalization: lowercase + trim + collapse whitespace. Proximity is
 * rounded to ~11km (toFixed(1)) so the same query nearby reuses the result;
 * the search results are typed enough that exact-meter precision isn't
 * needed to keep them relevant.
 */
const geocodeCache = new Map<string, { results: AddressSearchResult[]; ts: number }>();
const GEOCODE_CACHE_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days
const GEOCODE_CACHE_MAX = 500;

function geocodeCacheKey(
  query: string,
  proximity: { latitude: number; longitude: number } | null,
  limit: number,
): string {
  const normalized = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const prox = proximity
    ? `${proximity.latitude.toFixed(1)},${proximity.longitude.toFixed(1)}`
    : 'none';
  return `${normalized}|${prox}|${limit}`;
}

/**
 * Search for addresses using Mapbox Geocoding v6 API.
 * Faster (~200ms) and better POI coverage than Nominatim. No rate limit.
 *
 * Cached in-memory for 7 days (see `geocodeCache` above). The cache is
 * keyed on normalized query + rounded proximity + limit, so identical
 * autocomplete queries (very common: same user typing "calle 23" twice
 * within a session, or two riders looking up "habana vieja") cost zero
 * Mapbox requests after the first hit.
 */
export async function searchAddressMapbox(
  query: string,
  proximity: { latitude: number; longitude: number } | null = null,
  limit = 5,
  outcome?: SearchOutcome,
): Promise<AddressSearchResult[]> {
  const origin = searchOriginInCuba(proximity);
  // Cache lookup
  const key = geocodeCacheKey(query, origin, limit);
  const cached = geocodeCache.get(key);
  if (cached && Date.now() - cached.ts < GEOCODE_CACHE_TTL) {
    if (outcome) outcome.saved = true;
    return cached.results;
  }

  try {
    const token =
      (typeof process !== 'undefined' && (
        process.env?.EXPO_PUBLIC_MAPBOX_TOKEN ??
        process.env?.NEXT_PUBLIC_MAPBOX_TOKEN
      )) || '';
    if (!token) return [];

    const params = new URLSearchParams({
      q: query,
      country: 'cu',
      language: 'es',
      limit: String(limit),
      access_token: token,
    });
    if (origin) {
      params.set('proximity', `${origin.longitude},${origin.latitude}`);
    }

    const url = `https://api.mapbox.com/search/geocode/v6/forward?${params}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (!res.ok) return [];
    const data = await res.json();
    const features = data?.features;
    if (!Array.isArray(features)) return [];

    const results = features.map((f: Record<string, unknown>) => {
      const props = f.properties as Record<string, unknown> | undefined;
      const geom = f.geometry as { coordinates: [number, number] } | undefined;
      const address = localizeMapboxAddress((props?.full_address as string) || (props?.name as string) || '') || (props?.name as string) || '';
      const [lng, lat] = geom?.coordinates ?? [0, 0];
      return {
        address,
        latitude: lat,
        longitude: lng,
        displayName: address,
      };
    });

    // Only cache positive results — caching `[]` would freeze a one-off
    // transient failure (network blip, Mapbox 5xx) into a 7-day "no
    // results" answer for a query that's actually valid. The trade-off
    // is that genuinely empty queries re-request, but those are rare
    // (users don't typically retype the same misspelling) and cheap
    // (Mapbox returns 200 with [] fast).
    if (results.length > 0) {
      if (geocodeCache.size >= GEOCODE_CACHE_MAX) {
        const oldest = geocodeCache.keys().next().value;
        if (oldest) geocodeCache.delete(oldest);
      }
      geocodeCache.set(key, { results, ts: Date.now() });
    }

    return results;
  } catch {
    return [];
  }
}

/* ─── Forward Geocoding (Mapbox primary → Nominatim fallback) ─── */

/**
 * TG-105: what `cleanProviderResult` does, for a row of `searchAddress`. Its
 * name is an address too. The text to send is one the server resolves, and the
 * text as it came stays in `received`, so the list merges what it merged.
 */
function cleanFallbackRow(row: AddressSearchResult): AddressSearchResult {
  const cleaned = cleanAddress(row.address);
  const address = addressLostItsStreet(row.address) ? pointAddressText(cleaned, row) : cleaned || row.address;
  const named = !!row.displayName && row.displayName !== row.address;
  return {
    ...row,
    address,
    displayName: named ? cleanAddress(row.displayName) || address : address,
    received: { address: row.address, displayName: row.displayName },
  };
}

/**
 * Search for addresses in Cuba. Tries Mapbox Geocoding v6 first (faster, better POI),
 * falls back to Nominatim if Mapbox fails or returns no results.
 */
export async function searchAddress(
  query: string,
  limit = 5,
  proximity: { latitude: number; longitude: number } | null = null,
  outcome?: SearchOutcome,
): Promise<AddressSearchResult[]> {
  if (!query || query.trim().length < 2) return [];

  // Try Mapbox first (faster, no rate limit)
  const mapboxResults = await searchAddressMapbox(query, proximity, limit, outcome);
  if (mapboxResults.length > 0) return mapboxResults.map(cleanFallbackRow);

  // Fallback to Nominatim
  try {
    const params = new URLSearchParams({
      q: query,
      format: 'json',
      addressdetails: '1',
      limit: String(limit),
      viewbox: CUBA_VIEWBOX,
      bounded: '1',
      'accept-language': 'es',
    });

    const url = `https://nominatim.openstreetmap.org/search?${params}`;
    const res = await throttledFetch(url, NOMINATIM_HEADERS);
    if (!res.ok) return [];

    const data = await res.json();
    if (!Array.isArray(data)) return [];

    return data.map((item: Record<string, unknown>) => {
      const displayName = (item.display_name as string) ?? '';
      const formatted = item.address
        ? formatCubanAddress(item.address as Parameters<typeof formatCubanAddress>[0])
        : displayName;

      return {
        address: formatted || displayName,
        latitude: parseFloat(item.lat as string),
        longitude: parseFloat(item.lon as string),
        displayName,
      };
    }).filter(r => isFinite(r.latitude) && isFinite(r.longitude))
      .map(cleanFallbackRow);
  } catch {
    return [];
  }
}

/* ─── Mapbox Search Box API (Best POI Names) ─── */

export interface SearchBoxResult {
  address: string;
  latitude: number;
  longitude: number;
  place_name: string;
  full_address: string;
  category?: string;
  source: 'searchbox' | 'nominatim' | 'overpass' | 'supabase' | 'google' | 'mapbox';
  specificity: number; // 0-1: 1 = unique named POI, 0 = generic
  /**
   * Smart-search metadata (only populated when the row came from
   * `search_pois_smart`). The cliente uses these to:
   *   - Pick a category emoji icon
   *   - Suppress unrelated street results when the user typed a
   *     category keyword (e.g. typing "Bar" should not return streets
   *     starting with "Bar*")
   */
  matchedCategory?: string | null;       // tricigo_category detected from query
  matchReason?: 'name_exact' | 'name_prefix' | 'name_substring' | 'category_only';
  tricigoCategory?: string | null;       // category of the actual row
  /** TG-105: the provider address was a Plus code or a coordinate (see `cleanProviderResult`). */
  addressNeedsStreet?: boolean;
  /** The text before TG-105 cleaned it (see `asReceived`). Never shown, never sent. */
  received?: ReceivedText;
}

/** The name and the address of a row as the provider sent them. */
export interface ReceivedText {
  place_name: string;
  address: string;
}

/**
 * The row with the provider's own text, the one that decides what is a street,
 * a zone or a repeated place, and the order of the list (TG-105). Cleaning
 * only changes what the rider reads: "402 Santa Catalina" shares 2 of 3 words
 * with "Calle Santa Catalina" and stays; compared as "Calle Santa Catalina
 * #402" it would share 3 of 4 and be taken for the same place.
 */
export function asReceived<T extends { received?: ReceivedText }>(row: T): T {
  return row.received ? { ...row, ...row.received } : row;
}

/**
 * TG-105: clean the text of a Google or Mapbox row before anything shows it.
 * The name and the address are two fields and stay two: the address loses Plus
 * codes, the country and postal codes (`cleanAddress`), the name is kept as it
 * came (`cleanPlaceName`). The house number was already moved behind its street
 * by whoever had the geocoder's own street name (the Edge Function for Google,
 * `searchAddressSearchBox` for Mapbox); no text is read here to guess it. A row
 * whose address was only a Plus code or a coordinate is flagged so the dropdown
 * can build its street line from the coordinates, and until then its address is
 * `pointAddressText`, never the bare town: whoever commits the row before (or
 * without) that line still sends something the server turns into the real
 * corner. The text as it came stays in `received`, for `asReceived`. Returns null
 * for a row with no text at all.
 */
export function cleanProviderResult<T extends SearchBoxResult>(row: T): T | null {
  const needsStreet = !!row.addressNeedsStreet || addressLostItsStreet(row.address) || addressLostItsStreet(row.full_address);
  const address = cleanAddress(row.address);
  const fullAddress = cleanAddress(row.full_address);
  // A row that brings `received` was already cleaned by who knew its type.
  const name = cleanPlaceName(row.place_name, row.address, row.received ? null : row.category);
  if (!address && !name && !needsStreet) return null;
  // A venue with nothing but a Plus code for an address is still found by its
  // name, unless that is a town too ("Reparto Barbosa").
  const left = name && isSameText(address, name) ? '' : address;
  const onlyPoint = needsStreet && (!!left || !name || name.split(',').every((s) => isCubanPlaceName(s)));
  const shown = onlyPoint ? pointAddressText(left || name, row) : address || name;
  const cleaned: T = {
    ...row,
    address: shown,
    // Stays empty when the provider gave none (searchOutsideCuba: an empty
    // localized address keeps full_address "").
    full_address: needsStreet && row.full_address ? shown : fullAddress,
    place_name: name && !isNearText(name) ? name : shown,
    received: row.received ?? { place_name: row.place_name, address: row.address },
  };
  if (needsStreet) cleaned.addressNeedsStreet = true;
  return cleaned;
}

/** Known generic category words — results matching ONLY these get low specificity */
const GENERIC_POI_WORDS = new Set([
  'universidad', 'hospital', 'parque', 'hotel', 'restaurante', 'iglesia',
  'museo', 'mercado', 'estacion', 'terminal', 'escuela', 'farmacia',
  'clinica', 'policlinico', 'tienda', 'cafeteria', 'bar', 'banco',
  'gasolinera', 'parada', 'cementerio', 'biblioteca', 'teatro', 'cine',
]);

/**
 * Compute specificity score for a POI result.
 * 1.0 = has a unique proper name, 0.2 = generic category only.
 */
export function computeSpecificity(placeName: string): number {
  const normalized = placeName.toLowerCase().trim()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (GENERIC_POI_WORDS.has(normalized)) return 0.2;
  const firstWord = normalized.split(/[\s,]+/)[0] ?? '';
  if (GENERIC_POI_WORDS.has(firstWord) && normalized.length > firstWord.length + 2) return 0.8;
  return 1.0;
}

// ============================================================
// PR J (2026-05-25) \u2014 map external category vocabularies (Google
// Places types + Mapbox poi_category) into our internal tricigo
// vocabulary. The shared `tricigoCategoryEmoji` below only knows
// our 20 tricigo categories; without this mapper, Google's "lodging"
// and Mapbox's "fuel" fall through to the default \ud83d\udccd emoji instead
// of showing \ud83c\udfe8 / \u26fd in the search dropdown.
//
// Each table covers values actually observed in production responses.
// Categories not in the table fall back to null \u2192 caller renders
// the default \ud83d\udccd pin (safe).
// ============================================================

export type TricigoCategory =
  | 'hotel' | 'restaurant' | 'cafe' | 'bar' | 'paladar'
  | 'supermarket' | 'shop' | 'pharmacy' | 'hospital'
  | 'bank' | 'atm' | 'gas_station' | 'school' | 'gov'
  | 'museum' | 'park' | 'beach' | 'embassy' | 'religion' | 'transport'
  | 'landmark' | 'venue' | 'stadium';

const GOOGLE_TO_TRICIGO: Record<string, TricigoCategory> = {
  // Lodging
  lodging: 'hotel',
  // Food & drink
  restaurant: 'restaurant',
  food: 'restaurant',
  meal_takeaway: 'restaurant',
  meal_delivery: 'restaurant',
  cafe: 'cafe',
  coffee_shop: 'cafe',
  bar: 'bar',
  night_club: 'bar',
  pub: 'bar',
  // Fuel
  gas_station: 'gas_station',
  // Health
  hospital: 'hospital',
  doctor: 'hospital',
  clinic: 'hospital',
  pharmacy: 'pharmacy',
  drugstore: 'pharmacy',
  // Education
  school: 'school',
  university: 'school',
  secondary_school: 'school',
  primary_school: 'school',
  college: 'school',
  // Retail
  store: 'shop',
  clothing_store: 'shop',
  electronics_store: 'shop',
  shoe_store: 'shop',
  furniture_store: 'shop',
  jewelry_store: 'shop',
  home_goods_store: 'shop',
  hardware_store: 'shop',
  // Grocery
  supermarket: 'supermarket',
  grocery_or_supermarket: 'supermarket',
  grocery_store: 'supermarket',
  // Money
  bank: 'bank',
  finance: 'bank',
  atm: 'atm',
  // Culture
  museum: 'museum',
  art_gallery: 'museum',
  tourist_attraction: 'landmark',
  landmark: 'landmark',
  historical_landmark: 'landmark',
  monument: 'landmark',
  movie_theater: 'venue',
  performing_arts_theater: 'venue',
  concert_hall: 'venue',
  stadium: 'stadium',
  // Nature
  park: 'park',
  amusement_park: 'park',
  beach: 'beach',
  // Religion
  church: 'religion',
  mosque: 'religion',
  synagogue: 'religion',
  hindu_temple: 'religion',
  place_of_worship: 'religion',
  // Civic
  embassy: 'embassy',
  // Transit
  bus_station: 'transport',
  train_station: 'transport',
  transit_station: 'transport',
  airport: 'transport',
  subway_station: 'transport',
  light_rail_station: 'transport',
  // Gov
  local_government_office: 'gov',
  city_hall: 'gov',
  courthouse: 'gov',
  post_office: 'gov',
};

const MAPBOX_TO_TRICIGO: Record<string, TricigoCategory> = {
  // Lodging
  hotel: 'hotel',
  lodging: 'hotel',
  motel: 'hotel',
  hostel: 'hotel',
  // Food & drink
  food: 'restaurant',
  restaurant: 'restaurant',
  fast_food: 'restaurant',
  cafe: 'cafe',
  coffee: 'cafe',
  bar: 'bar',
  pub: 'bar',
  nightclub: 'bar',
  // Fuel
  fuel: 'gas_station',
  gas: 'gas_station',
  gas_station: 'gas_station',
  // Health
  hospital: 'hospital',
  clinic: 'hospital',
  pharmacy: 'pharmacy',
  // Education
  school: 'school',
  college: 'school',
  university: 'school',
  // Retail
  shop: 'shop',
  store: 'shop',
  retail: 'shop',
  mall: 'shop',
  // Grocery
  grocery: 'supermarket',
  supermarket: 'supermarket',
  // Money
  bank: 'bank',
  atm: 'atm',
  // Culture
  museum: 'museum',
  gallery: 'museum',
  monument: 'landmark',
  landmark: 'landmark',
  historic: 'landmark',
  tourist_attraction: 'landmark',
  theatre: 'venue',
  theater: 'venue',
  cinema: 'venue',
  movie_theater: 'venue',
  concert_hall: 'venue',
  stadium: 'stadium',
  arena: 'stadium',
  // Nature
  park: 'park',
  garden: 'park',
  beach: 'beach',
  // Religion
  religious_institution: 'religion',
  church: 'religion',
  mosque: 'religion',
  temple: 'religion',
  // Civic
  embassy: 'embassy',
  // Transit
  bus_stop: 'transport',
  train_station: 'transport',
  transit: 'transport',
  airport: 'transport',
  // Gov
  government: 'gov',
  city_hall: 'gov',
  post_office: 'gov',
};

/**
 * Translate an external provider's category string (Google Places type
 * or Mapbox poi_category) into our internal `TricigoCategory` vocabulary
 * so the shared `tricigoCategoryEmoji()` can render the right icon.
 *
 * Returns null when the input is empty, an array with no usable element,
 * or a value not present in the mapping tables. Callers should treat
 * null as "use the default \ud83d\udccd pin" (no implicit fallback to a wrong
 * emoji \u2014 better silent default than wrong icon).
 *
 * Handles:
 *   - case-insensitive matching (Google returns lowercase, Mapbox is mixed)
 *   - whitespace trimming
 *   - array input (Mapbox sometimes returns `poi_category: string[]`)
 */
export function mapExternalCategoryToTricigo(
  source: 'google' | 'mapbox' | 'overture',
  externalCategory?: string | string[] | null,
): TricigoCategory | null {
  if (!externalCategory) return null;
  const raw = Array.isArray(externalCategory)
    ? (externalCategory[0] ?? '')
    : externalCategory;
  const key = String(raw).trim().toLowerCase();
  if (!key) return null;
  // overture is treated as mapbox-equivalent \u2014 same poi_category vocab
  // (both inherit from the OSM-derived schema).
  const table = source === 'google' ? GOOGLE_TO_TRICIGO : MAPBOX_TO_TRICIGO;
  return table[key] ?? null;
}

/**
 * Map a `tricigo_category` value (returned by `search_pois_smart`) to
 * an emoji icon. Used by the search dropdown and the on-map POI layer
 * to render category at a glance \u2014 emoji renders the same on Android,
 * iOS and the web admin panel without bundling extra icon fonts.
 *
 * Falls back to a generic pin when the category is unknown / null.
 */
export function tricigoCategoryEmoji(category?: string | null): string {
  switch (category) {
    case 'hospital':    return '\ud83c\udfe5';
    case 'pharmacy':    return '\ud83d\udc8a';
    case 'school':      return '\ud83c\udfeb';
    case 'gov':         return '\ud83c\udfdb\ufe0f';
    case 'hotel':       return '\ud83c\udfe8';
    case 'restaurant':  return '\ud83c\udf7d\ufe0f';
    case 'paladar':     return '\ud83c\udf74';
    case 'cafe':        return '\u2615';
    case 'bar':         return '\ud83c\udf7a';
    case 'supermarket': return '\ud83d\uded2';
    case 'shop':        return '\ud83d\udecd\ufe0f';
    case 'bank':        return '\ud83c\udfe6';
    case 'atm':         return '\ud83c\udfe7';
    case 'gas_station': return '\u26fd';
    case 'museum':      return '\ud83d\uddbc\ufe0f';
    case 'park':        return '\ud83c\udf33';
    case 'beach':       return '\ud83c\udfd6\ufe0f';
    case 'embassy':     return '\ud83d\udec2';
    case 'religion':    return '\u26ea';
    case 'transport':   return '\ud83d\ude8c';
    case 'landmark':    return '\ud83c\udfdb\ufe0f';
    case 'venue':       return '\ud83c\udfad';
    case 'stadium':     return '\ud83c\udfdf\ufe0f';
    default:            return '\ud83d\udccd';
  }
}

/**
 * What a search service tells besides its rows. All of them answer an empty
 * list when they get no answer (no network, a timeout, an error status), so a
 * caller that has to tell "there is no such place" from "we could not ask"
 * passes one of these and reads `failed` afterwards (TG-408).
 *
 * `saved` says that the rows come from a copy in memory: nobody was asked now,
 * so they do not prove that there is a connection.
 */
export interface SearchOutcome {
  failed?: boolean;
  saved?: boolean;
}

/** Notes that a service got no answer. It still returns its usual empty list. */
function noAnswer(outcome: SearchOutcome | undefined): [] {
  if (outcome) outcome.failed = true;
  return [];
}

/**
 * Search using Mapbox Search Box API — returns real POI names.
 * e.g., "Hospital Hermanos Ameijeiras" instead of just "Hospital".
 */
export async function searchAddressSearchBox(
  query: string,
  proximity: { latitude: number; longitude: number } | null = null,
  signal?: AbortSignal,
  limit = 10,
  outcome?: SearchOutcome,
): Promise<SearchBoxResult[]> {
  const origin = searchOriginInCuba(proximity);
  try {
    const token =
      (typeof process !== 'undefined' && (
        process.env?.EXPO_PUBLIC_MAPBOX_TOKEN ??
        process.env?.NEXT_PUBLIC_MAPBOX_TOKEN
      )) || '';
    if (!token) return noAnswer(outcome);

    const params = new URLSearchParams({
      q: query,
      country: 'cu',
      language: 'es',
      limit: String(limit),
      access_token: token,
      types: 'poi,address,street,place,neighborhood',
    });
    if (origin) {
      params.set('proximity', `${origin.longitude},${origin.latitude}`);
    }

    const url = `https://api.mapbox.com/search/searchbox/v1/forward?${params}`;
    const controller = signal ? undefined : new AbortController();
    const effectiveSignal = signal ?? controller?.signal;
    const timeout = controller ? setTimeout(() => controller.abort(), 5000) : undefined;
    const res = await fetch(url, effectiveSignal ? { signal: effectiveSignal } : undefined);
    if (timeout) clearTimeout(timeout);

    if (!res.ok) return noAnswer(outcome);
    const data = await res.json();
    const features = data?.features;
    if (!Array.isArray(features)) return noAnswer(outcome);

    return features.map((f: Record<string, unknown>): SearchBoxResult => {
      const props = f.properties as Record<string, unknown> | undefined;
      const geom = f.geometry as { coordinates: [number, number] } | undefined;
      // TG-105: Mapbox gives the street apart from the house number, so "402
      // Cuba" is written "Calle Cuba #402" without guessing. A venue keeps its name.
      const context = props?.context as { address?: { street_name?: string }; street?: { name?: string } } | undefined;
      const streets = [context?.address?.street_name, context?.street?.name];
      const isAddress = props?.feature_type === 'address' || props?.feature_type === 'secondary_address';
      const rawName = (props?.name as string) || '';
      const rawAddr = localizeMapboxAddress((props?.full_address as string) || (props?.place_formatted as string) || '');
      const name = isAddress ? houseBehindStreet(cleanPlaceName(rawName, rawAddr, 'address'), streets) : rawName;
      const fullAddr = rawAddr.split(', ').map((s) => houseBehindStreet(s, streets)).join(', ');
      const poiCategory = (props?.poi_category as string[])
        ?? ((props?.poi_category_ids as string[]) || []);
      const category = Array.isArray(poiCategory) && poiCategory.length > 0
        ? poiCategory[0] : (props?.feature_type as string) || '';
      const [lng, lat] = geom?.coordinates ?? [0, 0];

      return {
        address: fullAddr || name,
        latitude: lat,
        longitude: lng,
        place_name: name,
        full_address: fullAddr,
        category: typeof category === 'string' ? category : '',
        source: 'searchbox' as const,
        received: { place_name: rawName, address: rawAddr || rawName },
        specificity: computeSpecificity(rawName),
        // PR J (2026-05-25): translate Mapbox poi_category (e.g. "fuel",
        // "lodging", "food") into our tricigo vocabulary so the search
        // dropdown can render the right emoji via tricigoCategoryEmoji.
        // Without this, Mapbox rows show the 📍 default. Note category
        // here is already the resolved first element of the poi_category
        // array (line above), so we forward it as-is.
        tricigoCategory: mapExternalCategoryToTricigo('mapbox', category),
      };
    }).map(cleanProviderResult).filter((r: SearchBoxResult | null): r is SearchBoxResult => r !== null);
  } catch {
    return noAnswer(outcome);
  }
}

// ============================================================
// PR 4 of POI parity — Google Places search + unified orchestrator
//
// `searchAddressGoogle` proxies through the Edge Function so the API key
// stays server-side. The EF handles caching (30d), budget capping (1000
// calls/day), and graceful fallback to Mapbox when Google is unavailable
// or unconfigured.
//
// `searchAddressUnified` is the new entry point callers should use:
// it tries Google first, then Mapbox SearchBox as fallback. Each result
// carries its `source` so the UI can render proper attribution.
// ============================================================

// Structural shape matching the @supabase/supabase-js Client.functions.invoke
// signature. We use a loose `body: any` so callers can pass any JSON
// payload without forcing them to convert to FormData / string first
// (Supabase's strict body type union doesn't help us).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface SupabaseClientLike {
  functions: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    invoke: (name: string, opts: { body?: any }) => PromiseLike<{
      data: unknown;
      error: { message: string } | null;
    }>;
  };
}

/**
 * Generate a fresh session token for Google Places billing. Callers should:
 *   1. Generate ONE token at the start of a typeahead session (e.g. first
 *      keystroke into an empty search box).
 *   2. Pass the SAME token to every `searchAddressUnified` / `searchAddressGoogle`
 *      call as the user keeps typing.
 *   3. DISCARD the token (and generate a new one) when the user selects a
 *      result, clears the input, or aborts the session.
 *
 * With proper session reuse, Google bills the entire session as a single
 * "Autocomplete - Per Session" SKU (~$2.83/1k) plus a $0 Place Details
 * call — vs. N per-request charges + a $5/1k Place Details when no token
 * is used.
 *
 * Prefers crypto.randomUUID() (RN 0.72+, Expo SDK 50+, modern browsers).
 * Falls back to a timestamp + random string for older environments. Output
 * shape is opaque to Google — any reasonably-unique string works.
 */
export function newSessionToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Calls the search-places-google Edge Function. Returns:
 *   - SearchBoxResult[] with source='google' on success
 *   - [] when the EF says fallback OR when proxy errors
 *
 * Caller (searchAddressUnified) interprets [] as a cue to try Mapbox.
 *
 * The EF responds with a JSON body containing data + (optional) fallback
 * indicator. We surface the data to the caller and silently honour the
 * fallback hint by returning [].
 */
export async function searchAddressGoogle(
  query: string,
  supabase: SupabaseClientLike | null,
  proximity: { latitude: number; longitude: number } | null = null,
  signal?: AbortSignal,
  limit = 10,
  sessionToken?: string,
  outcome?: SearchOutcome,
): Promise<SearchBoxResult[]> {
  const origin = searchOriginInCuba(proximity);
  if (!supabase || !query || query.trim().length < 2) return [];
  // signal-aware short-circuit: if caller already aborted, don't fire
  if (signal?.aborted) return [];

  try {
    const { data, error } = await supabase.functions.invoke('search-places-google', {
      body: {
        query: query.trim(),
        proximity: origin ?? undefined,
        limit,
        session_token: sessionToken,
      },
    });

    if (error) {
      // EF failure — caller will fall back to Mapbox
      return noAnswer(outcome);
    }

    const payload = data as {
      data?: Array<Partial<SearchBoxResult> & { latitude?: number; longitude?: number }>;
      fallback?: 'mapbox';
      reason?: string;
    } | null;

    if (!payload || !Array.isArray(payload.data) || payload.fallback) {
      return noAnswer(outcome);
    }

    return payload.data
      .filter((r) => typeof r.latitude === 'number' && typeof r.longitude === 'number')
      .map((r): SearchBoxResult => ({
        address: r.address ?? '',
        latitude: r.latitude as number,
        longitude: r.longitude as number,
        place_name: r.place_name ?? r.address ?? '',
        full_address: r.address ?? '',
        category: r.matchedCategory ?? '',
        source: 'google' as const,
        specificity: typeof r.specificity === 'number' ? r.specificity : 0.95,
        matchedCategory: r.matchedCategory ?? null,
        // PR J (2026-05-25): translate Google Places type (e.g. "lodging",
        // "restaurant", "store") into our tricigo vocabulary so the search
        // dropdown can render the right emoji (🏨 / 🍽️ / 🛍️) via
        // tricigoCategoryEmoji. Without this, Google rows show the 📍
        // default for everything that's not literally named "restaurant".
        tricigoCategory: mapExternalCategoryToTricigo('google', r.matchedCategory),
        // TG-105: the EF (from v3 of its cache) flags a row whose Google
        // address was a Plus code it could not turn into a street line.
        ...(r.addressNeedsStreet === true ? { addressNeedsStreet: true } : {}),
        ...(r.received ? { received: r.received } : {}),
      }))
      // TG-105: the EF cleans too, but its 30-day cache and older deploys keep
      // serving the raw text, so every row is cleaned again here.
      .map(cleanProviderResult)
      .filter((r): r is SearchBoxResult => r !== null);
  } catch {
    return noAnswer(outcome);
  }
}

/**
 * Unified address search — Google first, Mapbox SearchBox as fallback.
 * This is the function new callers should use; legacy callers can keep
 * using `searchAddressSearchBox` directly if they don't want Google.
 *
 * Pass `supabase=null` to skip the Google attempt entirely (useful for
 * apps without a configured Supabase client at the search site, or for
 * graceful degradation).
 *
 * sessionToken: opaque token (see `newSessionToken`) reused across every
 * keystroke of a single typeahead session and discarded after select. When
 * supplied, the EF forwards it to Google, which bills the session as a
 * single SKU (~70-80% cost reduction vs. per-request billing). Callers
 * that don't pass a token still work — Google bills per-request.
 */
export async function searchAddressUnified(
  query: string,
  supabase: SupabaseClientLike | null,
  proximity: { latitude: number; longitude: number } | null = null,
  signal?: AbortSignal,
  limit = 10,
  sessionToken?: string,
  outcome?: SearchOutcome,
): Promise<SearchBoxResult[]> {
  // Try Google first — it has the best Cuban coverage for the long-tail
  // of mypimes / paladares / kioscos that aren't in OSM/Mapbox.
  mapLogger.search({ query, provider: 'google', count: 0, stage: 'fire' });
  const startGoogle = Date.now();
  const google: SearchOutcome = {};
  const googleResults = supabase
    ? await searchAddressGoogle(query, supabase, proximity, signal, limit, sessionToken, google)
    : noAnswer(google);
  mapLogger.search({
    query,
    provider: 'google',
    count: googleResults.length,
    latency_ms: Date.now() - startGoogle,
    stage: 'resolve',
  });
  if (googleResults.length > 0) return googleResults;

  // Fallback to Mapbox SearchBox (the existing implementation)
  mapLogger.search({ query, provider: 'mapbox', count: 0, stage: 'fire', fallback: true });
  const startMapbox = Date.now();
  const mapbox: SearchOutcome = {};
  const mapboxResults = await searchAddressSearchBox(query, proximity, signal, limit, mapbox);
  // One provider that answered "nothing" is an answer.
  if (google.failed && mapbox.failed) noAnswer(outcome);
  mapLogger.search({
    query,
    provider: 'mapbox',
    count: mapboxResults.length,
    latency_ms: Date.now() - startMapbox,
    stage: 'resolve',
    fallback: true,
  });
  // Re-tag mapbox results so the UI shows the right attribution
  return mapboxResults.map((r) => ({ ...r, source: 'mapbox' as const }));
}

// ============================================================
// PR 4b — Mapbox-backed POI growth on search-select
//
// Background fire-and-forget. After a user SELECTS a Google search
// result, we look the same place up on Mapbox SearchBox and persist
// it to cuba_pois (source='mapbox') via the import-mapbox-poi Edge
// Function. Google Maps Platform TOS forbids storing/displaying
// Google data; Mapbox SearchBox explicitly allows it — so the map
// can show the pin to every other user without any Google
// attribution.
//
// This function NEVER throws and NEVER blocks the UX. Skips when
// the result is already from Mapbox or Supabase (nothing to import).
// ============================================================

// ============================================================
// PR F (2026-05-25) — dedupeSearchResults
//
// When the search dropdown surfaces results from BOTH Google Places
// (via searchAddressUnified) AND cuba_pois (searchPoisSupabase), we
// need to drop the duplicates so the user doesn't see two rows for
// the same place. Google goes first (the user explicitly chose this
// ordering on 2026-05-25 after the airport bug); cuba_pois rows that
// match a Google result are silently dropped.
//
// Match criteria (either is sufficient to call it a dupe):
//   - coordinate distance <= COORD_DEDUP_RADIUS_M (≈ 100 m)
//   - normalized name token overlap >= NAME_DEDUP_THRESHOLD (≈ 0.7)
//
// The function is intentionally generic — it takes a primary array
// (the side that wins on conflict) and a secondary array (the side
// that gets filtered). Returns the secondary array minus dupes,
// in original order so the caller can concatenate [primary, ...kept].
// ============================================================

const COORD_DEDUP_RADIUS_M = 100;
const NAME_DEDUP_THRESHOLD = 0.7;

function normalizeForDedup(s: string | null | undefined): string[] {
  if (!s) return [];
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((t) => t.length > 1);
}

/**
 * Fraction of distinct word tokens shared by two labels, accent- and
 * punctuation-insensitive. Exported because the mobile dropdown runs a SECOND
 * coordinate dedupe of its own (over search results merged with saved/recent/
 * predicted rows) and needs the same "are these actually the same place?"
 * sanity gate that `dedupeSearchResults` applies below — without it, two
 * genuinely different places on the same block collapse into one.
 */
export function tokenOverlapRatio(a: string, b: string): number {
  const ta = new Set(normalizeForDedup(a));
  const tb = new Set(normalizeForDedup(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let hits = 0;
  ta.forEach((t) => { if (tb.has(t)) hits++; });
  return hits / Math.max(ta.size, tb.size);
}

interface SearchPlaceLike {
  latitude: number;
  longitude: number;
  place_name?: string;
  address?: string;
  received?: ReceivedText;
}

/**
 * Whether two search rows are the same place, by the rule
 * `dedupeSearchResults` drops on: within 100 m with names that share at least
 * 30% of their words (a cafe and a bank on the same corner stay apart), or
 * names that share at least 70% within 5 km ("Bar El Rincón" in La Habana and
 * in Santiago stay apart). Exported so `capSearchResults` can find the row
 * that stands for one of ours after the dedupe (QA R6-01, round 7).
 */
export function isSameSearchPlace(rowA: SearchPlaceLike, rowB: SearchPlaceLike): boolean {
  const a = asReceived(rowA);
  const b = asReceived(rowB);
  const meters = haversineDistance(
    { latitude: a.latitude, longitude: a.longitude },
    { latitude: b.latitude, longitude: b.longitude },
  );
  const overlap = tokenOverlapRatio(a.place_name ?? a.address ?? '', b.place_name ?? b.address ?? '');
  if (meters <= COORD_DEDUP_RADIUS_M && overlap >= 0.3) return true;
  return overlap >= NAME_DEDUP_THRESHOLD && meters <= 5000;
}

/**
 * Drop entries from `secondary` that duplicate any entry in `primary`
 * (`isSameSearchPlace`). Returns the surviving secondary entries in their
 * original order.
 *
 * Used by AddressSearchInput / AddressSearchBar / AddressAutocomplete
 * to suppress cuba_pois rows that already appear in Google search
 * results above them.
 */
export function dedupeSearchResults<T extends SearchPlaceLike>(
  primary: ReadonlyArray<T>,
  secondary: ReadonlyArray<T>,
): T[] {
  if (primary.length === 0 || secondary.length === 0) return [...secondary];

  const survivors = secondary.filter((sec) => !primary.some((pri) => isSameSearchPlace(sec, pri)));

  const droppedCount = secondary.length - survivors.length;
  if (droppedCount > 0) {
    // Surface dedupe activity so QA can confirm Google → cuba_pois
    // overlap suppression actually fires (PR F regression guard).
    mapLogger.search({
      query: '<dedupe>',
      provider: 'cuba_pois',
      count: survivors.length,
      deduped: droppedCount,
    });
  }
  return survivors;
}

/** OSM tag mappings for POI category searches */
const OVERPASS_POI_TAGS: Record<string, string> = {
  hotel: '["tourism"="hotel"]',
  hostal: '["tourism"~"guest_house|hostel"]',
  restaurante: '["amenity"~"restaurant|fast_food|cafe"]',
  restaurant: '["amenity"~"restaurant|fast_food|cafe"]',
  cafe: '["amenity"="cafe"]',
  cafeteria: '["amenity"~"cafe|fast_food"]',
  bar: '["amenity"="bar"]',
  universidad: '["amenity"~"university|college"]',
  escuela: '["amenity"="school"]',
  hospital: '["amenity"~"hospital|clinic"]',
  clinica: '["amenity"~"clinic|hospital"]',
  policlinico: '["amenity"~"clinic|hospital"]',
  farmacia: '["amenity"="pharmacy"]',
  museo: '["tourism"="museum"]',
  iglesia: '["amenity"="place_of_worship"]',
  parque: '["leisure"="park"]',
  mercado: '["shop"~"supermarket|convenience|mall"]',
  tienda: '["shop"~"supermarket|convenience|department_store"]',
  banco: '["amenity"="bank"]',
  gasolinera: '["amenity"="fuel"]',
  teatro: '["amenity"="theatre"]',
  cine: '["amenity"="cinema"]',
  biblioteca: '["amenity"="library"]',
  terminal: '["amenity"="bus_station"]',
  estacion: '["amenity"~"bus_station|ferry_terminal"]',
  embajada: '["amenity"="embassy"]',
  aeropuerto: '["aeroway"="aerodrome"]',
  gimnasio: '["leisure"~"fitness_centre|sports_centre"]',
  piscina: '["leisure"="swimming_pool"]',
  playa: '["natural"="beach"]',
};

const OVERPASS_MIRRORS_GEO = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

/**
 * Search OpenStreetMap POIs via Overpass API.
 * Returns named POIs matching the query within radius of proximity.
 */
export async function searchOverpassPOI(
  query: string,
  proximity: { latitude: number; longitude: number },
  limit = 8,
): Promise<SearchBoxResult[]> {
  if (!overpassAllowed) return [];
  try {
    const normalized = query.toLowerCase().trim()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const words = normalized.split(/\s+/);

    // Find matching OSM tag filter from query words
    let tagFilter = '';
    for (const word of words) {
      if (OVERPASS_POI_TAGS[word]) {
        tagFilter = OVERPASS_POI_TAGS[word]!;
        break;
      }
    }

    const { latitude: lat, longitude: lng } = proximity;
    const radius = 20000; // 20km search radius

    // Escape query for Overpass regex — strip QL metacharacters to prevent injection
    const escOverpass = (s: string) => s
      .replace(/[\\"/]/g, '')
      .replace(/[();\[\]~^$*+?{}|]/g, '')
      .replace(/[aáàâãä]/gi, '.')
      .replace(/[eéèêë]/gi, '.')
      .replace(/[iíìîï]/gi, '.')
      .replace(/[oóòôõö]/gi, '.')
      .replace(/[uúùûü]/gi, '.')
      .replace(/ñ/gi, '.');
    const escaped = escOverpass(normalized);

    let overpassQuery: string;
    if (tagFilter) {
      // Tag search + name search union: covers both tagged POIs and name matches
      const nameWords = words.filter(w => !OVERPASS_POI_TAGS[w]).map(escOverpass);
      const nameFilter = nameWords.length > 0
        ? `["name"~"${nameWords.join('|')}",i]`
        : '["name"]';
      // Union: tag-filtered POIs + any POI with query word in name
      overpassQuery = `[out:json][timeout:6];(node${tagFilter}${nameFilter}(around:${radius},${lat},${lng});way${tagFilter}${nameFilter}(around:${radius},${lat},${lng});node["name"~"${escaped}",i](around:${radius},${lat},${lng});way["name"~"${escaped}",i](around:${radius},${lat},${lng}););out center ${limit};`;
    } else {
      // Generic name search: find any named POI matching query
      overpassQuery = `[out:json][timeout:6];(node["name"~"${escaped}",i](around:${radius},${lat},${lng});way["name"~"${escaped}",i](around:${radius},${lat},${lng}););out center ${limit};`;
    }

    const encoded = encodeURIComponent(overpassQuery);
    const abortCtrl = new AbortController();
    const fetchTimeout = setTimeout(() => abortCtrl.abort(), 10000);
    let res: any;
    try {
      res = await Promise.any(
        OVERPASS_MIRRORS_GEO.map(m =>
          fetch(`${m}?data=${encoded}`, { signal: abortCtrl.signal }).then(r => {
            if (!r.ok) throw new Error('fail');
            return r.json();
          })
        ),
      );
    } finally {
      clearTimeout(fetchTimeout);
    }

    if (!res?.elements?.length) return [];

    return res.elements
      .filter((el: any) => el.tags?.name)
      .map((el: any) => {
        const elLat = el.lat ?? el.center?.lat ?? 0;
        const elLng = el.lon ?? el.center?.lon ?? 0;
        const name = el.tags.name;
        const street = el.tags['addr:street'] || '';
        const housenumber = el.tags['addr:housenumber'] || '';
        const suburb = el.tags['addr:suburb'] || el.tags['addr:neighbourhood'] || '';
        const addr = [street, housenumber, suburb].filter(Boolean).join(', ') || '';

        // Build category from OSM tags
        const category = el.tags.amenity || el.tags.tourism || el.tags.shop || el.tags.leisure || '';

        return {
          address: addr || name,
          latitude: elLat,
          longitude: elLng,
          place_name: name,
          full_address: addr,
          category,
          source: 'overpass' as const,
          specificity: computeSpecificity(name),
        };
      });
  } catch {
    return [];
  }
}

/**
 * In-memory cache for `searchPoisSupabase`. Same shape as the Mapbox
 * geocode cache — keyed on normalized query + rounded proximity + limit.
 * TTL 24h is shorter than the address cache (7d) because POIs can be
 * edited by admin or deactivated by the monthly sync more frequently
 * than street names change.
 */
const poisSearchCache = new Map<string, { results: SearchBoxResult[]; ts: number }>();
const POIS_SEARCH_CACHE_TTL = 24 * 60 * 60 * 1000;
const POIS_SEARCH_CACHE_MAX = 300;

function poisSearchCacheKey(
  query: string,
  proximity: { latitude: number; longitude: number } | null,
  limit: number,
): string {
  const normalized = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const prox = proximity
    ? `${proximity.latitude.toFixed(1)},${proximity.longitude.toFixed(1)}`
    : 'none';
  return `${normalized}|${prox}|${limit}`;
}

/**
 * Search Cuba POIs from Supabase database.
 * Uses PostGIS spatial search + pg_trgm trigram similarity.
 * Much faster than Overpass (~50ms vs 2-10s) and handles ANY query.
 *
 * Cached in-memory for 24h. Same query within ~11km reuses the result.
 * Saves bandwidth on repetitive autocomplete sessions ("ho" → "hos" →
 * "hosp" each return the same superset; the cache key normalizes the
 * stem so 80%+ of intra-session queries are cache hits).
 */
export async function searchPoisSupabase(
  query: string,
  proximity: { latitude: number; longitude: number } | null = null,
  limit = 10,
  externalSignal?: AbortSignal,
  outcome?: SearchOutcome,
): Promise<SearchBoxResult[]> {
  const origin = searchOriginInCuba(proximity);
  // Cache lookup
  const cacheKey = poisSearchCacheKey(query, origin, limit);
  const cached = poisSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < POIS_SEARCH_CACHE_TTL) {
    if (outcome) outcome.saved = true;
    return cached.results;
  }

  try {
    const supabaseUrl =
      (typeof process !== 'undefined' && (
        process.env?.NEXT_PUBLIC_SUPABASE_URL ??
        process.env?.EXPO_PUBLIC_SUPABASE_URL
      )) || '';
    const supabaseKey =
      (typeof process !== 'undefined' && (
        process.env?.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
        process.env?.EXPO_PUBLIC_SUPABASE_ANON_KEY
      )) || '';
    if (!supabaseUrl || !supabaseKey) return noAnswer(outcome);

    // Bug 1a: never default to Havana center — a null origin stays null so
    // the RPC ranks nationally instead of sending an out-of-province rider to
    // Havana results. Both RPCs receive null coordinates for a national search.
    const lat = origin?.latitude ?? null;
    const lng = origin?.longitude ?? null;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    // Abort internal controller when external signal fires
    if (externalSignal) {
      if (externalSignal.aborted) { clearTimeout(timeout); return []; }
      externalSignal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    // search_pois_smart (migration 00255) supersedes the legacy search_pois:
    //   - Detects category intent via Spanish/Cuban-vernacular keyword
    //     dictionary (longest-prefix match on `cuba_search_keywords`).
    //   - Mixes name matches (cross-category) with category-only matches.
    //   - Sinks generic-name placeholders ("Bar", "Restaurante" alone)
    //     to the bottom server-side, so we don't have to re-rank here.
    //   - Returns `matched_category`, `match_reason`, `tricigo_category`
    //     which the cliente uses to suppress unrelated streets.
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/search_pois_smart`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': supabaseKey,
        'Authorization': `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify({ query, lat, lng, radius_m: 30000, max_results: limit }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) return noAnswer(outcome);
    const data = await res.json();
    if (!Array.isArray(data)) return noAnswer(outcome);

    const results: SearchBoxResult[] = data.map((r: Record<string, unknown>) => {
      const name = (r.name as string) || '';
      const matchReason = r.match_reason as SearchBoxResult['matchReason'];
      // The smart RPC already orders generic-name placeholders to the
      // bottom, but we still need a per-row `specificity` for callers
      // that do their own merge logic. Treat name_exact + category-only
      // matches against a detected category keyword as low-specificity
      // (they are the OSM "Bar"/"Restaurante" placeholder rows).
      let specificity = computeSpecificity(name);
      if (matchReason === 'name_exact' && r.matched_category) {
        specificity = Math.min(specificity, 0.2);
      } else if (matchReason === 'category_only') {
        // Real category match with a proper name — high signal.
        specificity = Math.max(specificity, 0.8);
      }
      // TG-105: some of our own places carry a Plus code or the country too.
      const point = { latitude: r.latitude as number, longitude: r.longitude as number };
      const joined = joinAddressParts(cleanAddress(r.address as string | null), r.municipality as string | null, r.province as string | null);
      const needsStreet = addressLostItsStreet(r.address as string | null);
      const address = needsStreet ? pointAddressText(joined, point) : joined;
      return {
        address: address || name,
        ...point,
        ...(needsStreet ? { addressNeedsStreet: true } : {}),
        place_name: name,
        full_address: address,
        category: (r.subcategory as string) || (r.category as string) || '',
        source: 'supabase' as const,
        specificity,
        matchedCategory: (r.matched_category as string | null) ?? null,
        matchReason,
        tricigoCategory: (r.tricigo_category as string | null) ?? null,
      };
    });

    // Populate cache (LRU eviction when full)
    if (poisSearchCache.size >= POIS_SEARCH_CACHE_MAX) {
      const oldest = poisSearchCache.keys().next().value;
      if (oldest !== undefined) poisSearchCache.delete(oldest);
    }
    poisSearchCache.set(cacheKey, { results, ts: Date.now() });

    return results;
  } catch {
    return noAnswer(outcome);
  }
}

// Prefixes that do not change which street it is ("12" and "Calle 12" are one
// street). Compared after stripAccentsLower, so no accents here.
const SAME_STREET_PREFIX = /^(calle|avenida|ave?\.?|calzada|callejon|paseo|carretera|autopista|boulevard|blvd|camino|sendero|pasaje)\s+/;

/** Every name a street side goes by: "Padre Varela (Belascoaín)" → padre varela, belascoain. */
function sameStreetNames(side: string, preserveType = false): Set<string> {
  const names = new Set<string>();
  const alias = side.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  for (const part of alias ? [alias[1], alias[2]] : [side]) {
    const normalized = stripAccentsLower(part ?? '').trim();
    const n = preserveType ? normalized : normalized.replace(SAME_STREET_PREFIX, '').trim();
    if (n) names.add(n);
  }
  return names;
}

/**
 * Whether a "X e/ Y" label names a street crossing itself. OSM tags one
 * segment "12" and the next "Calle 12", so `street_intersections` has rows
 * like "12 e/ Calle 12" that are not a corner at all (QA R3-09).
 */
export function isSelfIntersectionLabel(address: string): boolean {
  const head = (address ?? '').split(',')[0] ?? '';
  const corner = head.match(/^(.+?)\s+e\/\s+(.+)$/i);
  if (!corner || !corner[1] || !corner[2]) return false;
  const main = sameStreetNames(corner[1]);
  return corner[2].split(/\s+y\s+/i).some((cross) => {
    for (const n of sameStreetNames(cross)) if (main.has(n)) return true;
    return false;
  });
}

/**
 * Search street names in the street_intersections table.
 * Returns streets matching the query with their closest intersection, sorted by relevance + proximity.
 */
export async function searchStreetsSupabase(
  query: string,
  proximity: { latitude: number; longitude: number } | null = null,
  limit = 10,
  outcome?: SearchOutcome,
): Promise<SearchBoxResult[]> {
  const origin = searchOriginInCuba(proximity);
  try {
    const supabaseUrl =
      (typeof process !== 'undefined' && (
        process.env?.NEXT_PUBLIC_SUPABASE_URL ??
        process.env?.EXPO_PUBLIC_SUPABASE_URL
      )) || '';
    const supabaseKey =
      (typeof process !== 'undefined' && (
        process.env?.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
        process.env?.EXPO_PUBLIC_SUPABASE_ANON_KEY
      )) || '';
    // One character is a legitimate Cuban street query: the single-letter and
    // single-digit grids of Vedado, Miramar and dozens of repartos are 11% of
    // every intersection in the country. search_streets (00553) answers those
    // with exact matching only, so it stays cheap and precise.
    if (!supabaseUrl || !supabaseKey || query.trim().length < 1) return [];

    // Bug 1a: never default to Havana center — a null origin stays null so
    // the RPC ranks nationally instead of sending an out-of-province rider to
    // Havana results. Both RPCs receive null coordinates for a national search.
    const lat = origin?.latitude ?? null;
    const lng = origin?.longitude ?? null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/search_streets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': supabaseKey,
        'Authorization': `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify({ query, lat, lng, max_results: limit }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) return noAnswer(outcome);
    const data = await res.json();
    if (!Array.isArray(data)) return noAnswer(outcome);

    return data
      .filter((r: Record<string, unknown>) => !isSelfIntersectionLabel(String(r.address ?? '')))
      .map((r: Record<string, unknown>) => ({
      address: joinAddressParts(r.address as string | null, r.municipality as string | null, r.province as string | null),
      latitude: r.latitude as number,
      longitude: r.longitude as number,
      place_name: r.name as string,
      full_address: joinAddressParts(r.address as string | null, r.municipality as string | null, r.province as string | null),
      category: 'street',
      source: 'supabase' as const,
      specificity: computeSpecificity(r.name as string),
    }));
  } catch {
    return noAnswer(outcome);
  }
}

/**
 * Clear all in-memory POI / reverse-geocode caches.
 *
 * Useful during QA when you want the next search to hit Supabase instead
 * of returning a memoized result. Not needed in production — TTLs handle
 * staleness and LRU caps memory.
 */
export function clearPoiCaches(): void {
  nearestPoiCache.clear();
  reverseGeocodeCache.clear();
  poisSearchCache.clear();
}

/* The viewport POI overlay (fetchPoisInViewport / ViewportPoi) lived here
 * until #225 removed the cuba_pois layer in favor of Mapbox's own POIs.
 * The `pois_in_viewport` RPC it called still exists server-side. */

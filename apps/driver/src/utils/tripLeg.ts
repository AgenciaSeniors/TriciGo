/**
 * The leg of the trip the driver is on, read once per render (TG-108).
 *
 * The trip screen showed three different distances for the same thing: the navigation banner
 * (the route's steps), the title (a separate road fetch every 30 s, which kept "~0 min" from the
 * pickup into the trip) and a hint (a straight line). Everything now reads this one value:
 * the road distance of the navigation route when the navigation is guiding to this leg's target,
 * otherwise the straight line, said as such. With no fix, or an old one, there is no distance,
 * and nothing on screen says the driver is near or has arrived.
 */
import { FINISH_RIDE_RADIUS_M, formatDistance, haversineDistance } from '@tricigo/utils';
import type { GeoPoint } from '@tricigo/utils';

export type LegTarget = 'pickup' | 'dropoff';
export type GpsState = 'ok' | 'stale' | 'missing';

/** A fix older than this does not count: the driver may have moved since. */
export const GPS_STALE_MS = 2 * 60_000;
/** Near the target: the radius the server uses for an arrival. */
export const NEAR_TARGET_M = FINISH_RIDE_RADIUS_M;
/** Beyond this the server does not take an arrival without the driver confirming (bypass_max_m, 00537). */
export const FAR_TARGET_M = 500;
/** Two points this close are the same target (the navigation keeps a copy of the point it was given). */
const SAME_POINT_M = 10;

/** Where the leg of this step goes: the pickup before it, the destination during the trip, else nowhere. */
export function legTargetFor(status: string | null | undefined): LegTarget | null {
  if (status === 'accepted' || status === 'driver_en_route') return 'pickup';
  if (status === 'in_progress') return 'dropoff';
  return null;
}

/**
 * Where the in-app navigation may guide in this step. At the pickup the driver may start the
 * navigation to the destination by hand; at the destination there is nothing left to guide to.
 */
export function navTargetFor(status: string | null | undefined): LegTarget | null {
  if (status === 'accepted' || status === 'driver_en_route') return 'pickup';
  if (status === 'arrived_at_pickup' || status === 'in_progress') return 'dropoff';
  return null;
}

function usable(p: GeoPoint | null | undefined): p is GeoPoint {
  return !!p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude);
}

export function samePoint(a: GeoPoint | null | undefined, b: GeoPoint | null | undefined): boolean {
  return usable(a) && usable(b) && haversineDistance(a, b) <= SAME_POINT_M;
}

/** Missing with no position, stale when the last fix arrived more than GPS_STALE_MS ago. */
export function gpsState(driver: GeoPoint | null, fixAt: number | null | undefined, nowMs: number): GpsState {
  if (!usable(driver)) return 'missing';
  if (fixAt != null && nowMs - fixAt > GPS_STALE_MS) return 'stale';
  return 'ok';
}

export interface LegNav {
  isNavigating: boolean;
  destination: GeoPoint | null;
  remainingDistanceM: number;
  remainingDurationS: number;
}

export interface LegInput {
  status: string | null | undefined;
  pickup: GeoPoint | null | undefined;
  dropoff: GeoPoint | null | undefined;
  driver: GeoPoint | null;
  fixAt: number | null | undefined;
  nowMs: number;
  nav?: LegNav | null;
}

export interface LegReading {
  target: LegTarget | null;
  gps: GpsState;
  /** What the screen says: road distance when the navigation guides there, else straight line. */
  distanceM: number | null;
  /** Only with the road distance: the navigation's own estimate. */
  durationS: number | null;
  basis: 'road' | 'straight' | null;
  /** Straight line to the target, with a fresh fix. The server measures arrivals this way. */
  straightM: number | null;
  near: boolean;
  far: boolean;
}

export function readLeg({ status, pickup, dropoff, driver, fixAt, nowMs, nav }: LegInput): LegReading {
  const target = legTargetFor(status);
  const point = target === 'pickup' ? pickup : target === 'dropoff' ? dropoff : null;
  const gps = gpsState(driver, fixAt, nowMs);
  const none: LegReading = {
    target, gps, distanceM: null, durationS: null, basis: null, straightM: null, near: false, far: false,
  };
  if (!target || !usable(point) || gps !== 'ok' || !usable(driver)) return none;

  const straightM = haversineDistance(driver, point);
  const near = straightM <= NEAR_TARGET_M;
  const far = straightM > FAR_TARGET_M;
  if (nav?.isNavigating && samePoint(nav.destination, point) && nav.remainingDistanceM > 0) {
    return {
      target, gps, straightM, near, far,
      distanceM: nav.remainingDistanceM,
      durationS: nav.remainingDurationS,
      basis: 'road',
    };
  }
  return { target, gps, straightM, near, far, distanceM: straightM, durationS: null, basis: 'straight' };
}

/** Minutes are rounded up and never 0 while there is distance left: "~0 min" at 3 km was a lie. */
export function formatLegDuration(seconds: number): string {
  const mins = Math.max(1, Math.ceil(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} h ${m} min` : `${h} h`;
}

type T = (key: string, opts?: Record<string, unknown>) => string;

/** The single distance line of the step, or null when the step has no leg. */
export function legLine(reading: LegReading, t: T): string | null {
  if (!reading.target) return null;
  if (reading.gps === 'missing') {
    return t('trip.gps_unavailable', { defaultValue: 'Sin GPS · Reinicia la ubicación' });
  }
  if (reading.gps === 'stale') {
    return t('trip.leg_gps_stale', { defaultValue: 'Sin GPS reciente: no sabemos a qué distancia estás' });
  }
  if (reading.distanceM == null) return null;
  const distance = formatDistance(reading.distanceM);
  if (reading.basis === 'road' && reading.durationS != null) {
    return t('trip.leg_road', {
      distance,
      duration: formatLegDuration(reading.durationS),
      defaultValue: '{{distance}} por calle · {{duration}}',
    });
  }
  return t('trip.leg_straight', { distance, defaultValue: '{{distance}} en línea recta' });
}

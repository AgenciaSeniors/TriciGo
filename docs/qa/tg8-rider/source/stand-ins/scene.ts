// The ride the sheet shows. The screens ask these modules instead of the server:
// the position of the driver, the line of the trip and the driver's way to the pickup.
import type { GeoPoint } from '@tricigo/utils';

export interface Scene {
  driver: (GeoPoint & { heading: number }) | null;
  trip: GeoPoint[];
  approach: GeoPoint[] | null;
  /** The line of the trip from the driver to the destination, as the routing service answers it. */
  rest: GeoPoint[] | null;
  /** Minutes to the next point. */
  eta: number;
  km: number;
}
export const scene: { now: Scene } = { now: { driver: null, trip: [], approach: null, rest: null, eta: 0, km: 0 } };

const line = (points: GeoPoint[] | null) => points?.map((p) => ({ latitude: p.latitude, longitude: p.longitude })) ?? null;

// @/hooks/useDriverPosition
const position = () => (scene.now.driver ? { ...scene.now.driver, recordedAt: '2026-12-23T15:00:00Z', ageS: 1 } : null);
let last: ReturnType<typeof position> = null;
const steady = () => { const next = position(); if (JSON.stringify(next) !== JSON.stringify(last)) last = next; return last; };
export const useDriverPosition = steady;
export const useDriverPositionWithCache = () => ({ position: steady(), isCached: false, cachedAt: null, isStale: false });

// @/hooks/useRoutePolyline
const NO_STOPS: GeoPoint[] = [];
let tripLine: GeoPoint[] | null = null;
let from: GeoPoint[] | null = null;
export const useRoutePolyline = () => {
  if (from !== scene.now.trip) { from = scene.now.trip; tripLine = line(from); }
  return { coordinates: tripLine, distanceM: 3400, durationS: 960, stops: NO_STOPS };
};

// @/hooks/useDriverToPickupRoute
const steadyLine = (pick: (s: Scene) => GeoPoint[] | null) => {
  let made: GeoPoint[] | null = null;
  let of: GeoPoint[] | null | undefined;
  return () => {
    const next = pick(scene.now);
    if (of !== next) { of = next; made = line(next); }
    return made;
  };
};
const rest = steadyLine((s) => s.rest);
const approach = steadyLine((s) => s.approach);
let live: { coordinates: GeoPoint[]; stops: GeoPoint[] } | null = null;
export const useLiveDriverRoute = (_at: unknown, _to: unknown, enabled: boolean) => {
  const l = rest();
  if (!l) live = null;
  else if (live?.coordinates !== l) live = { coordinates: l, stops: [] };
  return enabled ? live : null;
};
export const useDriverToPickupRoute = (_at: unknown, _to: unknown, status: string | null) => {
  const l = approach();
  return status === 'accepted' || status === 'driver_en_route' ? l : null;
};

// @/services/mapbox.service
export const getRouteETA = async () => ({ durationMinutes: scene.now.eta, distanceKm: scene.now.km });
export const getMultiLegETA = getRouteETA;

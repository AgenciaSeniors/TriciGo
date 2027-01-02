import { isVehicleRoutesOn } from '@tricigo/api';
import { checkRoute, tunnelBetween, vehicleTripMinutes } from '@tricigo/utils';
import type { ServiceTypeSlug } from '@tricigo/types';

const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN || '';

interface RouteETA {
  durationMinutes: number;
  distanceKm: number;
  /** First leg only, when the route visits a stop. Null without a leg. */
  nextStopMinutes: number | null;
}

let etaCache: { key: string; result: RouteETA | null; timestamp: number } | null = null;
const CACHE_TTL = 30_000; // 30 seconds

/**
 * Minutes and distance from `origin` to `destination`, through `stops` in order.
 *
 * With `serviceType`, the minutes are that vehicle's over Mapbox's distance
 * (`vehicleTripMinutes`, the booking card's model), not Mapbox's driving time, which is a
 * car's (TG-107: the same trip said 37 min at booking and 14 in progress).
 *
 * Null when the vehicle may not use that route, or its line cannot be checked (TG-89): `useETA`,
 * which measures the way the vehicle can go, answers instead.
 */
export async function getRouteETA(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
  stops: ReadonlyArray<{ lat: number; lng: number }> = [],
  serviceType?: ServiceTypeSlug,
): Promise<RouteETA | null> {
  const points = [origin, ...stops, destination];
  const cacheKey = `${serviceType ?? 'car'}|${points.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join('-')}`;

  if (etaCache && etaCache.key === cacheKey && Date.now() - etaCache.timestamp < CACHE_TTL) {
    return etaCache.result;
  }

  // The switch before the request: off, the request is the one of always.
  const mayBeForbidden = tunnelBetween(points, serviceType) !== null && (await isVehicleRoutesOn());

  try {
    const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${points.map((p) => `${p.lng},${p.lat}`).join(';')}?access_token=${MAPBOX_TOKEN}&${mayBeForbidden ? 'overview=full&geometries=geojson' : 'overview=false'}`;
    const response = await fetch(url);
    if (!response.ok) return null;

    const data = await response.json();
    if (!data.routes?.[0]) return null;

    const route = data.routes[0];
    if (mayBeForbidden) {
      const line = route.geometry?.coordinates?.map(([lng, lat]: [number, number]): [number, number] => [lat, lng]);
      if (checkRoute(line, serviceType).status !== 'allowed') {
        etaCache = { key: cacheKey, result: null, timestamp: Date.now() };
        return null;
      }
    }
    const result: RouteETA = serviceType
      ? {
        // A route with no distance (never seen) keeps Mapbox's own time rather than none.
        durationMinutes: vehicleTripMinutes(route.distance, serviceType) ?? Math.ceil(route.duration / 60),
        distanceKm: Math.round(route.distance / 100) / 10,
        nextStopMinutes: stops.length > 0 ? vehicleTripMinutes(route.legs?.[0]?.distance, serviceType) : null,
      }
      : {
        durationMinutes: Math.ceil(route.duration / 60),
        distanceKm: Math.round(route.distance / 100) / 10,
        nextStopMinutes: stops.length > 0 && Number.isFinite(route.legs?.[0]?.duration)
          ? (route.legs[0].duration < 60 ? 0 : Math.round(route.legs[0].duration / 60))
          : null,
      };

    etaCache = { key: cacheKey, result, timestamp: Date.now() };
    return result;
  } catch {
    return null;
  }
}

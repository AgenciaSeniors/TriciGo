// The road from A to B measured by the server (TG-445), for a price nobody else can declare.
// Mapbox, then OSRM, as fetchRoute() does with routing_google_enabled off (Google is not asked here).
// Mapbox needs the secret MAPBOX_ACCESS_TOKEN; without it the server starts at OSRM and the distance
// can differ from the one an app shows. When neither answers there is no route: the apps go on with
// the straight line, but this price is final, and across the bay the line is a third of the road.
//
// The four pieces below are copies of packages/utils/src/geo.ts (Deno does not import it);
// server-route.test.ts compares them.

export interface Point { lat: number; lng: number }
export interface ServerRoute { distance_m: number; duration_s: number; source: 'mapbox' | 'osrm' }

export const MAX_STRAIGHT_LINE_M = 50_000; // RIDE_CONFIG.MAX_DISTANCE_M
const CUBA = { minLat: 19.3, maxLat: 23.7, minLng: -85.2, maxLng: -73.8 }; // CUBA_SEARCH_BBOX
const SNAP_TOLERANCE_M = 100; // ROUTE_SNAP_TOLERANCE_M
const TIMEOUT_MS = 6_000;

/** A point the router can use: two numbers, inside Cuba. */
export function isPointInCuba(p: unknown): p is Point {
  const { lat, lng } = (p ?? {}) as { lat?: unknown; lng?: unknown };
  return typeof lat === 'number' && typeof lng === 'number'
    && lat >= CUBA.minLat && lat <= CUBA.maxLat && lng >= CUBA.minLng && lng <= CUBA.maxLng;
}

export function straightLineM(from: Point, to: Point): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const a = Math.sin(rad(to.lat - from.lat) / 2) ** 2
    + Math.cos(rad(from.lat)) * Math.cos(rad(to.lat)) * Math.sin(rad(to.lng - from.lng) / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** estimateDuration(…, 'auto_standard'): 18 km/h and 15 % more for the city. */
const estimatedSeconds = (roadM: number) => Math.round((roadM / ((18 * 1000) / 3600)) * 1.15);

/** plausibleRoute (TG-106): a road shorter than the straight line is lifted to it, never dropped. */
export function plausible(route: { distance_m: number; duration_s: number }, lineM: number) {
  if (route.distance_m + SNAP_TOLERANCE_M >= lineM) return route;
  const distance_m = Math.max(route.distance_m, lineM);
  return { distance_m, duration_s: Math.max(route.duration_s, estimatedSeconds(distance_m)) };
}

async function askRouter(source: ServerRoute['source'], url: string, lineM: number): Promise<ServerRoute | null> {
  let failure = 'no route in the answer';
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const route = res.ok ? (await res.json())?.routes?.[0] : null;
    if (Number.isFinite(route?.distance) && Number.isFinite(route?.duration)) {
      const { distance_m, duration_s } = plausible({ distance_m: route.distance, duration_s: route.duration }, lineM);
      return { distance_m: Math.max(1, Math.round(distance_m)), duration_s: Math.max(1, Math.round(duration_s)), source };
    }
    if (!res.ok) failure = `HTTP ${res.status}`;
  } catch (err) {
    failure = (err as Error)?.name ?? 'unknown'; // never the message: the address carries the token
  }
  console.warn(`[server-route] ${source} gave no route: ${failure}`);
  return null;
}

export async function measureRoute(from: Point, to: Point, mapboxToken: string): Promise<ServerRoute | null> {
  const pair = `${from.lng},${from.lat};${to.lng},${to.lat}`;
  const lineM = straightLineM(from, to);
  const mapbox = mapboxToken
    ? await askRouter('mapbox', `https://api.mapbox.com/directions/v5/mapbox/driving/${pair}?overview=false&access_token=${encodeURIComponent(mapboxToken)}`, lineM)
    : null;
  return mapbox ?? askRouter('osrm', `https://router.project-osrm.org/route/v1/driving/${pair}?overview=false`, lineM);
}

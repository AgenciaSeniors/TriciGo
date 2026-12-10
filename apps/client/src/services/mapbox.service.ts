const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN || '';

interface RouteETA {
  durationMinutes: number;
  distanceKm: number;
}

let etaCache: { key: string; result: RouteETA; timestamp: number } | null = null;
const CACHE_TTL = 30_000; // 30 seconds

export async function getRouteETA(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
  /** TG-87: stops to go through first, in order (the ride's stops still ahead). */
  via: ReadonlyArray<{ lat: number; lng: number }> = [],
): Promise<RouteETA | null> {
  const points = [origin, ...via, destination];
  const cacheKey = points.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join('-');

  if (etaCache && etaCache.key === cacheKey && Date.now() - etaCache.timestamp < CACHE_TTL) {
    return etaCache.result;
  }

  try {
    const coords = points.map((p) => `${p.lng},${p.lat}`).join(';');
    const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${coords}?access_token=${MAPBOX_TOKEN}&overview=false`;
    const response = await fetch(url);
    if (!response.ok) return null;

    const data = await response.json();
    if (!data.routes?.[0]) return null;

    const route = data.routes[0];
    const result: RouteETA = {
      durationMinutes: Math.ceil(route.duration / 60),
      distanceKm: Math.round(route.distance / 100) / 10,
    };

    etaCache = { key: cacheKey, result, timestamp: Date.now() };
    return result;
  } catch {
    return null;
  }
}

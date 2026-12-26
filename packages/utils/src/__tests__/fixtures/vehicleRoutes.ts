import fixtures from './vehicleRoutes.json';

/** TG-89: a real route of Havana. path: 'today' (what every vehicle gets) or 'allowed' (round the bay). */
export function routeFixture(from: string, to: string, path: string) {
  const found = fixtures.routes.find((r) => r.from === from && r.to === to && r.path === path);
  if (!found) throw new Error(`no route ${from} -> ${to} (${path})`);
  return { distance_m: found.distance_m, duration_s: found.duration_s, coordinates: decode(found.polyline) };
}

export const routeLine = (from: string, to: string, path: string) => routeFixture(from, to, path).coordinates;

export function routePlace(id: string): { lat: number; lng: number } {
  const found = (fixtures.places as Record<string, { lat: number; lng: number }>)[id];
  if (!found) throw new Error(`no place ${id}`);
  return { lat: found.lat, lng: found.lng };
}

/** Google's encoded polyline, five decimals. */
function decode(text: string): [number, number][] {
  const out: [number, number][] = [];
  let [i, lat, lng] = [0, 0, 0];
  const next = () => {
    let [value, shift, byte] = [0, 0, 0];
    do {
      byte = text.charCodeAt(i++) - 63;
      value |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    return value & 1 ? ~(value >> 1) : value >> 1;
  };
  while (i < text.length) {
    lat += next();
    lng += next();
    out.push([lat / 1e5, lng / 1e5]);
  }
  return out;
}

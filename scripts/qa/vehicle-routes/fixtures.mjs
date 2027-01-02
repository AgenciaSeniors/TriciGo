// The real routes, pairs and prices the tests and the report read. README.md says how they were made.
import { readFileSync } from 'node:fs';

const load = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
export const { places, routes, as_of: asOf, attribution } = load('routes');
export const { pairs } = load('pairs');
export const { trips: channel } = load('channel');
export const { rates } = load('rates');

/** path: 'today' (what every vehicle gets), 'allowed' (without the bay tunnel), 'round'… */
export function route(from, to, path) {
  const found = routes.find((r) => r.from === from && r.to === to && r.path === path);
  if (!found) throw new Error(`no route ${from} -> ${to} (${path})`);
  return { ...found, coordinates: decodePolyline(found.polyline) };
}

/** Google's encoded polyline, five decimals. */
export function decodePolyline(text) {
  const out = [];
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

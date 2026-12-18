/**
 * Read a PostGIS point the way PostgREST hands it to the client.
 *
 * A `geography(POINT)` column selected with `select('*')` comes back as EWKB
 * hex ("0101000020E6100000" + X + Y), not as an object. `ride_location_events`
 * has no latitude/longitude columns, only `location`, so reading
 * `row.latitude` gave undefined and the ride detail map drew a line with no
 * coordinates (TG-82). Also accepts WKT ("POINT(lng lat)", optionally with an
 * "SRID=4326;" prefix), GeoJSON ({ type: 'Point', coordinates: [lng, lat] })
 * and an object that already has latitude/longitude.
 *
 * Returns null for anything that is not a finite point on Earth.
 */
export interface PostgisPoint {
  latitude: number;
  longitude: number;
}

const EWKB_SRID_FLAG = 0x20000000;
const WKB_POINT = 1;

function finitePoint(longitude: number, latitude: number): PostgisPoint | null {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

function parseEwkbHex(hex: string): PostgisPoint | null {
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  if (bytes.length < 21) return null;
  const view = new DataView(bytes.buffer);
  const littleEndian = bytes[0] === 1;
  if (bytes[0] !== 0 && bytes[0] !== 1) return null;
  const type = view.getUint32(1, littleEndian);
  if ((type & 0xff) !== WKB_POINT) return null;
  const offset = type & EWKB_SRID_FLAG ? 9 : 5;
  if (bytes.length < offset + 16) return null;
  const x = view.getFloat64(offset, littleEndian);
  const y = view.getFloat64(offset + 8, littleEndian);
  return finitePoint(x, y);
}

export function parsePostgisPoint(value: unknown): PostgisPoint | null {
  if (value == null) return null;
  if (typeof value === 'string') {
    const s = value.trim();
    const wkt = s.match(/^(?:SRID=\d+;)?\s*POINT\s*\(\s*(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)\s*\)$/i);
    if (wkt) return finitePoint(Number(wkt[1]), Number(wkt[2]));
    return parseEwkbHex(s);
  }
  if (typeof value === 'object') {
    const o = value as { latitude?: unknown; longitude?: unknown; coordinates?: unknown };
    if (typeof o.latitude === 'number' && typeof o.longitude === 'number') {
      return finitePoint(o.longitude, o.latitude);
    }
    if (Array.isArray(o.coordinates) && o.coordinates.length >= 2
      && typeof o.coordinates[0] === 'number' && typeof o.coordinates[1] === 'number') {
      return finitePoint(o.coordinates[0], o.coordinates[1]);
    }
  }
  return null;
}

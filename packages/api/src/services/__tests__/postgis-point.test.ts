import { describe, it, expect } from 'vitest';
import { parsePostgisPoint } from '../_postgis-point';

describe('parsePostgisPoint', () => {
  it('reads EWKB hex with SRID, as PostgREST serialises a geography column', () => {
    expect(parsePostgisPoint('0101000020E6100000C2172653059754C0516B9A779C223740')).toEqual({
      latitude: 23.1352,
      longitude: -82.3597,
    });
  });

  it('reads big-endian EWKB and plain WKB without SRID', () => {
    expect(parsePostgisPoint('0020000001000010E6C0549705532617C24037229C779A6B51')).toEqual({
      latitude: 23.1352,
      longitude: -82.3597,
    });
    expect(parsePostgisPoint('010100000048e17a14ae9754c0a4703d0ad7233740')).toEqual({
      latitude: 23.14,
      longitude: -82.37,
    });
  });

  it('reads WKT, GeoJSON and lat/lng objects', () => {
    expect(parsePostgisPoint('SRID=4326;POINT(-82.3597 23.1352)')).toEqual({ latitude: 23.1352, longitude: -82.3597 });
    expect(parsePostgisPoint({ type: 'Point', coordinates: [-82.3597, 23.1352] })).toEqual({ latitude: 23.1352, longitude: -82.3597 });
    expect(parsePostgisPoint({ latitude: 23.1352, longitude: -82.3597 })).toEqual({ latitude: 23.1352, longitude: -82.3597 });
  });

  it('returns null for anything that is not a point', () => {
    expect(parsePostgisPoint(null)).toBeNull();
    expect(parsePostgisPoint('')).toBeNull();
    expect(parsePostgisPoint('not hex')).toBeNull();
    expect(parsePostgisPoint('0101000020E6100000')).toBeNull();
    // A LineString (type 2) is not a point.
    expect(parsePostgisPoint('0102000020E6100000C2172653059754C0516B9A779C223740')).toBeNull();
    expect(parsePostgisPoint({ latitude: 95, longitude: 0 })).toBeNull();
    expect(parsePostgisPoint({ latitude: Number.NaN, longitude: 0 })).toBeNull();
  });
});

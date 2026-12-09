// TG-69: the rider's map draws only what is left of a route, from the
// vehicle on. `routeAheadOf` decides where to cut; these tests pin that
// decision, including the two ways a naive "nearest point" cut misbehaves:
// it slides back with GPS noise, and it jumps ahead on a route that passes
// the same corner twice.

import { describe, expect, it } from 'vitest';
import { haversineDistance, routeAheadOf, type GeoPoint } from '../geo';

// A straight line due east in Havana, one point every ~100 m (0.001° of
// longitude is ~102 m at this latitude): about 1 km long.
const LAT = 23.1352;
const LNG0 = -82.37;
const STRAIGHT: GeoPoint[] = Array.from({ length: 11 }, (_, i) => ({
  latitude: LAT,
  longitude: LNG0 + i * 0.001,
}));
const STRAIGHT_M = haversineDistance(STRAIGHT[0]!, STRAIGHT[10]!);
// Meters per degree on the sphere haversineDistance uses, so "450 m along"
// below is 450 m by the same measure as the cut.
const M_PER_DEG_LAT = (6_371_000 * Math.PI) / 180;
const M_PER_DEG_LNG = M_PER_DEG_LAT * Math.cos((LAT * Math.PI) / 180);

/** A point `m` meters along the straight route (east of its start). */
function along(m: number, northM = 0): GeoPoint {
  return { latitude: LAT + northM / M_PER_DEG_LAT, longitude: LNG0 + m / M_PER_DEG_LNG };
}

describe('routeAheadOf', () => {
  it('cuts the route where the vehicle is and keeps the rest to the end', () => {
    const ahead = routeAheadOf(STRAIGHT, along(450));
    expect(ahead).not.toBeNull();
    const first = ahead!.coordinates[0]!;
    // The line starts under the vehicle, not at the route's old start.
    expect(haversineDistance(first, along(450))).toBeLessThan(1);
    expect(ahead!.cutDistanceM).toBeCloseTo(450, 0);
    // And ends at the destination.
    expect(ahead!.coordinates[ahead!.coordinates.length - 1]).toEqual(STRAIGHT[10]);
    // Nothing behind the vehicle survives: every point is east of it.
    for (const p of ahead!.coordinates) expect(p.longitude).toBeGreaterThanOrEqual(first.longitude);
    // 450 m is between points 4 and 5, so the cut point plus points 5..10.
    expect(ahead!.coordinates).toHaveLength(7);
  });

  it('cut exactly on a point of the route: that point once, then the rest', () => {
    const ahead = routeAheadOf(STRAIGHT, STRAIGHT[5]!);
    expect(ahead!.coordinates).toEqual(STRAIGHT.slice(5));
  });

  it('projects a vehicle beside the road onto it', () => {
    const ahead = routeAheadOf(STRAIGHT, along(300, 12));
    expect(ahead!.coordinates[0]!.latitude).toBeCloseTo(LAT, 6);
    expect(ahead!.cutDistanceM).toBeCloseTo(300, 0);
  });

  it('keeps the whole route when the vehicle has not reached it', () => {
    const before = { latitude: LAT, longitude: LNG0 - 0.0002 };
    const ahead = routeAheadOf(STRAIGHT, before);
    expect(ahead!.cutDistanceM).toBe(0);
    expect(ahead!.coordinates).toEqual(STRAIGHT);
  });

  it('leaves a single point, nothing to draw, once the vehicle is at the end', () => {
    const ahead = routeAheadOf(STRAIGHT, along(STRAIGHT_M + 20));
    expect(ahead!.cutDistanceM).toBeCloseTo(STRAIGHT_M, 3);
    expect(ahead!.coordinates).toEqual([STRAIGHT[10]]);
  });

  it('does not cut on a vehicle far from the route (detour before the reroute)', () => {
    const farAway = along(500, 200);
    expect(routeAheadOf(STRAIGHT, farAway)!.cutDistanceM).toBe(0);
    // With a previous cut, the line stays where it was: no jump either way.
    expect(routeAheadOf(STRAIGHT, farAway, { fromDistanceM: 320 })!.cutDistanceM).toBe(320);
  });

  it('never moves back: a GPS sample slightly behind keeps the last cut', () => {
    const ahead = routeAheadOf(STRAIGHT, along(480), { fromDistanceM: 500 });
    expect(ahead!.cutDistanceM).toBe(500);
    expect(haversineDistance(ahead!.coordinates[0]!, along(500))).toBeLessThan(1);
  });

  it('without a position, keeps the last cut (or the whole route the first time)', () => {
    expect(routeAheadOf(STRAIGHT, null)!.coordinates).toEqual(STRAIGHT);
    expect(routeAheadOf(STRAIGHT, null, { fromDistanceM: 250 })!.cutDistanceM).toBe(250);
  });

  it('advances smoothly as the vehicle moves: no jumps, no flicker', () => {
    let prev: number | null = null;
    for (let m = 0; m <= STRAIGHT_M; m += 3) {
      const ahead = routeAheadOf(STRAIGHT, along(m), { fromDistanceM: prev });
      const cut = ahead!.cutDistanceM;
      // Always at the vehicle...
      expect(Math.abs(cut - Math.min(m, STRAIGHT_M))).toBeLessThan(1);
      // ...and only forward, by about what the vehicle moved.
      if (prev != null) {
        expect(cut).toBeGreaterThanOrEqual(prev);
        expect(cut - prev).toBeLessThan(3.5);
      }
      prev = cut;
    }
  });

  it('stays on the first pass of a corner the route goes through twice', () => {
    // Around the block: east 300 m, north 300 m, west 300 m, south 300 m back
    // through the starting corner, then on east. A vehicle at that corner at
    // the start must not have the whole loop cut away.
    const dLng = 300 / M_PER_DEG_LNG;
    const dLat = 300 / M_PER_DEG_LAT;
    const corner = { latitude: LAT, longitude: LNG0 };
    const loop: GeoPoint[] = [
      { latitude: LAT, longitude: LNG0 - dLng }, // 300 m before the corner
      corner,
      { latitude: LAT, longitude: LNG0 + dLng },
      { latitude: LAT + dLat, longitude: LNG0 + dLng },
      { latitude: LAT + dLat, longitude: LNG0 },
      corner, // second pass
      { latitude: LAT - dLat, longitude: LNG0 },
    ];
    // Coming to the corner on the first pass, GPS a touch closer to the
    // second pass's segment (a few meters north of the corner).
    let prev: number | null = null;
    for (const m of [250, 280, 295]) {
      prev = routeAheadOf(loop, { latitude: LAT + 4 / M_PER_DEG_LAT, longitude: LNG0 - (300 - m) / M_PER_DEG_LNG }, {
        fromDistanceM: prev,
      })!.cutDistanceM;
    }
    const atCorner = routeAheadOf(loop, { latitude: LAT + 4 / M_PER_DEG_LAT, longitude: LNG0 }, { fromDistanceM: prev })!;
    // First pass: ~300 m in, not the second pass at ~1500 m.
    expect(atCorner.cutDistanceM).toBeGreaterThan(290);
    expect(atCorner.cutDistanceM).toBeLessThan(320);
    // The loop is still ahead: 4 more corners plus the exit.
    expect(atCorner.coordinates.length).toBeGreaterThanOrEqual(6);
  });

  it('ignores points that are not coordinates and needs two to make a line', () => {
    const dirty = [STRAIGHT[0]!, { latitude: Number.NaN, longitude: LNG0 }, STRAIGHT[1]!] as GeoPoint[];
    const ahead = routeAheadOf(dirty, STRAIGHT[0]!);
    expect(ahead!.coordinates).toEqual([STRAIGHT[0], STRAIGHT[1]]);
    expect(routeAheadOf([STRAIGHT[0]!], STRAIGHT[0]!)).toBeNull();
    expect(routeAheadOf(null, STRAIGHT[0]!)).toBeNull();
    expect(routeAheadOf(undefined, null)).toBeNull();
  });
});

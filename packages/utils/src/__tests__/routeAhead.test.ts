// TG-69: the rider's map draws only what is left of a route, from the
// vehicle on. `routeAheadOf` decides where to cut; these tests pin that
// decision, including the two ways a naive "nearest point" cut misbehaves:
// it slides back with GPS noise, and it jumps ahead on a route that passes
// the same corner twice.

import { describe, expect, it } from 'vitest';
import { haversineDistance, routeAheadOf, routeAheadOfMarker, type GeoPoint } from '../geo';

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

/** A point `east` meters east and `north` meters north of (LAT, LNG0). */
const xy = (east: number, north: number): GeoPoint => along(east, north);

// Around a block and back through the starting corner, then on south 1 km:
// (0,0) → (300,0) → (300,300) → (0,300) → (0,0) → (0,−1000). The second pass
// through (0,0) is 1200 m along. (The route of the cross-review, round 1.)
const LOOP: GeoPoint[] = [xy(0, 0), xy(300, 0), xy(300, 300), xy(0, 300), xy(0, 0), xy(0, -1000)];
/** True when no point of `coords` is on the loop (north of, or east of, the corner). */
const offTheLoop = (coords: GeoPoint[]) =>
  coords.every((p) => (p.latitude - LAT) * M_PER_DEG_LAT < 0.5 && (p.longitude - LNG0) * M_PER_DEG_LNG < 0.5);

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

  it('after missed positions, a vehicle back on the route past a loop is cut where it is (review F1)', () => {
    // Last cut at the start; no positions while the vehicle went around the
    // block; it comes back 100 m south of the corner. The first pass is
    // 100 m away (off the route there), so it must not hold the cut back.
    const back = routeAheadOf(LOOP, xy(0, -100), { fromDistanceM: 0 })!;
    expect(back.cutDistanceM).toBeCloseTo(1300, 0);
    expect(haversineDistance(back.coordinates[0]!, xy(0, -100))).toBeLessThan(1);
    expect(offTheLoop(back.coordinates)).toBe(true);
    // And it keeps advancing with the vehicle: no late 1.6 km jump.
    let prev = back.cutDistanceM;
    for (const south of [150, 200, 400, 700]) {
      const next = routeAheadOf(LOOP, xy(0, -south), { fromDistanceM: prev })!;
      expect(next.cutDistanceM).toBeCloseTo(1200 + south, 0);
      prev = next.cutDistanceM;
    }
  });

  it('a shortcut that rejoins the route further along moves the cut there', () => {
    // A U around a big block: north 400 m, east 200 m, south 400 m, on south.
    // The vehicle cuts across and is back on the route 100 m past the U.
    const u = [xy(0, 0), xy(0, 400), xy(200, 400), xy(200, 0), xy(200, -600)];
    const rejoined = routeAheadOf(u, xy(200, -100), { fromDistanceM: 0 })!;
    expect(rejoined.cutDistanceM).toBeCloseTo(1100, 0);
    expect(haversineDistance(rejoined.coordinates[0]!, xy(200, -100))).toBeLessThan(1);
  });

  it('on a new route, a position behind its start keeps the whole loop ahead (review F2)', () => {
    // The route was computed from the vehicle at (10,0); the position given
    // is still (0,0), where the route passes again 1190 m later. The new
    // route starts where the vehicle is, so the cut stays at its start.
    const fresh = [xy(10, 0), xy(300, 0), xy(300, 300), xy(0, 300), xy(0, 0), xy(0, -1000)];
    const ahead = routeAheadOf(fresh, xy(0, 0))!;
    expect(ahead.cutDistanceM).toBe(0);
    expect(ahead.coordinates).toEqual(fresh);
  });

  it('never cuts past maxCutM', () => {
    // A vehicle a little past the cap: the cut stops at the cap.
    expect(routeAheadOf(STRAIGHT, along(530), { maxCutM: 500 })!.cutDistanceM).toBeCloseTo(500, 6);
    // Far past it: the route it may cut is not near the vehicle, so it stays.
    expect(routeAheadOf(STRAIGHT, along(800), { maxCutM: 500 })!.cutDistanceM).toBe(0);
    expect(routeAheadOf(STRAIGHT, along(300), { maxCutM: 500 })!.cutDistanceM).toBeCloseTo(300, 0);
    // A cap behind the previous cut does not move the line back.
    expect(routeAheadOf(STRAIGHT, along(800), { fromDistanceM: 600, maxCutM: 500 })!.cutDistanceM).toBe(600);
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

// The marker on the map glides between position samples (about 1 s); the
// vehicle is where the last sample put it. `routeAheadOfMarker` follows the
// vehicle along the route and draws the cut under the marker, never past
// the vehicle.
describe('routeAheadOfMarker', () => {
  it('a marker still gliding from before a new route cannot cut it past the vehicle (review F2)', () => {
    // The route was computed from the vehicle at (10,0); the marker is still
    // at (0,0), where the route passes again 1190 m later.
    const fresh = [xy(10, 0), xy(300, 0), xy(300, 300), xy(0, 300), xy(0, 0), xy(0, -1000)];
    let ahead = routeAheadOfMarker(fresh, xy(0, 0), xy(10, 0), null)!;
    expect(ahead.vehicleCutDistanceM).toBe(0);
    expect(ahead.cutDistanceM).toBe(0);
    expect(ahead.coordinates).toEqual(fresh);
    // The marker glides to the vehicle: still the whole loop ahead.
    for (const east of [3, 6, 10]) {
      ahead = routeAheadOfMarker(fresh, xy(east, 0), xy(10, 0), ahead)!;
      expect(ahead.cutDistanceM).toBe(0);
    }
    // The vehicle moves on; the marker glides behind it and the cut follows.
    ahead = routeAheadOfMarker(fresh, xy(80, 0), xy(150, 0), ahead)!;
    expect(ahead.vehicleCutDistanceM).toBeCloseTo(140, 0);
    expect(ahead.cutDistanceM).toBeCloseTo(70, 0);
    expect(ahead.coordinates).toHaveLength(6);
  });

  it('a marker more than 50 m behind a new route cannot cut it at a later pass near the marker', () => {
    // The vehicle is 60 m east, at the start of the route refetched from
    // there; the marker, still at (0,0), is on the route only at its later
    // pass (1140 m along).
    const fresh = [xy(60, 0), xy(300, 0), xy(300, 300), xy(0, 300), xy(0, 0), xy(0, -1000)];
    const ahead = routeAheadOfMarker(fresh, xy(0, 0), xy(60, 0), null)!;
    expect(ahead.vehicleCutDistanceM).toBe(0);
    expect(ahead.cutDistanceM).toBe(0);
    expect(ahead.coordinates).toEqual(fresh);
  });

  it('after missed positions, the glide to the vehicle does not show the loop again (review F1)', () => {
    // Last drawn at the start; the next sample is 100 m south of the corner,
    // after the loop. The marker starts its glide at the corner.
    let ahead = routeAheadOfMarker(LOOP, xy(0, 0), xy(0, -100), { cutDistanceM: 0, vehicleCutDistanceM: 0 })!;
    expect(ahead.vehicleCutDistanceM).toBeCloseTo(1300, 0);
    // The marker is at the corner on its second pass: the loop is behind.
    expect(ahead.cutDistanceM).toBeCloseTo(1200, 0);
    expect(offTheLoop(ahead.coordinates)).toBe(true);
    for (const south of [25, 50, 75, 100]) {
      ahead = routeAheadOfMarker(LOOP, xy(0, -south), xy(0, -100), ahead)!;
      expect(ahead.cutDistanceM).toBeCloseTo(1200 + south, 0);
      expect(offTheLoop(ahead.coordinates)).toBe(true);
    }
  });

  it('draws the cut under the marker as it glides, never past the vehicle', () => {
    let ahead = routeAheadOfMarker(STRAIGHT, along(300), along(300), null)!;
    expect(ahead.cutDistanceM).toBeCloseTo(300, 0);
    for (const m of [400, 500, 600, 700]) {
      ahead = routeAheadOfMarker(STRAIGHT, along(m), along(700), ahead)!;
      expect(ahead.cutDistanceM).toBeCloseTo(m, 0);
      expect(haversineDistance(ahead.coordinates[0]!, along(m))).toBeLessThan(1);
    }
    // A marker ahead of the vehicle (it cannot be, but) is held at the vehicle.
    expect(routeAheadOfMarker(STRAIGHT, along(780), along(750), ahead)!.cutDistanceM).toBeCloseTo(750, 0);
    // A sample a few meters back does not grow the line again.
    const back = routeAheadOfMarker(STRAIGHT, along(690), along(690), ahead)!;
    expect(back.cutDistanceM).toBeCloseTo(700, 0);
    expect(back.vehicleCutDistanceM).toBeCloseTo(700, 0);
  });

  it('without a vehicle position, keeps the last cut (or the whole route)', () => {
    expect(routeAheadOfMarker(STRAIGHT, null, null, null)!.coordinates).toEqual(STRAIGHT);
    const kept = routeAheadOfMarker(STRAIGHT, null, null, { cutDistanceM: 250, vehicleCutDistanceM: 300 })!;
    expect(kept.cutDistanceM).toBe(250);
    expect(kept.vehicleCutDistanceM).toBe(300);
    expect(routeAheadOfMarker(null, along(100), along(100), null)).toBeNull();
  });
});

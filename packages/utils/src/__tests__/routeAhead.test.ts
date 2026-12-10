// TG-69: the rider's map draws only what is left of a route, from the
// vehicle on. `routeAheadOf` decides where to cut; these tests pin that
// decision, including the two ways a naive "nearest point" cut misbehaves:
// it slides back with GPS noise, and it jumps ahead on a route that passes
// the same corner twice.

import { describe, expect, it } from 'vitest';
import { haversineDistance, routeAheadOf, routeAheadOfMarker, snapDriverToRoute, type GeoPoint } from '../geo';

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

// Two passes of a route closer together than the 50 m off-route limit (out
// and back on one avenue, a U around a narrow block): both are "where the
// vehicle is", so one sample cannot tell them apart. The way the vehicle
// moves does. (Review tg69-route-trim-r3, F1.)
describe('routeAheadOfMarker, passes close together', () => {
  /** North 200 m, across `sep` m, back south 200 m and on 600 m more. */
  const uTurn = (sep: number): GeoPoint[] => [xy(0, 0), xy(0, 200), xy(sep, 200), xy(sep, 0), xy(sep, -600)];

  /** Feeds samples one by one with the marker on each, as when its glide has
   *  ended, and returns what was drawn at each. */
  function drive(route: GeoPoint[], samples: GeoPoint[]) {
    let ahead: ReturnType<typeof routeAheadOfMarker> = null;
    return samples.map((p) => {
      ahead = routeAheadOfMarker(route, p, p, ahead)!;
      return { gapM: haversineDistance(ahead.coordinates[0]!, p), cutM: ahead.cutDistanceM, line: ahead.coordinates };
    });
  }

  /** Points every `stepM` along `route`, between two distances from its start. */
  function walk(route: GeoPoint[], fromM: number, toM: number, stepM: number): GeoPoint[] {
    const at = (m: number): GeoPoint => {
      let left = m;
      for (let i = 0; i < route.length - 1; i++) {
        const len = haversineDistance(route[i]!, route[i + 1]!);
        if (left <= len) {
          const t = left / len;
          return {
            latitude: route[i]!.latitude + t * (route[i + 1]!.latitude - route[i]!.latitude),
            longitude: route[i]!.longitude + t * (route[i + 1]!.longitude - route[i]!.longitude),
          };
        }
        left -= len;
      }
      return route[route.length - 1]!;
    };
    const out: GeoPoint[] = [];
    for (let m = fromM; m <= toM; m += stepM) out.push(at(m));
    return out;
  }

  /** The same GPS error on every run: normal, 5 m of standard deviation. */
  function gpsError(seed: number) {
    let s = seed;
    const uniform = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return (s + 1) / (2 ** 32 + 1);
    };
    return () => 5 * Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
  }

  it('positions lost around a U with sides 20 m apart: the line reaches the marker on the way back', () => {
    const route = uTurn(20);
    const seen = drive(route, [xy(0, 100), xy(20, 100), xy(20, 80), xy(20, 60), xy(20, 40), xy(20, -100)]);
    // Back on the second side for 40 m: the line starts under the vehicle.
    expect(seen[3]!.gapM).toBeLessThan(1);
    // The U is never drawn again, and the line goes on with the vehicle.
    for (const { gapM, line } of seen.slice(3)) {
      expect(gapM).toBeLessThan(1);
      for (const p of line) expect((p.longitude - LNG0) * M_PER_DEG_LNG).toBeGreaterThan(19);
    }
  });

  it.each([5, 10, 15, 20, 30, 40, 49])('sides %i m apart, wherever the positions were lost: caught up by the third sample once 35 m are driven', (sep) => {
    const route = uTurn(sep);
    const total = 200 + sep;
    for (const lastSeen of [20, 60, 100, 140, 180]) {
      for (const back of [10, 50, 100, 150, 190]) {
        for (const step of [5, 12, 20, 30]) {
          const resumed = walk(route, total + back, total + back + 240, step);
          const seen = drive(route, [xy(0, lastSeen), ...resumed]).slice(1);
          seen.forEach(({ gapM }, i) => {
            if (i >= 2 && i * step >= 36) expect(gapM, `last ${lastSeen}, back ${back}, step ${step}, sample ${i}`).toBeLessThan(1);
          });
        }
      }
    }
  });

  it('out and back on one line, wherever the positions were lost: caught up one sample later', () => {
    // The first position on the way back can look like progress on the way out.
    const route = uTurn(0);
    for (const lastSeen of [20, 60, 100, 140, 180]) {
      for (const back of [10, 50, 100, 150]) {
        for (const step of [5, 12, 20, 30]) {
          const seen = drive(route, [xy(0, lastSeen), ...walk(route, 200 + back, 440 + back, step)]).slice(1);
          seen.forEach(({ gapM }, i) => {
            if (i >= 3 && (i - 1) * step >= 36) expect(gapM, `last ${lastSeen}, back ${back}, step ${step}, sample ${i}`).toBeLessThan(1);
          });
        }
      }
    }
  });

  it.each([5, 10, 20, 30, 45])('sides %i m apart, no position lost: the line is under the vehicle all the way', (sep) => {
    const route = uTurn(sep);
    for (const step of [3, 11, 25]) {
      drive(route, walk(route, 0, 900, step)).forEach(({ gapM, cutM }, i) => {
        expect(gapM).toBeLessThan(sep + 1);
        // Never ahead of the vehicle by more than the turn itself.
        expect(cutM - i * step).toBeLessThan(sep + 1);
        expect(i * step - cutM).toBeLessThan(1);
      });
    }
  });

  // Seeds whose first swings look most like a drive along the other side.
  it.each([1, 8, 49, 196, 199, 253, 307])('a stopped vehicle with GPS noise between the two sides keeps its pass (seed %i)', (seed) => {
    const route = uTurn(20);
    const error = gpsError(seed);
    // 10 minutes at one sample every 3 s around the middle of the two sides.
    // As the map does, each sample is moved onto the nearest side first.
    const samples = Array.from({ length: 200 }, () => xy(error() < 0 ? 0 : 20, 100 + error()));
    const seen = drive(route, [xy(0, 100), ...samples, ...walk(route, 125, 190, 10)]);
    // One pass all along: no flicker, and no jump over the U.
    for (const { cutM } of seen.slice(0, 201)) expect(cutM).toBeLessThan(125);
    // It drives on north: still the first pass, the whole U ahead.
    expect(seen[seen.length - 1]!.cutM).toBeCloseTo(185, 0);
  });

  it('two GPS outliers in a row, on the other side and 26 m apart, are not a drive there (review F1, seed 962)', () => {
    const route = uTurn(20);
    const onMap = (p: GeoPoint): GeoPoint => {
      const snapped = snapDriverToRoute(p, route, 30);
      return snapped ? { latitude: snapped.latitude, longitude: snapped.longitude } : p;
    };
    // The reviewer's readings of a vehicle standing at (0, 100), moved onto the
    // nearest side by the map's own snap, and then one back on its side.
    const readings = [xy(5.143479, 98.996808), xy(14.970969, 118.020205), xy(11.373224, 92.144276), xy(0, 100)];
    const seen = drive(route, [xy(0, 100), ...readings.map(onMap)]);
    for (const { cutM } of seen) expect(cutM).toBeLessThan(150);
    // However long the one step is.
    for (const far of [30, 40, 44]) {
      for (const { cutM } of drive(route, [xy(0, 100), xy(20, 100), xy(20, 100 - far), xy(0, 100)])) {
        expect(cutM).toBeLessThan(150);
      }
    }
    // The same readings over and over, as a long stop could give them.
    const again = Array.from({ length: 30 }, () => readings.map(onMap)).flat();
    for (const { cutM } of drive(route, [xy(0, 100), ...again])) expect(cutM).toBeLessThan(150);
  });

  it.each<[string, Array<[number, number]>]>([
    ['one after the other', [[20, 113], [0, 110], [20, 105], [0, 92], [20, 78]]],
    ['the last ones on its side', [[20, 118], [20, 102], [20, 103], [20, 101], [20, 99], [0, 96], [0, 81]]],
    ['a few of each', [[20, 122], [0, 103], [20, 103], [20, 108], [0, 84], [0, 97], [20, 96], [20, 85]]],
    ['two runs on the other side', [[20, 118], [0, 88], [0, 88], [20, 110], [20, 88], [0, 99], [20, 78]]],
    ['32 m in two steps', [[20, 110], [20, 94], [20, 78], [0, 100]]],
    ['all on the other side, back and forth', [[20, 112], [20, 96], [20, 108], [20, 90], [20, 104], [20, 76]]],
  ])('8 m of GPS error on a stopped vehicle, readings on both sides: %s', (_name, readings) => {
    // A reading on its own side, behind the cut the error left, is not a drive
    // along the other one, and it ends what the readings before it suggested.
    const seen = drive(uTurn(20), [xy(0, 100), ...readings.map(([x, y]) => xy(x, y))]);
    for (const { cutM } of seen) expect(cutM).toBeLessThan(150);
  });

  it('a stopped vehicle with GPS noise keeps its pass, whatever the seed', () => {
    const route = uTurn(20);
    for (let seed = 900; seed < 1100; seed++) {
      const error = gpsError(seed);
      const samples = Array.from({ length: 12 }, () => {
        const p = xy(error(), 100 + error());
        const snapped = snapDriverToRoute(p, route, 30);
        return snapped ? { latitude: snapped.latitude, longitude: snapped.longitude } : p;
      });
      for (const { cutM } of drive(route, [xy(0, 100), ...samples, xy(0, 100)])) expect(cutM, `seed ${seed}`).toBeLessThan(150);
    }
  });

  it('driving the first side with the GPS on the other one does not jump the U', () => {
    const route = uTurn(20);
    // Every sample lands on the second side while the vehicle goes north.
    const seen = drive(route, [xy(0, 20), ...Array.from({ length: 8 }, (_, i) => xy(20, 40 + i * 15))]);
    seen.forEach(({ cutM }, i) => expect(cutM).toBeLessThan(21 + i * 15 + 5));
  });

  it('a corner next to a later pass: what the vehicle drives around it is not a lead there', () => {
    // South, then west; the route comes back west along the street 20 m north
    // of that one. Around the corner the GPS is on that street for a while.
    const route = [xy(0, 0), xy(0, -120), xy(-100, -120), xy(-100, -320), xy(60, -320), xy(60, -100), xy(-300, -100)];
    const seen = drive(route, [xy(0, -65), xy(0, -88), xy(12, -100), xy(20, -100), xy(0, -107), xy(-21, -100), xy(-44, -120)]);
    for (const { cutM } of seen) expect(cutM).toBeLessThan(170);
  });

  it('a hop across a corner of the later pass counts for what the vehicle moved', () => {
    // West along one street; the later pass comes along the next one, 20 m
    // north, and turns south across it. One sample off to the turn is not
    // 50 m driven there.
    const route = [xy(0, 0), xy(-260, 0), xy(-260, -100), xy(-40, -100), xy(-40, 20), xy(-220, 20), xy(-220, -300)];
    const seen = drive(route, [xy(-167, 0), xy(-180, 20), xy(-197, 0), xy(-196, 0), xy(-201, 0), xy(-220, -13), xy(-205, 0)]);
    for (const { cutM } of seen) expect(cutM).toBeLessThan(230);
  });

  it('the GPS on the next street, 20 m away and the same way, for 80 m does not jump the block', () => {
    const route = [xy(0, 0), xy(0, 300), xy(20, 300), xy(20, 0), xy(40, 0), xy(40, 900)];
    // The same shape with the third pass 20 m from the first.
    const sameWay = route.map((p) => ({ ...p, longitude: LNG0 + (p.longitude - LNG0) / 2 }));
    const seen = drive(sameWay, [xy(0, 80), xy(20, 100), xy(20, 120), xy(20, 140), xy(20, 160), xy(20, 180), xy(0, 200)]);
    expect(seen[seen.length - 1]!.cutM).toBeCloseTo(200, 0);
  });

  it('a later pass in the same direction, 40 m to the side, is caught up too', () => {
    // North, back south 20 m to the east, north again 20 m further east.
    const route = [xy(0, 0), xy(0, 300), xy(20, 300), xy(20, 0), xy(40, 0), xy(40, 900)];
    const seen = drive(route, [xy(0, 50), ...Array.from({ length: 10 }, (_, i) => xy(40, 60 + i * 15))]);
    for (const { gapM } of seen.slice(5)) expect(gapM).toBeLessThan(1);
  });

  it('a figure eight: each lobe stays ahead until driven, and one driven without positions is left behind', () => {
    // Through (0,0) heading north-east, around the right lobe, through (0,0)
    // again heading north-west, around the left lobe, and out to the south.
    const eight = [xy(-150, -150), xy(150, 150), xy(150, -150), xy(-150, 150), xy(-300, 0), xy(-300, -600)];
    const second = haversineDistance(eight[0]!, eight[1]!) + 300 + haversineDistance(xy(150, -150), xy(0, 0));
    for (const step of [4, 15, 35]) {
      drive(eight, walk(eight, 0, 1400, step)).forEach(({ gapM, cutM }, i) => {
        expect(gapM).toBeLessThan(1);
        expect(Math.abs(cutM - i * step)).toBeLessThan(1);
      });
    }
    // Positions lost from just before the crossing to just after it, one lobe
    // later.
    const resumed = drive(eight, [xy(-20, -20), ...walk(eight, second + 10, second + 200, 10)]).slice(1);
    for (const { gapM } of resumed.slice(4)) expect(gapM).toBeLessThan(1);
  });

  it('the same sample again (the marker gliding to it) is not new evidence', () => {
    const route = uTurn(20);
    let ahead = routeAheadOfMarker(route, xy(0, 100), xy(0, 100), null)!;
    for (let i = 0; i <= 60; i++) ahead = routeAheadOfMarker(route, xy(i / 3, 100), xy(20, 100), ahead)!;
    for (let i = 0; i <= 60; i++) ahead = routeAheadOfMarker(route, xy(20, 100 - i / 6), xy(20, 90), ahead)!;
    expect(ahead.vehicleCutDistanceM).toBeCloseTo(100, 0);
  });

  it('once the later pass is confirmed, the glide to the vehicle never shows the first one', () => {
    const route = uTurn(20);
    let ahead = routeAheadOfMarker(route, xy(0, 100), xy(0, 100), null)!;
    ahead = routeAheadOfMarker(route, xy(20, 100), xy(20, 100), ahead)!;
    // 60 m in one sample; the marker starts its glide where it was.
    for (let y = 100; y >= 40; y -= 2) {
      ahead = routeAheadOfMarker(route, xy(20, y), xy(20, 40), ahead)!;
      expect(haversineDistance(ahead.coordinates[0]!, xy(20, y))).toBeLessThan(1);
    }
    expect(ahead.vehicleCutDistanceM).toBeCloseTo(380, 0);
  });
});

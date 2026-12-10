// TG-69: the rider's map draws only what is left of a route, from the vehicle
// on. `followRoute` finds where the vehicle is from its positions and
// `routeAheadOf` gives the line to draw.
//
// Where a route passes next to itself, three reviews found a way for GPS error
// to hide road that was still ahead. The rule now is one, and the property tests
// below hold it on random drives: road already driven may be drawn for a while,
// road ahead is never missing.

import { describe, expect, it } from 'vitest';
import { haversineDistance, snapDriverToRoute, type GeoPoint } from '../geo';
import { followRoute, routeAheadOf, type RouteProgress } from '../routeAhead';

const LAT = 23.1352;
const LNG0 = -82.37;
// Meters per degree on the sphere haversineDistance uses.
const M_PER_DEG_LAT = (6_371_000 * Math.PI) / 180;
const M_PER_DEG_LNG = M_PER_DEG_LAT * Math.cos((LAT * Math.PI) / 180);

/** A point `east` and `north` meters from a corner in Havana. */
const xy = (east: number, north: number): GeoPoint => ({
  latitude: LAT + north / M_PER_DEG_LAT,
  longitude: LNG0 + east / M_PER_DEG_LNG,
});
const lengthOf = (route: GeoPoint[]) => route.slice(1).reduce((m, p, i) => m + haversineDistance(route[i]!, p), 0);
/** The point `m` meters along a route. */
function at(route: GeoPoint[], m: number): GeoPoint {
  let left = m;
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i]!;
    const b = route[i + 1]!;
    const len = haversineDistance(a, b);
    if (left <= len && len > 0) {
      const t = left / len;
      return { latitude: a.latitude + t * (b.latitude - a.latitude), longitude: a.longitude + t * (b.longitude - a.longitude) };
    }
    left -= len;
  }
  return route[route.length - 1]!;
}
/** The cut after each position, one after the other. */
function cuts(route: GeoPoint[], positions: Array<GeoPoint | null>): number[] {
  let progress: RouteProgress | null = null;
  return positions.map((p) => (progress = followRoute(route, p, progress)!).cutM);
}
/** The line drawn at a position, with the marker on it. */
const lineAt = (route: GeoPoint[], position: GeoPoint) => routeAheadOf(route, followRoute(route, position), position, position)!;

/** Due east, a point every 100 m, 1 km. */
const STRAIGHT = Array.from({ length: 11 }, (_, i) => xy(i * 100, 0));
/** Around a block and back through the starting corner, then 1 km south: the
 *  second pass through the corner is 1200 m along. */
const LOOP = [xy(0, 0), xy(300, 0), xy(300, 300), xy(0, 300), xy(0, 0), xy(0, -1000)];
/** North 200 m, `sep` m east, back south 200 m and on 600 m more. */
const uTurn = (sep: number) => [xy(0, 0), xy(0, 200), xy(sep, 200), xy(sep, 0), xy(sep, -600)];

describe('the line to draw', () => {
  it('starts at the vehicle and goes to the end', () => {
    const line = lineAt(STRAIGHT, xy(450, 12));
    expect(haversineDistance(line[0]!, xy(450, 0))).toBeLessThan(1);
    expect(line.slice(1)).toEqual(STRAIGHT.slice(5));
    // Exactly on a point of the route: that point once.
    expect(lineAt(STRAIGHT, STRAIGHT[5]!)).toHaveLength(6);
  });

  it('is the whole route before the vehicle gets to it, and one point at the end', () => {
    expect(lineAt(STRAIGHT, xy(-20, 0))).toEqual(STRAIGHT);
    expect(routeAheadOf(STRAIGHT, null)).toEqual(STRAIGHT);
    expect(lineAt(STRAIGHT, xy(1015, 0))).toEqual([STRAIGHT[10]]);
  });

  it('follows the vehicle without jumps, and stays where it was while the vehicle is off the route', () => {
    const along = Array.from({ length: 300 }, (_, i) => xy(i * 3, 0));
    cuts(STRAIGHT, along).forEach((cut, i) => expect(Math.abs(cut - i * 3)).toBeLessThan(1));
    const seen = cuts(STRAIGHT, [xy(320, 0), xy(400, 200), null, xy(500, 0)]);
    expect(seen.map(Math.round)).toEqual([320, 320, 320, 500]);
  });

  it('a vehicle that turns back has that road ahead again', () => {
    const [, , back, again] = cuts(STRAIGHT, [xy(600, 0), xy(700, 0), xy(500, 0), xy(560, 0)]);
    expect(back).toBeCloseTo(500, 0);
    expect(again).toBeCloseTo(560, 0);
  });

  it('ignores points that are not coordinates and needs two to make a line', () => {
    const dirty = [STRAIGHT[0]!, { latitude: Number.NaN, longitude: LNG0 }, {} as GeoPoint, STRAIGHT[1]!];
    expect(lineAt(dirty, STRAIGHT[0]!)).toEqual([STRAIGHT[0], STRAIGHT[1]]);
    for (const none of [null, undefined, [], [STRAIGHT[0]!]]) {
      expect(followRoute(none, STRAIGHT[0]!)).toBeNull();
      expect(routeAheadOf(none, null)).toBeNull();
    }
    expect(followRoute(STRAIGHT, { latitude: Number.NaN, longitude: 0 })!.cutM).toBe(0);
  });
});

describe('under the marker while it glides', () => {
  it('starts where the marker is at every frame, never past the vehicle', () => {
    const before = followRoute(STRAIGHT, xy(300, 0));
    const now = followRoute(STRAIGHT, xy(700, 0), before);
    for (const m of [300, 400, 555, 700]) {
      expect(haversineDistance(routeAheadOf(STRAIGHT, now, xy(m, 0), xy(700, 0))![0]!, xy(m, 0))).toBeLessThan(1);
    }
    expect(haversineDistance(routeAheadOf(STRAIGHT, now, xy(760, 0), xy(700, 0))![0]!, xy(700, 0))).toBeLessThan(1);
  });

  it.each([10, 60])('a marker still %i m behind a refetched route does not cut it at a later pass (first review, F2)', (behind) => {
    // The route starts where the vehicle is and passes by the marker 1 km later.
    const fresh = [xy(behind, 0), xy(300, 0), xy(300, 300), xy(0, 300), xy(0, 0), xy(0, -1000)];
    const progress = followRoute(fresh, xy(behind, 0));
    for (const t of [0, 0.5, 1]) expect(routeAheadOf(fresh, progress, xy(behind * t, 0), xy(behind, 0))).toEqual(fresh);
  });

  it('after positions were lost around a block, the glide does not show the block (first review, F1)', () => {
    const progress = followRoute(LOOP, xy(0, -100), followRoute(LOOP, xy(0, 0)));
    expect(progress!.cutM).toBeCloseTo(1300, 0);
    for (const south of [0, 25, 60, 100]) {
      const line = routeAheadOf(LOOP, progress, xy(0, -south), xy(0, -100))!;
      expect(haversineDistance(line[0]!, xy(0, -south))).toBeLessThan(1);
      expect(line).toHaveLength(2);
    }
  });
});

describe('a route that passes next to itself', () => {
  it('at a corner it goes through twice, the block stays ahead until it is driven', () => {
    expect(lineAt(LOOP, xy(0, 4))).toHaveLength(LOOP.length);
    const drive = Array.from({ length: 110 }, (_, i) => i * 20);
    cuts(LOOP, drive.map((m) => at(LOOP, m))).forEach((cut, i) => expect(Math.abs(cut - drive[i]!)).toBeLessThan(1));
  });

  it('a shortcut that rejoins the route further along is cut there', () => {
    const wide = [xy(0, 0), xy(0, 400), xy(200, 400), xy(200, 0), xy(200, -600)];
    expect(cuts(wide, [xy(0, 0), xy(200, -100)])[1]).toBeCloseTo(1100, 0);
  });

  it('positions lost around a U 20 m wide: driven road stays for a while, and then it catches up (third review, round 1)', () => {
    const route = uTurn(20);
    const seen = cuts(route, [xy(0, 100), xy(20, 100), xy(20, 80), xy(20, 60), xy(20, 40), xy(20, -100), xy(20, -120)]);
    // Next to the first side the vehicle could still be on it.
    for (const cut of seen.slice(0, 5)) expect(cut).toBeLessThanOrEqual(101);
    expect(seen.slice(5).map(Math.round)).toEqual([520, 540]);
  });

  // A vehicle standing at (0, 100). In each one the cut used to jump over the U.
  it.each<[string, Array<[number, number]>]>([
    ['third review, round 2 (seed 962)', [[5.143479, 98.996808], [14.970969, 118.020205], [11.373224, 92.144276]]],
    ['fourth review', [[0, 100], [16, 122], [18, 103], [13, 112], [16, 81]]],
  ])('GPS error on a stopped vehicle does not hide the U: %s', (_name, readings) => {
    const route = uTurn(20);
    const good: Array<[number, number]> = [[0, 100], [0, 120], [0, 140], [0, 160]];
    const raw = [...readings, ...good].map(([x, y]) => xy(x, y));
    // The map's own snap first moves some of them to the other side.
    const snapped = raw.map((p) => snapDriverToRoute(p, route, 30) ?? p);
    for (const positions of [raw, snapped]) {
      const seen = cuts(route, [xy(0, 100), ...positions]);
      for (const cut of seen) expect(cut).toBeLessThan(165);
      expect(seen.slice(-3).map(Math.round)).toEqual([120, 140, 160]);
    }
  });

  it('a wrong position far from the vehicle is undone by the next good one, however many there were', () => {
    // 45 m of error: the first side is out of reach and the other one is not.
    const route = uTurn(20);
    const wrong = Array.from({ length: 40 }, (_, i) => xy(45, 100 + (i % 5)));
    const seen = cuts(route, [xy(0, 100), ...wrong, xy(0, 100), xy(0, 130)]);
    expect(seen[1]).toBeGreaterThan(300);
    expect(seen.slice(-2).map(Math.round)).toEqual([100, 130]);
  });

  it('a wrong position does not send the next good one further on either', () => {
    // Streets close together. The vehicle turns a corner while one position is
    // 100 m off, so the next good one is not next to the last good one: it goes
    // on from there, not from the wrong place.
    const route = [[0, 0], [-124, 0], [-124, -108], [-54, -108], [-54, 1], [17, 1], [17, 108], [-80, 108], [-80, 24], [40, 24], [40, -89]]
      .map(([x, y]) => xy(x!, y!));
    const driven = [0, 35, 70, 105, 140, 175, 210, 240, 256, 267, 289, 316, 369];
    const seen = cuts(route, [...driven.map((m) => at(route, m)), xy(5, 84), xy(13, 2)]);
    expect(Math.round(seen[driven.length - 1]!)).toBe(369);
    expect(Math.abs(seen[driven.length + 1]! - 478)).toBeLessThan(5);
  });

  it('a wrong first position does not hide the road ahead', () => {
    // At the pickup, the GPS first says 62 m to the side: next to the way back.
    const route = [xy(0, 0), xy(0, 300), xy(30, 300), xy(30, -400)];
    const seen = cuts(route, [xy(62, 10), xy(0, 5), xy(0, 20), xy(0, 40)]);
    expect(seen.slice(1).map(Math.round)).toEqual([5, 20, 40]);
  });

  it('driving past the place where positions were lost, much later, does not bring the road since then back', () => {
    // Around a block and on across its start; the first two sides without positions.
    const route = [xy(0, 0), xy(0, 600), xy(600, 600), xy(600, 0), xy(-900, 0)];
    const drive = Array.from({ length: 220 }, (_, i) => i * 15).filter((m) => m <= 100 || m >= 700);
    const driven = cuts(route, drive.map((m) => at(route, m))).map((cut, i) => drive[i]! - cut);
    expect(Math.max(...driven)).toBeLessThan(60);
  });

  it.each([0, 10, 20, 34])('up an avenue and back, %i m apart: driven road is gone 250 m after the turn at most', (sep) => {
    const route = [xy(0, 0), xy(0, 800), xy(sep, 800), xy(sep, 0), xy(sep, -600)];
    const turn = 800 + sep;
    const drive = Array.from({ length: 140 }, (_, i) => i * 13);
    const behind = (seen: number[], places: number[]) =>
      Math.max(0, ...seen.map((cut, i) => (places[i]! - cut > 1 ? places[i]! - turn : 0)));
    expect(behind(cuts(route, drive.map((m) => at(route, m))), drive)).toBeLessThan(140);
    // No positions from 100 m before the turn to 50 m after it.
    const lost = drive.filter((m) => m < 700 || m > turn + 50);
    expect(behind(cuts(route, lost.map((m) => at(route, m))), lost)).toBeLessThan(260);
  });
});

describe('road ahead is never missing (property)', () => {
  function random(seed: number) {
    let s = seed;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
  }
  /** A U, a block, a figure eight, a street out and back, or streets at random. */
  function randomRoute(r: () => number, minSideM = 60): GeoPoint[] {
    const w = r() * 80;
    const h = minSideM + r() * 340;
    const kind = Math.floor(r() * 5);
    if (kind === 0) return [xy(0, 0), xy(0, h), xy(w, h), xy(w, 0), xy(w, -500)];
    if (kind === 1) return [xy(0, 0), xy(h, 0), xy(h, h), xy(0, h), xy(0, 0), xy(-w, -500)];
    if (kind === 2) return [xy(-h, -h), xy(h, h), xy(h, -h), xy(-h, h), xy(-2 * h, 0), xy(-2 * h, -500)];
    if (kind === 3) return [xy(0, 0), xy(0, h), xy(0, 0), xy(w, 0), xy(w, h), xy(500, h)];
    const points = [xy(0, 0)];
    let [x, y, dir] = [0, 0, Math.floor(r() * 4)];
    for (let i = 0; i < 12; i++) {
      const len = 40 + r() * 100;
      x += [0, len, 0, -len][dir]!;
      y += [len, 0, -len, 0][dir]!;
      points.push(xy(x, y));
      dir = (dir + (r() < 0.4 ? 1 : r() < 0.7 ? 3 : 0)) % 4;
    }
    return points;
  }
  /** A drive along the route with stops; unless `steady`, also with sparse
   *  samples and stretches without any. */
  function randomDrive(r: () => number, route: GeoPoint[], steady = false): number[] {
    const total = lengthOf(route);
    const step = 5 + r() * (steady ? 25 : 60);
    const places: number[] = [];
    for (let m = 0; m < total; m += step * r() * 2) {
      const stop = r() < 0.06 ? 12 : 1;
      for (let k = 0; k < stop; k++) places.push(m);
      if (!steady && r() < 0.04) m += r() * 400;
    }
    return places;
  }
  /** An error of up to `maxM`, in any direction. */
  function withError(r: () => number, p: GeoPoint, minM: number, maxM: number): GeoPoint {
    const m = minM + r() * (maxM - minM);
    const a = r() * 2 * Math.PI;
    return { latitude: p.latitude + (m * Math.sin(a)) / M_PER_DEG_LAT, longitude: p.longitude + (m * Math.cos(a)) / M_PER_DEG_LNG };
  }

  /** The most road ahead that was missing on a drive (only where `counts`). */
  const mostMissing = (seen: number[], places: number[], counts: (i: number) => boolean = () => true) =>
    seen.reduce((most, cut, i) => (counts(i) ? Math.max(most, cut - places[i]!) : most), 0);

  it('with up to 30 m of GPS error, the cut never passes the vehicle by more than the error', () => {
    let worst = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const r = random(seed);
      const route = randomRoute(r);
      const drive = randomDrive(r, route);
      const missing = mostMissing(cuts(route, drive.map((m) => withError(r, at(route, m), 0, 30))), drive);
      // Around a corner, 30 m of straight error are at most 30·√2 m of road.
      expect(missing, `seed ${seed}`).toBeLessThan(30 * Math.SQRT2 + 0.5);
      worst = Math.max(worst, missing);
    }
    expect(worst).toBeGreaterThan(20); // the error was really there
  }, 30_000);

  // Not on a street shorter than the error, nor when other positions were lost
  // with it: there it can take some 50 m more of driving.
  it('nor after a position up to 120 m wrong, once the next good one arrives', () => {
    let wrongOnes = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const r = random(seed);
      const route = randomRoute(r, 100);
      const drive = randomDrive(r, route, true);
      const wrong = drive.map((_, i) => (i === 0 ? r() < 0.5 : i % 3 === 2 && r() < 0.15));
      wrongOnes += wrong.filter(Boolean).length;
      const seen = cuts(route, drive.map((m, i) => (wrong[i] ? withError(r, at(route, m), 35, 120) : withError(r, at(route, m), 0, 15))));
      expect(mostMissing(seen, drive, (i) => !wrong[i]), `seed ${seed}`).toBeLessThan(60);
    }
    expect(wrongOnes).toBeGreaterThan(1000);
  }, 30_000);

  it('nor for long after many wrong positions in a row', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = random(seed);
      const route = uTurn(r() * 80);
      const place = 20 + r() * 160;
      const wrong = Array.from({ length: 1 + Math.floor(r() * 30) }, () => withError(r, at(route, place), 0, 120));
      const after = Array.from({ length: 40 }, (_, i) => place + i * 10);
      const seen = cuts(route, [at(route, place), ...wrong, ...after.map((m) => at(route, m))]).slice(1 + wrong.length);
      expect(mostMissing(seen, after, (i) => i >= 20), `seed ${seed}`).toBeLessThan(1);
    }
  }, 30_000);

  it('where the passes are more than 35 m apart, the line starts at the vehicle all the way', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const r = random(seed);
      const route = uTurn(36 + r() * 60);
      const drive: number[] = [];
      for (let m = 0; m < 900; m += 5 + r() * 40) drive.push(m);
      const off = cuts(route, drive.map((m) => at(route, m))).map((cut, i) => Math.abs(cut - drive[i]!));
      expect(Math.max(...off), `seed ${seed}`).toBeLessThan(1);
    }
  });
});

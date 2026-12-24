// The route the map draws: what is left of it, from where the vehicle is (T1).

import { describe, expect, it } from 'vitest';
import { haversineDistance } from '@tricigo/utils';
import { bearingOnPath, joinedTo, pathAhead, placeOnPath, pointOnPath, routePath, type RoutePath } from '../path';

// 100 m of latitude, and 100 m of longitude at 23.13°.
const LAT = 100 / 111_194.9;
const LNG = LAT / Math.cos((23.13 * Math.PI) / 180);
const at = (east: number, north: number) => ({ latitude: 23.13 + north * LAT, longitude: -82.38 + east * LNG });

/** 300 m east, a corner, 200 m north. */
const corner = routePath([at(0, 0), at(1, 0), at(3, 0), at(3, 2)])!;

describe('routePath', () => {
  it('measures the line and skips repeated and unusable points', () => {
    expect(corner.lengthM).toBeCloseTo(500, 0);
    const dirty = routePath([at(0, 0), at(0, 0), { latitude: NaN, longitude: 1 }, { latitude: 0, longitude: 0 }, at(1, 0)])!;
    expect(dirty.points).toEqual([at(0, 0), at(1, 0)]);
    expect(dirty.at[1]).toBeCloseTo(100, 0);
  });

  it('is no path with fewer than two different points', () => {
    expect(routePath([])).toBeNull();
    expect(routePath([at(0, 0), at(0, 0)])).toBeNull();
  });
});

describe('what is left of the route', () => {
  it('starts where the vehicle is and keeps every corner ahead', () => {
    const ahead = pathAhead(corner, 250);
    expect(ahead).toHaveLength(3);
    expect(haversineDistance(ahead[0]!, at(2.5, 0))).toBeLessThan(1);
    expect(ahead.slice(1)).toEqual([at(3, 0), at(3, 2)]);
  });

  it('drops the corner once it is behind', () => {
    const ahead = pathAhead(corner, 400);
    expect(ahead).toHaveLength(2);
    expect(haversineDistance(ahead[0]!, at(3, 1))).toBeLessThan(1);
  });

  it('is the whole route before it starts and only its end after it', () => {
    expect(pathAhead(corner, -20)).toEqual(corner.points);
    expect(pathAhead(corner, 900)).toEqual([at(3, 2)]);
  });
});

describe('the way the route goes', () => {
  it('is the street of the vehicle, and turns gradually at the corner', () => {
    expect(bearingOnPath(corner, 100)).toBeCloseTo(90, 0);
    expect(bearingOnPath(corner, 420)).toBeCloseTo(0, 0);
    const turning = bearingOnPath(corner, 296);
    expect(turning).toBeGreaterThan(20);
    expect(turning).toBeLessThan(70);
  });

  it('keeps the last street at the very end', () => {
    expect(bearingOnPath(corner, corner.lengthM)).toBeCloseTo(0, 0);
    expect(bearingOnPath(corner, corner.lengthM + 50)).toBeCloseTo(0, 0);
  });
});

describe('placeOnPath', () => {
  it('says how far along and how far off the route a position is', () => {
    const place = placeOnPath(corner, at(1.5, 0.12));
    expect(place.alongM).toBeCloseTo(150, 0);
    expect(place.offM).toBeCloseTo(12, 0);
  });

  it('stays on its pass of a street the route uses twice', () => {
    // Out 300 m to a stop, back the same way, and on to the south.
    const outAndBack = routePath([at(0, 0), at(3, 0), at(0, 0), at(0, -2)])!;
    const onTheWayBack = placeOnPath(outAndBack, at(1, 0.03), 480);
    expect(onTheWayBack.alongM).toBeCloseTo(500, 0);
    const onTheWayOut = placeOnPath(outAndBack, at(1, 0.03), 80);
    expect(onTheWayOut.alongM).toBeCloseTo(100, 0);
  });

  it('follows a vehicle that skipped far ahead on the route', () => {
    expect(placeOnPath(corner, at(3, 1.5), 20).alongM).toBeCloseTo(450, 0);
  });
});

describe('joinedTo', () => {
  const ends = (path: RoutePath) => [path.points[0]!, path.points[path.points.length - 1]!] as const;

  it('takes the line to the pins: the router stops at the nearest street', () => {
    const joined = joinedTo(at(-0.2, 0.3), corner.points, at(3.4, 2));
    expect(joined[0]).toEqual(at(-0.2, 0.3));
    expect(joined[joined.length - 1]).toEqual(at(3.4, 2));
    expect(joined.slice(1, -1)).toEqual(corner.points);
  });

  it('adds nothing when the ends are already on the pins, or there is no route', () => {
    const [start, end] = ends(corner);
    expect(joinedTo(start, corner.points, end)).toEqual(corner.points);
    expect(joinedTo(null, corner.points, null)).toEqual(corner.points);
    expect(joinedTo(start, [], end)).toEqual([]);
  });

});

it('pointOnPath walks the line', () => {
  expect(haversineDistance(pointOnPath(corner, 300), at(3, 0))).toBeLessThan(0.1);
  expect(haversineDistance(pointOnPath(corner, 450), at(3, 1.5))).toBeLessThan(0.1);
});

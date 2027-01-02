// TG-78: one measurement of the leg the driver is on, read by the whole trip screen.
import { describe, expect, it } from 'vitest';
import {
  LEG_ESTIMATE_SPEED_MPS,
  estimateLeg,
  isSamePoint,
  legMinutes,
  measureLegAlongRoute,
  navigationLegFor,
  tripLegFor,
} from '../tripLeg';
import { haversineDistance } from '../geo';

// A straight east–west route at latitude 23.13: 0.001° of longitude is ≈ 102.4 m here.
const ROUTE: [number, number][] = [
  [23.13, -82.38],
  [23.13, -82.379],
  [23.13, -82.378],
  [23.13, -82.377],
  [23.13, -82.376],
];
const routeLength = (() => {
  let m = 0;
  for (let i = 0; i < ROUTE.length - 1; i++) {
    m += haversineDistance(
      { latitude: ROUTE[i]![0], longitude: ROUTE[i]![1] },
      { latitude: ROUTE[i + 1]![0], longitude: ROUTE[i + 1]![1] },
    );
  }
  return m;
})();

describe('tripLegFor — the point the distances are measured to', () => {
  it('is the pickup until the arrival is marked there', () => {
    expect(tripLegFor('accepted')).toBe('pickup');
    expect(tripLegFor('driver_en_route')).toBe('pickup');
  });

  it('is the destination during the trip', () => {
    expect(tripLegFor('in_progress')).toBe('dropoff');
  });

  it('is none once at a point, and on a closed or unknown ride', () => {
    for (const status of ['arrived_at_pickup', 'arrived_at_destination', 'completed', 'canceled', 'searching', '', null, undefined]) {
      expect(tripLegFor(status)).toBeNull();
    }
  });
});

describe('navigationLegFor — where the in-app navigation may go', () => {
  it('goes to the pickup while heading there', () => {
    expect(navigationLegFor('accepted')).toBe('pickup');
    expect(navigationLegFor('driver_en_route')).toBe('pickup');
  });

  it('goes to the destination from the pickup on (a preview while waiting there)', () => {
    expect(navigationLegFor('arrived_at_pickup')).toBe('dropoff');
    expect(navigationLegFor('in_progress')).toBe('dropoff');
  });

  it('goes nowhere at the destination or after', () => {
    for (const status of ['arrived_at_destination', 'completed', 'canceled', null, undefined]) {
      expect(navigationLegFor(status)).toBeNull();
    }
  });
});

describe('measureLegAlongRoute — what is left along the navigation route', () => {
  it('measures from the driver projected on the route, not in a straight line', () => {
    // A quarter of the way along, on the line.
    const m = measureLegAlongRoute({ latitude: 23.13, longitude: -82.379 }, ROUTE, 240)!;
    expect(m.source).toBe('route');
    expect(m.distanceM).toBeGreaterThan(routeLength * 0.74);
    expect(m.distanceM).toBeLessThan(routeLength * 0.76);
    expect(m.alongM).toBeGreaterThan(routeLength * 0.24);
    // The route's time scaled to what is left.
    expect(m.durationS).toBeGreaterThan(240 * 0.74);
    expect(m.durationS).toBeLessThan(240 * 0.76);
  });

  it('beside the route, the way back to it counts too, like the estimate counts a straight line', () => {
    // A quarter of the way along, 20 m north of the line.
    const driver = { latitude: 23.13018, longitude: -82.379 };
    const back = haversineDistance(driver, { latitude: 23.13, longitude: -82.379 });
    const m = measureLegAlongRoute(driver, ROUTE, 240)!;
    expect(back).toBeGreaterThan(19.9);
    expect(back).toBeLessThan(20.1);
    expect(m.distanceM).toBeCloseTo(routeLength * 0.75 + back * 1.3, -1);
    expect(m.durationS).toBeCloseTo(240 * 0.75 + (back * 1.3) / LEG_ESTIMATE_SPEED_MPS, -1);
  });

  it('800 m beside the end (a misplaced pin, a reroute that failed): not «0 m»', () => {
    const end = { latitude: 23.13, longitude: -82.376 };
    const driver = { latitude: 23.13 + 800 / 111_195, longitude: -82.376 };
    const back = haversineDistance(driver, end);
    const m = measureLegAlongRoute(driver, ROUTE, 120)!;
    expect(m.alongM).toBeCloseTo(routeLength, 0);
    expect(m.distanceM).toBe(Math.round(back * 1.3));
    expect(m.distanceM).toBeGreaterThan(1000);
    expect(m.durationS).toBe(Math.round((back * 1.3) / LEG_ESTIMATE_SPEED_MPS));
  });

  // TG-403: the route stops on the road; a pin inside a block, a park or a hotel's grounds is past it.
  it('a pin off the road: the last stretch to the pin counts, and it is never less than the straight line', () => {
    const roadEnd = { latitude: 23.13, longitude: -82.376 };
    const pin = { latitude: 23.13 + 150 / 111_195, longitude: -82.376 };
    const gap = haversineDistance(roadEnd, pin);
    expect(gap).toBeGreaterThan(149);
    // 40 m before the end of the road: 40 m of road and the 150 m off it, not «40 m».
    const driver = { latitude: 23.13, longitude: -82.376 - 40 / (111_195 * Math.cos((23.13 * Math.PI) / 180)) };
    const m = measureLegAlongRoute(driver, ROUTE, 120, {}, pin)!;
    expect(m.distanceM).toBeCloseTo(40 + gap * 1.3, -1);
    expect(m.durationS).toBeCloseTo(120 * (40 / routeLength) + (gap * 1.3) / LEG_ESTIMATE_SPEED_MPS, -1);
    for (const along of [0, 0.001, 0.002, 0.003, 0.004]) {
      const at = { latitude: 23.13, longitude: -82.38 + along };
      expect(measureLegAlongRoute(at, ROUTE, 120, {}, pin)!.distanceM).toBeGreaterThanOrEqual(Math.floor(haversineDistance(at, pin)));
    }
    // At the end of the road it is what the estimate says from there: the number does not jump when the navigation ends.
    expect(measureLegAlongRoute(roadEnd, ROUTE, 120, {}, pin)!.distanceM).toBe(estimateLeg(roadEnd, pin)!.distanceM);
  });

  it('off the road, on the way into the grounds of the pin, it only goes down', () => {
    // He turns in 40 m before the end of the road, towards a pin 195 m from it.
    const turnIn = { latitude: 23.13, longitude: -82.376 - 40 / (111_195 * Math.cos((23.13 * Math.PI) / 180)) };
    const pin = { latitude: 23.13 + 195 / 111_195, longitude: -82.376 };
    const on = (k: number) => ({ latitude: turnIn.latitude + (pin.latitude - turnIn.latitude) * k, longitude: turnIn.longitude + (pin.longitude - turnIn.longitude) * k });
    const left = [0, 0.25, 0.5, 0.75, 1].map((k) => measureLegAlongRoute(on(k), ROUTE, 120, {}, pin)!.distanceM);
    // It used to add the way back to the road and the way in again, so it grew: 293, 370, 423, 468, 507.
    for (let i = 1; i < left.length; i++) expect(left[i]!).toBeLessThan(left[i - 1]!);
    expect(left.at(-1)).toBe(0);
    [0, 0.25, 0.5, 0.75].forEach((k, i) => expect(left[i]!).toBeGreaterThanOrEqual(Math.floor(haversineDistance(on(k), pin))));
    // With a stop still to make, the way goes back to the road first.
    expect(measureLegAlongRoute(on(0.5), ROUTE, 120, {}, pin, false)!.distanceM).toBeGreaterThan(left[2]!);
  });

  // Every fix of a phone on the way, 5 or 10 m apart: wherever he leaves the road, wherever the pin is.
  describe.each([5, 10])('leaving the road for the pin, a position every %d m', (every) => {
    const M_LNG = 111_195 * Math.cos((23.13 * Math.PI) / 180);
    /** x metres east of the end of the road, y north of it. */
    const point = (x: number, y: number) => ({ latitude: 23.13 + y / 111_195, longitude: -82.376 + x / M_LNG });
    const walk = (from: { x: number; y: number }, to: { x: number; y: number }, forStop = true) => {
      const pin = point(to.x, to.y);
      const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / every);
      return Array.from({ length: steps + 1 }, (_, i) => {
        const at = point(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
        return { straightM: haversineDistance(at, pin), ...measureLegAlongRoute(at, ROUTE, 120, {}, pin, forStop)! };
      });
    };
    it.each([
      ['a pin past the end, leaving 40 m before it', -40, 0, 195],
      ['leaving at the end itself', 0, 0, 195],
      ['leaving 150 m before the end', -150, 0, 195],
      ['a pin beside the road, leaving 60 m before it', -160, -100, 120],
      ['a pin past the end and to the side', -30, 80, 60],
      ['a pin close to the road', -50, -10, 25],
    ])('%s: it only goes down, with no jump, never under the straight line', (_name, leavesAt, x, y) => {
      const read = walk({ x: leavesAt, y: 0 }, { x, y });
      for (let i = 1; i < read.length; i++) {
        const drop = read[i - 1]!.distanceM - read[i]!.distanceM;
        expect(drop, `${read[i - 1]!.distanceM} → ${read[i]!.distanceM}`).toBeGreaterThanOrEqual(0);
        // No step takes off a hundred metres at once: at most what the road left was worth per metre, less than 3.
        expect(drop, `${read[i - 1]!.distanceM} → ${read[i]!.distanceM}`).toBeLessThanOrEqual(every * 3);
        expect(read[i]!.durationS).toBeLessThanOrEqual(read[i - 1]!.durationS);
      }
      for (const { distanceM, straightM } of read) expect(distanceM).toBeGreaterThanOrEqual(Math.floor(straightM));
      expect(read.at(-1)!.distanceM).toBe(0);
    });
    it('on another pass of the route than the one he is measured on, he has not left the road', () => {
      // Out 200 m and back by the same street to the pin; a GPS jump put him 60 m ahead, and he is back.
      const out = [point(0, 0), point(200, 0), point(0, 0)].map((q) => [q.latitude, q.longitude] as [number, number]);
      for (let x = 60; x <= 120; x += every) {
        const m = measureLegAlongRoute(point(x, 0), out, 60, { fromM: 120, toM: 200 }, point(0, 0))!;
        expect(m.distanceM).toBeGreaterThanOrEqual(280);
      }
    });
    it('with a stop still to make, the way goes back to the road first', () => {
      const read = walk({ x: -40, y: 0 }, { x: 0, y: 195 }, false);
      for (let i = 1; i < read.length; i++) expect(read[i]!.distanceM).toBeGreaterThan(read[i - 1]!.distanceM);
    });
  });

  // Seen in review: with the pin across the avenue, 12 m of GPS error took 200 m off the number and gave them back.
  it.each([
    ['a divided avenue, the pin 40 m across, the U-turn 400 m ahead', [[0, 0], [500, 0], [500, 25], [100, 25]], [100, 40]],
    ['a one-way pair, the pin 110 m to the side', [[0, 0], [600, 0], [600, 110], [80, 110]], [80, 110]],
  ] as [string, number[][], number[]][])('%s: the GPS error of a driver on his street does not move the number', (_name, road, to) => {
    const point = ([x, y]: number[]) => ({ latitude: 23.13 + y! / 111_195, longitude: -82.38 + x! / (111_195 * Math.cos((23.13 * Math.PI) / 180)) });
    const line = road.map(point).map((q) => [q.latitude, q.longitude] as [number, number]);
    const window = { toM: 400 };
    let before = Infinity;
    [0, 8, -6, 10, -9, 12, 3, -11, 9, -4, 11, 0].forEach((off, i) => {
      const at = point([50 + i * 10, off]);
      const { distanceM } = measureLegAlongRoute(at, line, 300, window, point(to))!;
      // Beside the road, as with no pin at all: the way back to it, and the last stretch to the pin.
      const past = haversineDistance(point(road.at(-1)!), point(to)) * 1.3;
      expect(Math.abs(distanceM - (measureLegAlongRoute(at, line, 300, window)!.distanceM + past))).toBeLessThanOrEqual(1);
      expect(distanceM).toBeLessThan(before + 13 * 1.3);
      before = distanceM;
    });
  });

  it('a route that ends at the pin, or a pin without numbers, adds nothing', () => {
    const driver = { latitude: 23.13, longitude: -82.379 };
    const plain = measureLegAlongRoute(driver, ROUTE, 240)!;
    expect(measureLegAlongRoute(driver, ROUTE, 240, {}, { latitude: 23.13, longitude: -82.376 })).toEqual(plain);
    expect(measureLegAlongRoute(driver, ROUTE, 240, {}, null)).toEqual(plain);
    expect(measureLegAlongRoute(driver, ROUTE, 240, {}, { latitude: 0, longitude: 0 })).toEqual(plain);
  });

  it('is the whole route at its start and nothing at its end', () => {
    const start = measureLegAlongRoute({ latitude: 23.13, longitude: -82.38 }, ROUTE, 120)!;
    expect(start.distanceM).toBe(Math.round(routeLength));
    expect(start.durationS).toBe(120);
    const end = measureLegAlongRoute({ latitude: 23.13, longitude: -82.376 }, ROUTE, 120)!;
    expect(end.distanceM).toBe(0);
    expect(end.durationS).toBe(0);
  });

  it('past the end, what is left is the way back to it, never negative', () => {
    const driver = { latitude: 23.13, longitude: -82.37 };
    const m = measureLegAlongRoute(driver, ROUTE, 120)!;
    expect(m.alongM).toBeCloseTo(routeLength, 0);
    expect(m.distanceM).toBe(Math.round(haversineDistance(driver, { latitude: 23.13, longitude: -82.376 }) * 1.3));
  });

  it('on a route that comes back the same way, measures on the pass the driver is on', () => {
    // A → B → A along one street (TG-78 cross-review): back at A, what is left is 0, not
    // the whole route.
    const outAndBack: [number, number][] = [
      [23.13, -82.38], [23.13, -82.379], [23.13, -82.378], [23.13, -82.379], [23.13, -82.38],
    ];
    const total = routeLength; // the same four 0.001° hops
    const turnaround = total / 2;
    // Ahead of the turnaround (where the navigation's current step starts).
    const back = measureLegAlongRoute({ latitude: 23.13, longitude: -82.38 }, outAndBack, 240, { fromM: turnaround - 20 })!;
    expect(back.distanceM).toBe(0);
    const halfwayBack = measureLegAlongRoute({ latitude: 23.13, longitude: -82.379 }, outAndBack, 240, { fromM: turnaround - 20 })!;
    expect(halfwayBack.distanceM).toBeCloseTo(total / 4, -1);
    // The way out is measured as before.
    const halfwayOut = measureLegAlongRoute({ latitude: 23.13, longitude: -82.379 }, outAndBack, 240)!;
    expect(halfwayOut.distanceM).toBeCloseTo(total * 0.75, -1);
  });

  it('on a route that crosses itself, the crossing is measured on the later pass once there', () => {
    // East 0.004°, north, west 0.002°, then south across the first street at -82.378.
    const loop: [number, number][] = [
      [23.13, -82.38], [23.13, -82.376], [23.134, -82.376], [23.134, -82.378], [23.126, -82.378],
    ];
    const pts = loop.map(([latitude, longitude]) => ({ latitude, longitude }));
    const along = (k: number) => {
      let m = 0;
      for (let i = 0; i < k; i++) m += haversineDistance(pts[i]!, pts[i + 1]!);
      return m;
    };
    const crossing = { latitude: 23.13, longitude: -82.378 };
    const toEnd = haversineDistance(crossing, pts[4]!);
    const onLastStreet = measureLegAlongRoute(crossing, loop, 600, { fromM: along(3) - 20 })!;
    expect(onLastStreet.distanceM).toBeCloseTo(toEnd, -1);
    // Without knowing where the driver is, the first pass wins: the whole loop from there.
    const global = measureLegAlongRoute(crossing, loop, 600)!;
    expect(global.distanceM).toBeGreaterThan(along(4) - along(1));
  });

  it('without a route time, uses the urban speed', () => {
    const m = measureLegAlongRoute({ latitude: 23.13, longitude: -82.38 }, ROUTE, 0)!;
    expect(m.durationS).toBe(Math.round(routeLength / LEG_ESTIMATE_SPEED_MPS));
  });

  it('has nothing to say without a usable position or route', () => {
    expect(measureLegAlongRoute({ latitude: Number.NaN, longitude: -82.38 }, ROUTE, 60)).toBeNull();
    // 0,0 is where a missing position lands, not a place on the route.
    expect(measureLegAlongRoute({ latitude: 0, longitude: 0 }, ROUTE, 60)).toBeNull();
    expect(measureLegAlongRoute({ latitude: 23.13, longitude: -82.38 }, [ROUTE[0]!], 60)).toBeNull();
    expect(measureLegAlongRoute({ latitude: 23.13, longitude: -82.38 }, [ROUTE[0]!, ROUTE[0]!], 60)).toBeNull();
    expect(measureLegAlongRoute({ latitude: 23.13, longitude: -82.38 }, [ROUTE[0]!, [Number.NaN, 0]], 60)).toBeNull();
  });
});

describe('estimateLeg — without a route, from the same GPS fix', () => {
  const driver = { latitude: 23.13, longitude: -82.38 };
  const target = { latitude: 23.13, longitude: -82.37 };

  it('is the straight line times the urban road factor, at 20 km/h', () => {
    const straight = haversineDistance(driver, target);
    const e = estimateLeg(driver, target)!;
    expect(e.source).toBe('estimate');
    expect(e.distanceM).toBe(Math.round(straight * 1.3));
    expect(e.durationS).toBe(Math.round((straight * 1.3) / LEG_ESTIMATE_SPEED_MPS));
  });

  it('goes through the pending stops in order', () => {
    const stop = { latitude: 23.14, longitude: -82.375 };
    const viaStop = haversineDistance(driver, stop) + haversineDistance(stop, target);
    expect(estimateLeg(driver, target, [stop])!.distanceM).toBe(Math.round(viaStop * 1.3));
  });

  it('skips a stop without coordinates instead of measuring to 0,0', () => {
    const e = estimateLeg(driver, target, [{ latitude: Number.NaN, longitude: Number.NaN }])!;
    expect(e.distanceM).toBe(estimateLeg(driver, target)!.distanceM);
  });

  it('skips a stop at 0,0: a missing position, not a place (it read «23992 km»)', () => {
    const e = estimateLeg(driver, target, [{ latitude: 0, longitude: 0 }])!;
    expect(e.distanceM).toBe(estimateLeg(driver, target)!.distanceM);
  });

  it('has nothing to say without a usable position or target', () => {
    expect(estimateLeg(null, target)).toBeNull();
    expect(estimateLeg(driver, null)).toBeNull();
    expect(estimateLeg({ latitude: Number.NaN, longitude: 0 }, target)).toBeNull();
    expect(estimateLeg({ latitude: 0, longitude: 0 }, target)).toBeNull();
  });
});

describe('legMinutes — the minutes shown next to a distance', () => {
  it('never says 0 min while there is road ahead', () => {
    expect(legMinutes(0)).toBe(1);
    expect(legMinutes(5)).toBe(1);
    expect(legMinutes(29)).toBe(1);
  });

  it('rounds to whole minutes', () => {
    expect(legMinutes(89)).toBe(1);
    expect(legMinutes(91)).toBe(2);
    expect(legMinutes(780)).toBe(13);
    expect(legMinutes(3600)).toBe(60);
  });

  it('treats a broken value as under a minute', () => {
    expect(legMinutes(Number.NaN)).toBe(1);
    expect(legMinutes(-30)).toBe(1);
  });
});

describe('isSamePoint — the navigation is going to this leg\'s point', () => {
  const pickup = { latitude: 23.1352, longitude: -82.3597 };

  it('matches the same coordinates and a few meters of rounding', () => {
    expect(isSamePoint(pickup, { ...pickup })).toBe(true);
    expect(isSamePoint(pickup, { latitude: 23.13522, longitude: -82.35972 })).toBe(true);
  });

  it('does not match another point of the ride', () => {
    expect(isSamePoint(pickup, { latitude: 23.1386, longitude: -82.3906 })).toBe(false);
  });

  it('never matches a missing or broken point', () => {
    expect(isSamePoint(pickup, null)).toBe(false);
    expect(isSamePoint(null, pickup)).toBe(false);
    expect(isSamePoint(pickup, { latitude: Number.NaN, longitude: Number.NaN })).toBe(false);
    expect(isSamePoint({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 0 })).toBe(false);
  });
});

// The vehicle of the driver's map against the GPS of a phone in a city: 5 to 6 metres wrong
// most of the time, wandering at the red lights, with a heading that makes no sense when
// stopped. The numbers come from a seeded generator, so every run is the same one.
import { describe, expect, it } from 'vitest';
import { haversineDistance, type GeoPoint } from '@tricigo/utils';
import { headingAlong, measureRoute, pointAlong } from '../routeGeometry';
import { nextVehicle, type Vehicle } from '../vehicleOnRoute';

const METRES = 111_195;
const HAVANA = { latitude: 23.13, longitude: -82.36 };

function generator(seed: number) {
  let state = seed >>> 0;
  const uniform = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(uniform() + 1e-12)) * Math.cos(2 * Math.PI * uniform());
  return { uniform, normal };
}

const east = (metres: number) => metres / (METRES * Math.cos((HAVANA.latitude * Math.PI) / 180));
const moved = (point: GeoPoint, x: number, y: number): GeoPoint => ({
  latitude: point.latitude + y / METRES,
  longitude: point.longitude + east(x),
});

/** An error that drifts instead of jumping at every fix, about 6 metres wide. */
function wanderingError(normal: () => number) {
  let x = 0;
  let y = 0;
  return () => {
    x = x * 0.9 + normal() * 2.6;
    y = y * 0.9 + normal() * 2.6;
    return { x, y };
  };
}

describe('a noisy drive', () => {
  it('keeps the vehicle on its street, close to where it is, and never stuck', () => {
    const errors: number[] = [];
    let steps = 0;
    let backwards = 0;
    let falseTurns = 0;
    let longestHold = 0;

    for (let seed = 1; seed <= 40; seed += 1) {
      const { uniform, normal } = generator(seed);
      const error = wanderingError(normal);
      const corners: GeoPoint[] = [HAVANA];
      let quarter = 0;
      for (let block = 0; block < 25; block += 1) {
        const length = 60 + uniform() * 140;
        const angle = (quarter * Math.PI) / 2;
        corners.push(moved(corners[block]!, Math.sin(angle) * length, Math.cos(angle) * length));
        const turn = uniform();
        quarter += turn < 0.25 ? 1 : turn < 0.4 ? -1 : 0;
      }
      const route = measureRoute(corners, 'navigation')!;

      let vehicle: Vehicle | null = null;
      let last: GeoPoint | null = null;
      let heading: number | null = null;
      let along = 0;
      let speed = 8;
      let redLight = 0;
      let held = 0;
      for (let second = 1; along < route.totalM - 20 && second < 1500; second += 1) {
        if (redLight > 0) {
          redLight -= 1;
          speed = 0;
        } else {
          speed = Math.max(3, Math.min(16, speed + normal() * 1.5));
          if (uniform() < 0.02) redLight = 5 + Math.floor(uniform() * 30);
        }
        along += speed;
        const truth = pointAlong(route, along);
        const { x, y } = error();
        const heard = moved(truth, x, y);
        // The phone only reports a move of 3 metres or more (useDriverLocation).
        if (last && haversineDistance(last, heard) < 3) continue;
        last = heard;
        heading = speed > 1 ? (headingAlong(route, along) + normal() * 8 + 360) % 360 : uniform() < 0.5 ? heading : uniform() * 360;

        const before: Vehicle | null = vehicle;
        vehicle = nextVehicle(before, { ...heard, heading, at: second * 1000 }, route);
        errors.push(haversineDistance(vehicle.coordinate, truth));
        expect(vehicle.onRoute).toBe(true);
        if (!before) continue;
        steps += 1;
        const metres = vehicle.drivenM - before.drivenM;
        if (metres < -0.1) backwards += 1;
        if (vehicle.direction !== before.direction) falseTurns += 1;
        held = metres === 0 && speed > 1 ? held + 1 : 0;
        longestHold = Math.max(longestHold, held);
      }
    }

    errors.sort((a, b) => a - b);
    const percentile = (share: number) => errors[Math.floor(errors.length * share)]!;
    expect(steps).toBeGreaterThan(10_000);
    expect(percentile(0.5)).toBeLessThan(6);
    expect(percentile(0.99)).toBeLessThan(20);
    expect(errors.at(-1)).toBeLessThan(40);
    expect(longestHold).toBeLessThanOrEqual(8);
    expect(backwards / steps).toBeLessThan(0.001);
    expect(falseTurns / steps).toBeLessThan(0.001);
  });

  it('is on the arm of a U where the driver is, on every line it is given', () => {
    // A divided avenue of 20 m. The last stretch takes the place of the whole ride, and 50 m before
    // the end the whole ride comes back: the line changes three times and the driver only goes on.
    const corners = [HAVANA, moved(HAVANA, 0, 1000), moved(HAVANA, 20, 1000), moved(HAVANA, 20, 0)];
    const truth = measureRoute(corners, 'navigation')!;
    let steps = 0;
    let otherArm = 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const { uniform, normal } = generator(seed);
      const error = wanderingError(normal);
      const whole = () => measureRoute(corners, 'navigation')!;
      let route = whole();
      let vehicle: Vehicle | null = null;
      let changed = 0;
      for (let along = 1600 + uniform() * 100; along < 2005; along += 4 + uniform() * 21) {
        const { x, y } = error();
        const heard = moved(pointAlong(truth, along), x, y);
        const heading = (180 + normal() * 8 + 360) % 360;
        if (changed === 0 && along > 1750) {
          changed = 1;
          route = measureRoute([vehicle!.coordinate, corners[3]!], 'navigation')!;
        } else if (changed === 1 && truth.totalM - along < 50) {
          changed = 2;
          route = whole();
        }
        vehicle = nextVehicle(vehicle, { ...heard, heading, at: (steps += 1) * 1000 }, route);
        if (changed !== 1 && vehicle.drivenM < 1000) otherArm += 1;
      }
      expect(changed).toBe(2);
    }
    expect(steps).toBeGreaterThan(4000);
    expect(otherArm).toBe(0);
  });

  it('sees a real U-turn within 8 seconds', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const { normal } = generator(seed);
      const error = wanderingError(normal);
      const route = measureRoute([HAVANA, moved(HAVANA, 1000, 0)], 'navigation')!;
      let vehicle: Vehicle | null = null;
      let along = 300;
      let seenAfter: number | null = null;
      for (let second = 1; second < 60 && seenAfter === null; second += 1) {
        const back = second >= 20;
        // It brakes, turns and speeds up again.
        along += (back ? -1 : 1) * (second >= 18 && second < 23 ? 2 : 7);
        const { x, y } = error();
        const heard = moved(pointAlong(route, along), x, y);
        const heading = ((back ? 270 : 90) + normal() * 8 + 360) % 360;
        vehicle = nextVehicle(vehicle, { ...heard, heading, at: second * 1000 }, route);
        if (back && vehicle.direction === -1) seenAfter = second - 20;
      }
      expect(seenAfter, `seed ${seed}`).not.toBeNull();
      expect(seenAfter, `seed ${seed}`).toBeLessThanOrEqual(8);
    }
  });
});

// The ride's vehicle between two GPS samples (TG-8).

import { describe, expect, it } from 'vitest';
import { haversineDistance, type GeoPoint } from '@tricigo/utils';
import { routePath } from '../path';
import { createVehicleMotion, turnBetween } from '../vehicleMotion';

/** Metres north and east of El Capitolio. */
const at = (north: number, east: number): GeoPoint => ({
  latitude: 23.1354 + north / 111_195,
  longitude: -82.3596 + east / (111_195 * Math.cos((23.1354 * Math.PI) / 180)),
});
/** 100 m north, then 100 m east. */
const corner = routePath([at(0, 0), at(100, 0), at(100, 100)])!;

const far = (a: GeoPoint, b: GeoPoint) => haversineDistance(a, b);

describe('the vehicle between two samples', () => {
  it('is nowhere until the first sample, and then right on it', () => {
    const motion = createVehicleMotion();
    expect(motion.at(0)).toBeNull();
    motion.moveTo(at(0, 0), 90, 0);
    expect(motion.at(0)).toMatchObject({ point: at(0, 0), alongM: null, heading: 90, moving: false });
  });

  it('glides for as long as the sample took to come', () => {
    const motion = createVehicleMotion();
    motion.moveTo(at(0, 0), 0, 0);
    motion.moveTo(at(0, 40), 90, 2000);
    expect(far(motion.at(3000)!.point, at(0, 20))).toBeLessThan(0.5);
    expect(motion.at(3000)!.moving).toBe(true);
    expect(motion.at(4000)!.point).toEqual(at(0, 40));
  });

  it('turns the corner along the route instead of cutting across the block', () => {
    const motion = createVehicleMotion();
    motion.followRoute(corner, 0);
    motion.moveTo(at(60, 0), null, 0);
    motion.moveTo(at(100, 40), null, 3000);
    const middle = motion.at(4500)!;
    // 80 m driven: 40 up the first street, not in the middle of the block.
    expect(far(middle.point, at(100, 0))).toBeLessThan(1);
    expect(middle.alongM).toBeCloseTo(100, 0);
  });

  it('drives on the street when the GPS is a few metres off it, and off it when it really left', () => {
    const motion = createVehicleMotion();
    motion.followRoute(corner, 0);
    motion.moveTo(at(50, 12), null, 0);
    expect(far(motion.at(0)!.point, at(50, 0))).toBeLessThan(0.5);
    motion.moveTo(at(50, 90), null, 3000);
    expect(motion.at(6000)).toMatchObject({ point: at(50, 90), alongM: null });
  });

  it('does not reverse for a few metres of GPS noise', () => {
    const motion = createVehicleMotion();
    motion.followRoute(corner, 0);
    motion.moveTo(at(50, 0), null, 0);
    motion.moveTo(at(42, 0), null, 1000);
    expect(motion.at(4000)!.alongM).toBeCloseTo(50, 0);
    // A driver who did turn back is shown further back.
    motion.moveTo(at(30, 0), null, 5000);
    expect(motion.at(9000)!.alongM).toBeCloseTo(30, 0);
  });

  it('is put down in another place without a flight over the city', () => {
    const motion = createVehicleMotion();
    motion.moveTo(at(0, 0), 0, 0);
    motion.moveTo(at(4000, 0), 0, 3000);
    expect(motion.at(3001)!.point).toEqual(at(4000, 0));
  });

  it('comes back from a hidden tab where it is, not where it was', () => {
    const motion = createVehicleMotion();
    motion.moveTo(at(0, 0), 0, 0);
    motion.moveTo(at(0, 30), 90, 2000);
    expect(motion.at(600_000)).toMatchObject({ point: at(0, 30) });
  });

  it('moves and turns at once with reduced motion', () => {
    const motion = createVehicleMotion(() => true);
    motion.moveTo(at(0, 0), 0, 0);
    motion.moveTo(at(0, 30), 90, 2000);
    expect(motion.at(2000)).toMatchObject({ point: at(0, 30), heading: 90, moving: false });
  });
});

describe('the nose of the vehicle', () => {
  it('follows the street while it is on the route, whatever the phone says', () => {
    const motion = createVehicleMotion();
    motion.followRoute(corner, 0);
    motion.moveTo(at(20, 0), 180, 0);
    expect(turnBetween(motion.at(0)!.heading, 0)).toBeCloseTo(0, 0);
    motion.moveTo(at(100, 60), 180, 3000);
    motion.at(6000);
    expect(motion.at(9000)!.heading).toBeCloseTo(90, 0);
  });

  it('points the way it moved when the phone has no heading or answers 0', () => {
    for (const heading of [null, undefined, 0, -1, Number.NaN]) {
      const motion = createVehicleMotion();
      motion.moveTo(at(0, 0), heading, 0);
      motion.moveTo(at(0, 25), heading, 1000);
      motion.at(4000);
      expect(motion.at(9000)!.heading).toBeCloseTo(90, 0);
    }
  });

  it('does not spin while it is parked', () => {
    const motion = createVehicleMotion();
    motion.moveTo(at(0, 0), 90, 0);
    [200, 10, 300].forEach((heading, i) => motion.moveTo(at(1, i), heading, 1000 * (i + 1)));
    motion.at(5000);
    expect(motion.at(9000)!.heading).toBeCloseTo(90, 0);
  });

  it('turns little by little and by the short side', () => {
    expect(turnBetween(350, 10)).toBe(20);
    expect(turnBetween(10, 350)).toBe(-20);
    const motion = createVehicleMotion();
    motion.moveTo(at(0, 0), 350, 0);
    motion.at(0);
    // A minute at a traffic light: nobody asked for its position meanwhile.
    motion.moveTo(at(30, 5), 10, 60_000);
    const first = motion.at(60_050)!.heading;
    expect(first).toBeGreaterThan(350);
    expect(first).toBeLessThan(360);
    expect(motion.at(64_000)!.heading).toBeCloseTo(10, 0);
  });
});

describe('a new route in the middle of the way', () => {
  it('goes on from where it is drawn, on the new street', () => {
    const motion = createVehicleMotion();
    motion.moveTo(at(48, 10), null, 0);
    motion.followRoute(corner, 1000);
    expect(far(motion.at(1000)!.point, at(48, 10))).toBeLessThan(0.5);
    expect(motion.at(3000)).toMatchObject({ alongM: expect.closeTo(48, 0) });
  });

  it('keeps moving when the route is taken away', () => {
    const motion = createVehicleMotion();
    motion.followRoute(corner, 0);
    motion.moveTo(at(50, 0), null, 0);
    motion.followRoute(null, 1000);
    expect(motion.at(3000)).toMatchObject({ point: at(50, 0), alongM: null });
  });
});

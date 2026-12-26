// The vehicle of the ride on the map: it never covers a pin (TG-8).

import { describe, expect, it } from 'vitest';
import { MAP_PICKUP_SIZE, VEHICLE_MARKER_LENGTH } from '@tricigo/utils';
import { dropoffPin, pickupPin, stepAside } from '../vehicleMarker';

const HALF = VEHICLE_MARKER_LENGTH.trip / 2;
const PICKUP = { x: 200, y: 200, r: MAP_PICKUP_SIZE.disc / 2 };
/** It comes from the left of the screen. */
const FROM_LEFT = { x: -1, y: 0 };
const drawnAt = (x: number, y: number, pins = [PICKUP], behind = FROM_LEFT) => {
  const aside = stepAside({ x, y }, pins, HALF, behind);
  return { x: x + aside.x, y: y + aside.y };
};
const away = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe('a vehicle by a pin', () => {
  it('is drawn where it is while it is away from it', () => {
    expect(stepAside({ x: 100, y: 200 }, [PICKUP], HALF, FROM_LEFT)).toEqual({ x: 0, y: 0 });
  });

  it('on top of the pickup, it waits beside it, on the side it came from', () => {
    const place = drawnAt(PICKUP.x, PICKUP.y);
    expect(away(place, PICKUP)).toBeGreaterThanOrEqual(PICKUP.r + HALF);
    expect(place.x).toBeLessThan(PICKUP.x);
    expect(place.y).toBeCloseTo(PICKUP.y, 5);
  });

  it('never touches the pin on its way there, and never jumps', () => {
    let before = drawnAt(100, 203);
    for (let x = 101; x <= 200; x++) {
      const now = drawnAt(x, 203);
      expect(away(now, PICKUP), `at ${x}`).toBeGreaterThanOrEqual(PICKUP.r + HALF);
      expect(away(now, before), `step to ${x}`).toBeLessThan(6);
      before = now;
    }
  });

  it('of a destination, only the head of the pin counts: the vehicle stops under it', () => {
    const point = { latitude: 23.13, longitude: -82.38 };
    const pin = dropoffPin(point);
    // The head is over the point, and higher than the pickup's disc, which is on it.
    expect(pin.abovePx).toBeGreaterThan(20);
    expect(pickupPin(point)).toMatchObject({ abovePx: 0, radiusPx: PICKUP.r });
  });
});

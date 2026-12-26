// ============================================================
// The vehicle, the pins and the minutes never cover each other (TG-8).
// ============================================================

import { describe, expect, it } from 'vitest';
import type { GeoPoint } from '@tricigo/utils';
import { screenOffset } from '../mapGeometry';
import { labelRect, labelSide, spreadPins, type LabelSide, type PinBody } from '../markerSpacing';

const CAPITOLIO: GeoPoint = { latitude: 23.1352, longitude: -82.3597 };
/** Metres to the east and to the north of the Capitolio. */
const at = (east: number, north: number): GeoPoint => ({
  latitude: CAPITOLIO.latitude + north / 111_320,
  longitude: CAPITOLIO.longitude + east / (111_320 * Math.cos((CAPITOLIO.latitude * Math.PI) / 180)),
});
const pickup = (point: GeoPoint): PinBody => ({ id: 'pickup', point, middle: { x: 0, y: 0 }, radius: 19.5, side: 1 });
const stop = (point: GeoPoint, n: number): PinBody => ({ id: `stop-${n}`, point, middle: { x: 0, y: 0 }, radius: 14, side: 1 });
const drop = (point: GeoPoint): PinBody => ({ id: 'dropoff', point, middle: { x: 0, y: -25 }, radius: 25, side: -1 });
const VEHICLE = 22;

/** Every body where it ends up, with the vehicle's middle as the origin. */
function bodies(vehicle: GeoPoint, pins: PinBody[], zoom: number) {
  const offsets = spreadPins({ point: vehicle, radius: VEHICLE }, pins, zoom);
  return [
    { id: 'vehicle', x: 0, y: 0, r: VEHICLE },
    ...pins.map((pin) => {
      const p = screenOffset(vehicle, pin.point, zoom);
      const o = offsets[pin.id]!;
      return { id: pin.id, x: p.x + pin.middle.x + o.x, y: p.y + pin.middle.y + o.y, r: pin.radius };
    }),
  ];
}

describe('at any zoom', () => {
  const ZOOMS = [3, 8, 10, 11.5, 13, 14.2, 15, 16, 16.5, 17, 18.3, 20, 22];
  const scenes: Array<[string, GeoPoint, PinBody[]]> = [
    ['the vehicle on the pickup', CAPITOLIO, [pickup(CAPITOLIO), drop(at(1400, 900))]],
    ['a few metres before it', at(-6, -9), [pickup(CAPITOLIO), drop(at(1400, 900))]],
    ['the vehicle on the destination', at(3, 1), [drop(CAPITOLIO)]],
    ['coming to it from the north', at(0, 25), [drop(CAPITOLIO)]],
    ['exactly between the drop and its point', at(0, 12), [drop(CAPITOLIO)]],
    ['three stops in two blocks', at(20, 10), [pickup(CAPITOLIO), stop(at(60, 20), 1), stop(at(60, 25), 2), stop(at(120, 30), 3), drop(at(130, 40))]],
    ['a trip that ends where it starts', at(5, 5), [pickup(CAPITOLIO), stop(at(900, 0), 1), drop(CAPITOLIO)]],
    ['everything on the same point', CAPITOLIO, [pickup(CAPITOLIO), stop(CAPITOLIO, 1), stop(CAPITOLIO, 2), stop(CAPITOLIO, 3), drop(CAPITOLIO)]],
  ];

  it.each(scenes)('nothing covers anything: %s', (_name, vehicle, pins) => {
    for (const zoom of ZOOMS) {
      const all = bodies(vehicle, pins, zoom);
      for (let i = 0; i < all.length; i++) {
        for (let j = i + 1; j < all.length; j++) {
          const apart = Math.hypot(all[i]!.x - all[j]!.x, all[i]!.y - all[j]!.y) - all[i]!.r - all[j]!.r;
          expect(`${zoom} ${all[i]!.id} ${all[j]!.id} ${apart > -1 ? 'apart' : `covered by ${-apart}`}`)
            .toBe(`${zoom} ${all[i]!.id} ${all[j]!.id} apart`);
        }
      }
    }
  });

  it('a pin with room stays on its point', () => {
    expect(spreadPins({ point: at(-300, 0), radius: VEHICLE }, [pickup(CAPITOLIO), drop(at(900, 500))], 15))
      .toEqual({ pickup: { x: 0, y: 0 }, dropoff: { x: 0, y: 0 } });
  });

  it('without a vehicle the pins only mind each other', () => {
    const { pickup: a, dropoff: b } = spreadPins(null, [pickup(CAPITOLIO), drop(at(40, 0))], 12);
    expect(b!.y).toBeLessThan(0);
    expect(a!.y).toBeGreaterThan(0);
    expect(spreadPins(null, [], 12)).toEqual({});
  });

  it('a pin goes only as far as it has to: next to the vehicle, never across the map', () => {
    const { pickup: moved } = spreadPins({ point: CAPITOLIO, radius: VEHICLE }, [pickup(CAPITOLIO)], 17);
    expect(moved).toEqual({ x: 0, y: 44.5 });
  });
});

describe('a vehicle that waits', () => {
  it('a GPS that trembles two metres does not swing the pickup around it', () => {
    const seen: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < 24; i++) {
      const angle = (i / 24) * 2 * Math.PI;
      const vehicle = at(2 * Math.cos(angle), 2 * Math.sin(angle));
      const body = bodies(vehicle, [pickup(CAPITOLIO)], 17)[1]!;
      seen.push({ x: body.x, y: body.y });
    }
    for (const p of seen) expect(Math.hypot(p.x - seen[0]!.x, p.y - seen[0]!.y)).toBeLessThan(2);
  });
});

describe('the minutes', () => {
  const label = { width: 66, height: 30 };
  const SIDES: LabelSide[] = ['above', 'below', 'right', 'left'];

  const place = (current: LabelSide, vehicle: GeoPoint, pins: PinBody[], zoom: number) => {
    const offsets = spreadPins({ point: vehicle, radius: VEHICLE }, pins, zoom);
    return { side: labelSide(current, label, { point: vehicle, radius: VEHICLE }, pins, offsets, zoom), offsets };
  };

  it('are above the vehicle, and go below when the pickup is above', () => {
    expect(place('above', at(-300, 0), [pickup(CAPITOLIO)], 15).side).toBe('above');
    expect(place('above', at(0, -35), [pickup(CAPITOLIO)], 17).side).toBe('below');
  });

  it('keep the side they have while it is free', () => {
    expect(place('below', at(-300, 0), [pickup(CAPITOLIO)], 15).side).toBe('below');
    expect(place('right', at(-300, 0), [pickup(CAPITOLIO)], 15).side).toBe('right');
  });

  it.each(SIDES)('never cover the vehicle: %s', (side) => {
    const rect = labelRect(side, label, VEHICLE);
    const x = Math.max(rect.x, Math.min(0, rect.x + rect.width));
    const y = Math.max(rect.y, Math.min(0, rect.y + rect.height));
    expect(Math.hypot(x, y)).toBeGreaterThanOrEqual(VEHICLE);
  });

  it('cover no pin, wherever the driver comes from', () => {
    for (const zoom of [13, 15, 16.5, 17]) {
      for (let i = 0; i < 16; i++) {
        const angle = (i / 16) * 2 * Math.PI;
        for (const metres of [0, 10, 25, 45, 80]) {
          const vehicle = at(metres * Math.cos(angle), metres * Math.sin(angle));
          const pins = [pickup(CAPITOLIO), drop(at(500, 300))];
          const { side, offsets } = place('above', vehicle, pins, zoom);
          const rect = labelRect(side, label, VEHICLE);
          for (const pin of pins) {
            const p = screenOffset(vehicle, pin.point, zoom);
            const middle = { x: p.x + pin.middle.x + offsets[pin.id]!.x, y: p.y + pin.middle.y + offsets[pin.id]!.y };
            const x = Math.max(rect.x, Math.min(middle.x, rect.x + rect.width));
            const y = Math.max(rect.y, Math.min(middle.y, rect.y + rect.height));
            expect(Math.hypot(middle.x - x, middle.y - y)).toBeGreaterThanOrEqual(pin.radius);
          }
        }
      }
    }
  });
});

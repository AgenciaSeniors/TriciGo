import { describe, expect, it } from 'vitest';
import { haversineDistance, type GeoPoint } from '@tricigo/utils';
import { headingAlong, measureRoute, pointAlong, routeKindFor, shareAlong } from '../routeGeometry';
import { jumps, nextVehicle, settleDoubt, vehicleFrame, type Vehicle, type VehicleFix } from '../vehicleOnRoute';

// Malecón → up Galiano → along Reina: three straight blocks and two corners, about 1.4 km.
const MALECON = { latitude: 23.1417, longitude: -82.3605 };
const GALIANO = { latitude: 23.1417, longitude: -82.3565 };
const REINA = { latitude: 23.1337, longitude: -82.3565 };
const FRATERNIDAD = { latitude: 23.1337, longitude: -82.3525 };
const LINE = [MALECON, GALIANO, REINA, FRATERNIDAD];
const route = measureRoute(LINE, 'navigation')!;
const FIRST_CORNER_M = haversineDistance(MALECON, GALIANO);

const north = (point: GeoPoint, metres: number): GeoPoint => ({
  latitude: point.latitude + metres / 111_195,
  longitude: point.longitude,
});
const east = (point: GeoPoint, metres: number): GeoPoint => ({
  latitude: point.latitude,
  longitude: point.longitude + metres / (111_195 * Math.cos((point.latitude * Math.PI) / 180)),
});

let clock = 0;
const fixAt = (point: GeoPoint, heading: number | null = null, seconds = 1): VehicleFix => {
  clock += seconds * 1000;
  return { ...point, heading, at: clock };
};
/** Drives through the fixes, one a second, and returns where the map puts the vehicle after each. */
const drive = (fixes: VehicleFix[], line = route) => {
  const seen: Vehicle[] = [];
  for (const fix of fixes) seen.push(nextVehicle(seen.at(-1) ?? null, fix, line));
  return seen;
};
const along = (metres: number) => pointAlong(route, metres);

describe('measureRoute', () => {
  it('gives the share of the line the way Mapbox measures it, on the flat map', () => {
    // The Mercator length of each block, worked out the way mapbox-gl does it.
    const mercator = (point: GeoPoint) => {
      const sin = Math.sin((point.latitude * Math.PI) / 180);
      return [point.longitude / 360 + 0.5, 0.5 - (0.25 * Math.log((1 + sin) / (1 - sin))) / Math.PI] as const;
    };
    const lengths = LINE.slice(1).map((point, i) => {
      const [ax, ay] = mercator(LINE[i]!);
      const [bx, by] = mercator(point);
      return Math.hypot(bx - ax, by - ay);
    });
    const total = lengths.reduce((sum, value) => sum + value, 0);
    expect(shareAlong(route, FIRST_CORNER_M)).toBeCloseTo(lengths[0]! / total, 6);
    expect(shareAlong(route, 0)).toBe(0);
    expect(shareAlong(route, route.totalM)).toBe(1);
    expect(shareAlong(route, route.totalM * 2)).toBe(1);
  });

  it('is off by more than a car when it is measured on the ground, on a long way north', () => {
    // Batabanó → La Habana, 47 km: the reason the share is not alongM / totalM.
    const long = measureRoute([{ latitude: 22.72, longitude: -82.29 }, { latitude: 22.9, longitude: -82.36 }, MALECON], 'navigation')!;
    const half = long.atM[1]!;
    expect(Math.abs(shareAlong(long, half) - half / long.totalM) * long.totalM).toBeGreaterThan(10);
  });

  it('leaves out points without numbers and says no to a line that is a point', () => {
    const withHoles = [MALECON, { latitude: NaN, longitude: -82.36 }, null as unknown as GeoPoint, GALIANO];
    expect(measureRoute(withHoles, 'navigation')?.points).toEqual([MALECON, GALIANO]);
    expect(measureRoute([MALECON, MALECON], 'navigation')).toBeNull();
    expect(measureRoute([MALECON], 'navigation')).toBeNull();
    expect(measureRoute(null, 'navigation')).toBeNull();
  });

  it('turns over the length of a car, not at the vertex', () => {
    expect(headingAlong(route, FIRST_CORNER_M - 20)).toBeCloseTo(90, 0);
    expect(headingAlong(route, FIRST_CORNER_M)).toBeCloseTo(135, 0);
    expect(headingAlong(route, FIRST_CORNER_M + 20)).toBeCloseTo(180, 0);
  });
});

describe('routeKindFor', () => {
  const pickup = MALECON;
  const dropoff = FRATERNIDAD;
  it('tells the way to the pickup from the ride that comes after it', () => {
    expect(routeKindFor('driver_en_route', [north(pickup, 900), pickup], pickup, dropoff)).toBe('approach');
    expect(routeKindFor('accepted', LINE, pickup, dropoff)).toBe('preview');
    // The map hides the pickup when the vehicle is on top of it.
    expect(routeKindFor('driver_en_route', LINE, null, dropoff)).toBe('preview');
    expect(routeKindFor('driver_en_route', [north(pickup, 90), pickup], null, dropoff)).toBe('approach');
    // Back to where it started: the way there also ends at the dropoff.
    expect(routeKindFor('driver_en_route', [north(pickup, 900), pickup], pickup, pickup)).toBe('approach');
  });
  it('is the ride from the pickup on, nothing at the destination and the past in the detail', () => {
    expect(routeKindFor('arrived_at_pickup', LINE, null, dropoff)).toBe('navigation');
    expect(routeKindFor('in_progress', LINE, null, dropoff)).toBe('navigation');
    expect(routeKindFor('arrived_at_destination', LINE, null, dropoff)).toBeNull();
    expect(routeKindFor(null, LINE, pickup, dropoff)).toBe('detail');
  });
});

describe('the vehicle on its route', () => {
  it('stays on the line while the GPS wanders beside it, and points along it', () => {
    const seen = drive([
      fixAt(north(along(50), 9), 80),
      fixAt(north(along(62), -12), 100),
      fixAt(north(along(75), 14), 70),
    ]);
    for (const [i, metres] of [50, 62, 75].entries()) {
      expect(seen[i]!.onRoute).toBe(true);
      expect(seen[i]!.drivenM).toBeCloseTo(metres, 0);
      expect(haversineDistance(seen[i]!.coordinate, along(metres))).toBeLessThan(1);
    }
    expect(seen[2]!.heading).toBeCloseTo(90, 0);
  });

  it('never goes back a few metres because of the GPS', () => {
    const driven = drive([100, 111, 104, 98, 107].map((metres) => fixAt(along(metres)))).map((v) => Math.round(v.drivenM));
    expect(driven).toEqual([100, 111, 111, 111, 111]);
  });

  it('keeps its heading when it stops, also at a corner and with the GPS spinning', () => {
    const seen = drive([
      fixAt(along(FIRST_CORNER_M - 24), 90),
      fixAt(along(FIRST_CORNER_M - 12), 90),
      fixAt(east(along(FIRST_CORNER_M - 12), -3), 311),
      fixAt(north(along(FIRST_CORNER_M - 12), 3), 12),
      fixAt(east(along(FIRST_CORNER_M - 12), -5), 200),
    ]);
    for (const vehicle of seen.slice(1)) expect(vehicle.heading).toBeCloseTo(90, 0);
  });

  it('turns round and gives the line back after a U-turn, not after one bad fix', () => {
    const seen = drive([
      fixAt(along(200), 90),
      fixAt(along(212), 90),
      // One fix 30 m behind, and then on as if nothing had happened.
      fixAt(along(182), 90),
      fixAt(along(236), 90),
      // A real U-turn.
      fixAt(along(214), 270),
      fixAt(along(202), 270),
      fixAt(along(190), 270),
    ]);
    expect(seen.map((v) => Math.round(v.drivenM))).toEqual([200, 212, 212, 236, 236, 202, 190]);
    expect(seen[3]!.heading).toBeCloseTo(90, 0);
    expect(seen[5]!.heading).toBeCloseTo(270, 0);
    expect(seen[6]!.direction).toBe(-1);
    // And forward again.
    const again = drive([...seen.map((v) => v.fix), fixAt(along(214), 90), fixAt(along(225), 90), fixAt(along(236), 90)]);
    expect(again.at(-1)!.direction).toBe(1);
    expect(again.at(-1)!.heading).toBeCloseTo(90, 0);
  });

  it('waits for a second opinion before it believes a jump', () => {
    const far = east(along(300), 900);
    const seen = drive([fixAt(along(300), 90), fixAt(far, 90), fixAt(along(312), 90)]);
    expect(seen[1]!.coordinate).toEqual(seen[0]!.coordinate);
    expect(seen[1]!.doubt).not.toBeNull();
    expect(seen[2]!.drivenM).toBeCloseTo(312, 0);
    expect(seen[2]!.doubt).toBeNull();
  });

  it('believes a jump the next fix agrees with, or that nothing denies', () => {
    const far = east(along(300), 900);
    const agreed = drive([fixAt(along(300), 90), fixAt(far, 90), fixAt(east(far, 10), 90)]).at(-1)!;
    expect(haversineDistance(agreed.coordinate, far)).toBeLessThan(15);
    // The driver does not move, so no other fix comes: a cold GPS that was a kilometre off.
    const alone = settleDoubt(drive([fixAt(along(300), 90), fixAt(far, 90)]).at(-1)!);
    expect(alone.coordinate).toEqual(far);
    expect(alone.doubt).toBeNull();
  });

  it('believes it at once when there was time to get there', () => {
    const seen = drive([fixAt(along(20), 90), fixAt(along(900), 180, 120)]);
    expect(seen[1]!.drivenM).toBeCloseTo(900, 0);
  });

  it('shows the driver who takes another street where they are, and keeps what was driven', () => {
    const seen = drive([fixAt(along(200), 90), fixAt(north(along(210), 35), 0), fixAt(north(along(210), 46), 0)]);
    expect(seen[2]!.onRoute).toBe(false);
    expect(haversineDistance(seen[2]!.coordinate, north(along(210), 46))).toBeLessThan(0.1);
    expect(seen[2]!.heading).toBe(0);
    expect(seen[2]!.drivenM).toBeCloseTo(200, 0);
  });

  it('does not wear the line away before its start or after its end', () => {
    const before = drive([fixAt(east(MALECON, -20), 90)])[0]!;
    expect(before.onRoute).toBe(false);
    const after = drive([fixAt(along(route.totalM - 5), 90), fixAt(east(FRATERNIDAD, 20), 90)]).at(-1)!;
    expect(after.onRoute).toBe(false);
  });

  it('reads the pass it is on when the route goes over a street twice', () => {
    // Out along the Malecón to a stop and back over the same street.
    const there = measureRoute([MALECON, GALIANO, MALECON], 'navigation')!;
    const half = there.totalM / 2;
    const at = [half - 40, half - 20, half + 5, half + 30, half + 60];
    const facing = [90, 90, 270, 270, 270];
    const seen = drive(at.map((m, i) => fixAt(pointAlong(there, m), facing[i])), there);
    expect(seen.map((v) => Math.round(v.drivenM))).toEqual(at.map(Math.round));
    expect(seen.at(-1)!.heading).toBeCloseTo(270, 0);
    expect(seen.at(-1)!.direction).toBe(1);
    // A phone that never says which way it faces finds out a little later.
    const blind = drive(at.map((m) => fixAt(pointAlong(there, m))), there);
    expect(blind.at(-1)!.drivenM).toBeCloseTo(half + 60, 0);
    expect(blind.at(-1)!.direction).toBe(1);
  });

  it('keeps its heading when a new route starts the other way, until it moves', () => {
    const [stopped] = drive([fixAt(along(200), 90)]);
    const back = measureRoute([along(200), MALECON], 'navigation')!;
    const rerouted = nextVehicle(stopped!, stopped!.fix, back);
    expect(rerouted.heading).toBeCloseTo(90, 0);
    expect(rerouted.drivenM).toBeCloseTo(0, 3);
    const gone = nextVehicle(rerouted, fixAt(along(188), 270), back);
    expect(gone.heading).toBeCloseTo(270, 0);
  });

  it('points along the line when the GPS never said which way it goes', () => {
    const [unknown] = drive([fixAt(along(FIRST_CORNER_M + 60))]);
    expect(unknown!.heading).toBeCloseTo(180, 0);
    const alone = nextVehicle(null, fixAt(along(20)), null);
    expect(alone.heading).toBeNull();
    expect(nextVehicle(alone, alone.fix, route).heading).toBeCloseTo(90, 0);
  });
});

describe('a frame between two fixes', () => {
  const frames = (from: Vehicle, to: Vehicle, steps = 20) =>
    Array.from({ length: steps + 1 }, (_, i) => vehicleFrame(vehicleFrame(null, from, 1), to, i / steps));

  it('goes round the corner on the line, and the line starts under the vehicle', () => {
    const [before, after] = drive([fixAt(along(FIRST_CORNER_M - 30), 90), fixAt(along(FIRST_CORNER_M + 30), 180, 2)]);
    for (const frame of frames(before!, after!)) {
      // A straight glide cuts the corner by 21 m here.
      expect(haversineDistance(frame.coordinate, pointAlong(route, frame.drivenM))).toBeLessThan(0.5);
    }
    const headings = frames(before!, after!).map((frame) => frame.heading);
    expect(headings[0]).toBeCloseTo(90, 0);
    expect(headings.at(-1)).toBeCloseTo(180, 0);
    for (let i = 1; i < headings.length; i += 1) expect(headings[i]).toBeGreaterThanOrEqual(headings[i - 1]! - 0.01);
  });

  it('closes in on a new line from beside it, without a jump', () => {
    const [off] = drive([fixAt(north(along(200), 18), 90)], null as never);
    const on = nextVehicle(off!, off!.fix, route);
    const seen = frames(off!, on);
    const aside = seen.map((frame) => haversineDistance(frame.coordinate, along(200)));
    expect(aside[0]).toBeCloseTo(18, 0);
    expect(aside.at(-1)).toBeCloseTo(0, 0);
    for (let i = 1; i < aside.length; i += 1) expect(aside[i - 1]! - aside[i]!).toBeLessThan(2);
  });

  it('goes straight back to the line it left further behind', () => {
    const [left, off] = drive([fixAt(along(FIRST_CORNER_M - 100), 90), fixAt(north(along(FIRST_CORNER_M - 60), 60), 0, 5)]);
    const back = nextVehicle(off!, fixAt(along(FIRST_CORNER_M - 20), 90, 5), route);
    const middle = vehicleFrame(vehicleFrame(vehicleFrame(null, left!, 1), off!, 1), back, 0.5);
    const straight = {
      latitude: (off!.coordinate.latitude + back.coordinate.latitude) / 2,
      longitude: (off!.coordinate.longitude + back.coordinate.longitude) / 2,
    };
    expect(haversineDistance(middle.coordinate, straight)).toBeLessThan(0.5);
  });

  it('does not race across the city after the app was in the background', () => {
    const [before, after] = drive([fixAt(along(10), 90), fixAt(along(1000), 180, 300)]);
    expect(vehicleFrame(vehicleFrame(null, before!, 1), after!, 0).coordinate).toEqual(after!.coordinate);
  });

  it('does not run up and down a U: the two arms are close, and the way between them is not', () => {
    // 1 km up, 100 m across and 1 km down. From the start to the end, 100 m in a straight line.
    const start = MALECON;
    const u = measureRoute([start, north(start, 1000), east(north(start, 1000), 100), east(start, 100)], 'navigation')!;
    const [before, after] = drive([fixAt(start, 0), fixAt(east(start, 100), 180, 600)], u);
    const from = vehicleFrame(null, before!, 1);
    expect(haversineDistance(before!.coordinate, after!.coordinate)).toBeCloseTo(100, 0);
    expect(after!.drivenM - before!.drivenM).toBeCloseTo(2100, 0);
    for (const t of [0, 0.25, 0.5, 0.75]) {
      const frame = vehicleFrame(from, after!, t);
      expect(haversineDistance(frame.coordinate, after!.coordinate)).toBeLessThan(1);
      expect(frame.drivenM).toBeCloseTo(after!.drivenM);
    }
  });

  it('after a long silence glides only what a parked phone moves before it says so', () => {
    const [stopped] = drive([fixAt(along(100), 90)]);
    const from = vehicleFrame(null, stopped!, 1);
    const later = (metres: number) => nextVehicle(stopped!, fixAt(along(100 + metres), 90, 60), route);
    expect(jumps(from, later(12), 60_000)).toBe(false);
    expect(jumps(from, later(250), 60_000)).toBe(true);
    expect(jumps(from, later(250), 7_000), 'seven seconds at 130 km/h').toBe(false);
  });
});

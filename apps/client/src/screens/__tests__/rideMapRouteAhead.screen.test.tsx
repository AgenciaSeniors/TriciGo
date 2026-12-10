// ============================================================
// The rider's ride map draws only what is left of the route (TG-69).
//
// RideMapView is rendered whole; only the native Mapbox module is replaced by
// components that write what the map would receive into the DOM: each
// ShapeSource's geometry and each layer's id. The tests read that back:
//   - during the trip, the route line starts under the vehicle and goes to
//     the destination; the stretch already travelled is not in the geometry
//     and no layer paints it in another colour;
//   - as the vehicle glides forward, the line shortens with it and never
//     leaves a gap in front of the marker;
//   - on the way to the pickup, the dashed approach line is cut the same way,
//     and the trip route (pickup → destination) is drawn whole.
// ============================================================

import { act, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { advance, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { haversineDistance } from '@tricigo/utils';
import { RideMapView } from '@/components/RideMapView';

vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

vi.mock('@/lib/mapbox', async (importOriginal) => {
  const React = await import('react');
  const original = await importOriginal<typeof import('@/lib/mapbox')>();
  const components = new Map<string, unknown>();
  // One component per Mapbox name, rendered as a div that carries what the
  // native map would get: the id, and a source's geometry as JSON.
  const component = (name: string) => {
    if (!components.has(name)) {
      const C = React.forwardRef<unknown, Record<string, unknown>>((props, ref) => {
        React.useImperativeHandle(ref, () => ({
          setCamera: () => {},
          getPointInView: async () => [0, 0],
          queryRenderedFeaturesInRect: async () => ({ features: [] }),
        }));
        return React.createElement(
          'div',
          {
            'data-mapbox': name,
            'data-id': typeof props.id === 'string' ? props.id : undefined,
            'data-shape': props.shape ? JSON.stringify(props.shape) : undefined,
          },
          props.children as React.ReactNode,
        );
      });
      C.displayName = `FakeMapbox.${name}`;
      components.set(name, C);
    }
    return components.get(name);
  };
  const fakeMapbox = new Proxy(
    { setAccessToken: () => {}, setTelemetryEnabled: () => {} } as Record<string, unknown>,
    { get: (target, key) => (typeof key === 'string' && !(key in target) ? component(key) : target[key as string]) },
  );
  return { ...original, getMapboxGL: () => fakeMapbox, ensureMapboxToken: () => {} };
});

interface Point {
  latitude: number;
  longitude: number;
}

// Havana, due east from the pickup to the destination: 11 points ~102 m
// apart, about 1 km.
const LAT = 23.1352;
const LNG0 = -82.37;
const M_PER_DEG_LAT = (6_371_000 * Math.PI) / 180;
const M_PER_DEG_LNG = M_PER_DEG_LAT * Math.cos((LAT * Math.PI) / 180);
const at = (eastM: number): Point => ({ latitude: LAT, longitude: LNG0 + eastM / M_PER_DEG_LNG });
const TRIP_ROUTE: Point[] = Array.from({ length: 11 }, (_, i) => ({ latitude: LAT, longitude: LNG0 + i * 0.001 }));
const PICKUP = TRIP_ROUTE[0]!;
const DROPOFF = TRIP_ROUTE[10]!;
// The driver comes to the pickup from 600 m west of it.
const APPROACH_ROUTE: Point[] = Array.from({ length: 7 }, (_, i) => at(-600 + i * 100));

function shapeCoordinates(sourceId: string): Point[] | null {
  const el = document.querySelector(`[data-mapbox="ShapeSource"][data-id="${sourceId}"]`);
  const shape = el?.getAttribute('data-shape');
  if (!shape) return null;
  const coords = (JSON.parse(shape) as { geometry: { coordinates: [number, number][] } }).geometry.coordinates;
  return coords.map(([longitude, latitude]) => ({ latitude, longitude }));
}

/** Where the vehicle marker is drawn (a Point source). */
function markerPoint(): Point {
  const raw = JSON.parse(
    document.querySelector('[data-mapbox="ShapeSource"][data-id="driver-marker-src"]')!.getAttribute('data-shape')!,
  ) as { geometry: { coordinates: [number, number] } };
  const [longitude, latitude] = raw.geometry.coordinates;
  return { latitude, longitude };
}

/** Meters from the start of TRIP_ROUTE to a point on it. */
const eastOf = (p: Point) => (p.longitude - LNG0) * M_PER_DEG_LNG;
const northOf = (p: Point) => (p.latitude - LAT) * M_PER_DEG_LAT;
/** A point `east` meters east and `north` meters north of TRIP_ROUTE's start. */
const xy = (east: number, north: number): Point => ({
  latitude: LAT + north / M_PER_DEG_LAT,
  longitude: LNG0 + east / M_PER_DEG_LNG,
});
// Around a block and back through the starting corner, then 1 km south (the
// cross-review's route): the second pass through (0,0) is 1200 m along.
const LOOP: Point[] = [xy(0, 0), xy(300, 0), xy(300, 300), xy(0, 300), xy(0, 0), xy(0, -1000)];
const LOOP_CORNERS = [xy(300, 0), xy(300, 300), xy(0, 300)];
/** True when no point of the line is on the loop (north of or east of the corner). */
const offTheLoop = (line: Point[]) => line.every((p) => northOf(p) < 0.5 && eastOf(p) < 0.5);
/** True when the line still has every corner of the loop. */
const hasTheLoop = (line: Point[]) =>
  LOOP_CORNERS.every((corner) => line.some((p) => haversineDistance(p, corner) < 1));

let moveDriver: (p: Point) => void = () => {};

function TripMap({ status, start, route, approach }: { status: string; start: Point; route: Point[]; approach?: Point[] }) {
  const [driver, setDriver] = useState(start);
  moveDriver = setDriver;
  return (
    <RideMapView
      pickupLocation={PICKUP}
      dropoffLocation={DROPOFF}
      driverLocation={driver}
      routeCoordinates={route}
      driverToPickupRoute={approach ?? null}
      rideStatus={status}
      vehicleType="moto"
      height={400}
    />
  );
}

let updateTrip: (driver: Point, route: Point[]) => void = () => {};

/** A trip whose driver position and live route change together, as when the
 *  live route is refetched from where the driver is. */
function LiveTripMap({ start, route }: { start: Point; route: Point[] }) {
  const [trip, setTrip] = useState({ driver: start, route });
  updateTrip = (driver, nextRoute) => setTrip({ driver, route: nextRoute });
  return (
    <RideMapView
      pickupLocation={PICKUP}
      dropoffLocation={DROPOFF}
      driverLocation={trip.driver}
      routeCoordinates={trip.route}
      rideStatus="in_progress"
      vehicleType="moto"
      height={400}
    />
  );
}

/** Line start and marker, sampled every 25 ms until `done` holds (or the wait ends). */
async function sampleGlide(done: (marker: Point) => boolean, ms: number) {
  const samples: Array<{ line: Point[]; marker: Point }> = [];
  await waitFor(() => {
    const line = shapeCoordinates('route')!;
    const marker = markerPoint();
    samples.push({ line, marker });
    expect(done(marker)).toBe(true);
  }, ms);
  return samples;
}

describe('rider ride map: only the route still ahead is drawn (TG-69)', () => {
  it('during the trip, the route starts under the vehicle and nothing paints the stretch travelled', async () => {
    await renderScreen(TripMap, { status: 'in_progress', start: at(400), route: TRIP_ROUTE });

    const line = await waitFor(() => {
      const c = shapeCoordinates('route');
      expect(c).not.toBeNull();
      expect(haversineDistance(c![0]!, at(400))).toBeLessThan(2);
      return c!;
    }, 2500);
    // To the destination, and nothing west of the vehicle.
    expect(line[line.length - 1]).toEqual(DROPOFF);
    for (const p of line) expect(eastOf(p)).toBeGreaterThan(395);
    expect(line.length).toBeLessThan(TRIP_ROUTE.length);
    // The old "travelled" layer is gone; the line is just the route ahead.
    expect(document.querySelector('[data-mapbox="LineLayer"][data-id="routeProgress"]')).toBeNull();
    expect(document.querySelector('[data-mapbox="LineLayer"][data-id="routeLine"]')).not.toBeNull();
  });

  it('shortens with the vehicle as it glides: no gap in front of the marker', async () => {
    // Fake timers: the glide is an animation on the clock, so the test moves
    // the clock itself and sees every step of it. Sampling the real 1 s glide
    // saw none of it when a loaded CI runner stalled for that second.
    vi.useFakeTimers();
    await renderScreen(TripMap, { status: 'in_progress', start: at(300), route: TRIP_ROUTE });
    await advance(1500);
    expect(eastOf(shapeCoordinates('route')![0]!)).toBeCloseTo(300, -1);

    await act(async () => moveDriver(at(700)));
    // Sample the glide (~1 s) every 50 ms until the vehicle gets there.
    const samples: Array<{ start: number; gap: number }> = [];
    for (let ms = 0; ms < 3000; ms += 50) {
      await advance(50);
      const start = shapeCoordinates('route')![0]!;
      samples.push({ start: eastOf(start), gap: haversineDistance(start, markerPoint()) });
      if (samples[samples.length - 1]!.start > 698) break;
    }
    expect(samples[samples.length - 1]!.start).toBeGreaterThan(698);
    // It really glided (several frames in between) and, at every one, the
    // line started where the marker was drawn and only moved forward.
    expect(samples.filter((s) => s.start > 305 && s.start < 695).length).toBeGreaterThan(3);
    for (const s of samples) expect(s.gap).toBeLessThan(2);
    for (let i = 1; i < samples.length; i++) expect(samples[i]!.start).toBeGreaterThanOrEqual(samples[i - 1]!.start - 0.01);

    // A sample a few meters back (GPS noise): the line stays under the marker.
    await act(async () => moveDriver(at(690)));
    await advance(1200); // let that glide finish
    expect(haversineDistance(shapeCoordinates('route')![0]!, markerPoint())).toBeLessThan(2);
  }, 10_000);

  it('on the way to the pickup, cuts the approach line and draws the trip route whole', async () => {
    await renderScreen(TripMap, {
      status: 'driver_en_route',
      start: at(-350),
      route: TRIP_ROUTE,
      approach: APPROACH_ROUTE,
    });

    const approach = await waitFor(() => {
      const c = shapeCoordinates('driver-to-pickup-route');
      expect(c).not.toBeNull();
      expect(haversineDistance(c![0]!, at(-350))).toBeLessThan(2);
      return c!;
    }, 2500);
    expect(approach[approach.length - 1]).toEqual(APPROACH_ROUTE[6]);
    for (const p of approach) expect(eastOf(p)).toBeGreaterThan(-355);

    // The trip has not started: its route is drawn from the pickup.
    expect(shapeCoordinates('route')).toEqual(TRIP_ROUTE);
  });

  it('before the pickup, a driver coming along the trip route does not cut the trip route', async () => {
    // The driver comes from the east down the same street the trip will take.
    const fromEast = Array.from({ length: 6 }, (_, i) => at(500 - i * 100));
    await renderScreen(TripMap, { status: 'driver_en_route', start: at(500), route: TRIP_ROUTE, approach: fromEast });

    await waitFor(() => {
      const c = shapeCoordinates('driver-to-pickup-route');
      expect(c).not.toBeNull();
      expect(haversineDistance(c![0]!, at(500))).toBeLessThan(2);
    }, 2500);
    // The whole trip is still ahead of the rider, so it is drawn whole.
    expect(shapeCoordinates('route')).toEqual(TRIP_ROUTE);
  });

  // TG-82: a point without coordinates in the LineString makes the native
  // source fail. A route that is cut drops it in routeAheadOf; one that is not
  // cut (before the pickup, the ride detail's trail) has to lose it too.
  it.each(['driver_en_route', 'in_progress'])('never hands the map a route point without coordinates (%s)', async (status) => {
    const unreadable = {} as Point;
    const route = [TRIP_ROUTE[0]!, unreadable, ...TRIP_ROUTE.slice(1)];
    await renderScreen(TripMap, { status, start: PICKUP, route });

    await waitFor(() => expect(shapeCoordinates('route')).toHaveLength(TRIP_ROUTE.length), 2500);
    const line = shapeCoordinates('route')!;
    for (const p of line) expect(Number.isFinite(p.latitude) && Number.isFinite(p.longitude)).toBe(true);
    expect(line[line.length - 1]).toEqual(DROPOFF);
  });

  it('after missed positions, the line catches up with the vehicle past a loop (review F1)', async () => {
    await renderScreen(TripMap, { status: 'in_progress', start: xy(0, 0), route: LOOP });
    // At the start the whole loop is ahead.
    await waitFor(() => {
      const line = shapeCoordinates('route')!;
      expect(haversineDistance(line[0]!, xy(0, 0))).toBeLessThan(2);
      expect(hasTheLoop(line)).toBe(true);
    }, 2500);

    // No positions while the driver goes around the block; the next one is
    // 100 m south of the corner, past the loop.
    await act(async () => moveDriver(xy(0, -100)));
    let samples = await sampleGlide((m) => northOf(m) < -99, 3000);
    // While the marker glides there and after, the loop is never drawn again,
    // and the line starts where the marker is.
    for (const { line, marker } of samples) {
      expect(offTheLoop(line)).toBe(true);
      expect(haversineDistance(line[0]!, marker)).toBeLessThan(2);
    }

    // And it keeps following the vehicle south: no late jump ahead of it.
    for (const south of [200, 400, 700]) {
      await act(async () => moveDriver(xy(0, -south)));
      samples = await sampleGlide((m) => northOf(m) < -south + 1, 3000);
      for (const { line, marker } of samples) {
        expect(offTheLoop(line)).toBe(true);
        expect(haversineDistance(line[0]!, marker)).toBeLessThan(2);
      }
    }
  }, 15_000);

  // Up one side of an avenue, across, and back down the other side, 20 m apart.
  const U_TURN = [xy(0, 0), xy(0, 200), xy(20, 200), xy(20, 0), xy(20, -600)];
  const hasTheTurn = (line: Point[]) => [xy(0, 200), xy(20, 200)].every((c) => line.some((p) => haversineDistance(p, c) < 1));

  it('GPS error on a stopped vehicle never takes the U still ahead off the map (third and fourth reviews)', async () => {
    vi.useFakeTimers();
    await renderScreen(TripMap, { status: 'in_progress', start: xy(0, 100), route: U_TURN });
    await advance(1500);
    const readings: Array<[number, number]> = [
      [5.143479, 98.996808], [14.970969, 118.020205], [11.373224, 92.144276], [0, 100],
      [16, 122], [18, 103], [13, 112], [16, 81], [0, 100], [0, 120], [0, 140], [0, 160],
    ];
    for (const [east, north] of readings) {
      await act(async () => moveDriver(xy(east, north)));
      for (let ms = 0; ms < 1200; ms += 200) {
        await advance(200);
        expect(hasTheTurn(shapeCoordinates('route')!)).toBe(true);
      }
    }
    expect(haversineDistance(shapeCoordinates('route')![0]!, xy(0, 160))).toBeLessThan(2);
  }, 15_000);

  it('after missed positions around that U, the side already driven goes once the vehicle is clear of it', async () => {
    vi.useFakeTimers();
    await renderScreen(TripMap, { status: 'in_progress', start: xy(0, 100), route: U_TURN });
    await advance(1500);
    for (const north of [100, 60, 40]) {
      await act(async () => moveDriver(xy(20, north)));
      await advance(1200);
      expect(hasTheTurn(shapeCoordinates('route')!)).toBe(true);
    }
    for (const north of [-60, -120]) {
      await act(async () => moveDriver(xy(20, north)));
      await advance(1200);
      const line = shapeCoordinates('route')!;
      expect(haversineDistance(line[0]!, markerPoint())).toBeLessThan(2);
      for (const p of line) expect(eastOf(p)).toBeGreaterThan(19);
    }
  }, 15_000);

  // 10 m is the review's case; 60 m (a sample every few seconds) puts the
  // marker farther from the new route's start than from its later pass.
  it.each([10, 60])(
    'a live route that arrives while the marker still glides %i m behind keeps the loop still ahead (review F2)',
    async (behindM) => {
      await renderScreen(LiveTripMap, { start: xy(0, 0), route: [xy(-200, 0), xy(0, 0), xy(0, -1000)] });
      await waitFor(() => expect(haversineDistance(shapeCoordinates('route')![0]!, xy(0, 0))).toBeLessThan(2), 2500);

      // In one update the driver is `behindM` east and the route refetched
      // from there arrives; it passes through (0,0), where the marker still
      // is, again after the loop.
      const fresh = [xy(behindM, 0), xy(300, 0), xy(300, 300), xy(0, 300), xy(0, 0), xy(0, -1000)];
      await act(async () => updateTrip(xy(behindM, 0), fresh));
      const samples = await sampleGlide((m) => eastOf(m) > behindM - 0.5, 3000);
      // At every frame of the glide, and after it, the whole loop is ahead.
      for (const { line } of samples) expect(hasTheLoop(line)).toBe(true);
      const line = shapeCoordinates('route')!;
      expect(line).toHaveLength(fresh.length);
      expect(haversineDistance(line[0]!, markerPoint())).toBeLessThan(2);
      expect(line[line.length - 1]).toEqual(fresh[fresh.length - 1]);
    },
  );
});

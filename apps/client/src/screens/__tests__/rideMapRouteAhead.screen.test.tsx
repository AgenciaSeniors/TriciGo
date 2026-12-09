// ============================================================
// The rider's ride map draws only what is left of the route (TG-69).
//
// RideMapView is rendered whole; only the native Mapbox module is replaced by
// components that write what the map would receive into the DOM: each
// ShapeSource's geometry and each layer's id. The tests read that back:
//   - during the trip, the route line starts under the vehicle and goes to
//     the destination; the stretch already travelled is not in the geometry
//     and no layer paints it in another colour;
//   - as the vehicle glides forward, the line shortens with it, never grows
//     back and never leaves a gap in front of the marker;
//   - on the way to the pickup, the dashed approach line is cut the same way,
//     and the trip route (pickup → destination) is drawn whole.
// ============================================================

import { act, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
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

  it('shortens with the vehicle as it glides: no gap in front of the marker, never grows back', async () => {
    await renderScreen(TripMap, { status: 'in_progress', start: at(300), route: TRIP_ROUTE });
    await waitFor(() => expect(eastOf(shapeCoordinates('route')![0]!)).toBeCloseTo(300, -1), 2500);

    await act(async () => moveDriver(at(700)));
    // Sample the glide (~1 s, every 25 ms) until the vehicle gets there.
    const samples: Array<{ start: number; gap: number }> = [];
    await waitFor(() => {
      const start = shapeCoordinates('route')![0]!;
      samples.push({ start: eastOf(start), gap: haversineDistance(start, markerPoint()) });
      expect(samples[samples.length - 1]!.start).toBeGreaterThan(698);
    }, 3000);
    // It really glided (several frames in between) and, at every one, the
    // line started where the marker was drawn and only moved forward.
    expect(samples.filter((s) => s.start > 305 && s.start < 695).length).toBeGreaterThan(3);
    for (const s of samples) expect(s.gap).toBeLessThan(2);
    for (let i = 1; i < samples.length; i++) expect(samples[i]!.start).toBeGreaterThanOrEqual(samples[i - 1]!.start - 0.01);

    // A sample a few meters back (GPS noise) does not grow the line again.
    await act(async () => moveDriver(at(690)));
    // Let that glide finish (inside act: the marker moves on animation frames).
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    });
    expect(eastOf(shapeCoordinates('route')![0]!)).toBeGreaterThan(698);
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
});

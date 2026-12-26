// TG-89: the lines of a ride in course (the trip, the driver to the pickup and the driver to the
// destination) are asked for the vehicle of that ride, not for a car.
import { beforeEach, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';

const asked = vi.hoisted(() => [] as { points: number; service: unknown }[]);
vi.mock('@tricigo/api', async (original) => {
  const route = { coordinates: [[23.1594, -82.3278], [23.12, -82.33], [23.1393, -82.3823]], distance_m: 17800, duration_s: 2400 };
  const round = { ...route, vehicle_route: { status: 'avoided', place: 'x' } };
  return {
    ...(await original<object>()),
    fetchCarRoute: async () => route,
    routeForVehicle: async (_: unknown, points: unknown[], service: unknown) => { asked.push({ points: points.length, service }); return round; },
    fetchVehicleRoute: async (points: unknown[], service: unknown) => { asked.push({ points: points.length, service }); return round; },
  };
});

import { useRideLines } from '@/hooks/useRideLines';

const PICKUP = { latitude: 23.15941, longitude: -82.32786 };
const DROPOFF = { latitude: 23.13933, longitude: -82.38238 };
const DRIVER = { latitude: 23.1352, longitude: -82.3597 };
const STOP = { latitude: 23.1284, longitude: -82.3412 };

beforeEach(() => { asked.length = 0; });

it.each([
  ['driver_en_route', [2, 3]], // the driver to the pickup, and the trip by its stop
  ['in_progress', [3, 3]], // the driver by the stop, and the trip
])('%s: every line is for the vehicle of the ride', async (status, points) => {
  let lines!: ReturnType<typeof useRideLines>;
  const stops = [STOP];
  await renderScreen(() => {
    lines = useRideLines({ pickup: PICKUP, dropoff: DROPOFF, status, driver: DRIVER, stops, pendingStops: stops, service: 'triciclo_basico' });
    return null;
  });
  await waitFor(() => expect(asked.map((a) => a.points).sort()).toEqual(points));
  expect(new Set(asked.map((a) => a.service))).toEqual(new Set(['triciclo_basico']));
  await waitFor(() => expect(lines.goesAround).toBe(true));
});

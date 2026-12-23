// @vitest-environment jsdom
// TG-89: the voice asks for the route of the ride's vehicle, also when it recalculates, and tells the
// banner when that vehicle may not use a stretch. Which route that is: packages/api vehicleRoutes.test.ts.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GeoPoint } from '@tricigo/utils';

vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
const h = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock('@tricigo/api', () => ({ fetchVehicleNavigationRoute: h.ask }));
vi.mock('@tricigo/utils', async () => ({
  ...(await import('../../../../../packages/utils/src/geo')),
  ...(await import('../../../../../packages/utils/src/navigation')),
  ...(await import('../../../../../packages/utils/src/tripLeg')),
}));

import { useInAppNavigation, type UseInAppNavigationReturn } from '../useInAppNavigation';

const at = (lng: number, lat = 23.13): GeoPoint => ({ latitude: lat, longitude: lng });
const step = (type: string, lng: number, distance_m: number) => ({
  distance_m, duration_s: distance_m / 5, name: 'Calle A', maneuver_type: type, maneuver_modifier: '',
  maneuver_location: [23.13, lng], geometry: [],
});
const answer = (vehicle_route?: object) => ({
  coordinates: [[23.13, -82.38], [23.13, -82.378], [23.13, -82.376]], distance_m: 410, duration_s: 82,
  steps: [step('depart', -82.38, 410), step('arrive', -82.376, 0)], ...(vehicle_route ? { vehicle_route } : {}),
});

let root: Root;
let nav: UseInAppNavigationReturn;
let position = at(-82.38);
function Harness() {
  nav = useInAppNavigation(position, false, 'triciclo_basico');
  return null;
}
const render = () => act(async () => root.render(createElement(Harness)));

beforeEach(async () => {
  h.ask.mockReset();
  position = at(-82.38);
  root = createRoot(document.createElement('div'));
  await render();
});
afterEach(async () => { await act(async () => root.unmount()); });

it("asks for the vehicle's route through the stops, and again when it recalculates", async () => {
  const notice = { status: 'avoided', place: 'Túnel de la bahía' };
  h.ask.mockResolvedValue(answer(notice));
  expect(nav.vehicleRoute).toBeNull();
  await act(async () => { await nav.startNavigation(at(-82.376), [at(-82.378)], { leg: 'dropoff' }); });
  expect(h.ask).toHaveBeenLastCalledWith(
    [{ lat: 23.13, lng: -82.38 }, { lat: 23.13, lng: -82.378 }, { lat: 23.13, lng: -82.376 }], 'triciclo_basico');
  expect(nav.vehicleRoute).toEqual(notice);

  h.ask.mockResolvedValue(answer({ ...notice, status: 'unavoidable' }));
  position = at(-82.379, 23.1306); // 60 m off the route
  await render();
  expect(h.ask).toHaveBeenCalledTimes(2);
  expect(h.ask.mock.calls[1]![1]).toBe('triciclo_basico');
  expect(nav.vehicleRoute?.status).toBe('unavoidable');

  await act(async () => { nav.stopNavigation(); });
  expect(nav.vehicleRoute).toBeNull();
});

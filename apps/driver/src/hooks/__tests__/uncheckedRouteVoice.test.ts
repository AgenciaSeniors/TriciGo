// @vitest-environment jsdom
// TG-89: a route whose line has a hole after the tunnel, with good maneuvers. A tricycle was told to
// turn into the tunnel (Codex on #2076, eighth round). The real rule and the real navigation together:
// only the router, the switch and the voice are fake.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { routeFixture, routePlace } from '../../../../../packages/utils/src/__tests__/fixtures/vehicleRoutes';

const h = vi.hoisted(() => ({ speak: vi.fn(), on: true }));
vi.mock('expo-speech', () => ({ speak: h.speak, stop: vi.fn(async () => undefined) }));
vi.mock('../../../../../packages/api/src/client', () => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: h.on ? { value: true } : null, error: null }) };
  return { getSupabaseClient: () => ({ from: () => query }) };
});
vi.mock('@tricigo/api', () => import('../../../../../packages/api/src/vehicleRoutes'));
vi.mock('@tricigo/utils', async () => ({
  ...(await import('../../../../../packages/utils/src/geo')),
  ...(await import('../../../../../packages/utils/src/navigation')),
  ...(await import('../../../../../packages/utils/src/tripLeg')),
  ...(await import('../../../../../packages/utils/src/vehicleRoutes')),
}));

import { resetVehicleRoutes } from '../../../../../packages/api/src/vehicleRoutes';
import { useInAppNavigation, type UseInAppNavigationReturn } from '../useInAppNavigation';

const geo = ({ lat, lng }: { lat: number; lng: number }) => ({ latitude: lat, longitude: lng });
const [HOME, MORRO] = [geo(routePlace('habana-vieja')), geo(routePlace('morro'))];
const car = routeFixture('habana-vieja', 'morro', 'today');
const holed: [number, number][] = [...car.coordinates.slice(0, -1), [23.2, -82.345], car.coordinates.at(-1)!];
const round = routeFixture('habana-vieja', 'morro', 'allowed').coordinates;

let root: Root;
let nav: UseInAppNavigationReturn;
let roundComes: boolean;
let asked: number;

function reply(line: [number, number][], street: string, legs: number) {
  const step = (type: string, name: string, [lat, lng]: [number, number]) => ({
    distance: 900, duration: 90, name, geometry: { coordinates: [] }, maneuver: { type, modifier: 'left', location: [lng, lat] },
  });
  return new Response(JSON.stringify({ routes: [{
    distance: 3700, duration: 600, geometry: { coordinates: line.map(([lat, lng]) => [lng, lat]) },
    legs: Array.from({ length: legs }, () => ({ steps: [step('depart', street, line[0]!), step('turn', street, line[1]!), step('arrive', '', line.at(-1)!)] })),
  }] }));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', 'token');
  resetVehicleRoutes();
  h.on = true;
  h.speak.mockReset();
  roundComes = false;
  asked = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const points = url.split('/driving/')[1]!.split('?')[0]!.split(';');
    if (url.includes('mapbox')) asked += 1;
    if (points.length === 2) return reply(holed, 'Túnel de la Bahía', 1);
    if (!roundComes) throw new TypeError('Network request failed');
    return reply(round, 'Vía Blanca', 2);
  }));
  root = createRoot(document.createElement('div'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const said = () => h.speak.mock.calls.map((c) => c[0] as string).join(' | ');
async function guide(service: string) {
  const Harness = () => { nav = useInAppNavigation(HOME, true, service); return null; };
  await act(async () => root.render(createElement(Harness)));
  await act(async () => { await nav.startNavigation(MORRO, [], { leg: 'dropoff' }); });
}

it('says and shows no maneuver of it, warns, and guides when a route that can be checked comes', async () => {
  await guide('triciclo_basico');
  expect(said()).toBe('');
  expect(nav).toMatchObject({ isNavigating: true, steps: [], currentStep: null, vehicleRoute: { status: 'unavoidable' } });
  roundComes = true;
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(nav.vehicleRoute?.status).toBe('avoided');
  expect(said()).toContain('Vía Blanca');
  expect(said()).not.toContain('Túnel');
});

it.each([['a car', 'auto_standard', true], ['the switch off', 'triciclo_basico', false]])('with %s it is said as today', async (_name, service, on) => {
  h.on = on;
  await guide(service);
  expect(said()).toContain('Túnel de la Bahía');
  expect(nav.vehicleRoute).toBeNull();
  expect(asked).toBe(1);
});

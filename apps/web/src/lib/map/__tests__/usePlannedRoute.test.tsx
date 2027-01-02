// TG-89: the trip's line for a vehicle, then for another, while the router has not answered. The
// router is paid by the request: the car's route is asked for once, whatever the switch says, and the
// late answer of one vehicle does not replace the line of the last one (Codex on #2076).
import { act, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeRequest } from '@tricigo/screen-test/fakeSupabase';
import { resetVehicleRoutes } from '@tricigo/api';
import { clearRouteCache } from '@tricigo/utils';
import { routeFixture, routePlace } from '../../../../../../packages/utils/src/__tests__/fixtures/vehicleRoutes';
import { usePlannedRoute, type RideRoute } from '../useRideRoutes';

const [HOME, MORRO] = [routePlace('habana-vieja'), routePlace('morro')];
const POINTS = [HOME, MORRO].map(({ lat, lng }) => ({ latitude: lat, longitude: lng }));
const car = routeFixture('habana-vieja', 'morro', 'today');
const round = routeFixture('habana-vieja', 'morro', 'allowed');

type Route = typeof car;
let asked: { points: string[]; answer: (route: Route | null) => void }[];

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_MAPBOX_TOKEN', 'token');
  asked = [];
  resetVehicleRoutes();
  clearRouteCache();
  const others = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (!String(url).includes('/driving/')) return others(url, init);
    if (!String(url).includes('mapbox')) return Promise.reject(new TypeError('Network request failed'));
    return new Promise<Response>((done, fail) => {
      asked.push({
        points: String(url).split('/driving/')[1]!.split('?')[0]!.split(';'),
        answer: (r) => (r ? done(new Response(JSON.stringify({ routes: [{
          distance: r.distance_m, duration: r.duration_s, geometry: { coordinates: r.coordinates.map(([lat, lng]) => [lng, lat]) }, legs: [],
        }] }))) : fail(new TypeError('Network request failed'))),
      });
    });
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

let shown: RideRoute | null;
let reads: number;
let ride: (service: string) => Promise<void>;
async function show(flag: (req: FakeRequest) => Response) {
  reads = 0;
  installFakeSupabase().onPath('/rest/v1/feature_flags', (req) => { reads += 1; return flag(req); });
  await renderScreen(() => {
    const [service, setService] = useState('triciclo_basico');
    ride = (next) => act(async () => setService(next));
    shown = usePlannedRoute(POINTS, true, service);
    return null;
  });
}
const answer = (n: number, route: Route | null) => act(async () => {
  asked[n]!.answer(route);
  await new Promise((done) => { setTimeout(done, 20); });
});
const middle = (r: Route) => r.coordinates[Math.floor(r.coordinates.length / 2)]!;
const goesBy = (r: Route) => JSON.stringify(shown?.path.points ?? shown).includes(String(middle(r)[0]));

it.each<[string, (req: FakeRequest) => Response]>([
  ['off', (req) => restRowsResponse(req, [{ value: false }])],
  ['absent', (req) => restRowsResponse(req, [])],
  ['unreadable', () => json({ message: 'down' }, { status: 500 })],
])('with the switch %s, another vehicle asks the router for nothing', async (_name, flag) => {
  await show(flag);
  await ride('auto_standard');
  await ride('triciclo_basico');
  expect(asked).toHaveLength(1);
  await answer(0, car);
  expect(goesBy(car)).toBe(true);
  await ride('moto_standard');
  expect(asked).toHaveLength(1);
  expect(reads).toBeGreaterThan(0);
});

it('nor after a request that failed', async () => {
  await show((req) => restRowsResponse(req, []));
  await answer(0, null);
  expect(shown?.straight).toBe(true);
  await ride('moto_standard');
  expect(asked).toHaveLength(1);
});

it('with it on, only the way round is asked for, and a late one does not replace the line of the last vehicle', async () => {
  await show((req) => restRowsResponse(req, [{ value: true }]));
  await answer(0, car);
  expect(asked).toHaveLength(2);
  await ride('auto_standard');
  await answer(1, round);
  expect(goesBy(car)).toBe(true);
  expect(goesBy(round)).toBe(false);
  await ride('triciclo_basico');
  expect(asked).toHaveLength(2);
  await act(async () => { await new Promise((done) => { setTimeout(done, 20); }); });
  expect(goesBy(round)).toBe(true);
});

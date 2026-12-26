// TG-89: what a rider is quoted for five real trips of Havana, with the switch off and on. The quote
// runs for real; the double answers like PostgREST and like the router (with real routes).
// Prices: the morning band of production on 2026-12-23.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { routeFixture, routePlace } from '../../../../utils/src/__tests__/fixtures/vehicleRoutes';

const MORNING: Record<string, [base: number, km: number, min: number, minimum: number]> = {
  triciclo_basico: [251, 572, 29, 1684],
  moto_standard: [0, 340, 19, 781],
  auto_standard: [232, 1038, 38, 1953],
};
let switchOn = false;
let roundIsDown = false;
let riding = 'triciclo_basico'; // the service of the ride under way
let down: (points: string[]) => boolean = () => false;
const at = (id: string) => { const p = routePlace(id); return `${p.lng},${p.lat}`; };
const PLACES = ['la-punta', 'habana-vieja', 'casablanca', 'regla', 'morro', 'guanabo', 'vedado', 'habana-del-este'];

let routesAsked = 0;
let clock = Date.now();
let flagFault: 'error' | 'no network' | 'timeout' | null = null;
/** Where the ride in progress goes. */
let rideTo: { lat: number; lng: number } = routePlace('habana-vieja');
const fakeFetch = async (input: RequestInfo | URL): Promise<Response> => {
  const url = new URL(String(input));
  const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  if (url.hostname === 'api.mapbox.com') {
    routesAsked += 1;
    const points = url.pathname.split('/driving/')[1]!.split(';');
    const [from, to] = [points[0], points.at(-1)].map((p) => PLACES.find((id) => at(id) === p)!);
    const round = points.some((p) => Number(p.split(',')[1]) < 23.121);
    if ((round && roundIsDown) || down(points)) throw new TypeError('Network request failed');
    // La Punta is on the car's way from Habana Vieja to the tunnel.
    const route = routeFixture(from === 'la-punta' ? 'habana-vieja' : from!, to!, round ? 'allowed' : 'today');
    return reply({ routes: [{ distance: route.distance_m, duration: route.duration_s, geometry: { coordinates: route.coordinates.map(([lat, lng]) => [lng, lat]) } }] });
  }
  if (url.hostname !== 'fake.invalid') throw new TypeError('Network request failed');
  const table = url.pathname.split('/').pop()!;
  if (/surcharge/.test(table)) return new Response('{"code":"57014","message":"timeout"}', { status: 500 });
  if (table === 'get_weather_surge') return reply(1);
  if (table === 'feature_flags') {
    if (flagFault === 'error') return new Response('{"message":"down"}', { status: 500, headers: { 'content-type': 'application/json' } });
    if (flagFault === 'no network') throw new TypeError('Network request failed');
    if (flagFault === 'timeout') return new Promise<Response>(() => {});
    return reply([{ value: switchOn }]);
  }
  if (table === 'rides') {
    const [from, to] = [routePlace('vedado'), rideTo];
    return reply([{ service_type: riding, pickup_lat: from.lat, pickup_lng: from.lng, dropoff_lat: to.lat, dropoff_lng: to.lng }]);
  }
  if (table !== 'service_type_configs' && table !== 'pricing_rules') return reply([]);
  const slug = (url.searchParams.get('slug') ?? url.searchParams.get('service_type'))!.slice(3);
  const [base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup] = MORNING[slug]!;
  const row = { id: slug, slug, service_type: slug, is_active: true, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup };
  return reply(table === 'pricing_rules' ? [] : row);
};

const client = createClient('https://fake.invalid', 'key', { global: { fetch: fakeFetch as typeof fetch }, auth: { persistSession: false } });
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));
vi.mock('../exchange-rate.service', () => ({ exchangeRateService: { getConfirmedUsdCupRate: vi.fn().mockResolvedValue(980) } }));

import { clearRouteCache } from '@tricigo/utils';
import { fetchCarRoute, fetchVehicleRoute, resetVehicleRoutes, routeOfQuote } from '../../vehicleRoutes';
import { rideService } from '../ride.service';

const quote = (from: string, to: string, service_type: 'triciclo_basico' | 'moto_standard' | 'auto_standard') => {
  const [a, b] = [routePlace(from), routePlace(to)];
  return rideService.getLocalFareEstimate({ service_type, pickup_lat: a.lat, pickup_lng: a.lng, dropoff_lat: b.lat, dropoff_lng: b.lng });
};
const read = async (...trip: Parameters<typeof quote>) => {
  const e = await quote(...trip);
  return [e.estimated_distance_m, e.estimated_fare_cup];
};

beforeEach(() => {
  switchOn = false;
  roundIsDown = false;
  down = () => false;
  vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', 'token');
  vi.stubGlobal('fetch', fakeFetch);
  clearRouteCache();
  resetVehicleRoutes();
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const TRIPS: [string, string, triciclo: [number[], number[]], moto: [number[], number[]]][] = [
  ['vedado', 'habana-del-este', [[7914, 5088], [18432, 11484]], [[7914, 2894], [18432, 6719]]],
  ['habana-vieja', 'casablanca', [[5267, 3499], [16231, 10172]], [[5267, 1945], [16231, 5936]]],
  ['habana-vieja', 'regla', [[8953, 5718], [8953, 5718]], [[8953, 3271], [8953, 3271]]],
  ['habana-vieja', 'morro', [[3653, 2524], [19412, 12081]], [[3653, 1362], [19412, 7076]]],
  ['habana-vieja', 'guanabo', [[26561, 16235], [29792, 18240]], [[26561, 9549], [29792, 10750]]],
];

describe('five trips', () => {
  it.each(TRIPS)('%s to %s: nothing changes with the switch off', async (from, to, triciclo, moto) => {
    expect(await read(from, to, 'triciclo_basico')).toEqual(triciclo[0]);
    expect(await read(from, to, 'moto_standard')).toEqual(moto[0]);
    expect(await quote(from, to, 'triciclo_basico')).not.toHaveProperty('vehicle_route');
  });

  it.each(TRIPS)('%s to %s: with it on, the way the vehicle can go; a car is the same', async (from, to, triciclo, moto) => {
    const car = await read(from, to, 'auto_standard');
    switchOn = true;
    expect(await read(from, to, 'triciclo_basico')).toEqual(triciclo[1]);
    expect(await read(from, to, 'moto_standard')).toEqual(moto[1]);
    expect(await read(from, to, 'auto_standard')).toEqual(car);
    expect((await quote(from, to, 'triciclo_basico')).vehicle_route)
      .toEqual(to === 'regla' ? undefined : { status: 'avoided', place: 'Túnel de la bahía' });
    expect(await quote(from, to, 'auto_standard')).not.toHaveProperty('vehicle_route');
  });
});

it("a way round that does not come leaves today's price, and says so", async () => {
  switchOn = true;
  roundIsDown = true;
  const estimate = await quote('habana-vieja', 'morro', 'triciclo_basico');
  expect([estimate.estimated_distance_m, estimate.estimated_fare_cup]).toEqual([3653, 2524]);
  expect(estimate.vehicle_route).toEqual({ status: 'unavoidable', place: 'Túnel de la bahía' });
});

describe('the price and the note say the same', () => {
  const [home, stop, morro] = ['habana-vieja', 'la-punta', 'morro'].map(routePlace);
  const withStop = async () => {
    const e = await rideService.getLocalFareEstimate({
      service_type: 'triciclo_basico', pickup_lat: home!.lat, pickup_lng: home!.lng, dropoff_lat: morro!.lat, dropoff_lng: morro!.lng,
      waypoints: [stop!],
    });
    // Without what the stop adds: the server prices that by itself (00829).
    return [e.estimated_distance_m, e.estimated_fare_cup - e.stops_surcharge_cup!, e.vehicle_route?.status];
  };
  const isRound = (points: string[]) => points.some((p) => Number(p.split(',')[1]) < 23.121);
  const hasStop = (points: string[]) => points.includes(at('la-punta'));

  it('with a stop, goes round only when both of its routes do', async () => {
    const [, today] = await withStop();
    switchOn = true;
    resetVehicleRoutes();
    const [metres, fare, status] = await withStop();
    expect([metres, status]).toEqual([19412, 'avoided']);
    expect(fare as number).toBeGreaterThan((today as number) * 4);

    for (const lost of [(p: string[]) => isRound(p) && hasStop(p), (p: string[]) => isRound(p) && !hasStop(p)]) {
      clearRouteCache();
      resetVehicleRoutes();
      down = lost;
      expect(await withStop()).toEqual([3653, today, 'unavoidable']);
    }
  });

  // Codex on #2076: the price said 3.7 km and the map drew 19.4.
  it('the map draws the route of the price, whichever of the two is lost and although its own came', async () => {
    switchOn = true;
    const points = [home!, stop!, morro!];
    const losses = [() => false, (p: string[]) => isRound(p) && hasStop(p), (p: string[]) => isRound(p) && !hasStop(p)];
    for (const [i, lost] of losses.entries()) {
      clearRouteCache();
      resetVehicleRoutes();
      down = lost;
      const e = await rideService.getLocalFareEstimate({
        service_type: 'triciclo_basico', pickup_lat: home!.lat, pickup_lng: home!.lng, dropoff_lat: morro!.lat, dropoff_lng: morro!.lng, waypoints: [stop!],
      });
      down = () => false; // the map asks a moment later, with the network back
      const own = await fetchVehicleRoute(points, 'triciclo_basico');
      expect(own?.vehicle_route?.status).toBe('avoided');
      const drawn = routeOfQuote(e, points, own, await fetchCarRoute(points))!;
      expect(drawn.distance_m).toBe(e.estimated_distance_m);
      expect(drawn.coordinates.some(([lat]) => lat < 23.121)).toBe(i === 0);
      expect(e.vehicle_route?.status).toBe(i === 0 ? 'avoided' : 'unavoidable');
      // The quote of another trip decides nothing of this one's way round.
      expect(routeOfQuote(e, [morro!, home!], null, null)).toBeNull();
      expect(routeOfQuote(null, points, own, null)).toBe(own);
    }
  });

  it('with no route at all, the straight line across the bay says it may be longer', async () => {
    down = () => true; // trips no other test asks for: the quote keeps a route for a while
    const off = await quote('morro', 'habana-vieja', 'triciclo_basico');
    expect(off).not.toHaveProperty('vehicle_route');
    switchOn = true;
    resetVehicleRoutes();
    expect(await quote('morro', 'habana-vieja', 'triciclo_basico'))
      .toEqual({ ...off, vehicle_route: { status: 'unavoidable', place: 'Túnel de la bahía' } });
    expect(await quote('morro', 'habana-vieja', 'auto_standard')).not.toHaveProperty('vehicle_route');
    expect(await quote('vedado', 'habana-vieja', 'triciclo_basico')).not.toHaveProperty('vehicle_route');
  });
});

// The double refuses preview_stops_surcharge and estimate_waypoint_surcharge_preview: the price of the
// stop is the device's. Vedado, El Morro, Habana Vieja: 26 km more by the bay, there and back.
describe('a stop across the bay, when the server does not price it', () => {
  const [from, to, morro] = ['vedado', 'habana-vieja', 'morro'].map(routePlace);
  const surcharge = async (service_type: 'triciclo_basico' | 'auto_standard') => (await rideService.getLocalFareEstimate({
    service_type, pickup_lat: from!.lat, pickup_lng: from!.lng, dropoff_lat: to!.lat, dropoff_lng: to!.lng, waypoints: [morro!],
  })).stops_surcharge_cup!;
  const added = async (service: string) => {
    riding = service;
    return (await rideService.estimateWaypointAddition('r-1', morro!.lat, morro!.lng)).extraFareCup;
  };

  it('counts the way round, in the quote and during the ride; a car pays the same', async () => {
    down = () => true;
    const [quoted, car, during, carDuring] = [
      await surcharge('triciclo_basico'), await surcharge('auto_standard'), await added('triciclo_basico'), await added('auto_standard')];
    switchOn = true;
    resetVehicleRoutes();
    for (const more of [(await surcharge('triciclo_basico')) - quoted, (await added('triciclo_basico')) - during]) {
      expect(more / 572 / 1.3).toBeGreaterThan(24);
      expect(more / 572 / 1.3).toBeLessThan(28);
    }
    expect([await surcharge('auto_standard'), await added('auto_standard')]).toEqual([car, carDuring]);
  });

  // Codex on #2076: with the switch turned off and the read failing, the price kept the way round.
  it.each(['error', 'no network', 'timeout'] as const)('after its 5 minutes, a switch that cannot be read (%s) is off for the price too', async (fault) => {
    // The whole quote (distance, price, note), what the stop adds in it and during the ride, and how many routes it asks for.
    const both = async () => {
      down = () => false;
      clearRouteCache();
      vi.setSystemTime(clock += 6 * 60_000); // the quote keeps a route for a while
      routesAsked = 0;
      const trip = [await quote('habana-vieja', 'morro', 'triciclo_basico'), routesAsked];
      down = () => true;
      return [...trip, await surcharge('triciclo_basico'), await added('triciclo_basico')];
    };
    vi.useFakeTimers();
    try {
      const off = await both();
      expect(off[1]).toBe(1);
      switchOn = true;
      resetVehicleRoutes();
      expect(await both()).not.toEqual(off);
      flagFault = fault;
      const late = both();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await late).toEqual(off);
    } finally {
      flagFault = null;
      vi.useRealTimers();
    }
  });

  // The direct trip has the way round in its price, as on the server (00829): a stop south of the bay is on that way.
  it('a stop that is on the way round adds nothing', async () => {
    const south = { lat: 23.1, lng: -82.33 };
    down = () => true;
    switchOn = true;
    resetVehicleRoutes();
    expect((await rideService.getLocalFareEstimate({
      service_type: 'triciclo_basico', pickup_lat: from!.lat, pickup_lng: from!.lng, dropoff_lat: morro!.lat, dropoff_lng: morro!.lng, waypoints: [south],
    })).stops_surcharge_cup).toBe(0);
    riding = 'triciclo_basico';
    rideTo = morro!;
    try {
      expect((await rideService.estimateWaypointAddition('r-1', south.lat, south.lng)).extraFareCup).toBe(0);
    } finally {
      rideTo = to!;
    }
  });
});

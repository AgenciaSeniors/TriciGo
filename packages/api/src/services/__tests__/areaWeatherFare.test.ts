// TG-33: real supabase-js transport, exact pickup keys and migration compatibility.
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const server = { requests: [] as Array<{ name: string; body: Record<string, unknown> }>, missing: false, failure: false, closed: false };
const client = createClient('https://area-fare.test', 'test', {
 auth: { persistSession: false, autoRefreshToken: false },
 global: { fetch: async (input, init) => {
  const name = new URL(String(input)).pathname.split('/').pop()!;
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
  server.requests.push({ name, body });
  let data: unknown = [];
  let status = 200;
  if (name === 'service_type_configs') data = { id: 'moto', slug: 'moto_standard', is_active: true,
   base_fare_cup: 0, per_km_rate_cup: 0, per_minute_rate_cup: 0, min_fare_cup: 1000 };
  const forecast = name === 'get_weather_forecast_surge';
  if (name === 'get_weather_surge_at' || forecast) {
   const spatial = name === 'get_weather_surge_at' || 'p_lat' in body;
   if (spatial && (server.missing || server.failure)) {
    status = server.missing ? 404 : 503;
    data = { code: server.missing ? 'PGRST202' : 'PGRST000', message: 'unavailable' };
   } else if (!spatial && server.closed) {
    status = 403;
    data = { code: '42501', message: 'permission denied for function get_weather_forecast_surge' };
   } else {
    const factor = spatial ? body.p_lat === 22.784 ? 1.7 : 1 : 2;
    data = forecast ? { source: 'forecast', multiplier: factor, potential_multiplier: factor, pop: 0.8, condition: 'rain' } : factor;
   }
  }
  if (name === 'get_weather_surge') data = 2;
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
 } },
});
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));
vi.mock('../exchange-rate.service', () => ({ exchangeRateService: { getConfirmedUsdCupRate: vi.fn(async () => 1000) } }));
vi.mock('@tricigo/utils', async original => ({ ...(await original<typeof import('@tricigo/utils')>()),
 fetchRoute: async () => ({ distance_m: 3000, duration_s: 600, coordinates: [] }),
}));
import { rideService } from '../ride.service';
let step = 0;
beforeEach(() => {
 vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 28, 12, ++step) });
 server.requests = []; server.missing = false; server.failure = false; server.closed = false;
});
afterEach(() => vi.useRealTimers());
const trip = (lat: number, forecast: boolean) => ({ service_type: 'moto_standard' as const,
 pickup_lat: lat, pickup_lng: -81.40, dropoff_lat: lat + 0.02, dropoff_lng: -81.40,
 ...(forecast ? { scheduled_at: '2026-12-29T12:30:00Z' } : {}),
});

describe('pickup weather in the quote', () => {
 it.each([false, true])('separates both sides of the boundary without rounding (forecast %s)', async forecast => {
  for (const lat of [22.784, 22.781, 22.781, 22.784]) {
   const quote = await rideService.getLocalFareEstimate(trip(lat, forecast));
   expect(quote.surge_multiplier).toBe(lat === 22.784 ? 1.7 : 1);
   expect(quote.estimated_fare_cup).toBe(lat === 22.784 ? 1700 : 1000);
  }
  const requests = server.requests.filter(r => r.name === (forecast ? 'get_weather_forecast_surge' : 'get_weather_surge_at'));
  expect(requests).toHaveLength(2);
  expect(requests.map(r => r.body)).toEqual([22.784,22.781].map(lat => ({ p_lat: lat, p_lng: -81.40,
   ...(forecast ? { p_at: '2026-12-29T12:30:00Z' } : {}) })));
 });
 it.each([false, true])('isolates simultaneous pickups (forecast %s)', async forecast => {
  const quotes = await Promise.all([22.781,22.784].map(lat => rideService.getLocalFareEstimate(trip(lat, forecast))));
  expect(quotes.map(q => q.surge_multiplier)).toEqual([1,1.7]);
 });
 it.each([false, true])('uses the installed RPC only for PGRST202 (forecast %s)', async forecast => {
  server.missing = true;
  const quote = await rideService.getLocalFareEstimate(trip(22.784, forecast));
  expect(quote.surge_multiplier).toBe(2);
  const last = server.requests.find(r => r.name === (forecast ? 'get_weather_forecast_surge' : 'get_weather_surge') && !('p_lat' in r.body));
  expect(last?.body).toEqual(forecast ? { p_at: '2026-12-29T12:30:00Z' } : {});
 });
 it('quotes without the forecast when the reader without a place is closed (00870)', async () => {
  server.missing = true; server.closed = true;
  const quote = await rideService.getLocalFareEstimate(trip(22.784, true));
  expect(quote.surge_multiplier).toBe(1);
  expect(quote.estimated_fare_cup).toBe(1000);
 });
 it.each([false, true])('does not substitute Havana after a network error (forecast %s)', async forecast => {
  server.failure = true;
  expect((await rideService.getLocalFareEstimate(trip(22.784, forecast))).surge_multiplier).toBe(1);
  expect(server.requests.some(r => r.name === 'get_weather_surge')).toBe(false);
 });
});
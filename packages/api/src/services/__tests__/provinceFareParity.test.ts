// TG-33: Matanzas uses Havana's fares (Eduardo, 2026-12). A ride of the same length, at the same
// hour, costs the same in the two cities, in every service. Only the rain changes it, and the rain
// is that of the pickup. Two things of Havana stay out, because they are places and not fares of a
// city: the minimum of José Martí airport (00725) and the way round the bay (TG-89).
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceTypeSlug } from '@tricigo/types';

type Row = Record<string, unknown>;
const server = { rainLat: null as number | null, asked: [] as string[] };
// Made-up fares: what is compared is the two cities, not the amount.
const SERVICES: Record<string, Row> = Object.fromEntries((['triciclo_basico', 'moto_standard', 'auto_standard', 'auto_confort', 'mensajeria'] as const).map((slug, i) => [slug, {
  id: slug, slug, is_active: true, base_fare_cup: 300 + i * 50, per_km_rate_cup: 120 + i * 35, per_minute_rate_cup: 10 + i, min_fare_cup: 500,
}]));
const DAWN = { base_fare_cup: 600, per_km_rate_cup: 400, per_minute_rate_cup: 25, min_fare_cup: 1500, zone_id: null, is_active: true, day_of_week: null, time_window_start: '00:00:00', time_window_end: '05:00:00' };

const client = createClient('https://parity.test', 'test', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    const name = url.pathname.split('/').pop()!;
    const body = init?.body ? JSON.parse(String(init.body)) as Row : {};
    server.asked.push(`${name} ${decodeURIComponent(url.search)}`);
    let data: unknown = [];
    if (name === 'service_type_configs') data = SERVICES[url.searchParams.get('slug')!.replace('eq.', '')];
    if (name === 'pricing_rules') data = [{ ...DAWN, id: 'dawn', service_type: url.searchParams.get('service_type')!.replace('eq.', '') }];
    // The server prices a detour by its metres (00633), which are the same here.
    if (name === 'preview_stops_surcharge') data = 340;
    if (name === 'get_weather_surge_at') data = body.p_lat === server.rainLat ? 1.3 : 1;
    if (name === 'get_weather_forecast_surge') {
      const factor = body.p_lat === server.rainLat ? 1.3 : 1;
      data = { source: 'forecast', multiplier: factor, potential_multiplier: factor, pop: 0.8, condition: 'rain' };
    }
    return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
  } },
});
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));
vi.mock('../exchange-rate.service', () => ({ exchangeRateService: { getConfirmedUsdCupRate: vi.fn(async () => 1000) } }));
// The same streets in the two cities: 4.2 km and 11 minutes, and what a stop adds.
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  fetchRoute: async () => ({ distance_m: 4200, duration_s: 660, coordinates: [] }),
  fetchMultiStopRoute: async () => ({ distance_m: 5600, duration_s: 900, coordinates: [] }),
}));
import { rideService } from '../ride.service';

const HAVANA = { lat: 23.1352, lng: -82.3597 };
const MATANZAS = { lat: 23.0467, lng: -81.5783 };
let step = 0;
/** The same ride from that corner: each test has its own minute, because the quote keeps what it read. */
const quote = (from: typeof HAVANA, service: ServiceTypeSlug, extra: { stop?: boolean; scheduled_at?: string } = {}) =>
  rideService.getLocalFareEstimate({
    service_type: service, pickup_lat: from.lat, pickup_lng: from.lng, dropoff_lat: from.lat - 0.02, dropoff_lng: from.lng + 0.03,
    ...(extra.stop ? { waypoints: [{ lat: from.lat - 0.01, lng: from.lng + 0.02 }] } : {}),
    ...(extra.scheduled_at ? { scheduled_at: extra.scheduled_at } : {}),
  });
const money = (q: Awaited<ReturnType<typeof quote>>) => ({
  fare: q.estimated_fare_cup, perKm: q.per_km_rate_cup, distance: q.estimated_distance_m, duration: q.estimated_duration_s, surge: q.surge_multiplier,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 28, 16, ++step) });
  server.rainLat = null;
  server.asked = [];
});
afterEach(() => vi.useRealTimers());

const CASES = [
  ['now', {}],
  ['with a stop', { stop: true }],
  ['at dawn, in another band', { scheduled_at: '2026-12-30T07:00:00Z' }],
] as const;

describe('the same ride in Matanzas and in Havana', () => {
  describe.each(CASES)('%s', (_name, extra) => {
    it.each(Object.keys(SERVICES) as ServiceTypeSlug[])('%s costs the same', async (service) => {
      const [havana, matanzas] = [await quote(HAVANA, service, extra), await quote(MATANZAS, service, extra)];
      expect(havana.estimated_fare_cup).toBeGreaterThan(500);
      expect(money(matanzas)).toEqual(money(havana));
    });
  });

  it('the hour does change it, in the two alike', async () => {
    const dawn = await quote(MATANZAS, 'auto_standard', { scheduled_at: '2026-12-30T07:00:00Z' });
    expect(dawn.estimated_fare_cup).toBeGreaterThan((await quote(MATANZAS, 'auto_standard')).estimated_fare_cup);
  });

  it.each([['Matanzas', MATANZAS, HAVANA], ['Havana', HAVANA, MATANZAS]] as const)('rain in %s raises only the rides of there', async (_city, wet, dry) => {
    const before = money(await quote(dry, 'auto_standard'));
    vi.setSystemTime(Date.UTC(2026, 11, 28, 18, ++step));
    server.rainLat = wet.lat;
    const [rained, stayed] = [await quote(wet, 'auto_standard'), await quote(dry, 'auto_standard')];
    expect(money(stayed)).toEqual(before);
    expect(rained.surge_multiplier).toBe(1.3);
    expect(rained.estimated_fare_cup / before.fare).toBeCloseTo(1.3, 2);
  });

  it('asks for the rules of the whole country, never for those of a place (00725)', async () => {
    await quote(MATANZAS, 'auto_standard');
    expect(server.asked.filter((r) => r.startsWith('pricing_rules ')).every((r) => r.includes('zone_id=is.null'))).toBe(true);
  });
});

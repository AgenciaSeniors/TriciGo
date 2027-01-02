// TG-445: a pilot business pays the price the server quotes (00846), and it has to be the one the
// apps show for the same delivery. The same cases run against the SQL in supabase/tests/00846.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';

interface FareCase { name: string; service: string; at: string; distance_m: number; duration_s: number; surge: number; fare: number }
const file = fileURLToPath(new URL('../../../../../supabase/tests/00846/fare-cases.json', import.meta.url));
const { services, bands, cases } = JSON.parse(readFileSync(file, 'utf8')) as {
  services: { slug: string }[]; bands: { service_type: string }[]; cases: FareCase[];
};
const now = vi.hoisted(() => ({ test: undefined as unknown as FareCase }));

// The database, as supabase-js reads it.
const fakeFetch = async (input: RequestInfo | URL): Promise<Response> => {
  const table = new URL(String(input)).pathname.split('/').pop();
  // The hour of the case travels as scheduled_at, so its weather is asked as a forecast (TG-90).
  const body = table === 'get_weather_forecast_surge'
    ? { source: 'forecast', multiplier: now.test.surge, potential_multiplier: now.test.surge, pop: now.test.surge > 1 ? 1 : 0, condition: 'rain' }
    : table === 'service_type_configs' ? services.find((s) => s.slug === now.test.service)
      : table === 'pricing_rules' ? bands.filter((b) => b.service_type === now.test.service)
        : [];
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
};
const client = createClient('https://fake.invalid', 'key', { global: { fetch: fakeFetch as typeof fetch }, auth: { persistSession: false } });
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));
vi.mock('../exchange-rate.service', () => ({ exchangeRateService: { getUsdCupRate: vi.fn().mockResolvedValue(1000) } }));
vi.mock('@tricigo/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tricigo/utils')>()),
  fetchRoute: async () => ({ distance_m: now.test.distance_m, duration_s: now.test.duration_s, coordinates: [] }),
}));

import { rideService } from '../ride.service';

afterEach(() => { vi.useRealTimers(); });

describe('the apps quote what the server charges a pilot business', () => {
  it.each(cases)('$name', async (c) => {
    now.test = c;
    // The service shares the route and the weather between calls close in time: a day per case.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 1 + cases.indexOf(c)) });
    const quote = await rideService.getLocalFareEstimate({
      service_type: c.service as 'moto_standard', scheduled_at: c.at,
      pickup_lat: 23.13, pickup_lng: -82.38, dropoff_lat: 23.131, dropoff_lng: -82.381,
    });
    expect(quote.estimated_fare_cup).toBe(c.fare);
  });
});

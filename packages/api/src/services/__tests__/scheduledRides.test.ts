// TG-90 / TG-86: a ride booked for later. The services run for real over a
// supabase-js client whose fetch is the double below, which answers the way
// PostgREST does for the filters these calls send.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';

type Row = Record<string, unknown>;
const RIDER = '11111111-1111-4111-8111-111111111111';
let rides: Row[] = [];
let rpcs: string[] = [];
let cancelAnswer: { status: number; body: unknown } = { status: 200, body: null };
/** The weather of now, and what get_weather_surge_at (00834) answers for another hour. */
let weatherNow = 1;
const NO_FORECAST = { status: 200, body: { multiplier: 1, source: 'none', condition: null } as unknown };
let weatherAt = NO_FORECAST;
let asked: string[] = [];

const CONFIG = { id: 'cfg', slug: 'triciclo_basico', is_active: true, base_fare_cup: 0, per_km_rate_cup: 0, per_minute_rate_cup: 0, min_fare_cup: 1000 };
const band = (id: string, start: string, end: string, min: number) => ({
  ...CONFIG, id, min_fare_cup: min, time_window_start: start, time_window_end: end, day_of_week: null, service_type: 'triciclo_basico',
});
const RULES = [
  band('dawn', '00:00:00', '06:00:00', 2000), band('morning', '06:00:00', '12:00:00', 1250),
  band('afternoon', '12:00:00', '18:00:00', 1400), band('night', '18:00:00', '23:59:59', 1800),
];

/** One PostgREST condition: `col.op.value`. */
function holds(row: Row, cond: string): boolean {
  const [, col, op, value] = /^(\w+)\.(eq|is|neq|in)\.(.*)$/.exec(cond) ?? [];
  if (!col) throw new Error(`Filter the double does not know: ${cond}`);
  if (op === 'in') return value!.replace(/[()"]/g, '').split(',').includes(String(row[col]));
  return (String(row[col]) === value) === (op !== 'neq');
}

const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(String(input));
  const table = url.pathname.split('/').pop()!;
  const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  if (url.pathname.includes('/rpc/')) rpcs.push(table);
  if (table === 'cancel_scheduled_ride') {
    return new Response(JSON.stringify(cancelAnswer.body), { status: cancelAnswer.status, headers: { 'content-type': 'application/json' } });
  }
  if (table === 'get_weather_surge') return reply(weatherNow);
  if (table === 'get_weather_surge_at') {
    asked.push(String((JSON.parse(String(init?.body ?? '{}')) as { p_at?: unknown }).p_at));
    return new Response(JSON.stringify(weatherAt.body), { status: weatherAt.status, headers: { 'content-type': 'application/json' } });
  }
  if (table === 'service_type_configs') return reply(CONFIG);
  if (table === 'pricing_rules') return reply(RULES);
  if (table !== 'rides') return reply([]);
  let rows = [...rides];
  for (const [key, value] of url.searchParams) {
    if (['select', 'limit', 'order'].includes(key)) continue;
    rows = key === 'or'
      ? rows.filter((r) => value.slice(1, -1).split(',').some((c) => holds(r, c)))
      : rows.filter((r) => holds(r, `${key}.${value}`));
  }
  const order = url.searchParams.get('order');
  if (order) {
    const [col, dir] = order.split('.');
    rows.sort((a, b) => String(a[col!]).localeCompare(String(b[col!])) * (dir === 'desc' ? -1 : 1));
  }
  return reply(rows.slice(0, Number(url.searchParams.get('limit') ?? rows.length)));
};

const client = createClient('https://fake.invalid', 'key', { global: { fetch: fakeFetch as typeof fetch }, auth: { persistSession: false } });
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));
vi.mock('../exchange-rate.service', () => ({ exchangeRateService: { getUsdCupRate: vi.fn().mockResolvedValue(600) } }));
vi.mock('@tricigo/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tricigo/utils')>()),
  fetchRoute: vi.fn().mockResolvedValue({ distance_m: 3000, duration_s: 400, geometry: null }),
}));

import { rideService } from '../ride.service';

const base = { customer_id: RIDER, status: 'searching', is_scheduled: false, scheduled_notified: false, created_at: '2026-12-10T10:00:00Z' };
const later = { ...base, id: 'later', is_scheduled: true, scheduled_at: '2026-12-11T14:00:00Z', created_at: '2026-12-10T12:00:00Z' };

beforeEach(() => { rides = []; weatherNow = 1; weatherAt = NO_FORECAST; asked = []; });
afterEach(() => { vi.useRealTimers(); });

describe('a ride waiting for its hour is not the active ride', () => {
  it('it is in "Programados" and the app is free', async () => {
    rides = [later];
    expect(await rideService.getActiveRide(RIDER)).toBeNull();
    expect((await rideService.getScheduledRides(RIDER)).map((r) => r.id)).toEqual(['later']);
  });

  it('it does not hide the ride in progress, booked before it', async () => {
    rides = [later, { ...base, id: 'now', status: 'in_progress' }];
    expect((await rideService.getActiveRide(RIDER))?.id).toBe('now');
  });

  it('once the server opens its search, before its hour, it is the active one and leaves the list', async () => {
    rides = [{ ...later, scheduled_notified: true }];
    expect((await rideService.getActiveRide(RIDER))?.id).toBe('later');
    expect(await rideService.getScheduledRides(RIDER)).toEqual([]);
  });

  it('given to a driver by support, it is the active one', async () => {
    rides = [{ ...later, status: 'accepted' }];
    expect((await rideService.getActiveRide(RIDER))?.id).toBe('later');
  });
});

describe('canceling it from its detail, for free', () => {
  it('asks the server to check that nobody took it', async () => {
    rpcs = [];
    cancelAnswer = { status: 200, body: { success: true, rating_penalized: false, is_grace: true, cancel_count_24h: 0 } };
    expect((await rideService.cancelScheduledRide('later')).ratingImpact).toBeTruthy();
    expect(rpcs).toEqual(['cancel_scheduled_ride']);
  });

  it.each([
    ['a driver took it', { status: 200, body: { error: 'ride_changed', status: 'accepted' } }, { code: 'RIDE_CHANGED' }],
    ['it was closed already', { status: 200, body: { error: 'ride_already_closed', status: 'canceled' } }, { code: 'RIDE_ALREADY_CLOSED' }],
    ['the server does not have the check (before 00739)', { status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.cancel_scheduled_ride(p_reason, p_ride_id) in the schema cache' } }, { code: 'SCHEDULED_CANCEL_UNAVAILABLE' }],
    ['another missing function is not taken for it', { status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.other' } }, { code: 'PGRST202' }],
  ])('%s: it throws, and never goes to cancel_ride', async (_case, answer, error) => {
    rpcs = [];
    cancelAnswer = answer;
    await expect(rideService.cancelScheduledRide('later')).rejects.toMatchObject(error);
    expect(rpcs).toEqual(['cancel_scheduled_ride']);
  });
});

describe('the price is the one of its hour', () => {
  const trip = { service_type: 'triciclo_basico' as const, pickup_lat: 23.1352, pickup_lng: -82.3599, dropoff_lat: 23.1375, dropoff_lng: -82.3964 };

  it("with the band of scheduled_at on Cuba's clock, not the band of now", async () => {
    vi.useFakeTimers({ now: new Date('2026-12-10T15:00:00Z'), toFake: ['Date'] }); // 11:00 in Cuba
    expect(await rideService.getLocalFareEstimate(trip)).toMatchObject({ estimated_fare_cup: 1250, pricing_rule_id: 'morning' });
    // 8 at night in Cuba; already the next day in UTC.
    expect(await rideService.getLocalFareEstimate({ ...trip, scheduled_at: '2026-12-11T00:00:00.000Z' }))
      .toMatchObject({ estimated_fare_cup: 1800, pricing_rule_id: 'night' });
  });
});

describe('and so is its weather (00834)', () => {
  const ends = { pickup_lat: 23.1352, pickup_lng: -82.3599, dropoff_lat: 23.1375, dropoff_lng: -82.3964 };
  const TUESDAY = '2026-12-29T14:00:00.000Z'; // the morning band: 1250
  /** Two prices are remembered for a moment by their hour: each case asks for another minute. */
  let minute = 0;
  const price = (over: { scheduled_at?: string; service_type?: 'triciclo_basico' | 'moto_deportiva' } = {}) =>
    rideService.getLocalFareEstimate({ service_type: 'triciclo_basico', ...ends, ...over });
  const another = () => TUESDAY.replace(':00:00.000', `:${String(++minute).padStart(2, '0')}:00.000`);
  const forecast = (multiplier: number, condition = 'rain') => ({ status: 200, body: { multiplier, source: 'forecast', condition } as unknown });

  it('the rain of now does not raise a dry Tuesday', async () => {
    weatherNow = 1.7;
    weatherAt = forecast(1, 'clear');
    const at = another();
    expect(await price({ scheduled_at: at })).toMatchObject({ estimated_fare_cup: 1250, surge_multiplier: 1, surge_type: 'none', weather_source: 'forecast' });
    expect(asked).toEqual([at]);
  });

  it('the rain of Tuesday raises it on a dry day, with the same multiplier', async () => {
    weatherAt = forecast(1.7);
    expect(await price({ scheduled_at: another() })).toMatchObject({ estimated_fare_cup: 2125, surge_multiplier: 1.7, surge_type: 'weather', weather_source: 'forecast' });
  });

  it('beyond the forecast nothing is added, and the price says so', async () => {
    weatherNow = 2.2;
    expect(await price({ scheduled_at: another() })).toMatchObject({ estimated_fare_cup: 1250, surge_multiplier: 1, weather_source: 'none' });
  });

  it('says that the price can still follow the forecast only when the server says so (00835)', async () => {
    weatherAt = { status: 200, body: { multiplier: 1, source: 'none', condition: null, may_change: true } };
    expect((await price({ scheduled_at: another() })).weather_may_change).toBe(true);
    weatherAt = { status: 200, body: { multiplier: 1, source: 'none', condition: null, may_change: false } };
    expect((await price({ scheduled_at: another() })).weather_may_change).toBeUndefined();
    weatherAt = forecast(1.7); // a server of before
    expect((await price({ scheduled_at: another() })).weather_may_change).toBeUndefined();
  });

  it('a ride that leaves soon pays the weather of now: the server decides it', async () => {
    weatherAt = { status: 200, body: { multiplier: 1.7, source: 'now', condition: null } };
    expect(await price({ scheduled_at: another() })).toMatchObject({ estimated_fare_cup: 2125, weather_source: 'now' });
  });

  it('a ride without an hour asks for the weather of now, as always', async () => {
    weatherNow = 1.7;
    const estimate = await price();
    expect(estimate).toMatchObject({ surge_multiplier: 1.7, surge_type: 'weather' });
    expect(estimate.weather_source).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it('without the migration it does what it did', async () => {
    vi.resetModules();
    const { rideService: fresh } = await import('../ride.service');
    weatherNow = 1.7;
    weatherAt = { status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.get_weather_surge_at' } };
    const estimate = await fresh.getLocalFareEstimate({ service_type: 'triciclo_basico', ...ends, scheduled_at: another() });
    expect(estimate).toMatchObject({ estimated_fare_cup: 2125, surge_multiplier: 1.7 });
    expect(estimate.weather_source).toBeUndefined();
  });

  it.each([
    ['an error', { status: 500, body: { code: 'XX000', message: 'boom' } }],
    ['an answer that is not one', { status: 200, body: 'rain' }],
    ['a multiplier that is not a number', { status: 200, body: { multiplier: 'x', source: 'forecast' } }],
  ])('%s leaves the price without a surcharge and without a word about the weather', async (_name, answer) => {
    weatherNow = 1.7;
    weatherAt = answer as typeof weatherAt;
    const estimate = await price({ scheduled_at: another() });
    expect(estimate).toMatchObject({ estimated_fare_cup: 1250, surge_multiplier: 1 });
    expect(estimate.weather_source).toBeUndefined();
  });

  it('two hours never share an answer', async () => {
    const first = another();
    const second = another();
    weatherAt = forecast(1.7);
    expect((await price({ scheduled_at: first })).surge_multiplier).toBe(1.7);
    weatherAt = forecast(1, 'clear');
    expect((await price({ scheduled_at: second })).surge_multiplier).toBe(1);
    expect(asked).toEqual([first, second]);
  });

  it('the Sport Motorbike quote carries it too', async () => {
    weatherAt = forecast(1.7);
    expect(await price({ scheduled_at: another(), service_type: 'moto_deportiva' })).toMatchObject({ surge_multiplier: 1.7, weather_source: 'forecast' });
  });
});

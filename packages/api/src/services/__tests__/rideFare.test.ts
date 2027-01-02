// TG-36: the price of a ride is said the same way everywhere. The quote says why (the time band,
// the airport, the waiting rule), and the receipt adds up to what was charged.
//
// A real supabase-js client over a stubbed fetch, so what each read asks PostgREST for is checked too.
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fareLineAmount, fareLinePhrase, fareReasonPhrases, generateReceiptHTML, sayFare } from '@tricigo/utils';
import { FARE_DRIVER_USER_ID, FARE_RIDES, PAID_FARE_RIDES, readCup, type FareRideCase } from '../../../../screen-test/src/fareRides';

type Answer = { status?: number; body: unknown };
type Handler = (url: URL) => Answer | Promise<Answer>;

const server = { handlers: new Map<string, Handler>(), requests: [] as URL[] };

/** Answers GET /rest/v1/<table>, or POST /rest/v1/rpc/<name>. An unknown path is an empty list. */
function on(path: string, handler: Handler) {
  server.handlers.set(path, handler);
}
const requestsTo = (path: string) => server.requests.filter((url) => url.pathname === `/rest/v1/${path}`);

const client = createClient('https://fare.test', 'sb_publishable_test', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      server.requests.push(url);
      const handler = server.handlers.get(url.pathname.replace('/rest/v1/', ''));
      const { status = 200, body } = handler ? await handler(url) : { body: [] };
      const single = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object');
      const rows = single && Array.isArray(body) ? body[0] : body;
      if (single && rows === undefined) {
        return new Response(JSON.stringify({ code: 'PGRST116', message: 'no rows' }), { status: 406 });
      }
      return new Response(JSON.stringify(rows), { status, headers: { 'content-type': 'application/json' } });
    },
  },
});

vi.mock('../../client', () => ({ getSupabaseClient: () => client }));
vi.mock('../exchange-rate.service', () => ({
  exchangeRateService: { getConfirmedUsdCupRate: vi.fn(async () => 980), getUsdCupRate: vi.fn(async () => 980) },
}));
// The route: 5.2 km in 15 min, whatever the points.
vi.mock('@tricigo/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tricigo/utils')>()),
  fetchRoute: vi.fn(async () => ({ distance_m: 5200, duration_s: 900 })),
  fetchMultiStopRoute: vi.fn(async () => ({ distance_m: 7000, duration_s: 1200 })),
}));

const { rideService } = await import('../ride.service');

const denied: Answer = { status: 403, body: { code: '42501', message: 'permission denied' } };

beforeEach(() => {
  server.handlers.clear();
  server.requests = [];
});

describe('a quote says why it costs that', () => {
  const CONFIG = {
    id: 'cfg', slug: 'auto_standard', is_active: true, base_fare_cup: 0, per_km_rate_cup: 300, per_minute_rate_cup: 0, min_fare_cup: 1000,
    per_wait_minute_rate_cup: 50, free_wait_minutes: 5,
  };
  const band = (id: string, start: string, end: string, km: number, wait: number | null) => ({
    id, service_type: 'auto_standard', is_active: true, zone_id: null, derived_from: null, day_of_week: null,
    base_fare_cup: 0, per_km_rate_cup: km, per_minute_rate_cup: 0, min_fare_cup: 1000,
    time_window_start: start, time_window_end: end, per_wait_minute_rate_cup: wait,
  });
  const BANDS = [
    band('a', '00:00:00', '06:00:00', 700, 314),
    band('b', '06:00:00', '12:00:00', 400, 92),
    band('c', '12:00:00', '18:00:00', 350, null),
    band('d', '18:00:00', '00:00:00', 500, 157),
  ];
  // Each quote uses its own points: the shared reads are kept for 20 s per route.
  let step = 0;
  const trip = () => {
    step += 1;
    return { service_type: 'auto_standard' as const, pickup_lat: 23.1, pickup_lng: -82.4 - step / 100_000, dropoff_lat: 23.12, dropoff_lng: -82.37 };
  };
  const zones = [{ service_type: 'auto_standard', min_fare_cup: 24500, zone_name: 'Aeropuerto José Martí' }];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 13:30 in Cuba.
    vi.setSystemTime(new Date('2026-12-20T17:30:00Z').getTime() + step * 60_000);
    on('service_type_configs', () => ({ body: [CONFIG] }));
    on('pricing_rules', () => ({ body: BANDS }));
    on('platform_config', () => ({ body: [{ value: 20 }] }));
    on('rpc/get_weather_surge', () => ({ body: 1 }));
    on('rpc/get_zone_fare_minimums', () => ({ body: [] }));
  });
  afterEach(() => vi.useRealTimers());

  it('names the band and the waiting rule, with the rate of the service when the band has none', async () => {
    const quote = await rideService.getLocalFareEstimate(trip());
    expect(quote.estimated_fare_cup).toBe(1820);
    expect(quote.pricing_band).toEqual({ from: '12:00', to: '18:00' });
    expect(quote.wait_terms).toEqual({ free_minutes: 5, per_minute_cup: 50, max_minutes: 20 });
  });

  it('a ride for later says the band of its own hour', async () => {
    const quote = await rideService.getLocalFareEstimate({ ...trip(), scheduled_at: '2026-12-21T07:30:00Z' });
    expect(quote.estimated_fare_cup).toBe(3640);
    expect(quote.pricing_band).toEqual({ from: '00:00', to: '06:00' });
    expect(quote.wait_terms?.per_minute_cup).toBe(314);
  });

  it('without the limit it says the rule without a limit, and asks again on the next quote', async () => {
    vi.setSystemTime(new Date('2026-12-20T19:30:00Z'));
    on('platform_config', () => denied);
    expect((await rideService.getLocalFareEstimate(trip())).wait_terms).toEqual({ free_minutes: 5, per_minute_cup: 50, max_minutes: null });
    on('platform_config', () => ({ body: [{ value: '"15"' }] }));
    expect((await rideService.getLocalFareEstimate(trip())).wait_terms?.max_minutes).toBe(15);
  });

  it('says nothing about waiting when it is not charged', async () => {
    on('service_type_configs', () => ({ body: [{ ...CONFIG, per_wait_minute_rate_cup: 0 }] }));
    expect((await rideService.getLocalFareEstimate(trip())).wait_terms).toBeUndefined();
  });

  it('a failed zone read is not kept: the next quote of the same trip gets the airport price', async () => {
    const airport = trip();
    let answers = 0;
    on('rpc/get_zone_fare_minimums', () => {
      answers += 1;
      return answers === 1 ? { status: 503, body: { message: 'upstream connect error' } } : { body: zones };
    });
    const first = await rideService.getLocalFareEstimate(airport);
    expect(first.estimated_fare_cup).toBe(1820);
    const second = await rideService.getLocalFareEstimate(airport);
    expect(second.estimated_fare_cup).toBe(24500);
    expect(second.pricing_zone_name).toBe('Aeropuerto José Martí');
    // A good answer is shared for the next 20 s.
    await rideService.getLocalFareEstimate(airport);
    expect(answers).toBe(2);
  });

  it('an empty answer, or a server without zones, is kept', async () => {
    const outside = trip();
    await rideService.getLocalFareEstimate(outside);
    await rideService.getLocalFareEstimate(outside);
    expect(requestsTo('rpc/get_zone_fare_minimums')).toHaveLength(1);
    server.requests = [];
    on('rpc/get_zone_fare_minimums', () => ({ status: 404, body: { code: 'PGRST202', message: 'Could not find the function' } }));
    const older = trip();
    await rideService.getLocalFareEstimate(older);
    await rideService.getLocalFareEstimate(older);
    expect(requestsTo('rpc/get_zone_fare_minimums')).toHaveLength(1);
  });

  it('the services of the home screen share one zone read, also when it fails', async () => {
    on('rpc/get_zone_fare_minimums', () => ({ status: 503, body: { message: 'down' } }));
    const route = trip();
    await Promise.all([1, 2, 3].map(() => rideService.getLocalFareEstimate(route)));
    expect(requestsTo('rpc/get_zone_fare_minimums')).toHaveLength(1);
  });
});

/** The backend with one ride, as the server left it. */
function withRide({ ride, snapshots, stops, driver }: FareRideCase) {
  on('rides', (url) => ({ body: url.searchParams.get('select') === 'vehicle_id' ? [{ vehicle_id: null }] : [ride] }));
  on('ride_pricing_snapshots', () => ({ body: snapshots }));
  on('ride_waypoints', () => ({ body: stops.map((s, i) => ({ id: `stop-${i}`, ...s })) }));
  on('driver_profiles', () => ({ body: [{ user_id: FARE_DRIVER_USER_ID, vehicles: [] }] }));
  on('users', () => ({ body: [{ full_name: 'Ana Pérez' }] }));
  on('ledger_transactions', () => ({
    body: driver && driver.subsidyCup > 0 ? [{ id: 'tx', ledger_entries: [{ amount: driver.subsidyCup }] }] : [],
  }));
}

describe.each(FARE_RIDES)('a ride $name', (item) => {
  beforeEach(() => withRide(item));

  if (item.total === null) {
    it('has no receipt', async () => {
      await expect(rideService.getReceiptData(item.ride.id, 'passenger')).rejects.toThrow('RIDE_NOT_CHARGED');
    });
    return;
  }

  it('the receipt has the lines of the screens and they add up to the charge', async () => {
    const data = await rideService.getReceiptData(item.ride.id, 'passenger');
    if (data.variant !== 'passenger') throw new Error('wrong variant');
    expect(data.fare.lines.map((line) => [sayFare('es', fareLinePhrase(line)), fareLineAmount(line)])).toEqual(item.lines);
    expect(fareReasonPhrases(data.fare.reasons).map((phrase) => sayFare('es', phrase))).toEqual(item.reasons);
    expect(data.fare.totalCup).toBe(readCup(item.total!));
    expect(data.fare.lines.reduce((sum, line) => sum + line.cup, 0)).toBe(data.fare.totalCup);
    expect(data.paid).toEqual(item.ride.payment_method === 'mixed'
      ? { walletCup: item.ride.wallet_amount_cup! + item.ride.tip_amount, cashCup: item.ride.cash_amount_cup }
      : null);
  });

  it('the driver receipt says what is left, with the subsidy the server paid', async () => {
    const data = await rideService.getReceiptData(item.ride.id, 'driver');
    if (data.variant !== 'driver') throw new Error('wrong variant');
    expect(data.fare.fareCup).toBe(readCup(item.driver!.fare));
    expect(data.fare.commissionCup).toBe(-readCup(item.driver!.commission[1]));
    expect(data.fare.subsidyCup).toBe(item.driver!.subsidyCup);
    expect(data.fare.keepsCup).toBe(readCup(item.driver!.keeps));
  });
});

// TG-109: a business of the pilot is charged what was reserved and the rest waits (00849), and no row the
// rider can read says which company it is. The PDF opens from the close, which does not say it either.
describe("a company's shipment on the PDF", () => {
  const company = PAID_FARE_RIDES.find((r) => r.ride.payment_method === 'corporate')!;

  it.each([
    ['cargo', 'es', 'Total del viaje'], ['cargo', 'en', 'Ride total'], ['cargo', 'pt', 'Total da viagem'],
    ['passenger', 'es', 'Total cobrado'],
  ])('a %s ride, %s: "%s"', async (ride_mode, language, label) => {
    withRide({ ...company, ride: { ...company.ride, ride_mode } } as FareRideCase);
    const html = generateReceiptHTML(await rideService.getReceiptData(company.ride.id, 'passenger'), language);
    expect(requestsTo('rides')[0]!.searchParams.get('select')).toContain('ride_mode');
    expect(html).toContain(label);
    if (ride_mode === 'cargo') expect(html).not.toMatch(/Total cobrado|Total charged/);
    expect(html).toContain('3,800 CUP');
  });
});

describe('what the server recorded about a price', () => {
  const withStop = PAID_FARE_RIDES.find((r) => r.name.startsWith('with a stop'))!;

  beforeEach(() => withRide(withStop));

  it('reads the snapshots with their zone and band', async () => {
    const record = await rideService.getRideFareRecord(withStop.ride);
    expect(record).toEqual({ stopsCup: 1516, companyRate: false, zone: null, band: { from: '06:00', to: '12:00' } });
    const select = requestsTo('ride_pricing_snapshots')[0]!.searchParams.get('select')!;
    expect(select).toContain('zone:zones(name)');
    expect(select).toContain('rule:pricing_rules(time_window_start,time_window_end)');
  });

  it.each([
    ['the zone columns are missing', { status: 400, body: { code: '42703', message: 'column ride_pricing_snapshots.zone_min_fare does not exist' } }],
    ['the zone relationship is missing', { status: 400, body: { code: 'PGRST200', message: 'Could not find a relationship' } }],
  ])('a server from before 00725 still says the rest: %s', async (_label, refusal) => {
    on('ride_pricing_snapshots', (url) => (url.searchParams.get('select')!.includes('zone') ? refusal : { body: withStop.snapshots }));
    expect((await rideService.getRideFareRecord(withStop.ride)).stopsCup).toBe(1516);
  });

  it.each(['ride_pricing_snapshots', 'ride_waypoints'])('throws when %s cannot be read, so the caller asks again', async (table) => {
    on(table, () => denied);
    await expect(rideService.getRideFareRecord(withStop.ride)).rejects.toMatchObject({ code: '42501' });
    await expect(rideService.getReceiptData(withStop.ride.id, 'passenger')).rejects.toMatchObject({ code: '42501' });
  });

  it('a driver receipt is not printed with the subsidy unknown', async () => {
    on('ledger_transactions', () => denied);
    await expect(rideService.getReceiptData(withStop.ride.id, 'driver')).rejects.toMatchObject({ code: '42501' });
  });
});

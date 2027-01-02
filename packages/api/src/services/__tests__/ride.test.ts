import { describe, it, expect, vi, beforeEach, afterEach, assert } from 'vitest';
import { maskPhone, haversineDistance, logger, riderArrivalPrompt, SCHEDULE_PROBLEM_TEXT, estimateRoadDistance, calculateTripDuration } from '@tricigo/utils';
import { createMockQueryChain, UUID } from './helpers/mockSupabase';

// Mock the Supabase client
const mockFrom = vi.fn((_table?: string) => createMockQueryChain());
const mockRpc = vi.fn();
const mockGetUser = vi.fn();
const mockSupabase = {
  from: mockFrom,
  rpc: mockRpc,
  auth: {
    getUser: mockGetUser,
  // createRide reads the caller from the local session (TG-91): mirror whatever
  // user mockGetUser hands out, so the tests keep setting it in one place.
  getSession: vi.fn(async () => {
    const { data } = await mockGetUser();
    return { data: { session: data?.user ? { user: data.user } : null }, error: null };
  }),
  },
};

vi.mock('../../client', () => ({
  getSupabaseClient: () => mockSupabase,
}));

// Mock exchange rate service
vi.mock('../exchange-rate.service', () => ({
  exchangeRateService: {
    getUsdCupRate: vi.fn().mockResolvedValue(300),
    getConfirmedUsdCupRate: vi.fn().mockResolvedValue(970),
  },
}));

// Mock corporate service
vi.mock('../corporate.service', () => ({
  corporateService: {
    validateCorporateRide: vi.fn().mockResolvedValue({ valid: true }),
  },
}));

// Mock notification service — _matchDriversForRide only sends the customer
// cargo notice now (driver push is server-side, audit #18).
const { mockNotifyUser } = vi.hoisted(() => ({ mockNotifyUser: vi.fn() }));
vi.mock('../notification.service', () => ({
  notificationService: {
    notifyUser: mockNotifyUser,
    sendToMultipleUsers: vi.fn(),
  },
}));

// Mock the delivery service — createRide writes delivery_details for cargo
// rides, and the interesting behaviour is what happens when that write fails.
const { mockCreateDeliveryDetails } = vi.hoisted(() => ({ mockCreateDeliveryDetails: vi.fn() }));
vi.mock('../delivery.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../delivery.service')>();
  return { ...actual, deliveryService: { createDeliveryDetails: mockCreateDeliveryDetails } };
});

// A missing route exercises the local distance estimate. The real router can wait
// 8 s for OSRM, longer than the test timeout, even without a Mapbox token.
const { mockFetchRoute, mockFetchMultiStopRoute } = vi.hoisted(() => ({
  mockFetchRoute: vi.fn(),
  mockFetchMultiStopRoute: vi.fn(),
}));
vi.mock('@tricigo/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tricigo/utils')>();
  return { ...actual, fetchRoute: mockFetchRoute, fetchMultiStopRoute: mockFetchMultiStopRoute };
});

// A caught network failure can still produce a valid fare. Check attempts as well as results.
beforeEach(() => {
  mockFetchRoute.mockReset().mockResolvedValue(null);
  mockFetchMultiStopRoute.mockReset().mockResolvedValue(null);
  const request = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fetch in ride tests'));
  return () => {
    // Report destinations without logging coordinates, query parameters or credentials.
    const hosts = request.mock.calls.map(([input]) => {
      try {
        return new URL(input instanceof Request ? input.url : input).hostname || '<unknown host>';
      } catch {
        return '<unknown host>';
      }
    });
    request.mockRestore();
    expect(hosts, 'Unexpected fetch in ride tests').toEqual([]);
  };
});

// Import after mock is set up
import { rideService } from '../ride.service';
import { MISSING_COLUMN_RETRY_MS, resetRideProjectionSchemaCache } from '../_ride-projection';
import { corporateService } from '../corporate.service';
import { exchangeRateService } from '../exchange-rate.service';
import { AppError, NetworkError, isRideRefusedByCompany, isRideTooFarError, isServiceNotPricedError } from '../../errors';
import { resetServerClock } from '../../serverClock';

const TRICICLO_CONFIG = {
  id: 'config-1',
  slug: 'triciclo_basico',
  name_es: 'Triciclo Básico',
  name_en: 'Basic Tricycle',
  base_fare_cup: 2000, // 20 CUP
  per_km_rate_cup: 1000, // 10 CUP/km
  per_minute_rate_cup: 500, // 5 CUP/min
  min_fare_cup: 3000, // 30 CUP minimum
  max_passengers: 2,
  icon_name: 'triciclo',
  is_active: true,
};

const MOTO_CONFIG = {
  ...TRICICLO_CONFIG,
  id: 'config-2',
  slug: 'moto_standard',
  name_es: 'Moto Estándar',
  base_fare_cup: 1500,
  per_km_rate_cup: 800,
  per_minute_rate_cup: 400,
  min_fare_cup: 2500,
};

describe('rideService.getLocalFareEstimate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFrom.mockImplementation(() => createMockQueryChain());
  });

  it('calculates fare for triciclo between Capitolio and Hotel Nacional', async () => {
    // Set up mock to return triciclo config for all from() calls
    const chain = createMockQueryChain();
    chain.single.mockResolvedValue({ data: TRICICLO_CONFIG, error: null });
    chain.maybeSingle.mockResolvedValue({ data: TRICICLO_CONFIG, error: null });
    mockFrom.mockImplementation(() => chain);

    const estimate = await rideService.getLocalFareEstimate({
      service_type: 'triciclo_basico',
      pickup_lat: 23.1352,  // Capitolio
      pickup_lng: -82.3599,
      dropoff_lat: 23.1375, // Hotel Nacional
      dropoff_lng: -82.3964,
    });

    expect(estimate.service_type).toBe('triciclo_basico');
    expect(estimate.estimated_fare_cup).toBeGreaterThan(0);
    expect(estimate.estimated_distance_m).toBeGreaterThan(0);
    expect(estimate.estimated_duration_s).toBeGreaterThan(0);
    expect(estimate.surge_multiplier).toBe(1.0);
    expect(estimate.pricing_rule_id).toBe('config-1');
  });

  // TG-357: a typed code the screens translate, not an English sentence.
  it('refuses a trip over 50 km with RIDE_TOO_FAR', async () => {
    const err = await rideService.getLocalFareEstimate({
      service_type: 'triciclo_basico',
      pickup_lat: 23.1352, // Capitolio
      pickup_lng: -82.3599,
      dropoff_lat: 23.1557, // Varadero
      dropoff_lng: -81.2442,
    }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'RIDE_TOO_FAR', details: { max_km: 50 } });
    expect(isRideTooFarError(err)).toBe(true);
  });

  it('a price configuration that could not be read is a passing failure, not a service without a price', async () => {
    const failed = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout', details: null, hint: null } };
    const chain = createMockQueryChain();
    chain.single.mockResolvedValue(failed);
    chain.maybeSingle.mockResolvedValue(failed);
    mockFrom.mockImplementation(() => chain);
    const err = await rideService.getLocalFareEstimate({
      service_type: 'auto_standard', pickup_lat: 23.1352, pickup_lng: -82.3599, dropoff_lat: 23.1375, dropoff_lng: -82.3964,
    }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: '57014' });
    expect(isServiceNotPricedError(err)).toBe(false);
  });

  // TG-100: a service with no active configuration is not a passing failure, and the app tells them apart.
  it('refuses a service with no active price configuration with SERVICE_NOT_PRICED', async () => {
    const chain = createMockQueryChain();
    // What PostgREST answers with no row: an error for .single(), nothing for .maybeSingle().
    chain.single.mockResolvedValue({ data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: 'The result contains 0 rows', hint: null } });
    chain.maybeSingle.mockResolvedValue({ data: null, error: null });
    mockFrom.mockImplementation(() => chain);
    const err = await rideService.getLocalFareEstimate({
      service_type: 'auto_standard', pickup_lat: 23.1352, pickup_lng: -82.3599, dropoff_lat: 23.1375, dropoff_lng: -82.3964,
    }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'SERVICE_NOT_PRICED' });
    expect(isServiceNotPricedError(err)).toBe(true);
    expect(isRideTooFarError(err)).toBe(false);
    expect(isServiceNotPricedError(new TypeError('Failed to fetch'))).toBe(false);
  });

  // TG-397: Capitolio to Hotel Nacional is 4 km, but not through Varadero. Before, it was priced.
  it.each(['triciclo_basico', 'moto_deportiva'] as const)('refuses a trip whose stops make it longer than 50 km (%s)', async (service_type) => {
    const err = await rideService.getLocalFareEstimate({
      service_type,
      pickup_lat: 23.1352,
      pickup_lng: -82.3599,
      dropoff_lat: 23.1375,
      dropoff_lng: -82.3964,
      waypoints: [{ lat: 23.1267, lng: -82.3497 }, { lat: 23.1557, lng: -81.2442 }],
    }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'RIDE_TOO_FAR', details: { max_km: 50, cause: 'stops' } });
  });

  it('respects min_fare_cup for very short distances', async () => {
    const chain = createMockQueryChain();
    chain.single.mockResolvedValue({ data: TRICICLO_CONFIG, error: null });
    chain.maybeSingle.mockResolvedValue({ data: TRICICLO_CONFIG, error: null });
    mockFrom.mockImplementation(() => chain);

    // Very short distance — same location
    const estimate = await rideService.getLocalFareEstimate({
      service_type: 'triciclo_basico',
      pickup_lat: 23.1352,
      pickup_lng: -82.3599,
      dropoff_lat: 23.1353, // ~10m away
      dropoff_lng: -82.3599,
    });

    // Should enforce minimum fare of 3000 centavos (30 CUP)
    expect(estimate.estimated_fare_cup).toBeGreaterThanOrEqual(TRICICLO_CONFIG.min_fare_cup);
  });

  // TG-106: the router answered ~0 m for a trip that read 0.5 km the other way
  // round ("0.0 km · ~1 min"). A route shorter than the straight line is lifted
  // to it (plausibleRoute), never taken as is.
  describe('a route shorter than the straight line', () => {
    // Own coordinates: rideService dedupes routes by their points for 20 s.
    const TRIP = { pickup_lat: 23.1401, pickup_lng: -82.3801, dropoff_lat: 23.1441, dropoff_lng: -82.3801 };
    const STRAIGHT_M = 445; // ~0.004° of latitude

    beforeEach(() => {
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: TRICICLO_CONFIG, error: null });
      chain.maybeSingle.mockResolvedValue({ data: null, error: null });
      mockFrom.mockImplementation(() => chain);
    });

    it('is not taken: the distance is the straight-line estimate', async () => {
      mockFetchRoute.mockImplementation(() => Promise.resolve({ coordinates: [], distance_m: 3, duration_s: 1 }));
      const estimate = await rideService.getLocalFareEstimate({ ...TRIP, service_type: 'triciclo_basico' });
      expect(estimate.estimated_distance_m).toBeGreaterThanOrEqual(STRAIGHT_M);
      expect(estimate.estimated_duration_s).toBeGreaterThan(60);
    });

    // Cross-review TG106-02: dropping the route also dropped its duration, and
    // the per-minute part of the fare fell (5340 → 3687 CUP for 340 m / 360 s).
    it('never lowers the fare: the router duration is kept when it is longer', async () => {
      mockFetchRoute.mockImplementation(() => Promise.resolve({ coordinates: [], distance_m: 340, duration_s: 360 }));
      const estimate = await rideService.getLocalFareEstimate({ ...TRIP, dropoff_lng: -82.3803, service_type: 'triciclo_basico' });
      // base 2000 + 0.34 km × 1000 + 6 min × 500 = 5340: the fare on the router's
      // answer. The fare uses the lifted route (zone review of #1462): its 445 m
      // put it at 2000 + 445 + 3000 = 5445 or more, so the fare rose.
      expect(estimate.estimated_fare_cup).toBeGreaterThanOrEqual(5445);
      expect(estimate.estimated_distance_m).toBeGreaterThanOrEqual(STRAIGHT_M);
    });

    it('a real route, even a bit shorter than the line, is kept', async () => {
      mockFetchRoute.mockImplementation(() => Promise.resolve({ coordinates: [], distance_m: 400, duration_s: 90 }));
      const estimate = await rideService.getLocalFareEstimate({ ...TRIP, dropoff_lng: -82.3802, service_type: 'triciclo_basico' });
      expect(estimate.estimated_distance_m).toBe(400);
    });
  });

  describe('moto_deportiva', () => {
    const TRIP = {
      pickup_lat: 23.1352,
      pickup_lng: -82.3599,
      dropoff_lat: 23.1375,
      dropoff_lng: -82.3964,
    };

    // service_type_configs by slug; every other table answers nothing. The offset row of 00679
    // (platform_config) answers -200: it must not be read any more.
    const read: string[] = [];
    // The bands of the service: its own rates, or what the read of pricing_rules answers.
    let bands: ((own: Record<string, unknown>) => { data: unknown; error: unknown }) | null = null;
    beforeEach(() => { bands = null; });
    function routeFrom(deportiva: Record<string, unknown>) {
      (mockFrom as unknown as { mockImplementation: (fn: (table: string) => unknown) => void }).mockImplementation((table = '') => {
        read.push(table);
        const chain = createMockQueryChain();
        const filters: Record<string, unknown> = {};
        chain.eq.mockImplementation((col: string, val: unknown) => { filters[col] = val; return chain; });
        const resolve = () => {
          if (table === 'platform_config') return { data: { value: -200 }, error: null };
          if (table === 'service_type_configs') {
            return { data: filters.slug === 'moto_deportiva' ? deportiva : MOTO_CONFIG, error: null };
          }
          return { data: null, error: null };
        };
        chain.single.mockImplementation(() => Promise.resolve(resolve()));
        chain.maybeSingle.mockImplementation(() => Promise.resolve(resolve()));
        if (table === 'pricing_rules') {
          (chain as unknown as { then: unknown }).then = (ok: (v: unknown) => unknown) => {
            const own = filters.service_type === 'moto_deportiva' ? deportiva : MOTO_CONFIG;
            const { slug: _slug, ...rates } = own as Record<string, unknown>;
            return Promise.resolve(filters.service_type === 'moto_deportiva' && bands
              ? bands(rates) : { data: [{ ...rates, id: 'band' }], error: null }).then(ok);
          };
        }
        return chain;
      });
    }

    // 00856: the same price as the moto, from its own rates, editable like any service.
    it('costs the same as the moto when its rates are the moto\'s', async () => {
      routeFrom({ ...MOTO_CONFIG, slug: 'moto_deportiva' });
      const moto = await rideService.getLocalFareEstimate({ ...TRIP, service_type: 'moto_standard' });
      const sport = await rideService.getLocalFareEstimate({ ...TRIP, service_type: 'moto_deportiva' });
      expect(sport.service_type).toBe('moto_deportiva');
      expect(sport.estimated_fare_cup).toBe(moto.estimated_fare_cup);
      expect(sport.fare_range_min_cup).toBe(moto.fare_range_min_cup);
      expect(sport.fare_range_max_cup).toBe(moto.fare_range_max_cup);
    });

    it('follows its own rates when they are changed, without the old offset', async () => {
      routeFrom({ ...MOTO_CONFIG, slug: 'moto_deportiva', per_km_rate_cup: Number(MOTO_CONFIG.per_km_rate_cup) * 2 });
      const moto = await rideService.getLocalFareEstimate({ ...TRIP, service_type: 'moto_standard' });
      read.length = 0;
      const sport = await rideService.getLocalFareEstimate({ ...TRIP, service_type: 'moto_deportiva' });
      expect(sport.estimated_fare_cup).toBeGreaterThan(moto.estimated_fare_cup);
      expect(read).not.toContain('platform_config');
    });

    // Its config keeps the low minimum of before (the floor the server refuses under), which is not a
    // price: without the band a short trip cost 569 CUP and the moto 781 (Codex, second round, B01).
    describe('its minimum comes from its band and never from the floor of the server', () => {
      const SHORT = { ...TRIP, dropoff_lat: 23.1360, dropoff_lng: -82.3610 };
      const MIN = Number(MOTO_CONFIG.min_fare_cup);
      const FLOOR = MIN - 200;
      const quote = () => rideService.getLocalFareEstimate({ ...SHORT, service_type: 'moto_deportiva' });
      beforeEach(() => { routeFrom({ ...MOTO_CONFIG, slug: 'moto_deportiva', min_fare_cup: FLOOR }); });

      it('with its band, the minimum of the band', async () => {
        bands = (rates) => ({ data: [{ ...rates, id: 'band', min_fare_cup: MIN }], error: null });
        const sport = await quote();
        expect(sport.estimated_fare_cup).toBe((await rideService.getLocalFareEstimate({ ...SHORT, service_type: 'moto_standard' })).estimated_fare_cup);
        expect(sport.estimated_fare_cup).toBeGreaterThanOrEqual(MIN);
      });

      // Codex, third round, B01: a band of 500 with a floor of 569 was quoted at 500, and the server refused the ride.
      it.each([[FLOOR - 69, FLOOR], [FLOOR - 1, FLOOR], [FLOOR, FLOOR], [FLOOR + 12, FLOOR + 12]])('with a band of %s it is never under what the server takes', async (band, fare) => {
        bands = (rates) => ({ data: [{ ...rates, id: 'band', base_fare_cup: 0, per_km_rate_cup: 1, per_minute_rate_cup: 0, min_fare_cup: band }], error: null });
        expect((await quote()).estimated_fare_cup).toBe(fare);
      });

      it('the read fails: the error of that read, which can be tried again', async () => {
        bands = () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } });
        await expect(quote()).rejects.toMatchObject({ code: '57014' });
        bands = (rates) => ({ data: [{ ...rates, id: 'band', min_fare_cup: MIN }], error: null });
        expect((await quote()).estimated_fare_cup).toBeGreaterThanOrEqual(MIN);
      });

      it.each([
        ['no band', []],
        ['a band of another hour', [{ id: 'band', base_fare_cup: 0, per_km_rate_cup: 1, per_minute_rate_cup: 0, min_fare_cup: 1, time_window_start: '00:00:00', time_window_end: '00:00:00' }]],
      ])('%s: it has no price', async (_name, data) => {
        bands = () => ({ data, error: null });
        await expect(quote()).rejects.toMatchObject({ code: 'SERVICE_NOT_PRICED' });
      });
    });
  });

  it('different service types produce different fares', async () => {
    // First call: triciclo
    const triciChain = createMockQueryChain();
    triciChain.single.mockResolvedValue({ data: TRICICLO_CONFIG, error: null });
    triciChain.maybeSingle.mockResolvedValue({ data: TRICICLO_CONFIG, error: null });
    mockFrom.mockImplementation(() => triciChain);

    const triciEstimate = await rideService.getLocalFareEstimate({
      service_type: 'triciclo_basico',
      pickup_lat: 23.1352,
      pickup_lng: -82.3599,
      dropoff_lat: 23.1375,
      dropoff_lng: -82.3964,
    });

    // Second call: moto
    const motoChain = createMockQueryChain();
    motoChain.single.mockResolvedValue({ data: MOTO_CONFIG, error: null });
    motoChain.maybeSingle.mockResolvedValue({ data: MOTO_CONFIG, error: null });
    mockFrom.mockImplementation(() => motoChain);

    const motoEstimate = await rideService.getLocalFareEstimate({
      service_type: 'moto_standard',
      pickup_lat: 23.1352,
      pickup_lng: -82.3599,
      dropoff_lat: 23.1375,
      dropoff_lng: -82.3964,
    });

    // Triciclo and moto should have different fares
    expect(triciEstimate.estimated_fare_cup).not.toBe(motoEstimate.estimated_fare_cup);
    // Moto should be cheaper (lower rates) but faster
    expect(motoEstimate.estimated_duration_s).toBeLessThan(triciEstimate.estimated_duration_s);
  });

  // TG-107 (money review of the speed change): the rider's minutes follow the vehicle speed
  // model, and the fare never does. Without a route, the price uses a neutral car duration.
  it('without a route, the minutes follow the vehicle speed and the fare does not', async () => {
    const { SPEED_PROFILES, calculateTripDuration } = await import('@tricigo/utils');
    const chain = createMockQueryChain();
    chain.single.mockResolvedValue({ data: TRICICLO_CONFIG, error: null });
    chain.maybeSingle.mockResolvedValue({ data: TRICICLO_CONFIG, error: null });
    mockFrom.mockImplementation(() => chain);
    // Points no other test uses, so no route is kept from an earlier estimate.
    const params = {
      service_type: 'triciclo_basico' as const,
      pickup_lat: 23.1191, pickup_lng: -82.4123,
      dropoff_lat: 23.1288, dropoff_lng: -82.3811,
    };

    const before = await rideService.getLocalFareEstimate(params);
    expect(before.estimated_duration_s).toBe(calculateTripDuration(before.estimated_distance_m, 'triciclo_basico'));

    const profile = SPEED_PROFILES.triciclo_basico;
    const saved = { ...profile };
    try {
      profile.urban = profile.urban / 2; // a much slower triciclo
      const slower = await rideService.getLocalFareEstimate(params);
      expect(slower.estimated_duration_s).toBeGreaterThan(before.estimated_duration_s);
      expect(slower.estimated_fare_cup).toBe(before.estimated_fare_cup);
    } finally {
      Object.assign(profile, saved);
    }
  });

  it('throws when service config fetch fails', async () => {
    const chain = createMockQueryChain();
    chain.single.mockResolvedValue({ data: null, error: { message: 'Not found', code: 'PGRST116' } });
    chain.maybeSingle.mockResolvedValue({ data: null, error: { message: 'Not found', code: 'PGRST116' } });
    mockFrom.mockImplementation(() => chain);

    await expect(
      rideService.getLocalFareEstimate({
        service_type: 'triciclo_basico',
        pickup_lat: 23.1352,
        pickup_lng: -82.3599,
        dropoff_lat: 23.1375,
        dropoff_lng: -82.3964,
      }),
    ).rejects.toBeDefined();
  });

  it('reads the time band in the zone it is given (support quotes on Havana time)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 03:30 UTC is 23:30 the evening before in Havana: the evening rule must win.
    vi.setSystemTime(new Date('2026-10-07T03:30:00Z'));
    const rules = [
      { id: 'rule-dawn', service_type: 'triciclo_basico', base_fare_cup: 9000, per_km_rate_cup: 1000,
        per_minute_rate_cup: 500, min_fare_cup: 3000, time_window_start: '00:00', time_window_end: '06:00',
        day_of_week: null, is_active: true },
      { id: 'rule-evening', service_type: 'triciclo_basico', base_fare_cup: 5000, per_km_rate_cup: 1000,
        per_minute_rate_cup: 500, min_fare_cup: 3000, time_window_start: '18:00', time_window_end: '00:00',
        day_of_week: null, is_active: true },
    ];
    const chain = createMockQueryChain({ data: rules, error: null });
    chain.single.mockResolvedValue({ data: TRICICLO_CONFIG, error: null });
    chain.maybeSingle.mockResolvedValue({ data: null, error: null });
    mockFrom.mockImplementation(() => chain);
    try {
      const estimate = await rideService.getLocalFareEstimate({
        service_type: 'triciclo_basico',
        pickup_lat: 23.1352, pickup_lng: -82.3599, dropoff_lat: 23.1375, dropoff_lng: -82.3964,
        time_zone: 'America/Havana',
      });
      expect(estimate.pricing_rule_id).toBe('rule-evening');
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the band the server uses when bands overlap, whatever order the rows arrive in (00780)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 15:00 UTC on Tuesday 2026-10-06 is 11:00 in Havana. An all-day band arrives first; the
    // server tries bands for certain days first, then windows (orderPricingRules).
    vi.setSystemTime(new Date('2026-10-06T15:00:00Z'));
    const rules = [
      { id: 'rule-all-day', derived_from: null, service_type: 'triciclo_basico', base_fare_cup: 9000, per_km_rate_cup: 1000,
        per_minute_rate_cup: 500, min_fare_cup: 3000, time_window_start: null, time_window_end: null,
        day_of_week: null, is_active: true },
      { id: 'rule-tuesday-morning', derived_from: null, service_type: 'triciclo_basico', base_fare_cup: 5000, per_km_rate_cup: 1000,
        per_minute_rate_cup: 500, min_fare_cup: 3000, time_window_start: '06:00', time_window_end: '12:00',
        day_of_week: [2], is_active: true },
    ];
    const chain = createMockQueryChain({ data: rules, error: null });
    chain.single.mockResolvedValue({ data: TRICICLO_CONFIG, error: null });
    chain.maybeSingle.mockResolvedValue({ data: null, error: null });
    mockFrom.mockImplementation(() => chain);
    try {
      const estimate = await rideService.getLocalFareEstimate({
        service_type: 'triciclo_basico',
        pickup_lat: 23.1352, pickup_lng: -82.3599, dropoff_lat: 23.1375, dropoff_lng: -82.3964,
        time_zone: 'America/Havana',
      });
      expect(estimate.pricing_rule_id).toBe('rule-tuesday-morning');
    } finally {
      vi.useRealTimers();
    }
  });

  it('prices an experiment with the rider it is given and does not count the quote', async () => {
    const experiment = { id: 'exp-1', variant_a_multiplier: 1, variant_b_multiplier: 2 };
    const quote = async (userId: string) => {
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: TRICICLO_CONFIG, error: null });
      chain.maybeSingle.mockResolvedValue({ data: experiment, error: null });
      mockFrom.mockImplementation(() => chain);
      return rideService.getLocalFareEstimate({
        service_type: 'triciclo_basico',
        pickup_lat: 23.1352, pickup_lng: -82.3599, dropoff_lat: 23.1375, dropoff_lng: -82.3964,
        for_user_id: userId,
      });
    };
    // The variant is the parity of the sum of the id's char codes: 'b' (98) is A, 'a' (97) is B.
    const variantA = await quote('b');
    const variantB = await quote('a');

    expect(variantB.estimated_fare_cup).toBe(variantA.estimated_fare_cup * 2);
    expect(mockGetUser).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalledWith('increment_experiment_rides', expect.anything());
  });
});

// Keep the real 20 s route, zone and weather caches within a case only. In particular,
// a missing RPC counts as an empty zone list and would hide the next case's failure.
let zoneService: typeof rideService;
async function resetZoneQuote() {
  vi.resetModules();
  mockFrom.mockReset();
  mockRpc.mockReset();
  mockGetUser.mockReset();
  ({ rideService: zoneService } = await import('../ride.service'));
  return () => {
    mockFrom.mockReset();
    mockRpc.mockReset();
    mockGetUser.mockReset();
  };
}

describe('rideService.getLocalFareEstimate — zone minimum (00725)', () => {
  const AUTO_CONFIG = { ...TRICICLO_CONFIG, id: 'config-auto', slug: 'auto_standard', min_fare_cup: 1974 };
  const AIRPORT = 'Aeropuerto José Martí';

  // Every table answers the Auto config; the RPCs answer per name. zoneAnswer is
  // a value, or a function called at RPC time (a rejected promise made earlier
  // would count as unhandled).
  function setUp(zoneAnswer: unknown) {
    const chain = createMockQueryChain();
    chain.single.mockResolvedValue({ data: AUTO_CONFIG, error: null });
    chain.maybeSingle.mockResolvedValue({ data: null, error: null });
    mockFrom.mockImplementation(() => chain);
    mockRpc.mockImplementation((fn: string) =>
      fn === 'get_zone_fare_minimums'
        ? (typeof zoneAnswer === 'function' ? (zoneAnswer as () => unknown)() : zoneAnswer)
        : Promise.resolve({ data: 1, error: null }));
    return chain;
  }

  beforeEach(resetZoneQuote);

  it('uses the zone minimum as the floor and names the zone', async () => {
    setUp(Promise.resolve({
      data: [
        { service_type: 'auto_confort', min_fare_cup: 29400, zone_name: AIRPORT },
        { service_type: 'auto_standard', min_fare_cup: 24500, zone_name: AIRPORT },
      ],
      error: null,
    }));
    // Terminal 3 to 500 m north: the band fare is far under the airport minimum.
    const estimate = await zoneService.getLocalFareEstimate({
      service_type: 'auto_standard', pickup_lat: 22.9972, pickup_lng: -82.4070, dropoff_lat: 23.0017, dropoff_lng: -82.4070,
    });
    expect(estimate.estimated_fare_cup).toBe(24500);
    expect(estimate.estimated_fare_trc).toBe(24500);
    expect(estimate.min_fare_applied).toBe(true);
    expect(estimate.min_fare_cup).toBe(24500);
    expect(estimate.zone_min_fare_cup).toBe(24500);
    expect(estimate.pricing_zone_name).toBe(AIRPORT);
    expect(mockRpc).toHaveBeenCalledWith('get_zone_fare_minimums', {
      p_pickup_lat: 22.9972, p_pickup_lng: -82.4070, p_dropoff_lat: 23.0017, p_dropoff_lng: -82.4070,
    });
    // A delivery keeps its vehicle's price: the copy without the zone minimum.
    const delivery = estimate.delivery_estimate;
    expect(delivery).toBeDefined();
    expect(delivery!.estimated_fare_cup).toBeGreaterThanOrEqual(1974);
    expect(delivery!.estimated_fare_cup).toBeLessThan(24500);
    expect(delivery!.estimated_fare_trc).toBe(delivery!.estimated_fare_cup);
    expect(delivery!.min_fare_cup).toBe(1974);
    expect(delivery!.zone_min_fare_cup).toBeUndefined();
    expect(delivery!.pricing_zone_name).toBeUndefined();
    expect(delivery!.delivery_estimate).toBeUndefined();
    expect(delivery!.fare_range_max_cup).toBeLessThan(24500);
  });

  it('adds no delivery copy when the zone minimum did not set the fare', async () => {
    setUp(Promise.resolve({ data: [{ service_type: 'auto_standard', min_fare_cup: 500, zone_name: AIRPORT }], error: null }));
    const estimate = await zoneService.getLocalFareEstimate({
      service_type: 'auto_standard', pickup_lat: 22.9972, pickup_lng: -82.4076, dropoff_lat: 23.1375, dropoff_lng: -82.3964,
    });
    expect(estimate.delivery_estimate).toBeUndefined();
  });

  it('keeps a band fare that is already above the zone minimum, and still names nothing', async () => {
    setUp(Promise.resolve({ data: [{ service_type: 'auto_standard', min_fare_cup: 500, zone_name: AIRPORT }], error: null }));
    const estimate = await zoneService.getLocalFareEstimate({
      service_type: 'auto_standard', pickup_lat: 22.9972, pickup_lng: -82.4071, dropoff_lat: 23.1375, dropoff_lng: -82.3964,
    });
    expect(estimate.estimated_fare_cup).toBeGreaterThan(500);
    expect(estimate.zone_min_fare_cup).toBeUndefined();
    expect(estimate.pricing_zone_name).toBeUndefined();
  });

  it('ignores a minimum for another service', async () => {
    setUp(Promise.resolve({ data: [{ service_type: 'auto_confort', min_fare_cup: 29400, zone_name: AIRPORT }], error: null }));
    const estimate = await zoneService.getLocalFareEstimate({
      service_type: 'auto_standard', pickup_lat: 22.9972, pickup_lng: -82.4072, dropoff_lat: 23.0017, dropoff_lng: -82.4072,
    });
    expect(estimate.estimated_fare_cup).toBeLessThan(24500);
    expect(estimate.zone_min_fare_cup).toBeUndefined();
  });

  it.each([
    ['the RPC is missing (00725 not applied)', () => Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'not found' } })],
    ['the RPC rejects', () => Promise.reject(new Error('Network request failed'))],
    ['the RPC throws', () => { throw new Error('boom'); }],
    ['the RPC answers nothing', () => undefined],
  ])('quotes as before when %s', async (_label, answer) => {
    setUp(answer);
    const estimate = await zoneService.getLocalFareEstimate({
      service_type: 'auto_standard', pickup_lat: 22.9972, pickup_lng: -82.4073, dropoff_lat: 23.0017, dropoff_lng: -82.4073,
    });
    expect(mockRpc.mock.calls.filter(([fn]) => fn === 'get_zone_fare_minimums')).toHaveLength(1);
    expect(estimate.estimated_fare_cup).toBeGreaterThanOrEqual(1974);
    expect(estimate.estimated_fare_cup).toBeLessThan(24500);
    expect(estimate.zone_min_fare_cup).toBeUndefined();
  });

  it('asks once per route for every service of the home screen', async () => {
    setUp(Promise.resolve({ data: [], error: null }));
    const trip = { pickup_lat: 22.9972, pickup_lng: -82.4074, dropoff_lat: 23.1375, dropoff_lng: -82.3964 };
    await Promise.all([
      zoneService.getLocalFareEstimate({ ...trip, service_type: 'auto_standard' }),
      zoneService.getLocalFareEstimate({ ...trip, service_type: 'auto_confort' }),
      zoneService.getLocalFareEstimate({ ...trip, service_type: 'triciclo_basico' }),
    ]);
    expect(mockRpc.mock.calls.filter(([fn]) => fn === 'get_zone_fare_minimums')).toHaveLength(1);
    expect(mockFetchRoute).toHaveBeenCalledTimes(1);
  });

  it('reads only the pricing rules without a zone', async () => {
    const chain = setUp(Promise.resolve({ data: [], error: null }));
    await zoneService.getLocalFareEstimate({
      service_type: 'auto_standard', pickup_lat: 22.9972, pickup_lng: -82.4075, dropoff_lat: 23.1375, dropoff_lng: -82.3964,
    });
    expect(chain.is).toHaveBeenCalledWith('zone_id', null);
  });
});

describe('rideService.getLocalFareEstimate — zone minimum and a pricing experiment (00725)', () => {
  const AUTO_CONFIG = { ...TRICICLO_CONFIG, id: 'config-auto', slug: 'auto_standard', min_fare_cup: 1974 };
  const AIRPORT = 'Aeropuerto José Martí';
  const experiment = (a: number, b: number) =>
    ({ id: 'exp-zone', status: 'active', service_type: 'auto_standard', variant_a_multiplier: a, variant_b_multiplier: b });

  // pricing_experiments answers `active`; every other table the Auto config. The zone RPC answers
  // `zoneMinCup` for Auto (none when null), get_weather_surge_at `surge`, every other RPC 1. The
  // signed-in rider is 'rider-b' (variant B) unless a quote names another one (support's for_user_id).
  function setUp(zoneMinCup: number | null, active: unknown, surge = 1, config = AUTO_CONFIG) {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'rider-b' } }, error: null });
    const chain = createMockQueryChain();
    chain.single.mockResolvedValue({ data: config, error: null });
    chain.maybeSingle.mockResolvedValue({ data: null, error: null });
    const experimentChain = createMockQueryChain({ data: active, error: null });
    mockFrom.mockImplementation((...args: unknown[]) => (args[0] === 'pricing_experiments' ? experimentChain : chain));
    mockRpc.mockImplementation((fn: string) =>
      fn === 'get_zone_fare_minimums'
        ? Promise.resolve({
            data: zoneMinCup == null ? [] : [{ service_type: 'auto_standard', min_fare_cup: zoneMinCup, zone_name: AIRPORT }],
            error: null,
          })
        : Promise.resolve({ data: fn === 'get_weather_surge_at' ? surge : 1, error: null }));
  }

  beforeEach(resetZoneQuote);

  // Each quote uses its own pickup: the zone answer is cached per route for 20 s.
  const shortTrip = (lng: number) => ({ pickup_lat: 22.9972, pickup_lng: lng, dropoff_lat: 23.0017, dropoff_lng: lng });

  it('a variant under 1 never quotes under the zone minimum (the server floor)', async () => {
    setUp(24500, experiment(0.9, 0.9));
    const estimate = await zoneService.getLocalFareEstimate({ service_type: 'auto_standard', ...shortTrip(-82.40801) });
    expect(estimate.estimated_fare_cup).toBe(24500);
    expect(estimate.estimated_fare_trc).toBe(24500);
    expect(estimate.min_fare_applied).toBe(true);
    expect(estimate.zone_min_fare_cup).toBe(24500);
    expect(estimate.pricing_zone_name).toBe(AIRPORT);
    // A delivery has no zone minimum: its copy keeps the experiment's discount on the vehicle price.
    expect(estimate.delivery_estimate).toBeDefined();
    expect(estimate.delivery_estimate!.estimated_fare_cup).toBeLessThan(24500);
    expect(estimate.delivery_estimate!.zone_min_fare_cup).toBeUndefined();
  });

  it("support's quote for a rider in a variant under 1 is the zone minimum (what _ride_service_change_error accepts)", async () => {
    setUp(24500, experiment(1, 0.9));
    // The variant is the parity of the sum of the id's char codes: 'rider-b' (677) is B, 'rider-a' (676) is A.
    const variantB = await zoneService.getLocalFareEstimate({
      service_type: 'auto_standard', ...shortTrip(-82.40802), for_user_id: 'rider-b', time_zone: 'America/Havana',
    });
    const variantA = await zoneService.getLocalFareEstimate({
      service_type: 'auto_standard', ...shortTrip(-82.40803), for_user_id: 'rider-a', time_zone: 'America/Havana',
    });
    expect(variantB.estimated_fare_cup).toBe(24500);
    expect(variantB.zone_min_fare_cup).toBe(24500);
    expect(variantA.estimated_fare_cup).toBe(24500);
    expect(mockRpc).not.toHaveBeenCalledWith('increment_experiment_rides', expect.anything());
  });

  it('a variant under 1 that takes a fare above the minimum under it stops at the minimum, and names the zone', async () => {
    setUp(null, null);
    const plain = await zoneService.getLocalFareEstimate({
      service_type: 'auto_standard', pickup_lat: 22.9972, pickup_lng: -82.40804, dropoff_lat: 23.1375, dropoff_lng: -82.3964,
    });
    // A minimum between the fare times 0.9 and the fare itself: the band formula is above it.
    const zoneMinCup = Math.round(plain.estimated_fare_cup * 0.95);
    expect(zoneMinCup).toBeLessThan(plain.estimated_fare_cup);
    setUp(zoneMinCup, experiment(0.9, 0.9));
    const estimate = await zoneService.getLocalFareEstimate({
      service_type: 'auto_standard', pickup_lat: 22.9972, pickup_lng: -82.40805, dropoff_lat: 23.1375, dropoff_lng: -82.3964,
    });
    expect(estimate.estimated_fare_cup).toBe(zoneMinCup);
    expect(estimate.min_fare_applied).toBe(true);
    expect(estimate.zone_min_fare_cup).toBe(zoneMinCup);
    expect(estimate.pricing_zone_name).toBe(AIRPORT);
    // The zone set this fare, so a delivery reads its own copy: the vehicle price with the discount.
    expect(estimate.delivery_estimate).toBeDefined();
    expect(estimate.delivery_estimate!.estimated_fare_cup).toBeLessThan(zoneMinCup);
    expect(estimate.delivery_estimate!.estimated_fare_cup).toBeGreaterThan(Math.round(plain.estimated_fare_cup * 0.89));
  });

  it('a variant above 1 still raises the zone minimum', async () => {
    setUp(24500, experiment(1.2, 1.2));
    const estimate = await zoneService.getLocalFareEstimate({ service_type: 'auto_standard', ...shortTrip(-82.40806) });
    expect(estimate.estimated_fare_cup).toBe(29400);
    expect(estimate.zone_min_fare_cup).toBe(24500);
    expect(estimate.pricing_zone_name).toBe(AIRPORT);
  });

  // The server's ceiling for a zone fare is ceil(minimum x surge x highest variant), rounded once
  // (tg_rides_validate_estimated_fare). The quote rounds the surge and the experiment once too:
  // rounding after each one quoted 33034 for 25025 x 1.1 x 1.2, one peso above that ceiling (33033),
  // and the booking was rejected. supabase/tests/00725 (Z22) books this quote through the trigger.
  it('rounds the surge and the experiment once, so a zone quote never passes the ceiling', async () => {
    setUp(25025, experiment(1, 1.2), 1.1);
    const rider = await zoneService.getLocalFareEstimate({ service_type: 'auto_standard', ...shortTrip(-82.40808) });
    // Support's quote for the same rider (for_user_id) is the one _ride_service_change_error gets.
    const support = await zoneService.getLocalFareEstimate({
      service_type: 'auto_standard', ...shortTrip(-82.40809), for_user_id: 'rider-b', time_zone: 'America/Havana',
    });
    expect(rider.surge_multiplier).toBe(1.1);
    expect(rider.estimated_fare_cup).toBe(33033);
    expect(rider.zone_min_fare_cup).toBe(25025);
    expect(support.estimated_fare_cup).toBe(33033);
  });

  it('a route without a zone minimum keeps the discount of a variant under 1', async () => {
    const longTrip = { pickup_lat: 22.9972, pickup_lng: -82.40807, dropoff_lat: 23.1375, dropoff_lng: -82.3964 };
    setUp(null, null);
    const plain = await zoneService.getLocalFareEstimate({ service_type: 'auto_standard', ...longTrip });
    setUp(null, experiment(0.9, 0.9));
    const discounted = await zoneService.getLocalFareEstimate({ service_type: 'auto_standard', ...longTrip });
    expect(discounted.estimated_fare_cup).toBe(Math.round(plain.estimated_fare_cup * 0.9));
    expect(discounted.estimated_fare_cup).toBeGreaterThan(AUTO_CONFIG.min_fare_cup);
    expect(discounted.zone_min_fare_cup).toBeUndefined();
    expect(discounted.delivery_estimate).toBeUndefined();
  });

  // The server refuses a ride under the minimum of its service (tg_rides_validate_estimated_fare), and a short trip
  // costs that or little more: with a variant of 0.9 its quote could not be requested (Codex on 00856, fourth round, B01).
  it.each([0.9, 0.5])('a variant of %s never quotes under the minimum of the service, without a zone or in a delivery', async (variant) => {
    const FLOOR = 3700; // this trip is 3900 on the local estimate of the route, and 3510 with a variant of 0.9
    const config = { ...AUTO_CONFIG, min_fare_cup: FLOOR };
    setUp(null, null, 1, config);
    const plain = await zoneService.getLocalFareEstimate({ service_type: 'auto_standard', ...shortTrip(-82.40810) });
    expect(plain.estimated_fare_cup * 0.9).toBeLessThan(FLOOR);
    expect(plain).toMatchObject({ min_fare_applied: false });
    setUp(null, experiment(variant, variant), 1, config);
    const discounted = await zoneService.getLocalFareEstimate({ service_type: 'auto_standard', ...shortTrip(-82.40810) });
    expect(discounted).toMatchObject({ estimated_fare_cup: FLOOR, estimated_fare_trc: FLOOR, min_fare_applied: true });
    setUp(24500, experiment(variant, variant), 1, config);
    const zone = await zoneService.getLocalFareEstimate({ service_type: 'auto_standard', ...shortTrip(-82.40811) });
    expect(zone.estimated_fare_cup).toBe(24500);
    expect(zone.delivery_estimate!.estimated_fare_cup).toBe(FLOOR);
  });
});

describe('rideService.addWaypointToActiveRide', () => {
  const ends = { pickup: { latitude: 23.1352, longitude: -82.3599 }, dropoff: { latitude: 23.1375, longitude: -82.3964 } };
  const stop = (sort_order: number, latitude: number, longitude: number) =>
    ({ id: `wp-${sort_order}`, ride_id: 'r-1', address: `Stop ${sort_order}`, sort_order, latitude, longitude, arrived_at: null, departed_at: null });
  const mockInsert = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockInsert.mockImplementation((row: Record<string, unknown>) => ({
      select: () => ({ single: () => Promise.resolve({ data: { id: 'wp-new', ...row }, error: null }) }),
    }));
    mockFrom.mockReturnValue({ insert: mockInsert });
  });

  it('inserts a waypoint after the ones the ride has', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null });
    await expect(rideService.addWaypointToActiveRide('r-1', 'Stop A', 23.13, -82.36, ends)).resolves.toMatchObject({ sort_order: 1 });
    mockRpc.mockResolvedValue({ data: [stop(1, 23.13, -82.37), stop(2, 23.13, -82.38)], error: null });
    await expect(rideService.addWaypointToActiveRide('r-1', 'Stop C', 23.13, -82.36, ends)).resolves.toMatchObject({ sort_order: 3 });
    expect(mockRpc).toHaveBeenCalledWith('get_ride_waypoints_with_coords', { p_ride_id: 'r-1' });
  });

  it('throws MAX_WAYPOINTS_REACHED when 3 waypoints exist', async () => {
    mockRpc.mockResolvedValue({ data: [1, 2, 3].map((n) => stop(n, 23.13, -82.37)), error: null });
    await expect(rideService.addWaypointToActiveRide('r-1', 'Stop D', 23.14, -82.37, ends)).rejects.toThrow('MAX_WAYPOINTS_REACHED');
    expect(mockInsert).not.toHaveBeenCalled();
  });

  // Review of #2038, B1: 18 km with Cojímar alone, 52 km after the Guanabo stop the ride already had.
  it('refuses a stop that does not fit with the ones the ride has at that moment (TG-397)', async () => {
    mockRpc.mockResolvedValue({ data: [stop(1, 23.1716, -82.1287)], error: null });
    await expect(rideService.addWaypointToActiveRide('r-1', 'Cojímar', 23.1597, -82.296, ends))
      .rejects.toMatchObject({ code: 'RIDE_TOO_FAR', details: { cause: 'stops', max_km: 50 } });
    expect(mockInsert).not.toHaveBeenCalled();
    mockRpc.mockResolvedValue({ data: [], error: null });
    await expect(rideService.addWaypointToActiveRide('r-1', 'Cojímar', 23.1597, -82.296, ends)).resolves.toBeDefined();
  });

  // Review of #2038: one stop to the east and one to the west fit alone, 47 and 37 km; together they are 81.
  it('adds two stops confirmed together one after the other, so the second counts the first', async () => {
    const saved: Array<Record<string, unknown>> = [];
    mockRpc.mockImplementation(async () => ({ data: [...saved], error: null }));
    mockInsert.mockImplementation((row: Record<string, unknown>) => ({
      select: () => ({
        single: async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          const [longitude, latitude] = String(row.location).match(/-?[\d.]+/g)!.map(Number);
          saved.push({ ...row, id: `wp-${saved.length + 1}`, latitude, longitude });
          return { data: row, error: null };
        },
      }),
    }));
    const [first, second] = await Promise.allSettled([
      rideService.addWaypointToActiveRide('r-1', 'East', 23.17, -82.15, ends),
      rideService.addWaypointToActiveRide('r-1', 'West', 23.08, -82.55, ends),
    ]);
    expect(first.status).toBe('fulfilled');
    expect(second).toMatchObject({ status: 'rejected', reason: { code: 'RIDE_TOO_FAR' } });
    expect(saved.map((row) => row.address)).toEqual(['East']);
    // A refused stop does not block the next one.
    await expect(rideService.addWaypointToActiveRide('r-1', 'Near East', 23.17, -82.16, ends)).resolves.toMatchObject({ sort_order: 2 });
  });

  it('measures with the coordinates of the server when the screen has none, and saves nothing without any', async () => {
    const blind = { pickup: { latitude: 0, longitude: 0 }, dropoff: ends.dropoff };
    const ride = vi.fn();
    mockRpc.mockResolvedValue({ data: [], error: null });
    mockFrom.mockImplementation((table?: string) => (table === 'rides'
      ? { select: () => ({ eq: () => ({ maybeSingle: ride }) }) }
      : { insert: mockInsert }) as never);

    ride.mockResolvedValue({ data: { pickup_lat: 23.1352, pickup_lng: -82.3599, dropoff_lat: 23.1375, dropoff_lng: -82.3964 }, error: null });
    await expect(rideService.addWaypointToActiveRide('r-1', 'Matanzas', 23.13, -81.24, blind)).rejects.toMatchObject({ code: 'RIDE_TOO_FAR' });
    await expect(rideService.addWaypointToActiveRide('r-1', 'Cojímar', 23.1597, -82.296, blind)).resolves.toMatchObject({ sort_order: 1 });
    expect(mockInsert).toHaveBeenCalledTimes(1);

    ride.mockResolvedValue({ data: { pickup_lat: null, pickup_lng: null, dropoff_lat: 23.1375, dropoff_lng: -82.3964 }, error: null });
    await expect(rideService.addWaypointToActiveRide('r-1', 'Cojímar', 23.1597, -82.296, blind)).rejects.toMatchObject({ code: 'RIDE_WITHOUT_COORDINATES' });
    ride.mockResolvedValue({ data: null, error: { code: '', message: 'TypeError: Network request failed' } });
    await expect(rideService.addWaypointToActiveRide('r-1', 'Cojímar', 23.1597, -82.296, blind)).rejects.toMatchObject({ code: '' });
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });

  // Review of #2065: a second try looked for the stop and then inserted it, and the first one could be saved in
  // between. The id of the row is the same in every try, so the server keeps one.
  describe('the same stop sent twice, because the first answer was lost', () => {
    const STOP = 'aaaaaaaa-0000-4000-8000-0000000000aa';
    const again = () => rideService.addWaypointToActiveRide('r-1', 'Stop B', 23.13, -82.36, ends, STOP);
    const mine = { ...stop(2, 23.13, -82.36), id: STOP };
    /** The first try is saved right after this one read the stops, and the server refuses with `error`. */
    const savedMeanwhile = (before: unknown[], after: unknown[], error: Record<string, unknown>) => {
      mockRpc.mockResolvedValueOnce({ data: before, error: null }).mockResolvedValue({ data: after, error: null });
      mockInsert.mockImplementation(() => ({ select: () => ({ single: () => Promise.resolve({ data: null, error }) }) }));
    };

    it('is the one it already has, without another insert', async () => {
      mockRpc.mockResolvedValue({ data: [stop(1, 23.13, -82.37), mine, stop(3, 23.13, -82.38)], error: null });
      await expect(again()).resolves.toMatchObject({ id: STOP, sort_order: 2 });
      expect(mockInsert).not.toHaveBeenCalled();
    });

    it('is the one the server kept when the first try arrives between the read and the insert', async () => {
      savedMeanwhile([stop(1, 23.13, -82.37)], [stop(1, 23.13, -82.37), mine], { code: '23505', message: 'duplicate key value violates unique constraint "ride_waypoints_pkey"' });
      await expect(again()).resolves.toMatchObject({ id: STOP });
      expect(mockInsert).toHaveBeenCalledTimes(1);
      expect(mockInsert.mock.calls[0]![0]).toMatchObject({ id: STOP });
    });

    it('also as the third stop, which the server refuses for the limit before it looks at the id', async () => {
      const two = [stop(1, 23.13, -82.37), stop(2, 23.13, -82.38)];
      savedMeanwhile(two, [...two, { ...mine, sort_order: 3 }], { code: 'P0001', message: 'máximo', details: 'waypoint_limit' });
      await expect(again()).resolves.toMatchObject({ id: STOP, sort_order: 3 });
    });

    it('a refusal of a stop that is not there is still a refusal', async () => {
      const three = [1, 2, 3].map((n) => stop(n, 23.13, -82.37));
      savedMeanwhile(three.slice(0, 2), three, { code: 'P0001', message: 'máximo', details: 'waypoint_limit' });
      await expect(again()).rejects.toThrow('MAX_WAYPOINTS_REACHED');
    });
  });

  it('saves nothing when the stops of the ride cannot be read', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: 'PGRST002', message: 'schema cache' } });
    await expect(rideService.addWaypointToActiveRide('r-1', 'Stop', 23.14, -82.37, ends)).rejects.toMatchObject({ code: 'PGRST002' });
    expect(mockInsert).not.toHaveBeenCalled();
  });
});

describe('rideService.estimateWaypointAddition, a stop too far (TG-397)', () => {
  const ends = { pickup: { latitude: 23.1352, longitude: -82.3599 }, dropoff: { latitude: 23.1375, longitude: -82.3964 } };
  beforeEach(() => {
    vi.clearAllMocks();
    mockRpc.mockResolvedValue({ data: { extra_distance_km: 2, extra_fare_cup: 300, new_total_cup: 1500 }, error: null });
  });

  it('refuses it before asking the server what it costs', async () => {
    await expect(rideService.estimateWaypointAddition('r-1', 23.1557, -81.2442, [], ends))
      .rejects.toMatchObject({ code: 'RIDE_TOO_FAR', details: { cause: 'stops' } });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('does not refuse a stop of a ride read without its coordinates (0,0)', async () => {
    const zero = { latitude: 0, longitude: 0 };
    await expect(rideService.estimateWaypointAddition('r-1', 23.1597, -82.2960, [], { pickup: zero, dropoff: ends.dropoff }))
      .resolves.toMatchObject({ extraFareCup: 300 });
  });

  it('counts the stops the ride already has', async () => {
    // Cojímar on the way is fine; after going to Guanabo first, the same stop is not.
    const cojimar = [23.1597, -82.2960] as const;
    const guanabo = { latitude: 23.1716, longitude: -82.1287 };
    await expect(rideService.estimateWaypointAddition('r-1', ...cojimar, [], ends)).resolves.toMatchObject({ extraFareCup: 300 });
    await expect(rideService.estimateWaypointAddition('r-1', ...cojimar, [guanabo], ends)).rejects.toMatchObject({ code: 'RIDE_TOO_FAR' });
  });
});

describe('rideService.arriveAtWaypoint', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('updates arrived_at for the waypoint', async () => {
    const mockEqNull = vi.fn().mockResolvedValue({ error: null });
    const mockEq = vi.fn().mockReturnValue({ is: mockEqNull });
    const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq });

    mockFrom.mockReturnValue({ update: mockUpdate });

    await rideService.arriveAtWaypoint('wp-1');
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ arrived_at: expect.any(String) }));
    expect(mockEq).toHaveBeenCalledWith('id', 'wp-1');
    expect(mockEqNull).toHaveBeenCalledWith('arrived_at', null);
  });

  it('throws when update fails', async () => {
    const mockEqNull = vi.fn().mockResolvedValue({ error: { message: 'RLS denied' } });
    const mockEq = vi.fn().mockReturnValue({ is: mockEqNull });
    const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq });

    mockFrom.mockReturnValue({ update: mockUpdate });

    await expect(rideService.arriveAtWaypoint('wp-1')).rejects.toBeDefined();
  });
});

describe('rideService.departFromWaypoint', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('updates departed_at for the waypoint', async () => {
    const mockEqNull = vi.fn().mockResolvedValue({ error: null });
    const mockEq = vi.fn().mockReturnValue({ is: mockEqNull });
    const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq });

    mockFrom.mockReturnValue({ update: mockUpdate });

    await rideService.departFromWaypoint('wp-1');
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ departed_at: expect.any(String) }));
    expect(mockEq).toHaveBeenCalledWith('id', 'wp-1');
    expect(mockEqNull).toHaveBeenCalledWith('departed_at', null);
  });
});

describe('rideService.createSplitInvite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('validates payment_method is tricicoin before creating split', async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: { id: 'r-1', payment_method: 'cash', status: 'pending' },
            error: null,
          }),
        }),
      }),
    });

    await expect(
      rideService.createSplitInvite('r-1', 'u-2', 'u-1', 50),
    ).rejects.toThrow('SPLIT_ONLY_TRICICOIN');
  });

  it('creates split invite for tricicoin ride', async () => {
    const splitData = { id: 'split-1', ride_id: 'r-1', user_id: 'u-2', share_pct: 50, invited_by: 'u-1' };

    let callCount = 0;
    mockFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        // from('rides').select().eq().single() — check payment method
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: { id: 'r-1', payment_method: 'tricicoin', is_split: false },
                error: null,
              }),
            }),
          }),
        };
      }
      if (callCount === 2) {
        // from('rides').update({is_split: true}).eq('id', rideId)
        return {
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ error: null }),
          }),
        };
      }
      // from('ride_splits').insert().select().single()
      return {
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: splitData, error: null }),
          }),
        }),
      };
    });

    const result = await rideService.createSplitInvite('r-1', 'u-2', 'u-1', 50);
    expect(result).toEqual(splitData);
  });
});

describe('rideService.removeSplitInvite (withdraw_split_invite RPC, migration 00620)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRpc.mockReset();
  });
  afterEach(() => {
    mockRpc.mockReset();
  });

  it('withdraws through the RPC, which locks the ride like an invite, and touches no table', async () => {
    mockRpc.mockResolvedValueOnce({ data: 'withdrawn', error: null });

    await rideService.removeSplitInvite('r-1', 'split-1');

    expect(mockRpc).toHaveBeenCalledWith('withdraw_split_invite', { p_split_id: 'split-1' });
    // Not even rides.is_split: clearing it raced with invites, and a split ride
    // with no accepted invite is charged like any other ride.
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('succeeds when the invite was already gone (declined, withdrawn elsewhere, or the ride ended)', async () => {
    mockRpc.mockResolvedValueOnce({ data: 'gone', error: null });

    await expect(rideService.removeSplitInvite('r-1', 'split-1')).resolves.toBeUndefined();
  });

  it('says so when the trip already started', async () => {
    mockRpc.mockResolvedValueOnce({ data: 'too_late', error: null });

    await expect(rideService.removeSplitInvite('r-1', 'split-1')).rejects.toMatchObject({
      code: 'SPLIT_WITHDRAW_TOO_LATE',
    });
  });

  it('fails instead of pretending when the server kept the invite', async () => {
    mockRpc.mockResolvedValueOnce({ data: 'kept', error: null });

    await expect(rideService.removeSplitInvite('r-1', 'split-1')).rejects.toMatchObject({
      code: 'SPLIT_WITHDRAW_FAILED',
    });
  });

  it('fails on an answer it does not know', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: null });

    await expect(rideService.removeSplitInvite('r-1', 'split-1')).rejects.toMatchObject({
      code: 'SPLIT_WITHDRAW_FAILED',
    });
  });

  it('throws the RPC error and does not fall back to a direct delete', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'not signed in' } });

    await expect(rideService.removeSplitInvite('r-1', 'split-1')).rejects.toMatchObject({
      message: 'not signed in',
    });
    expect(mockFrom).not.toHaveBeenCalled();
  });
});

describe('rideService.removeSplitInvite (before migration 00620: direct delete)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRpc.mockReset();
    mockRpc.mockResolvedValue({
      data: null,
      error: {
        code: 'PGRST202',
        message: 'Could not find the function public.withdraw_split_invite(p_split_id) in the schema cache',
      },
    });
  });
  afterEach(() => {
    mockRpc.mockReset();
  });

  /** from('ride_splits').delete().eq().eq().select() resolving to `result` */
  function deleteChain(result: { data: unknown; error: unknown }) {
    const select = vi.fn().mockResolvedValue(result);
    const eqRide = vi.fn().mockReturnValue({ select });
    const eqId = vi.fn().mockReturnValue({ eq: eqRide });
    const del = vi.fn().mockReturnValue({ eq: eqId });
    return { chain: { delete: del }, del, eqId, eqRide, select };
  }

  /** from('ride_splits').select().eq().eq().maybeSingle() resolving to `result` */
  function readChain(result: { data: unknown; error: unknown }) {
    const maybeSingle = vi.fn().mockResolvedValue(result);
    const eqRide = vi.fn().mockReturnValue({ maybeSingle });
    const eqId = vi.fn().mockReturnValue({ eq: eqRide });
    const select = vi.fn().mockReturnValue({ eq: eqId });
    return { chain: { select }, select, eqId, eqRide, maybeSingle };
  }

  it("deletes the invite on that ride, asks for what was deleted, and leaves the ride alone", async () => {
    const d = deleteChain({ data: [{ id: 'split-1' }], error: null });
    mockFrom.mockReturnValueOnce(d.chain);

    await rideService.removeSplitInvite('r-1', 'split-1');

    expect(mockFrom).toHaveBeenCalledWith('ride_splits');
    expect(d.eqId).toHaveBeenCalledWith('id', 'split-1');
    expect(d.eqRide).toHaveBeenCalledWith('ride_id', 'r-1');
    expect(d.select).toHaveBeenCalledWith('id');
    expect(mockFrom).toHaveBeenCalledTimes(1);
    expect(mockFrom).not.toHaveBeenCalledWith('rides');
  });

  it('succeeds when nothing was deleted because the invite was already gone', async () => {
    mockFrom
      .mockReturnValueOnce(deleteChain({ data: [], error: null }).chain)
      .mockReturnValueOnce(readChain({ data: null, error: null }).chain);

    await expect(rideService.removeSplitInvite('r-1', 'split-1')).resolves.toBeUndefined();
  });

  it('fails instead of pretending when the server kept the invite (0 rows, no error: the trip started)', async () => {
    const r = readChain({ data: { id: 'split-1' }, error: null });
    mockFrom
      .mockReturnValueOnce(deleteChain({ data: [], error: null }).chain)
      .mockReturnValueOnce(r.chain);

    await expect(rideService.removeSplitInvite('r-1', 'split-1')).rejects.toMatchObject({
      code: 'SPLIT_WITHDRAW_FAILED',
    });
    expect(r.eqId).toHaveBeenCalledWith('id', 'split-1');
    expect(r.eqRide).toHaveBeenCalledWith('ride_id', 'r-1');
  });

  it('throws the delete error', async () => {
    mockFrom.mockReturnValueOnce(deleteChain({ data: null, error: { message: 'boom' } }).chain);

    await expect(rideService.removeSplitInvite('r-1', 'split-1')).rejects.toMatchObject({ message: 'boom' });
  });

  it('throws the read error', async () => {
    mockFrom
      .mockReturnValueOnce(deleteChain({ data: [], error: null }).chain)
      .mockReturnValueOnce(readChain({ data: null, error: { message: 'timeout' } }).chain);

    await expect(rideService.removeSplitInvite('r-1', 'split-1')).rejects.toMatchObject({ message: 'timeout' });
  });
});

describe('rideService.declineSplitInvite (decline_split_invite RPC, migration 00617)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRpc.mockReset();
  });
  afterEach(() => {
    mockRpc.mockReset();
  });

  it('declines through the RPC, which locks the ride like an invite, and reads no table', async () => {
    mockRpc.mockResolvedValueOnce({ data: 'declined', error: null });

    await rideService.declineSplitInvite('split-1', 'u-2');

    expect(mockRpc).toHaveBeenCalledWith('decline_split_invite', { p_split_id: 'split-1' });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('succeeds when the invite was already gone (withdrawn, or the ride ended)', async () => {
    mockRpc.mockResolvedValueOnce({ data: 'gone', error: null });

    await expect(rideService.declineSplitInvite('split-1', 'u-2')).resolves.toBeUndefined();
  });

  it('says so when the invite was accepted in the meantime', async () => {
    mockRpc.mockResolvedValueOnce({ data: 'accepted', error: null });

    await expect(rideService.declineSplitInvite('split-1', 'u-2')).rejects.toMatchObject({
      code: 'SPLIT_ALREADY_ACCEPTED',
    });
  });

  it('fails instead of pretending when the server kept the invite', async () => {
    mockRpc.mockResolvedValueOnce({ data: 'kept', error: null });

    await expect(rideService.declineSplitInvite('split-1', 'u-2')).rejects.toMatchObject({
      code: 'SPLIT_DECLINE_FAILED',
    });
  });

  it('fails on an answer it does not know', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: null });

    await expect(rideService.declineSplitInvite('split-1', 'u-2')).rejects.toMatchObject({
      code: 'SPLIT_DECLINE_FAILED',
    });
  });

  it('throws the RPC error and does not fall back to a direct delete', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'not signed in' } });

    await expect(rideService.declineSplitInvite('split-1', 'u-2')).rejects.toMatchObject({
      message: 'not signed in',
    });
    expect(mockFrom).not.toHaveBeenCalled();
  });
});

describe('rideService.declineSplitInvite (before migration 00617: direct delete)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRpc.mockReset();
    mockRpc.mockResolvedValue({
      data: null,
      error: {
        code: 'PGRST202',
        message: 'Could not find the function public.decline_split_invite(p_split_id) in the schema cache',
      },
    });
  });
  afterEach(() => {
    mockRpc.mockReset();
  });

  /** from('ride_splits').delete().eq().eq().is().select() resolving to `result` */
  function deleteChain(result: { data: unknown; error: unknown }) {
    const select = vi.fn().mockResolvedValue(result);
    const is = vi.fn().mockReturnValue({ select });
    const eqUser = vi.fn().mockReturnValue({ is });
    const eqId = vi.fn().mockReturnValue({ eq: eqUser });
    const del = vi.fn().mockReturnValue({ eq: eqId });
    return { chain: { delete: del }, del, eqId, eqUser, is, select };
  }

  /** from('ride_splits').select().eq().eq().maybeSingle() resolving to `result` */
  function readChain(result: { data: unknown; error: unknown }) {
    const maybeSingle = vi.fn().mockResolvedValue(result);
    const eqUser = vi.fn().mockReturnValue({ maybeSingle });
    const eqId = vi.fn().mockReturnValue({ eq: eqUser });
    const select = vi.fn().mockReturnValue({ eq: eqId });
    return { chain: { select }, select, eqId, eqUser, maybeSingle };
  }

  it("deletes only the caller's own unanswered invite", async () => {
    const d = deleteChain({ data: [{ id: 'split-1' }], error: null });
    mockFrom.mockReturnValueOnce(d.chain);

    await rideService.declineSplitInvite('split-1', 'u-2');

    expect(mockFrom).toHaveBeenCalledWith('ride_splits');
    expect(d.eqId).toHaveBeenCalledWith('id', 'split-1');
    expect(d.eqUser).toHaveBeenCalledWith('user_id', 'u-2');
    expect(d.is).toHaveBeenCalledWith('accepted_at', null);
    expect(d.select).toHaveBeenCalledWith('id');
    // A deleted row is the whole answer: no second read
    expect(mockFrom).toHaveBeenCalledTimes(1);
  });

  it('never touches the ride (the invitee cannot update it)', async () => {
    mockFrom.mockReturnValueOnce(deleteChain({ data: [{ id: 'split-1' }], error: null }).chain);

    await rideService.declineSplitInvite('split-1', 'u-2');

    expect(mockFrom).not.toHaveBeenCalledWith('rides');
  });

  it('succeeds when nothing was deleted because the requester already withdrew the invite', async () => {
    mockFrom
      .mockReturnValueOnce(deleteChain({ data: [], error: null }).chain)
      .mockReturnValueOnce(readChain({ data: null, error: null }).chain);

    await expect(rideService.declineSplitInvite('split-1', 'u-2')).resolves.toBeUndefined();
  });

  it('says so when the invite was accepted in the meantime', async () => {
    const r = readChain({ data: { id: 'split-1', accepted_at: '2026-10-06T12:00:00Z' }, error: null });
    mockFrom
      .mockReturnValueOnce(deleteChain({ data: [], error: null }).chain)
      .mockReturnValueOnce(r.chain);

    await expect(rideService.declineSplitInvite('split-1', 'u-2')).rejects.toMatchObject({
      code: 'SPLIT_ALREADY_ACCEPTED',
    });
    expect(r.eqId).toHaveBeenCalledWith('id', 'split-1');
    expect(r.eqUser).toHaveBeenCalledWith('user_id', 'u-2');
  });

  it('fails instead of pretending when the server kept a pending invite (0 rows, no error)', async () => {
    // Before migration 00614, RLS let the invitee delete nothing and PostgREST still answered OK.
    mockFrom
      .mockReturnValueOnce(deleteChain({ data: [], error: null }).chain)
      .mockReturnValueOnce(readChain({ data: { id: 'split-1', accepted_at: null }, error: null }).chain);

    await expect(rideService.declineSplitInvite('split-1', 'u-2')).rejects.toMatchObject({
      code: 'SPLIT_DECLINE_FAILED',
    });
  });

  it('throws the delete error', async () => {
    mockFrom.mockReturnValueOnce(deleteChain({ data: null, error: { message: 'boom' } }).chain);

    await expect(rideService.declineSplitInvite('split-1', 'u-2')).rejects.toMatchObject({ message: 'boom' });
  });

  it('throws when the follow-up read fails', async () => {
    mockFrom
      .mockReturnValueOnce(deleteChain({ data: [], error: null }).chain)
      .mockReturnValueOnce(readChain({ data: null, error: { message: 'read failed' } }).chain);

    await expect(rideService.declineSplitInvite('split-1', 'u-2')).rejects.toMatchObject({
      message: 'read failed',
    });
  });
});

describe('rideService.acceptSplitInvite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /** from('ride_splits').update().eq().eq().is().select() resolving to `result` */
  function updateChain(result: { data: unknown; error: unknown }) {
    const select = vi.fn().mockResolvedValue(result);
    const is = vi.fn().mockReturnValue({ select });
    const eqUser = vi.fn().mockReturnValue({ is });
    const eqId = vi.fn().mockReturnValue({ eq: eqUser });
    const update = vi.fn().mockReturnValue({ eq: eqId });
    return { chain: { update }, update, eqId, eqUser, is, select };
  }

  /** from('ride_splits').select().eq().eq().maybeSingle() resolving to `result` */
  function readChain(result: { data: unknown; error: unknown }) {
    const maybeSingle = vi.fn().mockResolvedValue(result);
    const eqUser = vi.fn().mockReturnValue({ maybeSingle });
    const eqId = vi.fn().mockReturnValue({ eq: eqUser });
    const select = vi.fn().mockReturnValue({ eq: eqId });
    return { chain: { select }, select, eqId, eqUser, maybeSingle };
  }

  it("accepts only the caller's own unanswered invite", async () => {
    const u = updateChain({ data: [{ id: 'split-1' }], error: null });
    mockFrom.mockReturnValueOnce(u.chain);

    await rideService.acceptSplitInvite('split-1', 'u-2');

    expect(u.update).toHaveBeenCalledWith(expect.objectContaining({ accepted_at: expect.any(String) }));
    expect(u.eqId).toHaveBeenCalledWith('id', 'split-1');
    expect(u.eqUser).toHaveBeenCalledWith('user_id', 'u-2');
    expect(u.is).toHaveBeenCalledWith('accepted_at', null);
    expect(u.select).toHaveBeenCalledWith('id');
    // An updated row is the whole answer: no second read
    expect(mockFrom).toHaveBeenCalledTimes(1);
  });

  it('says the invite is gone when nothing was updated and the row no longer exists', async () => {
    // Migration 00616 deletes unanswered invites when the ride ends; the requester can also withdraw one.
    mockFrom
      .mockReturnValueOnce(updateChain({ data: [], error: null }).chain)
      .mockReturnValueOnce(readChain({ data: null, error: null }).chain);

    await expect(rideService.acceptSplitInvite('split-1', 'u-2')).rejects.toMatchObject({
      code: 'SPLIT_INVITE_GONE',
    });
  });

  it('succeeds when the invite was already accepted (from another device)', async () => {
    const r = readChain({ data: { id: 'split-1', accepted_at: '2026-10-06T12:00:00Z' }, error: null });
    mockFrom
      .mockReturnValueOnce(updateChain({ data: [], error: null }).chain)
      .mockReturnValueOnce(r.chain);

    await expect(rideService.acceptSplitInvite('split-1', 'u-2')).resolves.toBeUndefined();
    expect(r.eqId).toHaveBeenCalledWith('id', 'split-1');
    expect(r.eqUser).toHaveBeenCalledWith('user_id', 'u-2');
  });

  it('fails instead of pretending when the server kept the invite unanswered (0 rows, no error)', async () => {
    mockFrom
      .mockReturnValueOnce(updateChain({ data: [], error: null }).chain)
      .mockReturnValueOnce(readChain({ data: { id: 'split-1', accepted_at: null }, error: null }).chain);

    await expect(rideService.acceptSplitInvite('split-1', 'u-2')).rejects.toMatchObject({
      code: 'SPLIT_ACCEPT_FAILED',
    });
  });

  it('throws the update error', async () => {
    mockFrom.mockReturnValueOnce(updateChain({ data: null, error: { message: 'RLS denied' } }).chain);

    await expect(rideService.acceptSplitInvite('split-1', 'u-2')).rejects.toMatchObject({ message: 'RLS denied' });
  });

  it('throws when the follow-up read fails', async () => {
    mockFrom
      .mockReturnValueOnce(updateChain({ data: [], error: null }).chain)
      .mockReturnValueOnce(readChain({ data: null, error: { message: 'read failed' } }).chain);

    await expect(rideService.acceptSplitInvite('split-1', 'u-2')).rejects.toMatchObject({
      message: 'read failed',
    });
  });
});

describe('rideService.getMySplitInvites', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const row = {
    id: 'split-1',
    ride_id: 'ride-1',
    share_pct: 50,
    invited_by: 'u-1',
    inviter_name: 'Ana',
    created_at: '2026-10-06T12:00:00Z',
    ride_status: 'accepted',
    pickup_address: 'Calle 23 e/ L y M',
    dropoff_address: 'Obispo 101',
    estimated_fare_trc: 1500,
  };

  it('reads the open invites through get_my_split_invites (the invitee cannot read rides)', async () => {
    mockRpc.mockResolvedValueOnce({ data: [row], error: null });

    const invites = await rideService.getMySplitInvites('u-2');

    expect(mockRpc).toHaveBeenCalledWith('get_my_split_invites');
    expect(mockFrom).not.toHaveBeenCalled();
    expect(invites).toEqual([
      {
        id: 'split-1',
        ride_id: 'ride-1',
        user_id: 'u-2',
        share_pct: 50,
        amount_trc: null,
        payment_status: 'pending',
        invited_by: 'u-1',
        accepted_at: null,
        paid_at: null,
        created_at: '2026-10-06T12:00:00Z',
        inviter_name: 'Ana',
        rides: {
          status: 'accepted',
          pickup_address: 'Calle 23 e/ L y M',
          dropoff_address: 'Obispo 101',
          estimated_fare_trc: 1500,
        },
      },
    ]);
  });

  it('reads share_pct as a number and leaves out a missing inviter name', async () => {
    mockRpc.mockResolvedValueOnce({ data: [{ ...row, share_pct: '33.33', inviter_name: null }], error: null });

    const [invite] = await rideService.getMySplitInvites('u-2');

    expect(invite!.share_pct).toBe(33.33);
    expect(invite!.inviter_name).toBeUndefined();
  });

  it('passes on a net estimate when the function returns one, and nothing when it does not (00616)', async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{ ...row, estimated_fare_cup: 1500, discount_amount_cup: 299 }, row],
      error: null,
    });

    const [withNet, gross] = await rideService.getMySplitInvites('u-2');

    expect(withNet!.rides).toMatchObject({ estimated_fare_cup: 1500, discount_amount_cup: 299 });
    expect(gross!.rides).not.toHaveProperty('discount_amount_cup');
  });

  it('shows no invites when migration 00616 is not applied yet', async () => {
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function public.get_my_split_invites' },
    });

    await expect(rideService.getMySplitInvites('u-2')).resolves.toEqual([]);
  });

  it('throws any other error', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'timeout' } });

    await expect(rideService.getMySplitInvites('u-2')).rejects.toMatchObject({ message: 'timeout' });
  });
});

describe('rideService.getSplitsForRide', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('selects without the broken users embed and resolves names via RPC', async () => {
    // PASS2 P1: the old `users:user_id(raw_user_meta_data)` embed 400'd with
    // PGRST200 (FK points at auth.users; public.users has no such column).
    const mockData = [
      { id: 'split-1', ride_id: 'r-1', user_id: 'u-2', share_pct: 50, payment_status: 'pending' },
      { id: 'split-2', ride_id: 'r-1', user_id: 'u-3', share_pct: 25, payment_status: 'paid' },
    ];

    const selectMock = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        order: vi.fn().mockResolvedValue({ data: mockData, error: null }),
      }),
    });
    mockFrom.mockReturnValue({ select: selectMock });
    mockRpc.mockResolvedValueOnce({
      data: [
        { user_id: 'u-2', full_name: 'Alice', avatar_url: null },
        { user_id: 'u-3', full_name: 'Bob', avatar_url: 'https://x/a.png' },
      ],
      error: null,
    });

    const result = await rideService.getSplitsForRide('r-1');
    expect(selectMock).toHaveBeenCalledWith('*');
    expect(mockRpc).toHaveBeenCalledWith('get_public_display_names', { p_user_ids: ['u-2', 'u-3'] });
    expect(result).toHaveLength(2);
    const [alice, bob] = result;
    assert(alice && bob);
    expect(alice.user_name).toBe('Alice');
    expect(bob.user_name).toBe('Bob');
    expect(bob.user_avatar_url).toBe('https://x/a.png');
  });

  it('still returns the splits when the names RPC is missing (migration tolerance)', async () => {
    const mockData = [
      { id: 'split-1', ride_id: 'r-1', user_id: 'u-2', share_pct: 50, payment_status: 'pending' },
    ];
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockResolvedValue({ data: mockData, error: null }),
        }),
      }),
    });
    mockRpc.mockRejectedValueOnce(new Error('function get_public_display_names does not exist'));

    const result = await rideService.getSplitsForRide('r-1');
    expect(result).toHaveLength(1);
    const [onlySplit] = result;
    assert(onlySplit);
    expect(onlySplit.user_name).toBeUndefined();
  });

  it('returns empty array when no splits exist (no RPC call)', async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockResolvedValue({ data: [], error: null }),
        }),
      }),
    });

    const result = await rideService.getSplitsForRide('r-1');
    expect(result).toEqual([]);
    expect(mockRpc).not.toHaveBeenCalled();
  });
});

describe('rideService.getRideWaypoints', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns waypoints ordered by sort_order', async () => {
    const mockData = [
      { id: 'wp-1', ride_id: 'r-1', sort_order: 1, address: 'A', latitude: 23.1, longitude: -82.3 },
      { id: 'wp-2', ride_id: 'r-1', sort_order: 2, address: 'B', latitude: 23.2, longitude: -82.4 },
    ];

    // Service now uses RPC get_ride_waypoints_with_coords (returns numeric lat/lng).
    mockRpc.mockResolvedValueOnce({ data: mockData, error: null });

    const result = await rideService.getRideWaypoints('r-1');
    expect(result).toHaveLength(2);
    const [firstWaypoint, secondWaypoint] = result;
    assert(firstWaypoint && secondWaypoint);
    expect(firstWaypoint.sort_order).toBe(1);
    expect(secondWaypoint.sort_order).toBe(2);
    expect(mockRpc).toHaveBeenCalledWith('get_ride_waypoints_with_coords', { p_ride_id: 'r-1' });
  });

  it('gives each stop its location: the server answers the coordinates on their own (TG-71)', async () => {
    const row = {
      id: 'wp-1', ride_id: 'r-1', sort_order: 1, address: 'A', latitude: 23.1, longitude: -82.3,
      arrived_at: '2026-12-10T12:00:00Z', departed_at: null, created_at: '2026-12-10T11:00:00Z',
    };
    mockRpc.mockResolvedValueOnce({ data: [row], error: null });

    const [stop] = await rideService.getRideWaypoints('r-1');
    expect(stop).toMatchObject({
      id: 'wp-1', address: 'A', location: { latitude: 23.1, longitude: -82.3 }, arrived_at: '2026-12-10T12:00:00Z',
    });
  });

  it('returns empty array when no waypoints', async () => {
    mockRpc.mockResolvedValueOnce({ data: [], error: null });

    const result = await rideService.getRideWaypoints('r-1');
    expect(result).toEqual([]);
  });
});

// ==================== getShareTokenForRide ====================
describe('rideService.getShareTokenForRide', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns share_token when it exists', async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { share_token: 'abc123def456' }, error: null }),
        }),
      }),
    });

    const result = await rideService.getShareTokenForRide('r-1');
    expect(result).toBe('abc123def456');
  });

  it('returns null when no share_token', async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { share_token: null }, error: null }),
        }),
      }),
    });

    const result = await rideService.getShareTokenForRide('r-1');
    expect(result).toBeNull();
  });

  it('throws on supabase error', async () => {
    const err = { message: 'DB error', code: '42P01' };
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: null, error: err }),
        }),
      }),
    });

    await expect(rideService.getShareTokenForRide('r-1')).rejects.toEqual(err);
  });
});

// ==================== generateShareToken ====================
describe('rideService.generateShareToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function updateChain(result: { data: unknown; error: unknown }) {
    const mockSelect = vi.fn().mockResolvedValue(result);
    const mockIs = vi.fn(() => ({ select: mockSelect }));
    const mockEq = vi.fn(() => ({ is: mockIs }));
    const mockUpdate = vi.fn(() => ({ eq: mockEq }));
    return { mockSelect, mockIs, mockEq, mockUpdate };
  }

  it('generates and returns a token when the row changed', async () => {
    const c = updateChain({ data: [{ share_token: 'x' }], error: null });
    mockFrom.mockReturnValue({ update: c.mockUpdate });

    const result = await rideService.generateShareToken('r-1');

    expect(typeof result).toBe('string');
    expect(result.length).toBe(24);
    expect(mockFrom).toHaveBeenCalledWith('rides');
    expect(c.mockUpdate).toHaveBeenCalledWith({ share_token: result });
    expect(c.mockEq).toHaveBeenCalledWith('id', 'r-1');
    expect(c.mockIs).toHaveBeenCalledWith('share_token', null);
    expect(c.mockSelect).toHaveBeenCalledWith('share_token');
  });

  // Cross-review of #1261: with no row changed it returned a token the server
  // never stored, and the app shared a dead link.
  it('returns the token the server has when another one got there first', async () => {
    const c = updateChain({ data: [], error: null });
    const mockSingle = vi.fn().mockResolvedValue({ data: { share_token: 'server-token' }, error: null });
    const mockReadEq = vi.fn(() => ({ single: mockSingle }));
    const mockRead = vi.fn(() => ({ eq: mockReadEq }));
    mockFrom
      .mockReturnValueOnce({ update: c.mockUpdate })
      .mockReturnValueOnce({ select: mockRead });

    await expect(rideService.generateShareToken('r-1')).resolves.toBe('server-token');
    expect(mockRead).toHaveBeenCalledWith('share_token');
  });

  it('fails when no row changed and the server has no token', async () => {
    const c = updateChain({ data: [], error: null });
    const mockSingle = vi.fn().mockResolvedValue({ data: { share_token: null }, error: null });
    mockFrom
      .mockReturnValueOnce({ update: c.mockUpdate })
      .mockReturnValueOnce({ select: vi.fn(() => ({ eq: vi.fn(() => ({ single: mockSingle })) })) });

    await expect(rideService.generateShareToken('r-1')).rejects.toMatchObject({ code: 'SHARE_TOKEN_NOT_SAVED' });
  });

  it('throws on supabase error', async () => {
    const err = { message: 'Update failed', code: '42P01' };
    const c = updateChain({ data: null, error: err });
    mockFrom.mockReturnValue({ update: c.mockUpdate });

    await expect(rideService.generateShareToken('r-1')).rejects.toEqual(err);
  });
});

// ==================== revokeShareToken ====================
describe('rideService.revokeShareToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function revokeChain(result: { data: unknown; error: unknown }) {
    const mockSelect = vi.fn().mockResolvedValue(result);
    const mockEqCustomer = vi.fn(() => ({ select: mockSelect }));
    const mockEqId = vi.fn(() => ({ eq: mockEqCustomer }));
    const mockUpdate = vi.fn(() => ({ eq: mockEqId }));
    return { mockSelect, mockEqCustomer, mockEqId, mockUpdate };
  }

  it("clears the token of the rider's ride", async () => {
    const c = revokeChain({ data: [{ id: 'r-1' }], error: null });
    mockFrom.mockReturnValue({ update: c.mockUpdate });

    await expect(rideService.revokeShareToken('r-1', 'u-1')).resolves.toBeUndefined();
    expect(c.mockUpdate).toHaveBeenCalledWith({ share_token: null, share_token_expires_at: null });
    expect(c.mockEqId).toHaveBeenCalledWith('id', 'r-1');
    expect(c.mockEqCustomer).toHaveBeenCalledWith('customer_id', 'u-1');
    expect(c.mockSelect).toHaveBeenCalledWith('id');
  });

  // Access review of #1261: RLS answers 0 rows with no error (an expired
  // session), and the app said "Se dejó de compartir" with the link still live.
  it('fails when no row changed', async () => {
    const c = revokeChain({ data: [], error: null });
    mockFrom.mockReturnValue({ update: c.mockUpdate });

    await expect(rideService.revokeShareToken('r-1', 'u-1')).rejects.toMatchObject({ code: 'SHARE_REVOKE_FAILED' });
  });

  it('throws on supabase error', async () => {
    const err = { message: 'denied', code: '42501' };
    const c = revokeChain({ data: null, error: err });
    mockFrom.mockReturnValue({ update: c.mockUpdate });

    await expect(rideService.revokeShareToken('r-1', 'u-1')).rejects.toEqual(err);
  });
});

// ============================================================
// Trip Insurance
// ============================================================

const INSURANCE_CONFIG = {
  id: 'ins-1',
  service_type: 'triciclo_basico',
  premium_pct: 0.05,
  min_premium_cup: 50,
  max_coverage_cup: 50000,
  coverage_description_es: 'Cobertura por accidentes',
  coverage_description_en: 'Coverage for accidents',
  is_active: true,
  created_at: '2024-01-01',
  updated_at: '2024-01-01',
};

// TG-106: the booking shows how much "Compartir viaje" saves with the server's own terms (00559).
describe('rideService.getShareRideTerms', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  // The other describes count on the default chain.
  afterEach(() => {
    mockFrom.mockImplementation(() => createMockQueryChain());
  });

  type Row = { data: { value: unknown } | null; error: unknown };
  /** What each key answers, and the keys that were read. */
  let asked: string[];
  function answer(pct: Row, seats: Row) {
    asked = [];
    mockFrom.mockImplementation(((table: string) => {
      expect(table).toBe('platform_config');
      return { select: () => ({ eq: (column: string, key: string) => ({ maybeSingle: async () => {
        expect(column).toBe('key');
        asked.push(key);
        return key === 'shared_ride_seats' ? seats : pct;
      } }) }) };
    }) as never);
  }
  const row = (value: unknown): Row => ({ data: { value }, error: null });
  const none: Row = { data: null, error: null };
  const failed: Row = { data: null, error: { message: 'offline' } };

  it('reads the two settings the server reads, not the people a triciclo takes (00861)', async () => {
    answer(row(5), row(5));
    expect(await rideService.getShareRideTerms()).toEqual({ pctPerSeat: 5, capacity: 5 });
    expect(asked.sort()).toEqual(['shared_ride_discount_per_seat_pct', 'shared_ride_seats']);
  });

  it('a setting of 0 or less saves nothing: no terms', async () => {
    answer(row(0), row(4));
    expect(await rideService.getShareRideTerms()).toBeNull();
    // With a negative setting the server adds to the fare; the booking must not show a saving.
    answer(row(-5), row(4));
    expect(await rideService.getShareRideTerms()).toBeNull();
  });

  it('a setting written as a string counts, like get_platform_config_numeric', async () => {
    answer(row('6.5'), row(' 5 '));
    expect(await rideService.getShareRideTerms()).toEqual({ pctPerSeat: 6.5, capacity: 5 });
  });

  it.each([[1, 2], [0, 2], [-3, 2], [4.5, 5], [8, 8], [40, 8]])('%s seats count as %s, like the server', async (value, capacity) => {
    answer(row(7), row(value));
    expect(await rideService.getShareRideTerms()).toEqual({ pctPerSeat: 7, capacity });
  });

  it("missing or non-numeric settings are the server's fallbacks: 7 and 4", async () => {
    answer(none, none);
    expect(await rideService.getShareRideTerms()).toEqual({ pctPerSeat: 7, capacity: 4 });
    answer(row('mucho'), row(''));
    expect(await rideService.getShareRideTerms()).toEqual({ pctPerSeat: 7, capacity: 4 });
    answer(row(true), row(null));
    expect(await rideService.getShareRideTerms()).toEqual({ pctPerSeat: 7, capacity: 4 });
  });

  it('a read that fails gives no terms: nothing is guessed', async () => {
    answer(failed, row(4));
    expect(await rideService.getShareRideTerms()).toBeNull();
    answer(row(7), failed);
    expect(await rideService.getShareRideTerms()).toBeNull();
    mockFrom.mockImplementation((() => { throw new Error('network'); }) as never);
    expect(await rideService.getShareRideTerms()).toBeNull();
  });
});

describe('rideService.getInsuranceConfig', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns config for active service type', async () => {
    const mockMaybeSingle = vi.fn().mockResolvedValue({ data: INSURANCE_CONFIG, error: null });
    const mockEq2 = vi.fn(() => ({ maybeSingle: mockMaybeSingle }));
    const mockEq1 = vi.fn(() => ({ eq: mockEq2 }));

    mockFrom.mockReturnValue({
      select: vi.fn(() => ({ eq: mockEq1 })),
    });

    const result = await rideService.getInsuranceConfig('triciclo_basico');
    expect(result).toEqual(INSURANCE_CONFIG);
    expect(mockFrom).toHaveBeenCalledWith('trip_insurance_configs');
  });

  it('returns null for inactive or missing service type', async () => {
    const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    const mockEq2 = vi.fn(() => ({ maybeSingle: mockMaybeSingle }));
    const mockEq1 = vi.fn(() => ({ eq: mockEq2 }));

    mockFrom.mockReturnValue({
      select: vi.fn(() => ({ eq: mockEq1 })),
    });

    const result = await rideService.getInsuranceConfig('triciclo_basico');
    expect(result).toBeNull();
  });

  it('throws on supabase error', async () => {
    const err = { message: 'Query failed', code: '42P01' };
    const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: err });
    const mockEq2 = vi.fn(() => ({ maybeSingle: mockMaybeSingle }));
    const mockEq1 = vi.fn(() => ({ eq: mockEq2 }));

    mockFrom.mockReturnValue({
      select: vi.fn(() => ({ eq: mockEq1 })),
    });

    await expect(rideService.getInsuranceConfig('triciclo_basico')).rejects.toEqual(err);
  });
});

describe('rideService.calculateInsurancePremium', () => {
  it('calculates premium as percentage of fare', () => {
    const premium = rideService.calculateInsurancePremium(2000, INSURANCE_CONFIG as any);
    // 2000 * 0.05 = 100, which is >= min_premium_cup (50)
    expect(premium).toBe(100);
  });

  it('returns min_premium_cup when calculated is lower', () => {
    const premium = rideService.calculateInsurancePremium(500, INSURANCE_CONFIG as any);
    // 500 * 0.05 = 25, which is < min_premium_cup (50)
    expect(premium).toBe(50);
  });

  it('handles zero fare', () => {
    const premium = rideService.calculateInsurancePremium(0, INSURANCE_CONFIG as any);
    // 0 * 0.05 = 0, min_premium_cup = 50
    expect(premium).toBe(50);
  });

  it('handles high fare correctly', () => {
    const premium = rideService.calculateInsurancePremium(100000, INSURANCE_CONFIG as any);
    // 100000 * 0.05 = 5000
    expect(premium).toBe(5000);
  });

  it('uses config-specific premium rate', () => {
    const customConfig = { ...INSURANCE_CONFIG, premium_pct: 0.08, min_premium_cup: 100 };
    const premium = rideService.calculateInsurancePremium(2000, customConfig as any);
    // 2000 * 0.08 = 160, which is >= 100
    expect(premium).toBe(160);
  });
});

// ============================================================
// createRide
// ============================================================

describe('rideService.createRide', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  });

  it('creates a ride with all required fields', async () => {
    const rideData = {
      id: 'ride-1',
      customer_id: 'user-1',
      service_type: 'triciclo_basico',
      status: 'searching',
      payment_method: 'cash',
      pickup_address: 'Capitolio',
      dropoff_address: 'Hotel Nacional',
      estimated_fare_cup: 5000,
    };

    mockFrom.mockReturnValue({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: rideData, error: null }),
        }),
      }),
    });

    const result = await rideService.createRide({
      service_type: 'triciclo_basico',
      payment_method: 'cash',
      pickup_latitude: 23.1352,
      pickup_longitude: -82.3599,
      pickup_address: 'Capitolio',
      dropoff_latitude: 23.1375,
      dropoff_longitude: -82.3964,
      dropoff_address: 'Hotel Nacional',
      estimated_fare_cup: 5000,
    });

    expect(result.id).toBe('ride-1');
    expect(result.status).toBe('searching');
    expect(mockGetUser).toHaveBeenCalled();
  });

  it('forwards wallet_ratio to the rides insert for mixed payments', async () => {
    // Regression: the rider's wallet/cash slider value was never sent →
    // every mixed ride was stored with wallet_ratio=0 and charged all as cash.
    const rideData = { id: 'ride-mix', customer_id: 'user-1', status: 'searching' };
    const mockInsert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({ data: rideData, error: null }),
      }),
    });
    mockFrom.mockReturnValue({ insert: mockInsert });

    await rideService.createRide({
      service_type: 'triciclo_basico',
      payment_method: 'mixed',
      pickup_latitude: 23.1352,
      pickup_longitude: -82.3599,
      pickup_address: 'Capitolio',
      dropoff_latitude: 23.1375,
      dropoff_longitude: -82.3964,
      dropoff_address: 'Hotel Nacional',
      estimated_fare_cup: 5000,
      wallet_ratio: 0.5,
    });

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({ payment_method: 'mixed', wallet_ratio: 0.5 }),
    );
  });

  it('defaults wallet_ratio to 0 when not provided', async () => {
    const rideData = { id: 'ride-cash', customer_id: 'user-1', status: 'searching' };
    const mockInsert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({ data: rideData, error: null }),
      }),
    });
    mockFrom.mockReturnValue({ insert: mockInsert });

    await rideService.createRide({
      service_type: 'triciclo_basico',
      payment_method: 'cash',
      pickup_latitude: 23.1352,
      pickup_longitude: -82.3599,
      pickup_address: 'Capitolio',
      dropoff_latitude: 23.1375,
      dropoff_longitude: -82.3964,
      dropoff_address: 'Hotel Nacional',
      estimated_fare_cup: 5000,
    });

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({ wallet_ratio: 0 }),
    );
  });

  it('throws when user is not authenticated', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });

    await expect(
      rideService.createRide({
        service_type: 'triciclo_basico',
        payment_method: 'cash',
        pickup_latitude: 23.1352,
        pickup_longitude: -82.3599,
        pickup_address: 'Capitolio',
        dropoff_latitude: 23.1375,
        dropoff_longitude: -82.3964,
        dropoff_address: 'Hotel Nacional',
      }),
    ).rejects.toThrow('Not authenticated');
  });

  // The out-of-area guard used to sit AFTER validate(), and createRideSchema
  // encodes the same Cuba bounding box — so the guard could never run and the
  // rider got a 264-char Zod dump instead, which getErrorMessage then discarded
  // as "Error inesperado". Reported by a tester outside Cuba: every "Solicitar"
  // tap failed with no reason on screen.
  it('reports out-of-area coordinates instead of a raw schema dump', async () => {
    await expect(
      rideService.createRide({
        service_type: 'triciclo_basico',
        payment_method: 'cash',
        pickup_latitude: -34.6037, // Buenos Aires
        pickup_longitude: -58.3816,
        pickup_address: 'Obelisco',
        dropoff_latitude: -34.5589,
        dropoff_longitude: -58.4567,
        dropoff_address: 'Palermo',
        estimated_fare_cup: 5000,
      }),
    ).rejects.toThrow(/outside the service area/);
  });

  it('names the dropoff when only the dropoff is out of area', async () => {
    await expect(
      rideService.createRide({
        service_type: 'triciclo_basico',
        payment_method: 'cash',
        pickup_latitude: 23.1352,
        pickup_longitude: -82.3599,
        pickup_address: 'Capitolio',
        dropoff_latitude: 25.7617, // Miami — shares Cuba's longitude range
        dropoff_longitude: -80.1918,
        dropoff_address: 'Miami',
        estimated_fare_cup: 5000,
      }),
    ).rejects.toThrow(/Dropoff location is outside the service area/);
  });

  // 00773 (TG-10, cross-review B1): the ride and its stops in one call, all or nothing.
  it('creates a ride with waypoints in one call, with its stops', async () => {
    const rideData = {
      id: 'ride-2',
      customer_id: 'user-1',
      service_type: 'auto_standard',
      status: 'searching',
    };
    mockRpc.mockImplementation(async (fn: string) =>
      fn === 'create_ride_with_stops' ? { data: rideData, error: null } : { data: null, error: null });
    try {
      const ride = await rideService.createRide({
        service_type: 'auto_standard',
        payment_method: 'tricicoin',
        pickup_latitude: 23.1352,
        pickup_longitude: -82.3599,
        pickup_address: 'Capitolio',
        dropoff_latitude: 23.1375,
        dropoff_longitude: -82.3964,
        dropoff_address: 'Hotel Nacional',
        waypoints: [
          { sort_order: 1, latitude: 23.136, longitude: -82.37, address: 'Stop A' },
        ],
      });

      expect(ride.id).toBe('ride-2');
      expect(mockRpc).toHaveBeenCalledWith('create_ride_with_stops', {
        p_ride: expect.objectContaining({ customer_id: 'user-1', service_type: 'auto_standard', status: 'searching' }),
        p_waypoints: [{ sort_order: 1, location: 'POINT(-82.37 23.136)', address: 'Stop A' }],
      });
      expect(mockFrom).not.toHaveBeenCalledWith('rides');
      expect(mockFrom).not.toHaveBeenCalledWith('ride_waypoints');
    } finally {
      mockRpc.mockReset();
    }
  });

  it('without 00773, creates the ride and then inserts its waypoints', async () => {
    const rideData = {
      id: 'ride-2',
      customer_id: 'user-1',
      service_type: 'auto_standard',
      status: 'searching',
    };
    mockRpc.mockImplementation(async (fn: string) => fn === 'create_ride_with_stops'
      ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.create_ride_with_stops' } }
      : { data: null, error: null });

    const mockInsertWaypoints = vi.fn().mockResolvedValue({ error: null });
    let callCount = 0;
    mockFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        // rides insert
        return {
          insert: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: rideData, error: null }),
            }),
          }),
        };
      }
      // ride_waypoints insert
      return { insert: mockInsertWaypoints };
    });

    try {
      await rideService.createRide({
        service_type: 'auto_standard',
        payment_method: 'tricicoin',
        pickup_latitude: 23.1352,
        pickup_longitude: -82.3599,
        pickup_address: 'Capitolio',
        dropoff_latitude: 23.1375,
        dropoff_longitude: -82.3964,
        dropoff_address: 'Hotel Nacional',
        waypoints: [
          { sort_order: 1, latitude: 23.136, longitude: -82.37, address: 'Stop A' },
        ],
      });

      expect(mockInsertWaypoints).toHaveBeenCalledWith([
        expect.objectContaining({ ride_id: 'ride-2', sort_order: 1, address: 'Stop A' }),
      ]);
    } finally {
      mockRpc.mockReset();
    }
  });

  it('records promo usage when the SERVER kept the promo on the ride', async () => {
    // The gate is `data.promo_code_id` (what the BEFORE INSERT trigger left on
    // the row), never the id the client sent — see the rejection test below.
    const rideData = {
      id: 'ride-3',
      customer_id: 'user-1',
      status: 'searching',
      promo_code_id: UUID.PROMO_1,
    };
    const mockPromoInsert = vi.fn().mockResolvedValue({ error: null });

    let callCount = 0;
    mockFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return {
          insert: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: rideData, error: null }),
            }),
          }),
        };
      }
      // promotion_uses insert
      return { insert: mockPromoInsert };
    });

    mockRpc.mockResolvedValue({ data: null, error: null });

    await rideService.createRide({
      service_type: 'triciclo_basico',
      payment_method: 'cash',
      pickup_latitude: 23.1352,
      pickup_longitude: -82.3599,
      pickup_address: 'Capitolio',
      dropoff_latitude: 23.1375,
      dropoff_longitude: -82.3964,
      dropoff_address: 'Hotel Nacional',
      promo_code_id: UUID.PROMO_1,
      discount_amount_cup: 500,
    });

    expect(mockPromoInsert).toHaveBeenCalledWith(
      expect.objectContaining({ promotion_id: UUID.PROMO_1, user_id: 'user-1', ride_id: 'ride-3' }),
    );
    // `increment_promo_uses` is `SELECT 1` in prod (verified) — the trigger
    // owns `current_uses`. The dead call was removed.
    expect(mockRpc).not.toHaveBeenCalledWith('increment_promo_uses', expect.anything());
  });

  it('does NOT burn the redemption when the server rejected the promo', async () => {
    // Regression: the service used to insert into promotion_uses gated on the
    // id the CLIENT sent. When the BEFORE INSERT trigger rejects the promo
    // (max_uses exhausted, expired, first_ride_only, or the admin deactivated
    // it between validate and confirm) it returns the row with
    // promo_code_id = NULL and deletes its own promotion_uses row. Inserting
    // anyway created a PHANTOM redemption: the customer was marked as having
    // used the code, got no discount, and could never redeem it again —
    // tg_rides_rollback_promo_on_cancel returns early on a NULL promo, so not
    // even cancelling released it. Verified in prod under real RLS.
    const rideData = {
      id: 'ride-5',
      customer_id: 'user-1',
      status: 'searching',
      promo_code_id: null, // ← trigger dropped it
    };
    const mockPromoInsert = vi.fn().mockResolvedValue({ error: null });

    let callCount = 0;
    mockFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return {
          insert: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: rideData, error: null }),
            }),
          }),
        };
      }
      return { insert: mockPromoInsert };
    });

    mockRpc.mockResolvedValue({ data: null, error: null });

    await rideService.createRide({
      service_type: 'triciclo_basico',
      payment_method: 'cash',
      pickup_latitude: 23.1352,
      pickup_longitude: -82.3599,
      pickup_address: 'Capitolio',
      dropoff_latitude: 23.1375,
      dropoff_longitude: -82.3964,
      dropoff_address: 'Hotel Nacional',
      promo_code_id: UUID.PROMO_1,
      discount_amount_cup: 500,
    });

    expect(mockPromoInsert).not.toHaveBeenCalled();
  });

  it('tolerates UNIQUE 23505 from promotion_uses insert post-migration 00320', async () => {
    // After migration 00320 the BEFORE INSERT trigger on rides inserts the
    // promotion_uses row atomically. The service-layer insert then hits
    // the UNIQUE(promotion_id, user_id) constraint with code 23505 — we
    // must swallow this silently (not retry, not rollback).
    const rideData = {
      id: 'ride-4',
      customer_id: 'user-1',
      status: 'searching',
      promo_code_id: UUID.PROMO_1,
    };
    const mockPromoInsert = vi.fn().mockResolvedValue({
      error: { code: '23505', message: 'duplicate key value violates unique constraint' },
    });

    let callCount = 0;
    mockFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return {
          insert: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: rideData, error: null }),
            }),
          }),
        };
      }
      return { insert: mockPromoInsert };
    });

    mockRpc.mockResolvedValue({ data: null, error: null });

    // The createRide call must NOT throw despite the UNIQUE error.
    await expect(
      rideService.createRide({
        service_type: 'triciclo_basico',
        payment_method: 'cash',
        pickup_latitude: 23.1352,
        pickup_longitude: -82.3599,
        pickup_address: 'Capitolio',
        dropoff_latitude: 23.1375,
        dropoff_longitude: -82.3964,
        dropoff_address: 'Hotel Nacional',
        promo_code_id: UUID.PROMO_1,
        discount_amount_cup: 500,
      }),
    ).resolves.toBeDefined();
  });

  // A cargo ride with no delivery_details row can be dispatched and accepted,
  // and then can NEVER be completed: tg_rides_require_delivery_proof (00438)
  // blocks the transition because there is no row to hold the OTP and the
  // delivery photo. Only an admin can unstick it, and the driver finds out at
  // the customer's door. So the booking is atomic or it is cancelled — it must
  // never half-succeed.
  const CARGO_PARAMS = {
    service_type: 'moto_standard' as const,
    payment_method: 'cash' as const,
    pickup_latitude: 23.1352,
    pickup_longitude: -82.3599,
    pickup_address: 'Capitolio',
    dropoff_latitude: 23.1375,
    dropoff_longitude: -82.3964,
    dropoff_address: 'Hotel Nacional',
    estimated_fare_cup: 2000,
    ride_mode: 'cargo' as const,
    delivery_details: {
      package_description: 'Sobre',
      recipient_name: 'Ana',
      recipient_phone: '+5355551234',
      client_accompanies: false,
    },
  };

  function mockRideInsert(id: string) {
    mockFrom.mockReturnValue({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: { id, customer_id: 'user-1', status: 'searching' },
            error: null,
          }),
        }),
      }),
    });
  }

  // 00733 (TG-117): the ride and its package details go in one call, so a
  // lost answer can no longer leave a delivery without details.
  const MISSING_RPC = {
    code: 'PGRST202',
    message: 'Could not find the function public.create_ride_with_delivery(p_delivery, p_ride) in the schema cache',
  };

  function rpcByName(answers: Record<string, unknown>) {
    mockRpc.mockImplementation(async (name: string) => {
      const answer = answers[name];
      if (answer instanceof Error) throw answer;
      return answer ?? { data: null, error: null };
    });
  }

  it('creates the ride and its delivery details in one call', async () => {
    rpcByName({
      create_ride_with_delivery: {
        data: { id: 'ride-cargo-ok', customer_id: 'user-1', status: 'searching' },
        error: null,
      },
    });

    const ride = await rideService.createRide(CARGO_PARAMS);

    expect(ride.id).toBe('ride-cargo-ok');
    const [, args] = mockRpc.mock.calls.find(([name]) => name === 'create_ride_with_delivery')!;
    expect(args.p_ride).toEqual(expect.objectContaining({
      customer_id: 'user-1',
      ride_mode: 'cargo',
      service_type: 'moto_standard',
      status: 'searching',
    }));
    expect(args.p_delivery).toEqual({
      package_description: 'Sobre',
      recipient_name: 'Ana',
      recipient_phone: '+5355551234',
      estimated_weight_kg: null,
      special_instructions: null,
      // No category picked stays NULL (every vehicle); a default would narrow the offer.
      package_category: null,
      package_length_cm: null,
      package_width_cm: null,
      package_height_cm: null,
      client_accompanies: false,
      delivery_vehicle_type: null,
    });
    // No stops, no p_waypoints: the call still matches the function's two required arguments.
    expect(args).not.toHaveProperty('p_waypoints');
    // No second request: neither a separate ride insert nor a details insert.
    expect(mockFrom).not.toHaveBeenCalledWith('rides');
    expect(mockCreateDeliveryDetails).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalledWith('cancel_ride', expect.anything());
  });

  // Cross-review R1: inserting the details dispatches the delivery, so its stops
  // have to be there before them. Sent in a later request, the offer went out
  // without the stops and at the fare before their surcharge.
  const CARGO_WITH_STOP = {
    ...CARGO_PARAMS,
    estimated_fare_cup: 2500,
    stops_surcharge_cup: 500,
    waypoints: [{ sort_order: 0, latitude: 23.136, longitude: -82.37, address: 'Parada 0' }],
  };

  it('sends the stops of a delivery in the same call, and does not insert them again', async () => {
    rpcByName({
      create_ride_with_delivery: {
        data: { id: 'ride-cargo-stops', customer_id: 'user-1', status: 'searching' },
        error: null,
      },
    });

    await rideService.createRide(CARGO_WITH_STOP);

    const [, args] = mockRpc.mock.calls.find(([name]) => name === 'create_ride_with_delivery')!;
    expect(args.p_waypoints).toEqual([
      { sort_order: 0, location: 'POINT(-82.37 23.136)', address: 'Parada 0' },
    ]);
    // The ride goes in without the surcharge; the server adds it with the stop (00633).
    expect(args.p_ride).toEqual(expect.objectContaining({ estimated_fare_cup: 2000 }));
    expect(mockFrom).not.toHaveBeenCalledWith('ride_waypoints');
  });

  it('on the fallback, inserts the stops before the delivery details', async () => {
    const insert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: { id: 'ride-cargo-fallback', customer_id: 'user-1', status: 'searching' },
          error: null,
        }),
      }),
    });
    mockFrom.mockReturnValue({ insert });
    rpcByName({ create_ride_with_delivery: { data: null, error: MISSING_RPC } });
    mockCreateDeliveryDetails.mockResolvedValueOnce({ id: 'dd-1' });

    await rideService.createRide(CARGO_WITH_STOP);

    expect(insert).toHaveBeenCalledWith([
      { ride_id: 'ride-cargo-fallback', sort_order: 0, location: 'POINT(-82.37 23.136)', address: 'Parada 0' },
    ]);
    const stopsCall = mockFrom.mock.calls.findIndex((call) => (call as unknown[])[0] === 'ride_waypoints');
    expect(stopsCall).toBeGreaterThanOrEqual(0);
    expect(mockFrom.mock.invocationCallOrder[stopsCall]!).toBeLessThan(
      mockCreateDeliveryDetails.mock.invocationCallOrder[0]!,
    );
  });

  it('says the package details failed when the server refuses them, and creates nothing', async () => {
    rpcByName({
      create_ride_with_delivery: {
        data: null,
        error: {
          code: '22P02',
          message: 'No se pudieron guardar los datos del envío. Revisa el paquete y el destinatario.',
          details: 'delivery_details_invalid',
          hint: 'invalid input syntax for type numeric: "mucho"',
        },
      },
    });

    const err = await rideService.createRide(CARGO_PARAMS).then(
      () => { throw new Error('createRide did not reject'); },
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('DELIVERY_DETAILS_INVALID');
    // No field to name: the screens show their own sentence, in the rider's language.
    expect((err as AppError).details).toEqual({
      field: null,
      max: null,
      hint: 'invalid input syntax for type numeric: "mucho"',
    });
    // Nothing exists to cancel: the function rolled the ride back with the details.
    expect(mockRpc).not.toHaveBeenCalledWith('cancel_ride', expect.anything());
  });

  it('keeps the server sentence for a ride-level refusal raised inside the call', async () => {
    rpcByName({
      create_ride_with_delivery: {
        data: null,
        error: { code: 'P0001', message: 'Ese precio no puede salir de la tarifa.', details: 'fare_above_ceiling' },
      },
    });

    await expect(rideService.createRide(CARGO_PARAMS)).rejects.toMatchObject({ code: 'FARE_ABOVE_CEILING' });
  });

  // Without 00733 in the database, createRide still books in two requests.
  it('falls back to two requests while the function is not deployed', async () => {
    mockRideInsert('ride-cargo-ok');
    rpcByName({ create_ride_with_delivery: { data: null, error: MISSING_RPC } });
    mockCreateDeliveryDetails.mockResolvedValueOnce({ id: 'dd-1' });

    await expect(rideService.createRide(CARGO_PARAMS)).resolves.toBeDefined();

    expect(mockCreateDeliveryDetails).toHaveBeenCalledWith(
      expect.objectContaining({ ride_id: 'ride-cargo-ok', recipient_name: 'Ana' }),
    );
    expect(mockRpc).not.toHaveBeenCalledWith('cancel_ride', expect.anything());
  });

  it('on the fallback, cancels the ride and rethrows when the delivery details cannot be saved', async () => {
    mockRideInsert('ride-cargo-fail');
    rpcByName({
      create_ride_with_delivery: { data: null, error: MISSING_RPC },
      cancel_ride: { data: { success: true }, error: null },
    });
    mockCreateDeliveryDetails.mockRejectedValueOnce(new Error('rls denied'));

    const err = await rideService.createRide(CARGO_PARAMS).then(
      () => { throw new Error('createRide did not reject'); },
      (e: unknown) => e,
    );
    expect((err as Error).message).toMatch(/^delivery_details_creation_failed: rls denied/);
    expect((err as AppError).code).toBe('DELIVERY_DETAILS_FAILED');

    expect(mockRpc).toHaveBeenCalledWith(
      'cancel_ride',
      expect.objectContaining({ p_ride_id: 'ride-cargo-fail' }),
    );
  });

  it('on the fallback, reports the ride as orphaned when even the cancel fails', async () => {
    mockRideInsert('ride-cargo-orphan');
    rpcByName({
      create_ride_with_delivery: { data: null, error: MISSING_RPC },
      cancel_ride: new Error('network down'),
    });
    mockCreateDeliveryDetails.mockRejectedValueOnce(new Error('rls denied'));

    // The caller must never be told the booking succeeded, and the message has
    // to distinguish "cleaned up" from "there is a live ride with no package".
    const err = await rideService.createRide(CARGO_PARAMS).then(
      () => { throw new Error('createRide did not reject'); },
      (e: unknown) => e,
    );
    expect((err as Error).message).toMatch(/delivery_details_creation_failed_and_ride_orphaned/);
    expect((err as AppError).code).toBe('DELIVERY_DETAILS_ORPHANED');
  });

  // Cross-review R2: the instructions go through createRideSchema since they
  // travel inside createRide (1000 characters at most). Past the limit the
  // booking used to fail with VALIDATION_ERROR, which the web shows as
  // "Verifica origen y destino". It names the field now, and nothing is sent.
  it('names the special instructions when they pass the limit, and sends nothing', async () => {
    rpcByName({});
    const err = await rideService.createRide({
      ...CARGO_PARAMS,
      delivery_details: { ...CARGO_PARAMS.delivery_details, special_instructions: 'x'.repeat(1001) },
    }).then(
      () => { throw new Error('createRide did not reject'); },
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('DELIVERY_DETAILS_INVALID');
    // The field and its limit, not a sentence: the screens translate it (R1 of round 3).
    expect((err as AppError).details).toMatchObject({ field: 'special_instructions', max: 1000 });
    expect(mockRpc).not.toHaveBeenCalledWith('create_ride_with_delivery', expect.anything());
  });

  it('takes special instructions of exactly 1000 characters', async () => {
    rpcByName({
      create_ride_with_delivery: {
        data: { id: 'ride-cargo-long-note', customer_id: 'user-1', status: 'searching' },
        error: null,
      },
    });
    await rideService.createRide({
      ...CARGO_PARAMS,
      delivery_details: { ...CARGO_PARAMS.delivery_details, special_instructions: 'x'.repeat(1000) },
    });
    const [, args] = mockRpc.mock.calls.find(([name]) => name === 'create_ride_with_delivery')!;
    expect((args.p_delivery as { special_instructions: string }).special_instructions).toHaveLength(1000);
  });

  it('never calls the function for a passenger ride', async () => {
    mockRideInsert('ride-passenger');
    rpcByName({});

    const { ride_mode: _m, delivery_details: _d, ...passenger } = CARGO_PARAMS;
    await rideService.createRide(passenger);

    expect(mockRpc).not.toHaveBeenCalledWith('create_ride_with_delivery', expect.anything());
    expect(mockFrom).toHaveBeenCalledWith('rides');
  });
});

// ============================================================
// cancelRide
// ============================================================

describe('rideService.cancelRide', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('cancels a ride and returns the rating impact', async () => {
    // Service wraps everything in a single SECDEF RPC `cancel_ride` which
    // handles ride lookup, status transition, and the reputation (rating)
    // penalty. Cancelling no longer charges money.
    mockRpc.mockResolvedValueOnce({
      data: {
        success: true,
        rating_penalized: true,
        is_grace: false,
        cancel_count_24h: 1,
        rating_value: 3.0,
        stars_before: 5.0,
        stars_after: 4.0,
      },
      error: null,
    });

    const result = await rideService.cancelRide('ride-1', 'user-1', 'changed_mind');
    expect(result).toEqual(
      expect.objectContaining({
        ratingImpact: expect.objectContaining({ rating_penalized: true, stars_after: 4.0 }),
      }),
    );
    expect(mockRpc).toHaveBeenCalledWith('cancel_ride', {
      p_ride_id: 'ride-1',
      p_reason: 'changed_mind',
    });
  });

  it('cancels without reason when not provided (grace)', async () => {
    mockRpc.mockResolvedValueOnce({
      data: { success: true, rating_penalized: false, is_grace: true },
      error: null,
    });

    const result = await rideService.cancelRide('ride-1');
    expect(result?.ratingImpact.rating_penalized).toBe(false);
    expect(result?.ratingImpact.is_grace).toBe(true);
    expect(mockRpc).toHaveBeenCalledWith('cancel_ride', { p_ride_id: 'ride-1', p_reason: null });
  });

  it('throws when RPC errors out', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'RLS denied' } });

    await expect(rideService.cancelRide('ride-1')).rejects.toBeDefined();
  });

  it('throws when RPC returns error code', async () => {
    mockRpc.mockResolvedValueOnce({
      data: { error: 'unauthorized' },
      error: null,
    });

    await expect(rideService.cancelRide('ride-1', 'user-1')).rejects.toThrow();
  });

  it('throws a typed RIDE_ALREADY_CLOSED error when the ride is already closed', async () => {
    // The ride reached a terminal state before this call landed (admin cancel,
    // the other party cancelled, or a double-tap). Callers need to tell this
    // apart from a real failure: the user's intent is already satisfied, so the
    // UI should clear the trip instead of claiming the cancel failed.
    mockRpc.mockResolvedValueOnce({
      data: { error: 'ride_already_closed', status: 'canceled' },
      error: null,
    });

    await expect(rideService.cancelRide('ride-1', 'user-1')).rejects.toMatchObject({
      code: 'RIDE_ALREADY_CLOSED',
      details: { status: 'canceled' },
    });
  });
});

// ============================================================
// previewCancellationImpact
// ============================================================

describe('rideService.previewCancellationImpact', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the rating impact preview from RPC', async () => {
    mockRpc.mockResolvedValue({
      data: {
        eligible: true,
        is_grace: false,
        rating_penalized: true,
        cancel_count_24h: 1,
        rating_value: 3.0,
        stars_before: 5.0,
        stars_after: 4.0,
      },
      error: null,
    });

    const result = await rideService.previewCancellationImpact('ride-1');
    expect(result).toEqual(
      expect.objectContaining({ rating_penalized: true, stars_before: 5.0, stars_after: 4.0 }),
    );
    // migration 00486: the RPC now takes p_reason (null when no reason is passed).
    expect(mockRpc).toHaveBeenCalledWith('preview_cancellation_rating_impact', { p_ride_id: 'ride-1', p_reason: null });
  });

  it('forwards the structured reason code so the preview reflects the exemption', async () => {
    mockRpc.mockResolvedValue({
      data: { eligible: false, is_grace: true, rating_penalized: false, cancel_count_24h: 0, rating_value: null, stars_before: 5.0, stars_after: 5.0 },
      error: null,
    });

    const result = await rideService.previewCancellationImpact('ride-1', 'safety');
    assert(result);
    expect(result.rating_penalized).toBe(false);
    expect(mockRpc).toHaveBeenCalledWith('preview_cancellation_rating_impact', { p_ride_id: 'ride-1', p_reason: 'safety' });
  });

  it('returns a grace default when the RPC is genuinely absent (PGRST202)', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function public.preview_cancellation_rating_impact in the schema cache' },
    });

    const result = await rideService.previewCancellationImpact('ride-1');
    expect(result).not.toBeNull();
    expect(result?.rating_penalized).toBe(false);
    expect(result?.is_grace).toBe(true);
  });

  it('returns null (unknown) on a transient error instead of a fake grace', async () => {
    // A transient/unexpected error must NOT be reported as "no penalty" — the
    // UI shows "couldn't compute" so the user is not falsely reassured.
    mockRpc.mockResolvedValue({ data: null, error: { code: '08006', message: 'connection failure' } });

    const result = await rideService.previewCancellationImpact('ride-1');
    expect(result).toBeNull();
  });
});

// ============================================================
// validatePromoCode
// ============================================================

describe('rideService.validatePromoCode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // P-HIGH-6 (00321): default to "RPC missing" so existing tests cover the
    // legacy fallback path. RPC-path tests override this explicitly.
    mockRpc.mockResolvedValue({
      data: null,
      error: { code: 'PGRST202', message: 'function validate_promo_code does not exist' },
    });
  });

  it('uses RPC validate_promo_code when available (happy path)', async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        valid: true,
        promotion_id: '44444444-4444-4444-8444-444444444444',
        code: 'SAVE20',
        type: 'percentage_discount',
        discount_amount: 1000,
      },
      error: null,
    });

    const result = await rideService.validatePromoCode({
      code: 'save20',
      userId: 'user-1',
      fareAmount: 5000,
    });

    expect(mockRpc).toHaveBeenCalledWith('validate_promo_code', {
      p_code: 'save20',
      p_user_id: 'user-1',
      p_fare_amount: 5000,
    });
    expect(result.valid).toBe(true);
    expect(result.discountAmount).toBe(1000);
    expect(result.promotion?.id).toBe('44444444-4444-4444-8444-444444444444');
    expect(result.promotion?.code).toBe('SAVE20');
  });

  it('maps RPC error reasons to client-facing error fields', async () => {
    mockRpc.mockResolvedValueOnce({
      data: { valid: false, error: 'already_used' },
      error: null,
    });

    const result = await rideService.validatePromoCode({
      code: 'USED',
      userId: 'user-1',
      fareAmount: 5000,
    });

    expect(result.valid).toBe(false);
    expect(result.error).toBe('already_used');
    expect(result.discountAmount).toBe(0);
  });

  // TG-84: the app takes the home's code out of the field when the server refuses it. Only an
  // answer about the code is a refusal; the rest did not check it.
  it.each([
    ['no body', null],
    ['an empty object', {}],
    ['a list', []],
    ['a refusal without its reason', { valid: false }],
    ['no session', { valid: false, error: 'unauthenticated' }],
    ['another account', { valid: false, error: 'forbidden' }],
    ['a reason that is an object', { valid: false, error: { code: 'expired' } }],
    ['a blank reason', { valid: false, error: '   ' }],
    ['a reason the contract does not have', { valid: false, error: 'internal_error' }],
    ['valid as a text', { valid: 'false', error: 'expired' }],
    ['valid as a text, with a discount', { valid: 'false', promotion_id: '44444444-4444-4444-8444-444444444444', discount_amount: 125 }],
    ['accepted without its promotion', { valid: true, discount_amount: 125 }],
    ['accepted without its discount', { valid: true, promotion_id: '44444444-4444-4444-8444-444444444444' }],
    ['accepted with a negative discount', { valid: true, promotion_id: '44444444-4444-4444-8444-444444444444', discount_amount: -5 }],
    ['accepted with a discount that is a text', { valid: true, promotion_id: '44444444-4444-4444-8444-444444444444', discount_amount: '125' }],
    ['accepted with an id that createRide refuses', { valid: true, promotion_id: 'promo-1', discount_amount: 125 }],
    ['accepted with a blank id', { valid: true, promotion_id: '   ', discount_amount: 125 }],
  ])('throws when the answer is not about the code: %s', async (_, data) => {
    mockRpc.mockResolvedValueOnce({ data, error: null });
    await expect(rideService.validatePromoCode({ code: 'ANY', userId: 'user-1', fareAmount: 5000 })).rejects.toThrow('validate_promo_code');
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it.each(['invalid', 'expired', 'max_uses', 'already_used', 'phone_required', 'first_ride_only'])('a refusal for «%s» is about the code', async (error) => {
    mockRpc.mockResolvedValueOnce({ data: { valid: false, error }, error: null });
    await expect(rideService.validatePromoCode({ code: 'ANY', userId: 'user-1', fareAmount: 5000 })).resolves.toEqual({ valid: false, discountAmount: 0, error });
  });

  it('a missing helper of the function is a failed check, not a server without the function', async () => {
    const error = { code: '42883', message: 'function public._reward_claim_status(uuid, text) does not exist' };
    mockRpc.mockResolvedValueOnce({ data: null, error });
    await expect(rideService.validatePromoCode({ code: 'ANY', userId: 'user-1', fareAmount: 5000 })).rejects.toMatchObject(error);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it.each([
    'Could not find the function public.validate_promo_code(p_code, p_fare_amount, p_user_id) in the schema cache',
    'function public.validate_promo_code(text, uuid, integer) does not exist',
  ])('a server without the function still reads the table: %s', async (message) => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42883', message } });
    mockFrom.mockImplementation(() => { throw new Error('legacy read'); });
    await expect(rideService.validatePromoCode({ code: 'ANY', userId: 'user-1', fareAmount: 5000 })).rejects.toThrow('legacy read');
  });

  it('rethrows non-missing RPC errors instead of falling back', async () => {
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { code: '42501', message: 'permission denied' },
    });

    await expect(
      rideService.validatePromoCode({
        code: 'ANY',
        userId: 'user-1',
        fareAmount: 5000,
      }),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('validates a valid percentage promo', async () => {
    const promo = {
      id: 'promo-1',
      code: 'SAVE10',
      type: 'percentage_discount',
      discount_percent: 10,
      discount_fixed_cup: null,
      is_active: true,
      valid_from: '2024-01-01',
      valid_until: '2030-12-31',
      max_uses: 100,
      current_uses: 5,
    };

    let callCount = 0;
    mockFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        // promotions query
        return {
          select: vi.fn().mockReturnValue({
            ilike: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                lte: vi.fn().mockReturnValue({
                  maybeSingle: vi.fn().mockResolvedValue({ data: promo, error: null }),
                }),
              }),
            }),
          }),
        };
      }
      // promotion_uses check
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        }),
      };
    });

    const result = await rideService.validatePromoCode({
      code: 'SAVE10',
      userId: 'user-1',
      fareAmount: 5000,
    });

    expect(result.valid).toBe(true);
    expect(result.discountAmount).toBe(500); // 10% of 5000
    expect(result.promotion?.id).toBe('promo-1');
  });

  it('returns invalid for non-existent promo', async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        ilike: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            lte: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        }),
      }),
    });

    const result = await rideService.validatePromoCode({
      code: 'INVALID',
      userId: 'user-1',
      fareAmount: 5000,
    });

    expect(result.valid).toBe(false);
    expect(result.error).toBe('invalid');
  });

  it('returns expired for past valid_until', async () => {
    const promo = {
      id: 'promo-2',
      code: 'OLD',
      type: 'percentage_discount',
      discount_percent: 10,
      is_active: true,
      valid_from: '2024-01-01',
      valid_until: '2024-06-01', // Expired
      max_uses: null,
      current_uses: 0,
    };

    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        ilike: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            lte: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: promo, error: null }),
            }),
          }),
        }),
      }),
    });

    const result = await rideService.validatePromoCode({
      code: 'OLD',
      userId: 'user-1',
      fareAmount: 5000,
    });

    expect(result.valid).toBe(false);
    expect(result.error).toBe('expired');
  });

  it('returns max_uses when promo fully redeemed', async () => {
    const promo = {
      id: 'promo-3',
      code: 'FULL',
      type: 'fixed_discount',
      discount_percent: null,
      discount_fixed_cup: 1000,
      is_active: true,
      valid_from: '2024-01-01',
      valid_until: '2030-12-31',
      max_uses: 10,
      current_uses: 10,
    };

    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        ilike: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            lte: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: promo, error: null }),
            }),
          }),
        }),
      }),
    });

    const result = await rideService.validatePromoCode({
      code: 'FULL',
      userId: 'user-1',
      fareAmount: 5000,
    });

    expect(result.valid).toBe(false);
    expect(result.error).toBe('max_uses');
  });

  it('returns already_used when user has used promo before', async () => {
    const promo = {
      id: 'promo-4',
      code: 'USED',
      type: 'percentage_discount',
      discount_percent: 15,
      is_active: true,
      valid_from: '2024-01-01',
      valid_until: '2030-12-31',
      max_uses: null,
      current_uses: 2,
    };

    let callCount = 0;
    mockFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return {
          select: vi.fn().mockReturnValue({
            ilike: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                lte: vi.fn().mockReturnValue({
                  maybeSingle: vi.fn().mockResolvedValue({ data: promo, error: null }),
                }),
              }),
            }),
          }),
        };
      }
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'use-1' }, error: null }),
            }),
          }),
        }),
      };
    });

    const result = await rideService.validatePromoCode({
      code: 'USED',
      userId: 'user-1',
      fareAmount: 5000,
    });

    expect(result.valid).toBe(false);
    expect(result.error).toBe('already_used');
  });

  it('applies fixed discount capped at fare amount', async () => {
    const promo = {
      id: 'promo-5',
      code: 'BIG',
      type: 'fixed_discount',
      discount_percent: null,
      discount_fixed_cup: 10000, // 100 CUP discount
      is_active: true,
      valid_from: '2024-01-01',
      valid_until: '2030-12-31',
      max_uses: null,
      current_uses: 0,
    };

    let callCount = 0;
    mockFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return {
          select: vi.fn().mockReturnValue({
            ilike: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                lte: vi.fn().mockReturnValue({
                  maybeSingle: vi.fn().mockResolvedValue({ data: promo, error: null }),
                }),
              }),
            }),
          }),
        };
      }
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        }),
      };
    });

    const result = await rideService.validatePromoCode({
      code: 'BIG',
      userId: 'user-1',
      fareAmount: 5000, // Fare is less than discount
    });

    expect(result.valid).toBe(true);
    expect(result.discountAmount).toBe(5000); // Capped at fare amount
  });
});

describe('CreateRideParams — rider_preferences', () => {
  it('accepts rider_preferences in params type', () => {
    // Type-level test: CreateRideParams should accept rider_preferences
    const params: import('../ride.service').CreateRideParams = {
      service_type: 'triciclo_basico',
      payment_method: 'cash',
      pickup_latitude: 23.1136,
      pickup_longitude: -82.3666,
      pickup_address: 'Capitolio',
      dropoff_latitude: 23.1402,
      dropoff_longitude: -82.3898,
      dropoff_address: 'Hotel Nacional',
      rider_preferences: {
        quiet_mode: true,
        temperature: 'cool',
        conversation_ok: false,
        luggage_trunk: true,
      },
    };
    expect(params.rider_preferences).toBeDefined();
    expect(params.rider_preferences!.quiet_mode).toBe(true);
    expect(params.rider_preferences!.temperature).toBe('cool');
  });

  it('allows undefined rider_preferences', () => {
    const params: import('../ride.service').CreateRideParams = {
      service_type: 'triciclo_basico',
      payment_method: 'cash',
      pickup_latitude: 23.1136,
      pickup_longitude: -82.3666,
      pickup_address: 'Capitolio',
      dropoff_latitude: 23.1402,
      dropoff_longitude: -82.3898,
      dropoff_address: 'Hotel Nacional',
    };
    expect(params.rider_preferences).toBeUndefined();
  });
});

describe('rideService._matchDriversForRide (audit #18)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does NOT notify drivers for a passenger ride (server-side dispatch + notify_driver_new_offer push handle it)', async () => {
    await rideService._matchDriversForRide(
      { id: UUID, customer_id: UUID } as unknown as import('@tricigo/types').Ride,
      { ride_mode: 'passenger' },
    );
    expect(mockNotifyUser).not.toHaveBeenCalled();
  });

  it('notifies ONLY the customer for a cargo/delivery ride', async () => {
    await rideService._matchDriversForRide(
      { id: UUID, customer_id: 'cust-xyz' } as unknown as import('@tricigo/types').Ride,
      { ride_mode: 'cargo' },
    );
    expect(mockNotifyUser).toHaveBeenCalledTimes(1);
    expect(mockNotifyUser).toHaveBeenCalledWith(
      'cust-xyz',
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ type: 'delivery_searching' }),
    );
  });
});

describe('rideService.getRideWithRider — phone for the "Llamar al pasajero" button', () => {
  beforeEach(() => {
    mockFrom.mockReset();
    mockFrom.mockImplementation(() => createMockQueryChain());
    mockRpc.mockReset();
  });

  it('maps rider_phone + masked phone from get_ride_contact_info', async () => {
    // 1) rides fetch, 2) get_ride_party_profiles, 3) get_ride_contact_info
    mockFrom.mockReturnValueOnce(
      createMockQueryChain({ data: { id: UUID.RIDE_1, status: 'accepted' }, error: null }),
    );
    mockRpc.mockReturnValueOnce(
      createMockQueryChain({
        data: { rider_name: 'Ana', rider_avatar_url: null, rider_rating: 4.8 },
        error: null,
      }),
    );
    mockRpc.mockReturnValueOnce(
      createMockQueryChain({
        data: { rider_phone: '+5355512345', driver_phone: '+5355599999' },
        error: null,
      }),
    );

    const result = await rideService.getRideWithRider(UUID.RIDE_1);

    expect(result?.rider_name).toBe('Ana');
    expect(result?.rider_phone).toBe('+5355512345');
    expect(result?.rider_masked_phone).toBe(maskPhone('+5355512345'));
    expect(mockRpc).toHaveBeenCalledWith('get_ride_contact_info', { p_ride_id: UUID.RIDE_1 });
  });

  it('tolerates a missing/denied contact RPC — phone stays null, no throw', async () => {
    mockFrom.mockReturnValueOnce(
      createMockQueryChain({ data: { id: UUID.RIDE_1, status: 'accepted' }, error: null }),
    );
    mockRpc.mockReturnValueOnce(
      createMockQueryChain({
        data: { rider_name: 'Ana', rider_avatar_url: null, rider_rating: 5 },
        error: null,
      }),
    );
    // Migration not applied yet / not authorized → PostgREST error, data null.
    mockRpc.mockReturnValueOnce(
      createMockQueryChain({ data: null, error: { message: 'function get_ride_contact_info does not exist' } }),
    );

    const result = await rideService.getRideWithRider(UUID.RIDE_1);

    expect(result?.rider_name).toBe('Ana');
    expect(result?.rider_phone).toBeNull();
    expect(result?.rider_masked_phone).toBeNull();
  });
});

// TG-96 keeps the rider of each ride in memory so the driver chat shows the name without a
// connection. Two accounts can use the same phone: the riders one account loaded are its own,
// and the next account never sees them, also when an answer for the first one arrives late.
describe('rideService.getRideWithRider — the riders it remembers belong to one account', () => {
  const ACCOUNT_A = UUID.DRIVER_1;
  const ACCOUNT_B = UUID.DRIVER_2;
  const RIDER_A = { rider_name: 'Synthetic private rider A', rider_avatar_url: 'https://x.test/a.jpg', rider_rating: 4.9 };
  let n = 0;
  // The service keeps riders for as long as the module lives: each test has its own ride.
  let rideId: string;

  function signedInAs(userId: string | null) {
    mockGetUser.mockResolvedValue({ data: { user: userId ? { id: userId } : null }, error: null });
  }

  /** The three reads of getRideWithRider: the ride, the rider's profile, the rider's phone. */
  function serverAnswers(ride: unknown, profile: unknown) {
    mockFrom.mockReturnValueOnce(createMockQueryChain({ data: ride, error: null }));
    mockRpc.mockReturnValueOnce(createMockQueryChain({ data: profile, error: null }));
    mockRpc.mockReturnValueOnce(createMockQueryChain({ data: null, error: null }));
  }

  beforeEach(() => {
    mockFrom.mockReset();
    mockFrom.mockImplementation(() => createMockQueryChain());
    mockRpc.mockReset();
    rideId = `00000000-0000-4000-8000-${String(900 + ++n).padStart(12, '0')}`;
  });

  it('another account on the same phone never reads the rider this one loaded', async () => {
    signedInAs(ACCOUNT_A);
    serverAnswers({ id: rideId, customer_id: UUID.USER_1, status: 'accepted' }, RIDER_A);
    await rideService.getRideWithRider(rideId);

    expect(rideService.getKnownRider(rideId, ACCOUNT_A)?.rider_name).toBe(RIDER_A.rider_name);
    expect(rideService.getKnownRider(rideId, ACCOUNT_B)).toBeNull();
  });

  it('signing out empties them', async () => {
    signedInAs(ACCOUNT_A);
    serverAnswers({ id: rideId, customer_id: UUID.USER_1, status: 'accepted' }, RIDER_A);
    await rideService.getRideWithRider(rideId);

    rideService.forgetKnownRiders();

    expect(rideService.getKnownRider(rideId, ACCOUNT_A)).toBeNull();
  });

  it("A's answer that arrives after A signed out and B signed in does not fill them again", async () => {
    signedInAs(ACCOUNT_A);
    let answerRide!: (value: { data: unknown; error: null }) => void;
    const rides = createMockQueryChain();
    rides.maybeSingle = vi.fn(() => new Promise((resolve) => { answerRide = resolve; }));
    mockFrom.mockReturnValueOnce(rides);
    mockRpc.mockReturnValueOnce(createMockQueryChain({ data: RIDER_A, error: null }));
    mockRpc.mockReturnValueOnce(createMockQueryChain({ data: null, error: null }));

    const pending = rideService.getRideWithRider(rideId);
    await vi.waitFor(() => expect(rides.maybeSingle).toHaveBeenCalled());

    // A signs out, B signs in, and only then A's answer comes back.
    rideService.forgetKnownRiders();
    signedInAs(ACCOUNT_B);
    answerRide({ data: { id: rideId, customer_id: UUID.USER_1, status: 'accepted' }, error: null });
    await pending;

    expect(rideService.getKnownRider(rideId, ACCOUNT_B)).toBeNull();
    expect(rideService.getKnownRider(rideId, ACCOUNT_A)).toBeNull();
  });

  it("when the profile call fails, the fallback is this account's own rider, never another's", async () => {
    signedInAs(ACCOUNT_A);
    serverAnswers({ id: rideId, customer_id: UUID.USER_1, status: 'accepted' }, RIDER_A);
    await rideService.getRideWithRider(rideId);

    // B (no sign-out in between) reads the same ride and its profile call fails.
    signedInAs(ACCOUNT_B);
    serverAnswers({ id: rideId, customer_id: UUID.USER_1, status: 'accepted' }, null);
    const forB = await rideService.getRideWithRider(rideId);
    expect(forB?.rider_name).toBe('Pasajero');
    expect(forB?.rider_avatar_url).toBeNull();

    // A, same failure: A keeps the name it had (TG-96).
    signedInAs(ACCOUNT_A);
    serverAnswers({ id: rideId, customer_id: UUID.USER_1, status: 'accepted' }, null);
    const forA = await rideService.getRideWithRider(rideId);
    expect(forA?.rider_name).toBe(RIDER_A.rider_name);
  });

  it("another account's first rider drops this one's", async () => {
    signedInAs(ACCOUNT_A);
    serverAnswers({ id: rideId, customer_id: UUID.USER_1, status: 'accepted' }, RIDER_A);
    await rideService.getRideWithRider(rideId);

    signedInAs(ACCOUNT_B);
    const rideOfB = `${rideId.slice(0, -1)}b`;
    serverAnswers({ id: rideOfB, customer_id: UUID.USER_2, status: 'accepted' }, { rider_name: 'Rider B', rider_avatar_url: null, rider_rating: 5 });
    await rideService.getRideWithRider(rideOfB);

    expect(rideService.getKnownRider(rideOfB, ACCOUNT_B)?.rider_name).toBe('Rider B');
    expect(rideService.getKnownRider(rideId, ACCOUNT_A)).toBeNull();
  });

  it('when the server says this account cannot see the ride, its rider is forgotten', async () => {
    signedInAs(ACCOUNT_A);
    serverAnswers({ id: rideId, customer_id: UUID.USER_1, status: 'accepted' }, RIDER_A);
    await rideService.getRideWithRider(rideId);

    mockFrom.mockReturnValueOnce(createMockQueryChain({ data: null, error: null }));
    expect(await rideService.getRideWithRider(rideId)).toBeNull();

    expect(rideService.getKnownRider(rideId, ACCOUNT_A)).toBeNull();
  });

  /** A read of the ride whose profile answer waits until `answer` is called. */
  function readWithProfileOnHold() {
    let answer!: (value: { data: unknown; error: null }) => void;
    const profile = createMockQueryChain();
    profile.maybeSingle = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    mockFrom.mockReturnValueOnce(createMockQueryChain({ data: { id: rideId, customer_id: UUID.USER_1, status: 'accepted' }, error: null }));
    mockRpc.mockReturnValueOnce(profile);
    mockRpc.mockReturnValueOnce(createMockQueryChain({ data: null, error: null }));
    const pending = rideService.getRideWithRider(rideId);
    return { pending, profile, answer: (value: unknown) => answer({ data: value, error: null }) };
  }

  it.each([
    ['A already remembered the rider', true],
    ['A had not remembered any rider yet', false],
  ])("an older read's late answer does not put back a rider a newer read was refused (%s)", async (_case, before) => {
    signedInAs(ACCOUNT_A);
    if (before) {
      serverAnswers({ id: rideId, customer_id: UUID.USER_1, status: 'accepted' }, RIDER_A);
      await rideService.getRideWithRider(rideId);
    } else {
      rideService.forgetKnownRiders();
    }

    const older = readWithProfileOnHold();
    await vi.waitFor(() => expect(older.profile.maybeSingle).toHaveBeenCalled());
    // A newer read: the server no longer shows this ride to A.
    mockFrom.mockReturnValueOnce(createMockQueryChain({ data: null, error: null }));
    expect(await rideService.getRideWithRider(rideId)).toBeNull();
    expect(rideService.getKnownRider(rideId, ACCOUNT_A)).toBeNull();

    older.answer({ ...RIDER_A, rider_name: 'Synthetic revoked rider' });
    await older.pending;
    expect(rideService.getKnownRider(rideId, ACCOUNT_A)).toBeNull();
  });

  it("an older read's late refusal does not drop the rider a newer read learned", async () => {
    signedInAs(ACCOUNT_A);
    let answerRide!: (value: { data: unknown; error: null }) => void;
    const rides = createMockQueryChain();
    rides.maybeSingle = vi.fn(() => new Promise((resolve) => { answerRide = resolve; }));
    mockFrom.mockReturnValueOnce(rides);
    const older = rideService.getRideWithRider(rideId);
    await vi.waitFor(() => expect(rides.maybeSingle).toHaveBeenCalled());

    serverAnswers({ id: rideId, customer_id: UUID.USER_1, status: 'accepted' }, RIDER_A);
    await rideService.getRideWithRider(rideId);
    expect(rideService.getKnownRider(rideId, ACCOUNT_A)?.rider_name).toBe(RIDER_A.rider_name);

    answerRide({ data: null, error: null });
    expect(await older).toBeNull();
    expect(rideService.getKnownRider(rideId, ACCOUNT_A)?.rider_name).toBe(RIDER_A.rider_name);
  });

  // Review v4, R1: another account signs in without a sign-out while reads are on their way.
  const RIDER_B = { rider_name: 'Synthetic rider B', rider_avatar_url: null, rider_rating: 5 };
  const accepted = () => ({ id: rideId, customer_id: UUID.USER_1, status: 'accepted' });
  /** A read of the ride that waits for the ride itself until `answer` is called. */
  function readWithRideOnHold() {
    let answer!: (value: { data: unknown; error: null }) => void;
    const rides = createMockQueryChain();
    rides.maybeSingle = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    mockFrom.mockReturnValueOnce(rides);
    const pending = rideService.getRideWithRider(rideId);
    return { pending, rides, answer: (value: unknown) => answer({ data: value, error: null }) };
  }

  it("the new account's refusal holds when its older read brings the first rider after it", async () => {
    signedInAs(ACCOUNT_A);
    serverAnswers(accepted(), RIDER_A);
    await rideService.getRideWithRider(rideId);

    signedInAs(ACCOUNT_B);
    const older = readWithProfileOnHold();
    await vi.waitFor(() => expect(older.profile.maybeSingle).toHaveBeenCalled());
    mockFrom.mockReturnValueOnce(createMockQueryChain({ data: null, error: null }));
    expect(await rideService.getRideWithRider(rideId)).toBeNull();

    older.answer({ ...RIDER_A, rider_name: 'Synthetic revoked B' });
    await older.pending;
    expect(rideService.getKnownRider(rideId, ACCOUNT_B)).toBeNull();
    expect(rideService.getKnownRider(rideId, ACCOUNT_A)).toBeNull();
  });

  it("the new account's refusal still applies when it lands after that account's first rider", async () => {
    signedInAs(ACCOUNT_A);
    serverAnswers(accepted(), RIDER_A);
    await rideService.getRideWithRider(rideId);

    signedInAs(ACCOUNT_B);
    const first = readWithProfileOnHold();
    await vi.waitFor(() => expect(first.profile.maybeSingle).toHaveBeenCalled());
    const refusal = readWithRideOnHold();
    await vi.waitFor(() => expect(refusal.rides.maybeSingle).toHaveBeenCalled());

    first.answer(RIDER_B);
    await first.pending;
    expect(rideService.getKnownRider(rideId, ACCOUNT_B)?.rider_name).toBe(RIDER_B.rider_name);
    refusal.answer(null);
    expect(await refusal.pending).toBeNull();
    expect(rideService.getKnownRider(rideId, ACCOUNT_B)).toBeNull();
  });

  it("a read the previous account started before the new account's rider never takes the riders back", async () => {
    signedInAs(ACCOUNT_A);
    serverAnswers(accepted(), RIDER_A);
    await rideService.getRideWithRider(rideId);
    const late = readWithRideOnHold();
    await vi.waitFor(() => expect(late.rides.maybeSingle).toHaveBeenCalled());

    signedInAs(ACCOUNT_B);
    const rideOfB = `${rideId.slice(0, -1)}b`;
    serverAnswers({ id: rideOfB, customer_id: UUID.USER_2, status: 'accepted' }, RIDER_B);
    await rideService.getRideWithRider(rideOfB);

    mockRpc.mockReturnValueOnce(createMockQueryChain({ data: RIDER_A, error: null }));
    mockRpc.mockReturnValueOnce(createMockQueryChain({ data: null, error: null }));
    late.answer(accepted());
    await late.pending;
    expect(rideService.getKnownRider(rideOfB, ACCOUNT_B)?.rider_name).toBe(RIDER_B.rider_name);
    expect(rideService.getKnownRider(rideId, ACCOUNT_A)).toBeNull();
  });

  /**
   * Like readWithProfileOnHold, but its contact call is queued only when the profile is answered, so
   * two reads on hold at once each wait on their own profile.
   */
  function heldProfileRead() {
    let answer!: (value: { data: unknown; error: null }) => void;
    const profile = createMockQueryChain();
    profile.maybeSingle = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    mockFrom.mockReturnValueOnce(createMockQueryChain({ data: accepted(), error: null }));
    mockRpc.mockReturnValueOnce(profile);
    const pending = rideService.getRideWithRider(rideId);
    return {
      pending,
      profile,
      answer: (value: unknown) => {
        mockRpc.mockReturnValueOnce(createMockQueryChain({ data: null, error: null }));
        answer({ data: value, error: null });
      },
    };
  }

  it("a refusal holds through a third account's late answer in between (review v5, R1)", async () => {
    const ACCOUNT_C = '00000000-0000-4000-8000-000000000013';
    signedInAs(ACCOUNT_A);
    serverAnswers(accepted(), RIDER_A);
    await rideService.getRideWithRider(rideId);

    signedInAs(ACCOUNT_C);
    const ofC = heldProfileRead();
    await vi.waitFor(() => expect(ofC.profile.maybeSingle).toHaveBeenCalled());
    signedInAs(ACCOUNT_B);
    const olderOfB = heldProfileRead();
    await vi.waitFor(() => expect(olderOfB.profile.maybeSingle).toHaveBeenCalled());
    mockFrom.mockReturnValueOnce(createMockQueryChain({ data: null, error: null }));
    expect(await rideService.getRideWithRider(rideId)).toBeNull();

    signedInAs(ACCOUNT_C);
    ofC.answer({ ...RIDER_A, rider_name: 'Synthetic rider C' });
    await ofC.pending;
    expect(rideService.getKnownRider(rideId, ACCOUNT_C)?.rider_name).toBe('Synthetic rider C');
    signedInAs(ACCOUNT_B);
    olderOfB.answer({ ...RIDER_A, rider_name: 'Synthetic revoked B' });
    await olderOfB.pending;
    expect(rideService.getKnownRider(rideId, ACCOUNT_B)).toBeNull();
  });

  it('without a session nothing is remembered', async () => {
    signedInAs(null);
    serverAnswers({ id: rideId, customer_id: UUID.USER_1, status: 'accepted' }, RIDER_A);
    await rideService.getRideWithRider(rideId);

    expect(rideService.getKnownRider(rideId, ACCOUNT_A)).toBeNull();
  });
});

describe('createRide — endpoint notes (00578)', () => {
  const BASE = {
    service_type: 'triciclo_basico' as const,
    payment_method: 'cash' as const,
    pickup_latitude: 23.1352,
    pickup_longitude: -82.3599,
    pickup_address: 'Capitolio',
    dropoff_latitude: 23.1375,
    dropoff_longitude: -82.3964,
    dropoff_address: 'Hotel Nacional',
    estimated_fare_cup: 5000,
  };
  const RIDE_ROW = { id: 'ride-notes', customer_id: 'user-1', status: 'searching', ...BASE };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  });

  function insertChain(results: Array<{ data: unknown; error: unknown }>) {
    const single = vi.fn();
    for (const r of results) single.mockResolvedValueOnce(r);
    single.mockResolvedValue({ data: RIDE_ROW, error: null });
    const insert = vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single }) });
    mockFrom.mockReturnValue({ insert });
    return insert;
  }

  it('forwards trimmed pickup/dropoff notes to the rides insert', async () => {
    const insert = insertChain([{ data: RIDE_ROW, error: null }]);
    await rideService.createRide({ ...BASE, pickup_notes: '  #302 apto 4 ', dropoff_notes: 'tocar el timbre' });
    const payload = insert.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.pickup_notes).toBe('#302 apto 4');
    expect(payload.dropoff_notes).toBe('tocar el timbre');
  });

  it('sends null notes when the rider wrote none', async () => {
    const insert = insertChain([{ data: RIDE_ROW, error: null }]);
    await rideService.createRide({ ...BASE });
    const payload = insert.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.pickup_notes).toBeNull();
    expect(payload.dropoff_notes).toBeNull();
  });

  it('retries WITHOUT the note columns when the migration is not applied yet', async () => {
    const insert = insertChain([
      { data: null, error: { code: 'PGRST204', message: "Could not find the 'pickup_notes' column of 'rides' in the schema cache" } },
      { data: RIDE_ROW, error: null },
    ]);
    const ride = await rideService.createRide({ ...BASE, pickup_notes: 'edificio azul' });
    expect(ride.id).toBe('ride-notes');
    expect(insert).toHaveBeenCalledTimes(2);
    const first = insert.mock.calls[0]?.[0] as Record<string, unknown>;
    const second = insert.mock.calls[1]?.[0] as Record<string, unknown>;
    expect(first).toHaveProperty('pickup_notes');
    expect(second).not.toHaveProperty('pickup_notes');
    expect(second).not.toHaveProperty('dropoff_notes');
  });

  it('does not swallow a PGRST204 about some OTHER column', async () => {
    const insert = insertChain([
      { data: null, error: { code: 'PGRST204', message: "Could not find the 'wallet_ratio' column of 'rides' in the schema cache" } },
    ]);
    await expect(rideService.createRide({ ...BASE, pickup_notes: 'x' })).rejects.toThrow();
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it('rejects a note longer than the column allows', async () => {
    insertChain([{ data: RIDE_ROW, error: null }]);
    await expect(
      rideService.createRide({ ...BASE, dropoff_notes: 'x'.repeat(201) }),
    ).rejects.toThrow();
  });

  it('never copies notes into the public share view', async () => {
    mockRpc.mockImplementation(async (fn: string) => {
      if (fn === 'get_shared_ride_by_token') {
        return { data: [{ id: 'r1', status: 'accepted', service_type: 'triciclo_basico', pickup_address: 'A', dropoff_address: 'B', pickup_notes: 'SECRET', dropoff_notes: 'SECRET' }], error: null };
      }
      return { data: [], error: null };
    });
    const view = await rideService.getPublicRideByShareToken('tok');
    expect(view).not.toBeNull();
    expect(view).not.toHaveProperty('pickup_notes');
    expect(view).not.toHaveProperty('dropoff_notes');
    expect(JSON.stringify(view)).not.toContain('SECRET');
  });
});

describe('createRide — corporate rejections reach the rider in Spanish (00625)', () => {
  const COMPANY = '00000000-0000-4000-8000-0000000000c1';
  const BASE = {
    service_type: 'triciclo_basico' as const,
    payment_method: 'cash' as const,
    pickup_latitude: 23.1352,
    pickup_longitude: -82.3599,
    pickup_address: 'Capitolio',
    dropoff_latitude: 23.1375,
    dropoff_longitude: -82.3964,
    dropoff_address: 'Hotel Nacional',
    estimated_fare_cup: 5000,
    corporate_account_id: COMPANY,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockRpc.mockReset();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  });

  function insertResult(result: { data: unknown; error: unknown }) {
    const insert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue(result) }),
    });
    mockFrom.mockReturnValue({ insert });
    return insert;
  }

  async function rejection(): Promise<AppError> {
    try {
      await rideService.createRide(BASE);
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      return err as AppError;
    }
    throw new Error('createRide did not reject');
  }

  it.each([
    ['ACCOUNT_NOT_APPROVED', 'La cuenta de la empresa no está habilitada para pagar viajes.'],
    ['NOT_AN_EMPLOYEE', 'No eres empleado activo de esta empresa.'],
    ['EXCEEDS_RIDE_CAP', 'El viaje supera el tope por viaje que fijó la empresa.'],
    ['EXCEEDS_MONTHLY_BUDGET', 'El viaje supera lo que le queda al presupuesto mensual de la empresa.'],
    ['SERVICE_TYPE_NOT_ALLOWED', 'La empresa no paga viajes en este tipo de vehículo.'],
    ['DELIVERY_NOT_ALLOWED', 'La empresa no paga envíos.'],
    ['OUTSIDE_ALLOWED_HOURS', 'La empresa no paga viajes a esta hora.'],
  ])('the pre-check reason %s is shown as a sentence, not a code', async (reason, message) => {
    vi.mocked(corporateService.validateCorporateRide).mockResolvedValueOnce({ valid: false, reason });
    const insert = insertResult({ data: { id: 'never' }, error: null });
    const err = await rejection();
    expect(err.message).toBe(message);
    expect(err.code).toBe(reason);
    expect(err.statusCode).toBe(400);
    expect(insert).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, 'passenger'],
    ['passenger', 'passenger'],
    ['cargo', 'cargo'],
  ] as const)('the pre-check learns whether the ride is a delivery (ride_mode %s)', async (rideMode, expected) => {
    vi.mocked(corporateService.validateCorporateRide).mockResolvedValueOnce({ valid: false, reason: 'DELIVERY_NOT_ALLOWED' });
    insertResult({ data: { id: 'never' }, error: null });
    await rideService.createRide({ ...BASE, ...(rideMode ? { ride_mode: rideMode } : {}) }).catch(() => undefined);
    expect(corporateService.validateCorporateRide).toHaveBeenCalledWith(
      COMPANY, 'user-1', 5000, 'triciclo_basico', expected, undefined,
    );
  });

  it('the pre-check learns the hour of a ride for later (TG-486)', async () => {
    vi.mocked(corporateService.validateCorporateRide).mockResolvedValueOnce({ valid: false, reason: 'OUTSIDE_ALLOWED_HOURS' });
    insertResult({ data: { id: 'never' }, error: null });
    const scheduled_at = new Date(Date.now() + 5 * 3600_000).toISOString();
    await rideService.createRide({ ...BASE, scheduled_at }).catch(() => undefined);
    expect(vi.mocked(corporateService.validateCorporateRide).mock.lastCall?.at(-1)).toBe(scheduled_at);
  });

  it('an unknown pre-check reason still reads as a sentence', async () => {
    vi.mocked(corporateService.validateCorporateRide).mockResolvedValueOnce({ valid: false });
    insertResult({ data: { id: 'never' }, error: null });
    const err = await rejection();
    expect(err.message).toBe('La empresa no puede pagar este viaje.');
  });

  it("the server's rejection keeps its Spanish message, and its code comes from the detail", async () => {
    insertResult({
      data: null,
      error: {
        code: 'P0001',
        message: 'La empresa no tiene saldo suficiente para este viaje. Pídele a un administrador de la empresa que la recargue.',
        details: 'corporate_insufficient_balance',
        hint: null,
      },
    });
    const err = await rejection();
    expect(err.message).toBe(
      'La empresa no tiene saldo suficiente para este viaje. Pídele a un administrador de la empresa que la recargue.',
    );
    expect(err.code).toBe('CORPORATE_INSUFFICIENT_BALANCE');
    expect(err.statusCode).toBe(400);
  });

  // A delivery is created by create_ride_with_delivery (00733), which runs the same trigger.
  it("the server's refusal of a delivery the company does not pay reaches the sender (00722)", async () => {
    const insert = insertResult({ data: { id: 'never' }, error: null });
    mockRpc.mockImplementation((name: string) => Promise.resolve(name === 'create_ride_with_delivery'
      ? { data: null, error: { code: 'P0001', message: 'La empresa no paga envíos.', details: 'corporate_service_type_not_allowed', hint: null } }
      : { data: null, error: null }));
    const err = await rideService.createRide({
      ...BASE,
      ride_mode: 'cargo',
      delivery_details: {
        package_description: 'Caja de libros',
        recipient_name: 'Ana',
        recipient_phone: '+5355551234',
      },
    }).then(() => null, (e: unknown) => e as AppError);
    expect(err).toBeInstanceOf(AppError);
    expect(err?.message).toBe('La empresa no paga envíos.');
    expect(err?.code).toBe('CORPORATE_SERVICE_TYPE_NOT_ALLOWED');
    expect(insert).not.toHaveBeenCalled();
  });

  it('any other insert error keeps the generic wrapping', async () => {
    insertResult({ data: null, error: { code: '23514', message: 'violates check constraint', details: 'Failing row contains (x).', hint: null } });
    await expect(rideService.createRide(BASE)).rejects.toThrow('createRide failed: violates check constraint');
  });
});

describe('createRide — a fare above the tariff ceiling (00631)', () => {
  const BASE = {
    service_type: 'auto_standard' as const,
    payment_method: 'cash' as const,
    pickup_latitude: 23.1352,
    pickup_longitude: -82.3599,
    pickup_address: 'Capitolio',
    dropoff_latitude: 23.1375,
    dropoff_longitude: -82.3964,
    dropoff_address: 'Hotel Nacional',
    estimated_fare_cup: 900000,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  });

  it("is shown with the server's Spanish message and a stable code", async () => {
    mockFrom.mockReturnValue({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: null,
            error: {
              code: 'P0001',
              message: 'No pudimos confirmar el precio de este viaje. Vuelve a calcularlo e inténtalo de nuevo.',
              details: 'fare_above_ceiling',
              hint: 'estimated_fare_cup 900000 is above the ceiling 30000 for auto_standard',
            },
          }),
        }),
      }),
    });
    const err = await rideService.createRide(BASE).then(
      () => { throw new Error('createRide did not reject'); },
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).message).toBe(
      'No pudimos confirmar el precio de este viaje. Vuelve a calcularlo e inténtalo de nuevo.',
    );
    expect((err as AppError).code).toBe('FARE_ABOVE_CEILING');
    expect((err as AppError).statusCode).toBe(400);
  });
});

describe('createRide — a city that is not active (00238, TG-247)', () => {
  const PARAMS = {
    service_type: 'triciclo_basico' as const,
    payment_method: 'cash' as const,
    pickup_latitude: 20.0247,
    pickup_longitude: -75.8219,
    pickup_address: 'Parque Céspedes, Santiago de Cuba',
    dropoff_latitude: 20.0300,
    dropoff_longitude: -75.8150,
    dropoff_address: 'Plaza de Marte, Santiago de Cuba',
    estimated_fare_cup: 1500,
  };
  const refuse = (error: Record<string, unknown>) => mockFrom.mockReturnValue({
    insert: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({ data: null, error }),
      }),
    }),
  });
  const rejection = () => rideService.createRide(PARAMS).then(
    () => { throw new Error('createRide did not reject'); },
    (e: unknown) => e,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  });

  it('is a typed error with a stable code, not the raw server text', async () => {
    refuse({
      code: 'P0001',
      message: 'city_not_active',
      details: null,
      hint: 'The requested ride city is currently disabled by the operator.',
    });
    const err = await rejection();
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('CITY_NOT_ACTIVE');
    expect((err as AppError).statusCode).toBe(400);
    expect((err as AppError).message).not.toContain('createRide failed');
  });

  it('a request that never reached the server is still a network error', async () => {
    refuse({ code: '', message: 'TypeError: Network request failed', details: '', hint: '' });
    const err = await rejection();
    expect((err as AppError).code).not.toBe('CITY_NOT_ACTIVE');
    expect((err as Error).name).toBe('NetworkError');
  });
});

describe('createRide — a fare under the zone minimum (00725)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  });

  it("is shown with the server's Spanish message and a stable code", async () => {
    const message = 'El precio de este viaje cambió. Vuelve a calcularlo; si sigue igual, actualiza la app.';
    mockFrom.mockReturnValue({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: null,
            error: { code: 'P0001', message, details: 'zone_fare_minimum', hint: 'estimated_fare_cup 20000 is below the zone minimum 24500 for auto_standard' },
          }),
        }),
      }),
    });
    const err = await rideService.createRide({
      service_type: 'auto_standard', payment_method: 'cash',
      pickup_latitude: 22.9972, pickup_longitude: -82.4070, pickup_address: 'Terminal 3',
      dropoff_latitude: 23.1375, dropoff_longitude: -82.3964, dropoff_address: 'Hotel Nacional',
      estimated_fare_cup: 20000,
    }).then(
      () => { throw new Error('createRide did not reject'); },
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).message).toBe(message);
    expect((err as AppError).code).toBe('ZONE_FARE_MINIMUM');
  });
});

describe('createRide — other rides the server refuses (00655)', () => {
  const BASE = {
    service_type: 'triciclo_basico' as const,
    payment_method: 'cash' as const,
    pickup_latitude: 23.1352,
    pickup_longitude: -82.3599,
    pickup_address: 'Capitolio',
    dropoff_latitude: 23.1375,
    dropoff_longitude: -82.3964,
    dropoff_address: 'Hotel Nacional',
    estimated_fare_cup: 1500,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  });

  it.each([
    ['fare_required', 'FARE_REQUIRED', 'No pudimos calcular el precio de este viaje. Vuelve a calcularlo e inténtalo de nuevo.'],
    ['scheduled_limit', 'SCHEDULED_LIMIT', 'Puedes tener hasta 5 viajes programados pendientes. Cancela alguno para programar otro.'],
    ['schedule_too_soon', 'SCHEDULE_TOO_SOON', SCHEDULE_PROBLEM_TEXT.too_soon],
    ['schedule_too_far', 'SCHEDULE_TOO_FAR', SCHEDULE_PROBLEM_TEXT.too_far],
    // The service was turned off between the quote and the request (00816).
    ['service_type_inactive', 'SERVICE_TYPE_INACTIVE', 'Este servicio no está disponible en este momento. Elige otro.'],
    // The two booking functions, when the ride cannot be read back (00805).
    ['ride_not_readable', 'RIDE_NOT_READABLE', 'No pudimos crear tu viaje. Inténtalo de nuevo y, si vuelve a pasar, escribe a Soporte.'],
  ])("%s is shown with the server's Spanish message", async (details, code, message) => {
    mockFrom.mockReturnValue({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: null, error: { code: 'P0001', message, details } }),
        }),
      }),
    });
    const err = await rideService.createRide(BASE).then(
      () => { throw new Error('createRide did not reject'); },
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).message).toBe(message);
    expect((err as AppError).code).toBe(code);
    expect((err as AppError).statusCode).toBe(400);
  });
});

// Review of #2128, third round, B1: when the preview failed, the phone made its own sum with the stops
// it knew. With none loaded yet it said 163 CUP for a stop that adds 3,085.
describe('estimateWaypointAddition: only the server says what a stop costs', () => {
  const WHOLE = { extra_distance_km: 5.2, extra_fare_cup: 3085, new_total_cup: 19000 };
  const catedral = () => rideService.estimateWaypointAddition('ride-1', 23.14118, -82.35193);
  beforeEach(() => {
    vi.clearAllMocks();
    // Everything a sum on the phone would need is there to be read.
    const rows: Record<string, unknown> = {
      rides: { service_type: 'triciclo_basico', pickup_lat: 23.14555, pickup_lng: -82.35868, dropoff_lat: 23.115, dropoff_lng: -82.35 },
      service_type_configs: { per_km_rate_cup: 295 },
    };
    mockFrom.mockImplementation((table?: string) => {
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: rows[table ?? ''] ?? null, error: null }) };
      return chain;
    });
  });

  it('gives its numbers as they come, 0 included', async () => {
    mockRpc.mockResolvedValue({ data: WHOLE, error: null });
    await expect(catedral()).resolves.toEqual({ extraDistanceKm: 5.2, extraFareCup: 3085, newTotalCup: 19000 });
    mockRpc.mockResolvedValue({ data: { ...WHOLE, extra_distance_km: 0, extra_fare_cup: 0 }, error: null });
    await expect(catedral()).resolves.toMatchObject({ extraDistanceKm: 0, extraFareCup: 0 });
  });

  it.each([
    ['an error', { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }],
    ['no such function', { data: null, error: { code: 'PGRST202', message: 'not found' } }],
    ['a refusal', { data: { error: 'unauthorized' }, error: null }],
    ['nothing', { data: null, error: null }],
    ['no distance', { data: { ...WHOLE, extra_distance_km: undefined }, error: null }],
    ['a null cost', { data: { ...WHOLE, extra_fare_cup: null }, error: null }],
    ['a total that is not a number', { data: { ...WHOLE, new_total_cup: NaN }, error: null }],
    ['an infinite cost', { data: { ...WHOLE, extra_fare_cup: Infinity }, error: null }],
  ])('has no price with %s, and reads nothing to make one up', async (_, answer) => {
    mockRpc.mockResolvedValue(answer);
    await expect(catedral()).rejects.toMatchObject({ code: 'STOPS_PRICE_UNAVAILABLE' });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('has no price when the call itself fails', async () => {
    mockRpc.mockRejectedValue(new TypeError('Network request failed'));
    await expect(catedral()).rejects.toMatchObject({ code: 'STOPS_PRICE_UNAVAILABLE' });
  });
});

describe('addWaypointToActiveRide — the server decides about stops (00655)', () => {
  const ends = { pickup: { latitude: 23.1352, longitude: -82.3599 }, dropoff: { latitude: 23.1375, longitude: -82.3964 } };
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function rejectInsertWith(error: Record<string, unknown>) {
    mockRpc.mockResolvedValue({ data: [{ id: 'wp-1', sort_order: 1, latitude: 23.13, longitude: -82.37 }], error: null });
    mockFrom.mockReturnValue({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: null, error }),
        }),
      }),
    });
  }

  it('a fourth stop the app did not see reads as the stops limit', async () => {
    rejectInsertWith({ code: 'P0001', message: 'Un viaje puede tener como máximo 3 paradas.', details: 'waypoint_limit' });
    await expect(rideService.addWaypointToActiveRide('r-1', 'Stop', 23.14, -82.37, ends)).rejects.toThrow('MAX_WAYPOINTS_REACHED');
  });

  it("a ride whose stops are closed is shown with the server's message", async () => {
    rejectInsertWith({ code: 'P0001', message: 'Ya no puedes cambiar las paradas de este viaje.', details: 'waypoint_locked' });
    const err = await rideService.addWaypointToActiveRide('r-1', 'Stop', 23.14, -82.37, ends).then(
      () => { throw new Error('did not reject'); },
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).message).toBe('Ya no puedes cambiar las paradas de este viaje.');
    expect((err as AppError).code).toBe('WAYPOINT_LOCKED');
  });

  it("a stop the company does not pay is refused with the server's sentence (00834)", async () => {
    const message = 'No se puede agregar la parada. Con ella, el viaje cuesta 3500 CUP y la empresa paga hasta 3000 CUP por viaje.';
    rejectInsertWith({ code: 'P0001', message, details: 'corporate_over_ride_cap' });
    const err = await rideService.addWaypointToActiveRide('r-1', 'Stop', 23.14, -82.37, ends).catch((e: unknown) => e);
    expect(isRideRefusedByCompany(err)).toBe(true);
    expect(err).toMatchObject({ code: 'CORPORATE_OVER_RIDE_CAP', message, statusCode: 400 });
  });

  it('another refusal of the server is not taken for the company\'s', async () => {
    const error = { code: 'P0001', message: 'Esta parada no es de uno de tus viajes.', details: 'waypoint_not_your_ride' };
    rejectInsertWith(error);
    const err = await rideService.addWaypointToActiveRide('r-1', 'Stop', 23.14, -82.37, ends).catch((e: unknown) => e);
    expect(err).toEqual(error);
    expect(isRideRefusedByCompany(err)).toBe(false);
  });
});

describe('getLocalFareEstimate — a booking with stops is the direct fare + the server surcharge (00633)', () => {
  const CAPITOLIO = { lat: 23.1352, lng: -82.3599 };
  const NACIONAL = { lat: 23.1375, lng: -82.3964 };
  const PLAZA = { lat: 23.1225, lng: -82.3866 };
  const base = {
    service_type: 'triciclo_basico' as const,
    pickup_lat: CAPITOLIO.lat,
    pickup_lng: CAPITOLIO.lng,
    dropoff_lat: NACIONAL.lat,
    dropoff_lng: NACIONAL.lng,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    const chain = createMockQueryChain();
    chain.single.mockResolvedValue({ data: TRICICLO_CONFIG, error: null });
    chain.maybeSingle.mockResolvedValue({ data: null, error: null });
    mockFrom.mockImplementation(() => chain);
    // The direct route and the route through the stop.
    mockFetchRoute.mockImplementation(() => Promise.resolve({ distance_m: 4000, duration_s: 600 }));
    mockFetchMultiStopRoute.mockImplementation(() => Promise.resolve({ distance_m: 6500, duration_s: 960 }));
  });

  afterEach(() => {
    mockRpc.mockReset();
  });

  it("prices the direct route and adds the server's surcharge for the stops", async () => {
    mockRpc.mockImplementation((fn: string) =>
      Promise.resolve(fn === 'preview_stops_surcharge' ? { data: 1516, error: null } : { data: null, error: null }),
    );
    const direct = await rideService.getLocalFareEstimate(base);
    const withStop = await rideService.getLocalFareEstimate({ ...base, waypoints: [PLAZA] });

    expect(withStop.stops_surcharge_cup).toBe(1516);
    expect(withStop.estimated_fare_cup).toBe(direct.estimated_fare_cup + 1516);
    expect(withStop.estimated_fare_trc).toBe(direct.estimated_fare_trc + 1516);
    expect(withStop.fare_range_min_cup).toBe(direct.fare_range_min_cup + 1516);
    expect(withStop.fare_range_max_cup).toBe(direct.fare_range_max_cup + 1516);
    // The rider still sees the distance through the stop.
    expect(withStop.estimated_distance_m).toBe(6500);
    expect(direct.stops_surcharge_cup).toBe(0);
    expect(mockRpc).toHaveBeenCalledWith('preview_stops_surcharge', {
      p_service_type: 'triciclo_basico',
      p_pickup_lat: CAPITOLIO.lat,
      p_pickup_lng: CAPITOLIO.lng,
      p_dropoff_lat: NACIONAL.lat,
      p_dropoff_lng: NACIONAL.lng,
      p_stops: [{ lat: PLAZA.lat, lng: PLAZA.lng }],
      p_surge: 1,
    });
  });

  // TG-353 (cross-review B2): without a router the distance left the stop out,
  // and since 00795 the server keeps the booked distance: a far stop stayed a
  // short ride for the search, the trip and the long-trip dispatch filter.
  it('without a router, the distance of a ride with stops goes through them; the fare stays the direct one', async () => {
    mockRpc.mockImplementation((fn: string) =>
      Promise.resolve(fn === 'preview_stops_surcharge' ? { data: 1516, error: null } : { data: null, error: null }),
    );
    mockFetchRoute.mockImplementation(() => Promise.resolve(null));
    mockFetchMultiStopRoute.mockImplementation(() => Promise.resolve(null));
    // Its own points: routes are deduped by their points for 20 s.
    const pickup = { lat: 23.1, lng: -82.38 };
    const dropoff = { lat: 23.11, lng: -82.38 };
    const far = { lat: 23.16, lng: -82.38, address: 'Lejos' };
    const trip = { ...base, pickup_lat: pickup.lat, pickup_lng: pickup.lng, dropoff_lat: dropoff.lat, dropoff_lng: dropoff.lng };
    const direct = await rideService.getLocalFareEstimate(trip);
    const withStop = await rideService.getLocalFareEstimate({ ...trip, waypoints: [far] });

    const legs = haversineDistance({ latitude: pickup.lat, longitude: pickup.lng }, { latitude: far.lat, longitude: far.lng })
      + haversineDistance({ latitude: far.lat, longitude: far.lng }, { latitude: dropoff.lat, longitude: dropoff.lng });
    expect(withStop.estimated_distance_m).toBe(Math.round(estimateRoadDistance(legs)));
    expect(withStop.estimated_distance_m).toBeGreaterThan(10_000);
    expect(withStop.estimated_duration_s).toBe(calculateTripDuration(estimateRoadDistance(legs), 'triciclo_basico'));
    expect(withStop.estimated_fare_cup).toBe(direct.estimated_fare_cup + 1516);
  });

  // Cross-review TG106-03: a route through the stop shorter than its straight
  // legs was replaced by the direct straight line, losing the stop.
  it('a route through the stops that is too short is lifted with the stops, and the fare stays the direct one', async () => {
    mockRpc.mockImplementation((fn: string) =>
      Promise.resolve(fn === 'preview_stops_surcharge' ? { data: 1516, error: null } : { data: null, error: null }),
    );
    // Its own stop: routes are deduped by their points for 20 s.
    const STOP = { lat: PLAZA.lat + 0.002, lng: PLAZA.lng };
    mockFetchMultiStopRoute.mockImplementation(() => Promise.resolve({ distance_m: 1000, duration_s: 300 }));
    const direct = await rideService.getLocalFareEstimate(base);
    const withStop = await rideService.getLocalFareEstimate({ ...base, waypoints: [STOP] });

    const p = { latitude: CAPITOLIO.lat, longitude: CAPITOLIO.lng };
    const s = { latitude: STOP.lat, longitude: STOP.lng };
    const d = { latitude: NACIONAL.lat, longitude: NACIONAL.lng };
    const legsM = haversineDistance(p, s) + haversineDistance(s, d);
    expect(legsM).toBeGreaterThan(1100);
    expect(withStop.estimated_distance_m).toBe(Math.round(legsM));
    // The fare is the direct route's (4000 m, plausible) plus the server's surcharge.
    expect(withStop.estimated_fare_cup).toBe(direct.estimated_fare_cup + 1516);
  });

  it("falls back to the same formula on the device while 00633 is not applied", async () => {
    mockRpc.mockImplementation((fn: string) =>
      Promise.resolve(
        fn === 'preview_stops_surcharge'
          ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
          : { data: null, error: null },
      ),
    );
    const direct = await rideService.getLocalFareEstimate(base);
    const withStop = await rideService.getLocalFareEstimate({ ...base, waypoints: [PLAZA] });

    const p = { latitude: CAPITOLIO.lat, longitude: CAPITOLIO.lng };
    const s = { latitude: PLAZA.lat, longitude: PLAZA.lng };
    const d = { latitude: NACIONAL.lat, longitude: NACIONAL.lng };
    const extraRoadM = Math.max(haversineDistance(p, s) + haversineDistance(s, d) - haversineDistance(p, d), 0) * 1.3;
    const expected = Math.round((extraRoadM / 1000) * TRICICLO_CONFIG.per_km_rate_cup * 1);

    expect(expected).toBeGreaterThan(0);
    expect(withStop.stops_surcharge_cup).toBe(expected);
    expect(withStop.estimated_fare_cup).toBe(direct.estimated_fare_cup + expected);
  });

  // TG-89: the fallback in a straight line is the price of the tunnel, which a motorcycle may not take.
  it.each([
    ['the server does not know the function', { code: 'PGRST202', message: 'Could not find the function' }],
    ['the server does not answer', { code: '', message: 'TypeError: Network request failed' }],
  ])('has no price for a stop across the bay for a tricycle when %s, and has it on the next try', async (_name, error) => {
    const MORRO = { lat: 23.1503, lng: -82.3569 };
    const REGLA = { lat: 23.1246, lng: -82.3333 };
    mockRpc.mockImplementation((fn: string) => Promise.resolve({ data: null, error: fn === 'preview_stops_surcharge' ? error : null }));
    for (const stop of [MORRO, REGLA]) {
      await expect(rideService.getLocalFareEstimate({ ...base, waypoints: [stop] })).rejects.toMatchObject({ code: 'STOPS_PRICE_UNAVAILABLE' });
    }
    // Without a stop, and with one on this shore, the ride keeps its price.
    await expect(rideService.getLocalFareEstimate(base)).resolves.toMatchObject({ stops_surcharge_cup: 0 });

    mockRpc.mockImplementation((fn: string) => Promise.resolve({ data: fn === 'preview_stops_surcharge' ? 17481 : null, error: null }));
    await expect(rideService.getLocalFareEstimate({ ...base, waypoints: [REGLA] })).resolves.toMatchObject({ stops_surcharge_cup: 17481 });
  });

  it('does not ask for a surcharge when there are no stops', async () => {
    mockRpc.mockImplementation(() => Promise.resolve({ data: null, error: null }));
    await rideService.getLocalFareEstimate({ ...base, waypoints: [] });
    expect(mockRpc).not.toHaveBeenCalledWith('preview_stops_surcharge', expect.anything());
  });
});

describe('createRide — a booking with stops is created at the direct fare (00633)', () => {
  const BASE = {
    service_type: 'auto_standard' as const,
    payment_method: 'cash' as const,
    pickup_latitude: 23.1352,
    pickup_longitude: -82.3599,
    pickup_address: 'Capitolio',
    dropoff_latitude: 23.1375,
    dropoff_longitude: -82.3964,
    dropoff_address: 'Hotel Nacional',
    estimated_fare_cup: 9000,
    stops_surcharge_cup: 1516,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  });

  function captureRideInsert() {
    const rideInsert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({ data: { id: 'ride-9', status: 'searching' }, error: null }),
      }),
    });
    mockFrom.mockImplementation((...args: unknown[]) =>
      args[0] === 'rides' ? { insert: rideInsert } : { insert: vi.fn().mockResolvedValue({ error: null }) },
    );
    return rideInsert;
  }

  it('inserts the quoted fare minus the stops surcharge: the server adds it back', async () => {
    mockRpc.mockImplementation(async (fn: string) => fn === 'create_ride_with_stops'
      ? { data: { id: 'ride-9', status: 'searching' }, error: null }
      : { data: null, error: null });
    try {
      await rideService.createRide({
        ...BASE,
        waypoints: [{ sort_order: 1, latitude: 23.1225, longitude: -82.3866, address: 'Plaza' }],
      });
      expect(mockRpc).toHaveBeenCalledWith('create_ride_with_stops', expect.objectContaining({
        p_ride: expect.objectContaining({ estimated_fare_cup: 7484, estimated_fare_trc: 7484 }),
      }));
    } finally {
      mockRpc.mockReset();
    }
  });

  it('ignores the surcharge when the ride has no stops', async () => {
    const rideInsert = captureRideInsert();
    await rideService.createRide(BASE);
    expect(rideInsert).toHaveBeenCalledWith(expect.objectContaining({ estimated_fare_cup: 9000 }));
  });
});

// ============================================================
// getMySignupPromotion (00665)
// ============================================================

describe('rideService.getMySignupPromotion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // clearAllMocks leaves queued "once" values; drop them so nothing leaks in or out.
    mockRpc.mockReset();
  });

  it('reads the linked promotion of the code the user registered with', async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{
        code: 'MOTO20', type: 'percentage_discount', discount_percent: 20, discount_fixed_cup: null,
        first_ride_only: true, valid_until: null, signup_code: 'MOTORENKO',
      }],
      error: null,
    });

    const promo = await rideService.getMySignupPromotion();

    expect(mockRpc).toHaveBeenCalledWith('get_my_signup_promotion');
    expect(promo).toEqual({
      code: 'MOTO20', type: 'percentage_discount', discountPercent: 20, discountFixedCup: null,
      firstRideOnly: true, validUntil: null, signupCode: 'MOTORENKO',
    });
  });

  it('turns numeric strings into numbers', async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{
        code: 'MENOS500', type: 'fixed_discount', discount_percent: null, discount_fixed_cup: '500',
        first_ride_only: false, valid_until: '2026-12-31T00:00:00Z', signup_code: 'BOLSAS-VEDADO',
      }],
      error: null,
    });

    const promo = await rideService.getMySignupPromotion();

    expect(promo?.discountFixedCup).toBe(500);
    expect(promo?.validUntil).toBe('2026-12-31T00:00:00Z');
  });

  it('is null when there is no linked promotion', async () => {
    mockRpc.mockResolvedValueOnce({ data: [], error: null });
    expect(await rideService.getMySignupPromotion()).toBeNull();
  });

  it('is null before migration 00665 (function missing)', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    expect(await rideService.getMySignupPromotion()).toBeNull();
  });

  it('is null on any other error object, without throwing', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'permission denied' } });
    expect(await rideService.getMySignupPromotion()).toBeNull();
  });

  it('is null when the call itself rejects, without throwing', async () => {
    mockRpc.mockRejectedValueOnce(new Error('network'));
    expect(await rideService.getMySignupPromotion()).toBeNull();
  });

  it('keeps fractional percentages and treats a null first_ride_only as false', async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{
        code: 'DOCE', type: 'percentage_discount', discount_percent: '12.50', discount_fixed_cup: null,
        first_ride_only: null, valid_until: null, signup_code: 'MOTORENKO',
      }],
      error: null,
    });

    const promo = await rideService.getMySignupPromotion();

    expect(promo?.discountPercent).toBe(12.5);
    expect(promo?.discountFixedCup).toBeNull();
    expect(promo?.firstRideOnly).toBe(false);
  });

  it('is null when the row has no code', async () => {
    mockRpc.mockResolvedValueOnce({ data: [{ type: 'fixed_discount', signup_code: 'X' }], error: null });
    expect(await rideService.getMySignupPromotion()).toBeNull();
  });

  it('is null when the data is not an array', async () => {
    mockRpc.mockResolvedValueOnce({ data: {}, error: null });
    expect(await rideService.getMySignupPromotion()).toBeNull();
  });

  describe('logging', () => {
    let warn: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
      warn.mockRestore();
    });

    it('logs an unexpected error', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'permission denied' } });
      expect(await rideService.getMySignupPromotion()).toBeNull();
      expect(warn).toHaveBeenCalledWith('get_my_signup_promotion_failed', { error: 'permission denied' });
    });

    it('stays silent while the function does not exist yet (PGRST202)', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
      expect(await rideService.getMySignupPromotion()).toBeNull();
      expect(warn).not.toHaveBeenCalled();
    });

    it('stays silent for a missing-function message without the PGRST202 code', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { code: '42883', message: 'Could not find the function public.get_my_signup_promotion' },
      });
      expect(await rideService.getMySignupPromotion()).toBeNull();
      expect(warn).not.toHaveBeenCalled();
    });
  });
});

// The app puts the home's promotion in the booking only when the server says the rider has none of
// their own (TG-84): a read that failed is not an answer.
describe('rideService.readMySignupPromotion', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.clearAllMocks();
    mockRpc.mockReset();
    warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
  });
  afterEach(() => { warn.mockRestore(); });

  it.each([
    ['no rows', { data: [], error: null }],
    ['the function missing', { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }],
  ])('is null when the server has none: %s', async (_, answer) => {
    mockRpc.mockResolvedValueOnce(answer);
    expect(await rideService.readMySignupPromotion()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ['an error', { data: null, error: { code: 'XX000', message: 'temporary outage' } }],
    ['no body', { data: null, error: null }],
    ['an answer that is no list', { data: {}, error: null }],
    ['a row without its code', { data: [{ type: 'fixed_discount', signup_code: 'X' }], error: null }],
    ['a blank code', { data: [{ code: '   ', type: 'fixed_discount', signup_code: 'X' }], error: null }],
    ['a code that is a number', { data: [{ code: 12, type: 'fixed_discount', signup_code: 'X' }], error: null }],
    ['a code that is an object', { data: [{ code: { a: 1 }, type: 'fixed_discount', signup_code: 'X' }], error: null }],
    ['another function missing', { data: null, error: { code: 'XX000', message: 'Could not find the function public.other()' } }],
  ])('throws when it could not be read: %s', async (_, answer) => {
    mockRpc.mockResolvedValueOnce(answer);
    await expect(rideService.readMySignupPromotion()).rejects.toBeTruthy();
  });

  it('throws when the call itself fails', async () => {
    mockRpc.mockRejectedValueOnce(new Error('network'));
    await expect(rideService.readMySignupPromotion()).rejects.toThrow('network');
  });

  it('reads the promotion', async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{
        code: 'SIGN25', type: 'percentage_discount', discount_percent: 25, discount_fixed_cup: null,
        first_ride_only: true, valid_until: null, signup_code: 'VIGO',
      }],
      error: null,
    });
    expect(await rideService.readMySignupPromotion()).toMatchObject({ code: 'SIGN25', signupCode: 'VIGO' });
  });
});

describe('rideService.respondRideFinish (00697)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRpc.mockReset();
  });
  afterEach(() => {
    mockRpc.mockReset();
  });

  it('calls rider_respond_ride_finish and returns the answer', async () => {
    mockRpc.mockResolvedValueOnce({ data: { status: 'confirmed' }, error: null });

    await expect(rideService.respondRideFinish('r-1', true)).resolves.toBe('confirmed');
    expect(mockRpc).toHaveBeenCalledWith('rider_respond_ride_finish', { p_ride_id: 'r-1', p_confirm: true });
  });

  it('returns rejected when the passenger says no', async () => {
    mockRpc.mockResolvedValueOnce({ data: { status: 'rejected' }, error: null });

    await expect(rideService.respondRideFinish('r-1', false)).resolves.toBe('rejected');
    expect(mockRpc).toHaveBeenCalledWith('rider_respond_ride_finish', { p_ride_id: 'r-1', p_confirm: false });
  });

  it('maps an error answer to an AppError', async () => {
    mockRpc.mockResolvedValueOnce({ data: { error: 'no_request' }, error: null });

    await expect(rideService.respondRideFinish('r-1', false)).rejects.toMatchObject({
      name: 'AppError', code: 'FINISH_RESPONSE_NO_REQUEST',
    });
  });

  it('throws the PostgREST error as is', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } });

    const err = await rideService.respondRideFinish('r-1', true).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(AppError);
    expect((err as Error).message).toBe('Failed to fetch');
  });

  it('turns a deadlock (40P01) into FINISH_RESPONSE_RETRY so the app can say "try again"', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '40P01', message: 'deadlock detected' } });

    await expect(rideService.respondRideFinish('r-1', true)).rejects.toMatchObject({
      name: 'AppError', code: 'FINISH_RESPONSE_RETRY', statusCode: 409,
    });
  });
});

describe('rideService.getRideWithDriver — the vehicle of the ride (00713)', () => {
  const RIDE_ID = UUID.RIDE_1;
  const DRIVER_ID = UUID.DRIVER_1;
  const AUTO_ID = 'c0000000-0000-4000-8000-000000000002';
  const baseRide = {
    id: RIDE_ID,
    customer_id: UUID.USER_1,
    driver_id: DRIVER_ID,
    status: 'accepted',
    pickup_lat: 23.1352,
    pickup_lng: -82.3597,
    dropoff_lat: 23.143,
    dropoff_lng: -82.383,
  };
  const vehicleRow = {
    make: 'Lada', model: '2107', color: 'Blanco', plate_number: 'A222222', photo_url: null, year: 1990,
  };

  function wire(ride: Record<string, unknown>) {
    const rideChain = createMockQueryChain({ data: ride, error: null });
    const vehicleChain = createMockQueryChain({ data: vehicleRow, error: null });
    const emptyChain = createMockQueryChain({ data: null, error: null });
    mockFrom.mockImplementation(((table: string) =>
      table === 'rides' ? rideChain : table === 'vehicles' ? vehicleChain : emptyChain) as never);
    mockRpc.mockImplementation(((fn: string) =>
      createMockQueryChain(fn === 'get_assigned_driver_info'
        ? { data: [{ user_id: UUID.USER_2, rating_avg: 4.8, total_rides_completed: 10 }], error: null }
        : { data: null, error: null })) as never);
    return { vehicleChain };
  }

  afterEach(() => {
    mockRpc.mockReset();
    mockFrom.mockImplementation(() => createMockQueryChain());
  });

  it('reads the vehicle the ride records, not any active vehicle of the driver', async () => {
    const { vehicleChain } = wire({ ...baseRide, vehicle_id: AUTO_ID });
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(vehicleChain.eq).toHaveBeenCalledWith('id', AUTO_ID);
    expect(vehicleChain.eq).not.toHaveBeenCalledWith('driver_id', DRIVER_ID);
    expect(result?.vehicle_plate).toBe('A222222');
  });

  it('shows no vehicle when the ride records none', async () => {
    const { vehicleChain } = wire({ ...baseRide, vehicle_id: null });
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(vehicleChain.maybeSingle).not.toHaveBeenCalled();
    expect(result?.vehicle_plate).toBeNull();
  });

  it('falls back to the driver active vehicle before 00713 (no vehicle_id column)', async () => {
    const { vehicleChain } = wire({ ...baseRide });
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(vehicleChain.eq).toHaveBeenCalledWith('driver_id', DRIVER_ID);
    expect(vehicleChain.eq).toHaveBeenCalledWith('is_active', true);
    expect(result?.vehicle_plate).toBe('A222222');
  });
});

describe('rideService.getRideWithDriver — the driver of a finished ride older than a day (TG-149)', () => {
  const RIDE_ID = UUID.RIDE_1;
  const baseRide = {
    id: RIDE_ID,
    customer_id: UUID.USER_1,
    driver_id: UUID.DRIVER_1,
    status: 'completed',
    created_at: '2026-11-01T12:00:00Z',
    pickup_lat: 23.1352,
    pickup_lng: -82.3597,
    dropoff_lat: 23.143,
    dropoff_lng: -82.383,
  };
  type RpcAnswer = { data: unknown; error: unknown; status?: number } | 'throw';

  // get_assigned_driver_info answers [] (the ride is older than its 24-hour window) unless told
  // otherwise; get_finished_ride_driver answers `finished`.
  function wire(ride: Record<string, unknown>, finished: RpcAnswer, assigned: unknown[] = []) {
    const rideChain = createMockQueryChain({ data: ride, error: null });
    const vehicleChain = createMockQueryChain({
      data: { make: 'Lada', model: '2107', color: 'Blanco', plate_number: 'A222222', photo_url: null, year: 1990 },
      error: null,
    });
    const emptyChain = createMockQueryChain({ data: null, error: null });
    mockFrom.mockImplementation(((table: string) =>
      table === 'rides' ? rideChain : table === 'vehicles' ? vehicleChain : emptyChain) as never);
    mockRpc.mockImplementation(((fn: string) => {
      if (fn === 'get_assigned_driver_info') return createMockQueryChain({ data: assigned, error: null });
      if (fn === 'get_finished_ride_driver') {
        if (finished === 'throw') throw new Error('Failed to fetch');
        return createMockQueryChain(finished);
      }
      return createMockQueryChain({ data: null, error: null });
    }) as never);
    return { vehicleChain };
  }
  const rpcNames = () => mockRpc.mock.calls.map((c) => c[0]);
  const DRIVER_ROW = { driver_user_id: UUID.USER_2, driver_display_name: 'Carlos H.' };

  afterEach(() => {
    mockRpc.mockReset();
    mockFrom.mockImplementation(() => createMockQueryChain());
    vi.restoreAllMocks();
  });

  it('gives the rider the driver id and first name + initial of her completed ride', async () => {
    const { vehicleChain } = wire(baseRide, { data: [DRIVER_ROW], error: null });
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(mockRpc).toHaveBeenCalledWith('get_finished_ride_driver', { p_ride_id: RIDE_ID });
    expect(result?.driver_user_id).toBe(UUID.USER_2);
    expect(result?.driver_name).toBe('Carlos H.');
    // Only what rating, lost items and blocking need: no phone, rating, avatar or vehicle.
    expect(result?.driver_phone).toBeNull();
    expect(result?.driver_masked_phone).toBeNull();
    expect(result?.driver_rating).toBeNull();
    expect(result?.driver_avatar_url).toBeNull();
    expect(result?.vehicle_plate).toBeNull();
    expect(vehicleChain.maybeSingle).not.toHaveBeenCalled();
    expect(rpcNames()).not.toContain('get_ride_contact_info');
    expect(rpcNames()).not.toContain('get_ride_party_profiles');
  });

  it('does the same for a disputed ride', async () => {
    wire({ ...baseRide, status: 'disputed' }, { data: [DRIVER_ROW], error: null });
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(result?.driver_user_id).toBe(UUID.USER_2);
    expect(result?.driver_name).toBe('Carlos H.');
  });

  it.each(['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination', 'canceled'])('resolves safe identity for an assigned %s ride', async (status) => {
    wire({ ...baseRide, status }, { data: [DRIVER_ROW], error: null });
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(rpcNames()).toContain('get_finished_ride_driver');
    expect(result?.driver_user_id).toBe(UUID.USER_2);
    expect(result?.driver_name).toBe('Carlos H.');
    expect(result?.driver_phone).toBeNull();
    expect(result?.vehicle_plate).toBeNull();
  });

  it('keeps the full 24-hour path when get_assigned_driver_info still answers', async () => {
    wire(baseRide, { data: [DRIVER_ROW], error: null },
      [{ user_id: UUID.USER_3, rating_avg: 4.8, total_rides_completed: 10 }]);
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(rpcNames()).not.toContain('get_finished_ride_driver');
    expect(result?.driver_user_id).toBe(UUID.USER_3);
    expect(result?.driver_rating).toBe(4.8);
  });

  it('keeps the id when the driver name has no letter', async () => {
    wire(baseRide, { data: [{ driver_user_id: UUID.USER_2, driver_display_name: null }], error: null });
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(result?.driver_user_id).toBe(UUID.USER_2);
    expect(result?.driver_name).toBeNull();
  });

  it('shows the ride without a driver, silently, before 00734 is applied (PGRST202)', async () => {
    const warn = vi.spyOn(logger, 'warn');
    wire(baseRide, {
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function public.get_finished_ride_driver(p_ride_id) in the schema cache' },
    });
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(result?.id).toBe(RIDE_ID);
    expect(result?.driver_user_id).toBeNull();
    expect(result?.driver_name).toBeNull();
    expect(warn).not.toHaveBeenCalledWith('get_finished_ride_driver_failed', expect.anything());
  });

  it('logs any other error and still shows the ride', async () => {
    const warn = vi.spyOn(logger, 'warn');
    wire(baseRide, { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } });
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(result?.driver_user_id).toBeNull();
    expect(warn).toHaveBeenCalledWith('get_finished_ride_driver_failed', expect.objectContaining({ rideId: RIDE_ID }));
  });

  it('shows the ride when the call itself fails', async () => {
    wire(baseRide, 'throw');
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(result?.id).toBe(RIDE_ID);
    expect(result?.driver_user_id).toBeNull();
  });

  it('ignores an answer without a driver (another rider, a stranger: the function returns nothing)', async () => {
    wire(baseRide, { data: [], error: null });
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(result?.driver_user_id).toBeNull();
    expect(result?.driver_name).toBeNull();
  });

  // TG-170 B2 v6: after 24 hours get_assigned_driver_info legitimately answers [] (00180), so a
  // transient failure of this fallback must leave the identity pending, never a final "no driver".
  it.each<[string, RpcAnswer]>([
    ['the call throws (no network)', 'throw'],
    ['a transport error', { data: null, error: { code: '', message: 'TypeError: Network request failed' } }],
    ['a statement timeout', { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }],
    ['a 503', { data: null, error: { code: 'PGRST001', message: 'Database client error' }, status: 503 }],
  ])('marks the identity pending when the fallback fails transiently: %s', async (_label, answer) => {
    wire(baseRide, answer);
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(result?.driver_user_id).toBeNull();
    expect(result?.detail_unresolved).toEqual(expect.arrayContaining(['driver', 'profile']));
  });

  it.each<[string, RpcAnswer]>([
    ['a legitimate empty answer', { data: [], error: null }],
    ['permission denied', { data: null, error: { code: '42501', message: 'permission denied for function get_finished_ride_driver' } }],
    ['a missing function (PGRST202)', { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.get_finished_ride_driver(p_ride_id) in the schema cache' } }],
  ])('keeps the answer final for %s', async (_label, answer) => {
    wire(baseRide, answer);
    const result = await rideService.getRideWithDriver(RIDE_ID);
    expect(result?.driver_user_id).toBeNull();
    expect(result?.detail_unresolved).toBeUndefined();
  });

  it('a pending identity resolves on the next read once the fallback answers', async () => {
    wire(baseRide, 'throw');
    const first = await rideService.getRideWithDriver(RIDE_ID);
    expect(first?.detail_unresolved).toContain('driver');
    wire(baseRide, { data: [DRIVER_ROW], error: null });
    const second = await rideService.getRideWithDriver(RIDE_ID);
    expect(second?.driver_user_id).toBe(UUID.USER_2);
    expect(second?.detail_unresolved).toBeUndefined();
  });
});

describe('rideService.getReceiptData: only a charged ride has a receipt (TG-123)', () => {
  afterEach(() => {
    mockFrom.mockImplementation(() => createMockQueryChain());
  });

  it.each(['canceled', 'searching', 'in_progress'])('refuses a %s ride instead of printing its estimate', async (status) => {
    const chain = createMockQueryChain({
      data: { id: UUID.RIDE_1, status, final_fare_cup: null, estimated_fare_cup: 6384, created_at: '2026-11-27T11:50:00Z' },
      error: null,
    });
    mockFrom.mockImplementation((() => chain) as never);
    await expect(rideService.getReceiptData(UUID.RIDE_1, 'passenger')).rejects.toThrow('RIDE_NOT_CHARGED');
  });
});

describe('rideService.getReceiptData — plate of the ride vehicle (00713)', () => {
  const AUTO_ID = 'c0000000-0000-4000-8000-000000000002';
  const ride = {
    id: UUID.RIDE_1, status: 'completed', customer_id: UUID.USER_1, driver_id: UUID.DRIVER_1, service_type: 'auto_standard',
    payment_method: 'cash', pickup_address: 'A', dropoff_address: 'B', final_fare_cup: 1000,
    estimated_fare_cup: 1000, final_fare_trc: 1000, estimated_fare_trc: 1000, discount_amount_cup: 0,
    surge_multiplier: 1, tip_amount: 0, exchange_rate_usd_cup: null, actual_distance_m: 1000,
    estimated_distance_m: 1000, actual_duration_s: 300, estimated_duration_s: 300,
    completed_at: '2026-11-27T12:00:00Z', created_at: '2026-11-27T11:50:00Z',
  };

  function wire(rideVehicle: { data: unknown; error: unknown }) {
    const rideChain = createMockQueryChain({ data: ride, error: null });
    const rideVehicleChain = createMockQueryChain(rideVehicle);
    const vehicleChain = createMockQueryChain({ data: { plate_number: 'A222222' }, error: null });
    const profileChain = createMockQueryChain({
      data: { user_id: UUID.USER_2, vehicles: [{ plate_number: 'M111111' }] }, error: null,
    });
    const emptyChain = createMockQueryChain({ data: null, error: null });
    let rideCalls = 0;
    mockFrom.mockImplementation(((table: string) => {
      if (table === 'rides') return rideCalls++ === 0 ? rideChain : rideVehicleChain;
      if (table === 'vehicles') return vehicleChain;
      if (table === 'driver_profiles') return profileChain;
      return emptyChain;
    }) as never);
    return { vehicleChain };
  }

  afterEach(() => {
    mockFrom.mockImplementation(() => createMockQueryChain());
  });

  async function passengerPlate() {
    const data = await rideService.getReceiptData(UUID.RIDE_1, 'passenger');
    assert(data.variant === 'passenger');
    return data.vehiclePlate;
  }

  it('prints the plate of the vehicle the ride records', async () => {
    const { vehicleChain } = wire({ data: { vehicle_id: AUTO_ID }, error: null });
    expect(await passengerPlate()).toBe('A222222');
    expect(vehicleChain.eq).toHaveBeenCalledWith('id', AUTO_ID);
  });

  it('prints no plate when the ride records no vehicle', async () => {
    wire({ data: { vehicle_id: null }, error: null });
    expect(await passengerPlate()).toBeNull();
  });

  it('falls back to the driver vehicle before 00713 (the column does not exist)', async () => {
    wire({ data: null, error: { code: '42703', message: 'column rides.vehicle_id does not exist' } });
    expect(await passengerPlate()).toBe('M111111');
  });

  it('prints no plate on any other error, never the driver vehicle', async () => {
    wire({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } });
    expect(await passengerPlate()).toBeNull();
  });
});

// QA R9-04: since 2026-11-01 many phones in Cuba have their clock set an hour ahead by hand.
// Which scheduled rides are still due is decided by the database's own clock, never the phone's:
// with the phone's time as the limit, a ride due in 30 minutes left VIAJES PROGRAMADOS.
describe('rideService.getScheduledRides (R9-04 and 00739: the server says whether the search opened)', () => {
  // The list holds the rides whose search the server has not opened (scheduled_notified false). It
  // sends no time worked out on the phone: a phone an hour ahead hid the next hour's rides (R9-04).
  function scheduledChain(rows: Array<{ id: string; status: string; scheduled_notified: boolean }>) {
    const chain = createMockQueryChain();
    const filters: Array<[string, unknown]> = [];
    chain.eq.mockImplementation((column: string, value: unknown) => {
      filters.push([column, value]);
      return chain;
    });
    chain.then.mockImplementation((resolve: (v: unknown) => unknown) =>
      resolve({
        data: rows.filter((r) => filters.every(([c, v]) => !(c in r) || (r as Record<string, unknown>)[c] === v)),
        error: null,
      }));
    return { chain, filters };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resetServerClock();
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    resetServerClock();
    vi.useRealTimers();
  });

  it.each([
    ['an hour ahead', 60 * 60 * 1000],
    ['an hour behind', -60 * 60 * 1000],
  ])('lists the rides still waiting for their search, with the phone %s', async (_case, skewMs) => {
    vi.setSystemTime(Date.parse('2026-12-04T05:27:00Z') + skewMs);
    const { chain } = scheduledChain([
      { id: 'next-ride', status: 'searching', scheduled_notified: false },
      { id: 'opened', status: 'searching', scheduled_notified: true },
      { id: 'taken', status: 'accepted', scheduled_notified: false },
    ]);
    mockFrom.mockImplementation(() => chain);

    const rides = await rideService.getScheduledRides('user-1');

    expect(rides.map((r) => r.id)).toEqual(['next-ride']);
  });

  it('sends no time limit at all', async () => {
    const { chain, filters } = scheduledChain([]);
    mockFrom.mockImplementation(() => chain);

    await rideService.getScheduledRides('user-1');

    expect(filters).toContainEqual(['scheduled_notified', false]);
    expect(chain.gt).not.toHaveBeenCalled();
    expect(chain.gte).not.toHaveBeenCalled();
    expect(chain.lt).not.toHaveBeenCalled();
    expect(chain.lte).not.toHaveBeenCalled();
  });
});


describe('TG-507 checked cancellation', () => {
  const version = { status: 'accepted' as const, driver_id: 'driver-a', driver_redispatch_at: null };
  const impact = { rating_penalized: false, is_grace: true, cancel_count_24h: 0,
    rating_value: null, stars_before: 4.8, stars_after: 4.8 };
  const submit = () => rideService.cancelRideWithImpact('ride-1', 'other', version, impact);
  beforeEach(() => mockRpc.mockReset());

  // A lost answer does not say whether the ride was canceled: the ride does, and nobody cancels twice to know.
  it.each([
    ['a refusal of ours', new AppError('closed', 'RIDE_ALREADY_CLOSED', 409), true],
    ['a refusal of the database', { code: '42501', message: 'permission denied' }, true],
    ['no answer', { code: '', message: 'TypeError: Network request failed' }, false],
    ['no connection', new NetworkError(), false],
    ['a connection lost halfway', { code: '08006', message: 'connection failure' }, false],
    ['an answer that does not say', new Error('Incomplete cancellation outcome'), false],
  ])('after %s, asks the ride only when it is not known', async (_name, err, refused) => {
    const ride = { id: 'ride-1', status: 'canceled', canceled_by: 'user-1' };
    const read = vi.spyOn(rideService, 'getRideById').mockResolvedValue(ride as never);
    try {
      await expect(rideService.readAfterCancelError('ride-1', 'user-1', err)).resolves.toEqual({ refused, ride: refused ? null : ride });
      expect(read).toHaveBeenCalledTimes(refused ? 0 : 1);
      read.mockRejectedValue(new Error('offline'));
      await expect(rideService.readAfterCancelError('ride-1', 'user-1', err)).resolves.toEqual({ refused, ride: null });
      expect(mockRpc).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
  });

  it('keeps the ride version and reports a new consequence without retrying', async () => {
    const changedImpact = { ...impact, rating_penalized: true, is_grace: false, stars_after: 4.5 };
    mockRpc.mockResolvedValueOnce({ data: { error: 'ride_cancel_impact_changed', ...changedImpact }, error: null });
    await expect(submit()).resolves.toEqual({ changedImpact });
    expect(mockRpc).toHaveBeenCalledExactlyOnceWith('cancel_ride_with_impact', {
      p_ride_id: 'ride-1', p_reason: 'other', p_expected_status: 'accepted',
      p_expected_driver_id: 'driver-a', p_expected_driver_redispatch_at: null,
      p_expected_penalized: false, p_expected_stars_before: 4.8, p_expected_stars_after: 4.8,
    });
  });

  it.each(['PGRST202', '42883'])('without 00871 (%s) it cancels as before, once the impact was read again', async code => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code, message: 'could not find public.cancel_ride_with_impact' } })
      .mockResolvedValueOnce({ data: impact, error: null })
      .mockResolvedValueOnce({ data: { success: true, ...impact }, error: null });
    await expect(submit()).resolves.toMatchObject({ ratingImpact: { rating_penalized: false } });
    expect(mockRpc.mock.calls.map(([name]) => name))
      .toEqual(['cancel_ride_with_impact', 'preview_cancellation_rating_impact', 'cancel_ride']);
    expect(mockRpc.mock.calls[2]?.[1]).toMatchObject({ p_expected_status: 'accepted', p_expected_driver_id: 'driver-a' });
  });

  it('without 00871 it cancels nothing when the impact is another one, or cannot be read', async () => {
    const missing = { data: null, error: { code: 'PGRST202', message: 'could not find public.cancel_ride_with_impact' } };
    mockRpc.mockResolvedValueOnce(missing)
      .mockResolvedValueOnce({ data: { ...impact, rating_penalized: true, stars_after: 4.5 }, error: null });
    await expect(submit()).resolves.toMatchObject({ changedImpact: { rating_penalized: true, stars_after: 4.5 } });
    mockRpc.mockResolvedValueOnce(missing).mockResolvedValueOnce({ data: {}, error: null });
    await expect(submit()).rejects.toMatchObject({ code: 'PGRST202' });
    expect(mockRpc.mock.calls.some(([name]) => name === 'cancel_ride')).toBe(false);
  });

  it.each(['42501', 'timeout'])('never uses an unchecked fallback on %s', async code => {
    const error = { code, message: 'could not find cancel_ride_with_impact p_expected_status' };
    mockRpc.mockResolvedValueOnce({ data: null, error });
    await expect(submit()).rejects.toMatchObject({ code });
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  it.each([{}, { success: true }, { error: 'ride_cancel_impact_changed' }])('rejects incomplete data %j', async data => {
    mockRpc.mockResolvedValueOnce({ data, error: null });
    await expect(submit()).rejects.toThrow();
  });
});

describe('TG-65 passenger cancellation version', () => {
  const expected = Object.freeze({ status: 'accepted' as const, driver_id: 'driver-a', driver_redispatch_at: null });
  beforeEach(() => mockRpc.mockReset());
  it('sends all five named fields, including explicit nulls', async () => {
    mockRpc.mockResolvedValueOnce({ data: { success: true }, error: null });
    await rideService.cancelRide('ride-1', undefined, 'changed_plans', expected);
    expect(mockRpc).toHaveBeenCalledExactlyOnceWith('cancel_ride', {
      p_ride_id: 'ride-1', p_reason: 'changed_plans', p_expected_status: 'accepted',
      p_expected_driver_id: 'driver-a', p_expected_driver_redispatch_at: null,
    });
  });
  it('passes the server timestamp unchanged for an unassigned search', async () => {
    mockRpc.mockResolvedValueOnce({ data: { success: true }, error: null });
    await rideService.cancelRide('ride-1', undefined, undefined, {
      status: 'searching', driver_id: null, driver_redispatch_at: '2026-12-12T18:30:00.123456+00:00',
    });
    expect(mockRpc.mock.calls[0]?.[1]).toMatchObject({ p_expected_driver_id: null,
      p_expected_driver_redispatch_at: '2026-12-12T18:30:00.123456+00:00' });
  });
  it('throws a typed conflict and never falls back or retries', async () => {
    mockRpc.mockResolvedValueOnce({ data: { error: 'ride_cancel_version_changed', status: 'searching',
      driver_id: null, driver_redispatch_at: '2026-12-12T18:30:00Z', redispatched: true }, error: null });
    await expect(rideService.cancelRide('ride-1', undefined, 'other', expected))
      .rejects.toMatchObject({ code: 'RIDE_CANCEL_VERSION_CHANGED', statusCode: 409 });
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });
  it('falls back once only when the five-argument overload is explicitly missing', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message:
      'Could not find the function public.cancel_ride(p_expected_driver_id, p_expected_driver_redispatch_at, p_expected_status, p_reason, p_ride_id) in the schema cache' } })
      .mockResolvedValueOnce({ data: { success: true }, error: null });
    await rideService.cancelRide('ride-1', undefined, 'other', expected);
    expect(mockRpc).toHaveBeenCalledTimes(2);
    expect(mockRpc).toHaveBeenLastCalledWith('cancel_ride', { p_ride_id: 'ride-1', p_reason: 'other' });
  });
  it.each([{ code: 'PGRST000', message: 'Connection lost' }, { code: '42501', message: 'Forbidden' },
    { code: 'PGRST202', message: 'Could not find some unrelated function' }])('never retries an uncertain or unrelated error %j', async (error) => {
    mockRpc.mockResolvedValueOnce({ data: null, error });
    await expect(rideService.cancelRide('ride-1', undefined, 'other', expected)).rejects.toEqual(error);
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });
});


describe('TG-65 optional notice readers', () => {
  it.each(['getActiveRide', 'getRideWithDriver'] as const)('%s preserves the redispatch timestamp in the guest-safe projection', async (reader) => {
    const chain = createMockQueryChain({ data: { id: 'ride-1', status: 'searching', driver_id: null,
      driver_redispatch_at: '2026-12-12T18:30:00.123456+00:00', pickup_lat: 23.13, pickup_lng: -82.36 }, error: null });
    mockFrom.mockReturnValue(chain);
    const result = await rideService[reader]('ride-1');
    expect(result?.driver_redispatch_at).toBe('2026-12-12T18:30:00.123456+00:00');
    const columns = (chain.select.mock.calls[0][0] as string).split(',').map((column) => column.trim());
    expect(columns).toContain('driver_redispatch_at');
    expect(columns).toContain('requester_rides_along');
    expect(columns).not.toContain('*');
    expect(columns).not.toContain('passenger_name');
    expect(columns).not.toContain('passenger_phone');
  });
});


describe('TG-167 server-owned booking rate', () => {
  const params = {
    service_type: 'moto_standard' as const, payment_method: 'cash' as const,
    pickup_latitude: 23.1352, pickup_longitude: -82.3599, pickup_address: 'Capitolio',
    dropoff_latitude: 23.1375, dropoff_longitude: -82.3964, dropoff_address: 'Hotel Nacional',
    estimated_fare_cup: 2000, base_fare_cup: 1000, per_km_rate_cup: 200, per_minute_rate_cup: 10,
  };
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  });
  it.each([970, null])('all insert paths omit FX and snapshot the returned %s', async (rate) => {
    const writes: Array<{ table: string; row: Record<string, unknown> }> = [];
    const rpcRows: Record<string, unknown>[] = [];
    const returned = { id: 'ride-fx', customer_id: 'user-1', service_type: 'moto_standard',
      status: 'searching', exchange_rate_usd_cup: rate, estimated_fare_cup: 2000 };
    mockFrom.mockImplementation((table = '') => {
      const chain = createMockQueryChain();
      chain.insert.mockImplementation((row: Record<string, unknown>) => { writes.push({ table, row }); return chain; });
      chain.single.mockResolvedValue({ data: returned, error: null });
      return chain;
    });
    mockRpc.mockImplementation(async (name: string, args: { p_ride: Record<string, unknown> }) => {
      if (name.startsWith('create_ride_with_')) {
        rpcRows.push(args.p_ride);
        return { data: returned, error: null };
      }
      return { data: null, error: null };
    });
    for (const extra of [{}, { waypoints: [{ sort_order: 0, latitude: 23.136, longitude: -82.37, address: 'Parada' }] },
      { ride_mode: 'cargo' as const, delivery_details: { package_description: 'Sobre', recipient_name: 'Prueba', recipient_phone: '+5350000100', client_accompanies: false } }]) {
      const ride = await rideService.createRide({ ...params, ...extra });
      expect(ride.exchange_rate_usd_cup).toBe(rate);
    }
    expect(rpcRows).toHaveLength(2);
    for (const row of [...rpcRows, ...writes.filter((w) => w.table === 'rides').map((w) => w.row)]) {
      expect(row).not.toHaveProperty('exchange_rate_usd_cup');
    }
    const snapshots = writes.filter((w) => w.table === 'ride_pricing_snapshots');
    expect(snapshots).toHaveLength(3);
    snapshots.forEach(({ row }) => expect(row).toMatchObject({ exchange_rate_usd_cup: rate, base_fare: 1000, per_km_rate: 200, per_minute_rate: 10, total: 2000 }));
    expect(exchangeRateService.getUsdCupRate).not.toHaveBeenCalled();
    expect(exchangeRateService.getConfirmedUsdCupRate).not.toHaveBeenCalled();
  });
});


describe('TG-167 cold booking and compatibility retries', () => {
  const params = { service_type: 'moto_standard' as const, payment_method: 'cash' as const,
    pickup_latitude: 23.1352, pickup_longitude: -82.3599, pickup_address: 'Capitolio',
    dropoff_latitude: 23.1375, dropoff_longitude: -82.3964, dropoff_address: 'Hotel Nacional', estimated_fare_cup: 2000 };
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  });
  it('a never-resolving legacy read cannot hold a cold-start booking', async () => {
    vi.useFakeTimers();
    vi.mocked(exchangeRateService.getUsdCupRate).mockImplementationOnce(() => new Promise(() => {}));
    mockFrom.mockImplementation(() => createMockQueryChain({ data: { id: 'cold', exchange_rate_usd_cup: null }, error: null }));
    const pending = Promise.race([rideService.createRide(params), new Promise<null>((resolve) => setTimeout(() => resolve(null), 100))]);
    try {
      await vi.advanceTimersByTimeAsync(100);
      expect(await pending).toMatchObject({ id: 'cold', exchange_rate_usd_cup: null });
      expect(exchangeRateService.getUsdCupRate).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      vi.mocked(exchangeRateService.getUsdCupRate).mockReset().mockResolvedValue(300);
    }
  });
  it('missing RPC and missing notes retries omit FX in every body', async () => {
    const bodies: Record<string, unknown>[] = [];
    const chain = createMockQueryChain({ data: { id: 'old', exchange_rate_usd_cup: null }, error: null });
    chain.insert.mockImplementation((row: Record<string, unknown>) => { bodies.push(row); return chain; });
    chain.single.mockResolvedValueOnce({ data: null, error: { code: 'PGRST204', message: "Could not find the 'pickup_notes' column of 'rides' in the schema cache" } });
    mockFrom.mockReturnValue(chain);
    mockRpc.mockImplementation(async (name: string, args: { p_ride?: Record<string, unknown> }) => {
      if (args?.p_ride) bodies.push(args.p_ride);
      return { data: null, error: name === 'create_ride_with_stops' ? { code: 'PGRST202', message: 'Could not find the function' } : null };
    });
    await rideService.createRide({ ...params, pickup_notes: 'Test note', waypoints: [{ sort_order: 0, latitude: 23.136, longitude: -82.37, address: 'Test stop' }] });
    // The RPC, two direct inserts, then the stop. Each ride body must be rate-free.
    expect(bodies.length).toBeGreaterThanOrEqual(4);
    bodies.forEach((body) => expect(body).not.toHaveProperty('exchange_rate_usd_cup'));
    expect(exchangeRateService.getUsdCupRate).not.toHaveBeenCalled();
  });
});

describe('TG-503 quote cache after a clock correction', () => {
  const start = Date.UTC(2026, 11, 28, 14);
  const trip = {
    service_type: 'triciclo_basico' as const, pickup_lat: 23.1352, pickup_lng: -82.3599,
    dropoff_lat: 23.1375, dropoff_lng: -82.3964,
  };
  let service: typeof rideService;
  let multiplier: number;
  const weather = vi.fn(() => ({ data: multiplier, error: null }));
  const zones = vi.fn<() => Promise<unknown>>();
  const quote = async (pickup = trip.pickup_lat) =>
    (await service.getLocalFareEstimate({ ...trip, pickup_lat: pickup })).estimated_fare_cup;
  const routesFrom = (lat: number) => mockFetchRoute.mock.calls.filter(([from]) => from.lat === lat).length;

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    ({ rideService: service } = await import('../ride.service'));
    vi.useFakeTimers({ toFake: ['Date'], now: start });
    const chain = createMockQueryChain({ data: [], error: null });
    chain.single.mockResolvedValue({ data: {
      ...TRICICLO_CONFIG, base_fare_cup: 0, per_km_rate_cup: 0, per_minute_rate_cup: 0,
    }, error: null });
    chain.maybeSingle.mockResolvedValue({ data: null, error: null });
    mockFrom.mockImplementation(() => chain);
    const priorRoute = mockFetchRoute.getMockImplementation();
    mockFetchRoute.mockResolvedValue({ distance_m: 4000, duration_s: 300, geometry: [] });
    multiplier = 1;
    zones.mockReset().mockResolvedValue({ data: [], error: null });
    mockRpc.mockImplementation(async (name: string) => {
      if (name === 'get_weather_surge' || name === 'get_weather_surge_at') return weather();
      if (name === 'get_zone_fare_minimums') return zones();
      return { data: null, error: null };
    });
    return () => {
      vi.useRealTimers();
      mockFrom.mockReset();
      mockFetchRoute.mockReset();
      if (priorRoute) mockFetchRoute.mockImplementation(priorRoute);
      mockRpc.mockReset();
    };
  });

  it('shares the replacement weather read and expires it relative to the corrected clock', async () => {
    expect(await Promise.all([quote(), quote()])).toEqual([3000, 3000]);
    expect(weather).toHaveBeenCalledTimes(1);
    multiplier = 3;
    vi.setSystemTime(start + 19_999);
    expect([await quote(), weather.mock.calls.length]).toEqual([3000, 1]);
    vi.setSystemTime(start + 20_000);
    expect([await quote(), weather.mock.calls.length]).toEqual([9000, 2]);

    multiplier = 1;
    vi.setSystemTime(start + 19_999);
    const [first, second] = await Promise.all([quote(), quote()]);
    expect([first, weather.mock.calls.length]).toEqual([3000, 3]);
    expect(second).toBe(3000);
    vi.setSystemTime(start + 20_000);
    expect([await quote(), weather.mock.calls.length]).toEqual([3000, 3]);
    multiplier = 2;
    vi.setSystemTime(start + 39_999);
    expect([await quote(), weather.mock.calls.length]).toEqual([6000, 4]);
  });

  // Only the synchronous cache lookups see the bad clock. Restore it before
  // the quote uses the server clock to choose a pricing band.
  function quoteWithClock(now: number) {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      return quote();
    } finally {
      clock.mockRestore();
    }
  }

  it.each([NaN, Infinity, -Infinity])('refreshes weather both at and after a clock reading of %s', async (now) => {
    expect(await quote()).toBe(3000);
    multiplier = 3;
    expect(await quoteWithClock(now)).toBe(9000);
    multiplier = 2;
    expect(await quote()).toBe(6000);
    expect(await quote()).toBe(6000);
    expect(weather).toHaveBeenCalledTimes(3);
  });

  it('prunes reads with non-finite ages when the cache is swept', async () => {
    // Leave an unrelated route untouched during the invalid clock sample.
    // Without the sweep it would still be a hit once the clock recovers.
    const other = 23.14;
    for (let i = 0; i < 51; i++) await quote(other + i / 10_000);
    expect(routesFrom(other)).toBe(1);
    await quoteWithClock(NaN);
    await quote(other);
    expect(routesFrom(other)).toBe(2);
  });

  it('keeps the older valid route when a different pickup is dated in the future', async () => {
    const other = 23.14;
    await quote();
    vi.setSystemTime(start + 10);
    await quote(other);
    vi.setSystemTime(start + 9);
    await Promise.all([quote(), quote(other)]);
    expect([routesFrom(trip.pickup_lat), routesFrom(other)]).toEqual([1, 2]);
  });

  it.each([
    { state: 'future', sweep: -1, probe: 0 },
    { state: 'exactly expired', sweep: 20_000, probe: 19_999 },
  ])('prunes the $state route before it can appear fresh again', async ({ sweep, probe }) => {
    await quote();
    vi.setSystemTime(start + sweep);
    const pickups = Array.from({ length: 51 }, (_, i) => 23.14 + i / 10_000);
    for (const lat of pickups) await quote(lat);
    expect(mockFetchRoute).toHaveBeenCalledTimes(52);
    await quote(pickups[0]);
    expect(mockFetchRoute).toHaveBeenCalledTimes(52);
    // Without pruning the original route would be a valid hit at this time.
    vi.setSystemTime(start + probe);
    await quote();
    expect(routesFrom(trip.pickup_lat)).toBe(2);
  });

  it.each([null, 5000])('retains the replacement after a late zone minimum of %s', async (late) => {
    const zone = (minimum: number | null) => ({
      data: minimum === null ? null : [{ service_type: trip.service_type, min_fare_cup: minimum, zone_name: 'Test' }],
      error: null,
    });
    let finish!: (answer: ReturnType<typeof zone>) => void;
    zones.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; })).mockResolvedValueOnce(zone(7000));
    const original = quote();
    vi.setSystemTime(start - 1);
    const replacement = quote();
    expect(zones).toHaveBeenCalledTimes(2);
    expect(await replacement).toBe(7000);
    finish(zone(late));
    expect(await original).toBe(late ?? 3000);
    expect(await quote()).toBe(7000);
    expect(zones).toHaveBeenCalledTimes(2);
  });
});

describe('TG-167 optional quote FX', () => {
  const params = { service_type: 'auto_standard' as const, pickup_lat: 22.9972, pickup_lng: -82.4070,
    dropoff_lat: 23.0017, dropoff_lng: -82.4070, waypoints: [{ lat: 23, lng: -82.41 }] };
  let service: typeof rideService;
  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.useFakeTimers();
    ({ rideService: service } = await import('../ride.service'));
    const config = { ...TRICICLO_CONFIG, slug: 'auto_standard' };
    mockFrom.mockImplementation((table = '') => createMockQueryChain({
      data: table === 'service_type_configs' ? config : table === 'pricing_rules' ? []
        : table === 'trip_insurance_configs' ? INSURANCE_CONFIG : null, error: null,
    }));
    mockRpc.mockImplementation(async (name: string) => ({ data: name === 'get_zone_fare_minimums'
      ? [{ service_type: 'auto_standard', min_fare_cup: 24500, zone_name: 'Aeropuerto' }] : null, error: null }));
    const route = { distance_m: 1000, duration_s: 120, geometry: [] };
    mockFetchRoute.mockResolvedValue(route);
    mockFetchMultiStopRoute.mockResolvedValue({ ...route, distance_m: 1500, duration_s: 180 });
    vi.mocked(exchangeRateService.getConfirmedUsdCupRate).mockReset().mockResolvedValue(970);
  });
  afterEach(() => vi.useRealTimers());
  it.each(['null', 'rejected', 'timeout'] as const)('keeps every CUP/TRC field, stops and zone with %s FX', async (failure) => {
    const withRate = await service.getLocalFareEstimate(params);
    vi.advanceTimersByTime(20_001);
    let resolveLate!: (rate: number) => void;
    const read = vi.mocked(exchangeRateService.getConfirmedUsdCupRate);
    if (failure === 'null') read.mockResolvedValueOnce(null);
    if (failure === 'rejected') read.mockRejectedValueOnce(new Error('offline'));
    if (failure === 'timeout') read.mockReturnValueOnce(new Promise((resolve) => { resolveLate = resolve; }));
    const first = service.getLocalFareEstimate(params);
    const parallel = service.getLocalFareEstimate(params);
    await vi.advanceTimersByTimeAsync(1000);
    const [withoutRate, same] = await Promise.all([first, parallel]);
    expect(withoutRate.exchange_rate_usd_cup).toBeNull();
    expect(same).toEqual(withoutRate);
    const { exchange_rate_usd_cup: _rate, ...amounts } = withRate;
    expect(withoutRate).toEqual({ ...amounts, exchange_rate_usd_cup: null,
      ...(amounts.delivery_estimate && { delivery_estimate: { ...amounts.delivery_estimate, exchange_rate_usd_cup: null } }) });
    expect(withoutRate.insurance_available).toBe(true);
    expect(withoutRate.insurance_premium_cup).toBeGreaterThan(0);
    expect(withoutRate.insurance_premium_trc).toBe(withoutRate.insurance_premium_cup);
    expect(withoutRate.stops_surcharge_cup).toBeGreaterThan(0);
    expect(withoutRate.pricing_zone_name).toBe('Aeropuerto');
    expect(read).toHaveBeenCalledTimes(2);
    if (failure === 'timeout') { resolveLate(520); await vi.advanceTimersByTimeAsync(1); }
    expect(withoutRate.exchange_rate_usd_cup).toBeNull();
    // An unavailable answer is not retained in the 20 second dedupe cache.
    expect((await service.getLocalFareEstimate(params)).exchange_rate_usd_cup).toBe(970);
    expect(read).toHaveBeenCalledTimes(3);
  });
});

describe('rideService.getRideWithDriver — unresolved detail reads (TG-170)', () => {
  const RIDE_ID = UUID.RIDE_1;
  const DRIVER_ID = UUID.DRIVER_1;
  const VEHICLE_ID = 'c0000000-0000-4000-8000-000000000003';
  const baseRide = {
    id: RIDE_ID, customer_id: UUID.USER_1, driver_id: DRIVER_ID, status: 'accepted', vehicle_id: VEHICLE_ID,
    pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.143, dropoff_lng: -82.383,
  };
  const vehicleRow = { make: 'Lada', model: '2107', color: 'Blanco', plate_number: 'A222222', photo_url: null, year: 1990 };
  const NET = { data: null, error: { code: '', message: 'TypeError: Network request failed' }, status: 0 };
  const DOWN = { data: null, error: { code: 'PGRST003', message: 'Timed out acquiring connection' }, status: 504 };
  const DENIED = { data: null, error: { code: '42501', message: 'permission denied' }, status: 403 };
  type Answer = { data: unknown; error: unknown; status?: number };

  function wire(o: { assigned?: Answer; parties?: Answer; contact?: Answer; vehicle?: Answer; finished?: Answer; ride?: Record<string, unknown> } = {}) {
    const rideChain = createMockQueryChain({ data: o.ride ?? baseRide, error: null });
    const vehicleChain = createMockQueryChain((o.vehicle ?? { data: vehicleRow, error: null }) as never);
    // The direct users read is denied to a rider by RLS (PGRST116 from .single()).
    const usersChain = createMockQueryChain({ data: null, error: { code: 'PGRST116', message: 'no rows' } });
    const emptyChain = createMockQueryChain({ data: null, error: null });
    mockFrom.mockImplementation(((table: string) =>
      table === 'rides' ? rideChain : table === 'vehicles' ? vehicleChain : table === 'users' ? usersChain : emptyChain) as never);
    mockRpc.mockImplementation(((fn: string) => {
      if (fn === 'get_assigned_driver_info') {
        return createMockQueryChain((o.assigned ?? { data: [{ user_id: UUID.USER_2, rating_avg: 4.8, total_rides_completed: 10 }], error: null }) as never);
      }
      if (fn === 'get_ride_party_profiles') {
        return createMockQueryChain((o.parties ?? { data: { driver_name: 'Carlos H.', driver_avatar_url: null, driver_rating: 4.8 }, error: null }) as never);
      }
      if (fn === 'get_ride_contact_info') return createMockQueryChain((o.contact ?? { data: null, error: null }) as never);
      if (fn === 'get_finished_ride_driver') return createMockQueryChain((o.finished ?? { data: [], error: null }) as never);
      return createMockQueryChain({ data: null, error: null });
    }) as never);
    return { vehicleChain };
  }
  const unresolved = (r: unknown) => (r as { detail_unresolved?: string[] } | null)?.detail_unresolved;

  afterEach(() => {
    mockRpc.mockReset();
    mockFrom.mockImplementation(() => createMockQueryChain());
  });

  it('a complete read marks nothing unresolved', async () => {
    wire();
    const r = await rideService.getRideWithDriver(RIDE_ID);
    expect(r?.driver_name).toBe('Carlos H.');
    expect(r?.vehicle_plate).toBe('A222222');
    expect(unresolved(r)).toBeUndefined();
  });

  it('marks the vehicle unresolved when its read fails on the network', async () => {
    wire({ vehicle: NET });
    const r = await rideService.getRideWithDriver(RIDE_ID);
    expect(r?.driver_name).toBe('Carlos H.');
    expect(r?.vehicle_plate).toBeNull();
    expect(unresolved(r)).toEqual(['vehicle']);
  });

  it('marks the public profile unresolved on a 5xx from the profile RPC', async () => {
    wire({ parties: DOWN });
    const r = await rideService.getRideWithDriver(RIDE_ID);
    expect(r?.driver_name).toBeNull();
    expect(r?.vehicle_plate).toBe('A222222');
    expect(unresolved(r)).toEqual(['profile', 'contact']);
  });

  it('marks the phone unresolved when its read does not get through, and not when the server has none', async () => {
    wire({ contact: NET });
    expect(unresolved(await rideService.getRideWithDriver(RIDE_ID))).toEqual(['contact']);
    wire({ contact: DENIED });
    expect(unresolved(await rideService.getRideWithDriver(RIDE_ID))).toBeUndefined();
  });

  describe('the ride changes driver while its card is read', () => {
    const SECOND = 'd0000000-0000-4000-8000-00000000000b';
    const party = (driver_id: string, driver_name: string) => ({ data: { driver_id, driver_name, driver_avatar_url: null, driver_rating: 5 }, error: null });

    it('never puts the name of one with the plate of the other: it reads the whole card again', async () => {
      let rides = 0;
      wire({ parties: party(SECOND, 'Beatriz S.'), contact: { data: { rider_phone: null, driver_phone: '+5352222222' }, error: null } });
      const base = mockFrom.getMockImplementation()!;
      const second = { ...baseRide, driver_id: SECOND, vehicle_id: 'c0000000-0000-4000-8000-00000000000b' };
      mockFrom.mockImplementation(((t: string) => {
        if (t === 'rides') return createMockQueryChain({ data: ++rides === 1 ? baseRide : second, error: null });
        if (t === 'vehicles') return createMockQueryChain({ data: rides === 1 ? vehicleRow : { ...vehicleRow, plate_number: 'B111111' }, error: null });
        return base(t);
      }) as never);
      const r = await rideService.getRideWithDriver(RIDE_ID);
      expect(r).toMatchObject({ driver_id: SECOND, driver_name: 'Beatriz S.', vehicle_plate: 'B111111', driver_phone: '+5352222222' });
      expect(unresolved(r)).toBeUndefined();
    });

    it('twice in a row: the name and the phone are left for the next read', async () => {
      wire({ parties: party(SECOND, 'Beatriz S.'), contact: { data: { rider_phone: null, driver_phone: '+5352222222' }, error: null } });
      const r = await rideService.getRideWithDriver(RIDE_ID);
      expect(r).toMatchObject({ driver_id: DRIVER_ID, driver_name: null, driver_phone: null });
      expect(unresolved(r)).toEqual(['profile', 'contact']);
    });

    it('and whose name it is could not be read: the phone, which may be of the other one, waits too', async () => {
      wire({ parties: DOWN, contact: { data: { rider_phone: null, driver_phone: '+5352222222' }, error: null } });
      const r = await rideService.getRideWithDriver(RIDE_ID);
      expect(r).toMatchObject({ driver_name: null, driver_phone: null, driver_masked_phone: null, vehicle_plate: 'A222222' });
      expect(unresolved(r)).toEqual(['profile', 'contact']);
    });

    it('a server that does not say whose name it is keeps working', async () => {
      wire();
      expect(await rideService.getRideWithDriver(RIDE_ID)).toMatchObject({ driver_name: 'Carlos H.', vehicle_plate: 'A222222' });
    });
  });

  it('treats a 429 as retryable', async () => {
    wire({ vehicle: { data: null, error: { code: '', message: 'Too Many Requests' }, status: 429 } });
    expect(unresolved(await rideService.getRideWithDriver(RIDE_ID))).toEqual(['vehicle']);
  });

  it('a thrown secondary read does not fail the call and is unresolved', async () => {
    wire();
    const vehicleChain = createMockQueryChain();
    vehicleChain.maybeSingle = vi.fn(() => Promise.reject(new TypeError('Network request failed')));
    const base = mockFrom.getMockImplementation()!;
    mockFrom.mockImplementation(((t: string) => (t === 'vehicles' ? vehicleChain : base(t))) as never);
    const r = await rideService.getRideWithDriver(RIDE_ID);
    expect(r?.id).toBe(RIDE_ID);
    expect(unresolved(r)).toEqual(['vehicle']);
  });

  it('a failed driver lookup marks the whole card unresolved, even with a history name', async () => {
    wire({ assigned: NET, finished: { data: [{ driver_user_id: UUID.USER_2, driver_display_name: 'Carlos H.' }], error: null } });
    const r = await rideService.getRideWithDriver(RIDE_ID);
    expect(r?.driver_name).toBe('Carlos H.');
    expect(unresolved(r)).toEqual(['driver', 'profile', 'vehicle', 'contact']);
  });

  it.each([
    ['a denied vehicle read', { vehicle: DENIED }],
    ['an empty profile', { parties: { data: null, error: null } }],
    ['a missing profile RPC', { parties: { data: null, error: { code: 'PGRST202', message: 'Could not find the function' }, status: 404 } }],
    ['no vehicle on the ride', { ride: { ...baseRide, vehicle_id: null } }],
    ['no driver assigned yet', { assigned: { data: [], error: null } }],
  ])('%s is final: nothing unresolved', async (_label, o) => {
    wire(o as never);
    expect(unresolved(await rideService.getRideWithDriver(RIDE_ID))).toBeUndefined();
  });

  it('a legacy row without vehicle_id still reads the active vehicle', async () => {
    const legacy: Record<string, unknown> = { ...baseRide };
    delete legacy.vehicle_id;
    const { vehicleChain } = wire({ ride: legacy });
    const r = await rideService.getRideWithDriver(RIDE_ID);
    expect(vehicleChain.eq).toHaveBeenCalledWith('is_active', true);
    expect(r?.vehicle_plate).toBe('A222222');
    expect(unresolved(r)).toBeUndefined();
  });
});

describe('rideService.respondDriverArrival (TG-160)', () => {
  const REQ = '5a2f6c1e-9b0d-4f7e-8a1c-2d3e4f5a6b7c';
  const REF = 'c0ffee00-1234-4abc-9def-0123456789ab';
  beforeEach(() => { mockRpc.mockReset(); });

  it('passes both UUIDs unchanged to rider_respond_driver_arrival and back', async () => {
    mockRpc.mockResolvedValue({ data: {
      request_id: REQ, target: 'destination', answer: 'confirmed', rejection_id: REF,
      confirmed_at: '2026-12-18T05:43:25.123456+00:00', rejected_at: '2026-12-18T05:43:10+00:00', ride_version: 12,
    }, error: null });
    const result = await rideService.respondDriverArrival('ride-1', { requestId: REQ, confirm: true, reversesRejectionId: REF });
    expect(mockRpc).toHaveBeenCalledWith('rider_respond_driver_arrival', {
      p_ride_id: 'ride-1', p_request_id: REQ, p_confirm: true, p_reverses_rejection_id: REF,
    });
    // JSON round-trip: identities stay the same strings, never dates or numbers.
    const roundTripped = JSON.parse(JSON.stringify(result));
    expect(roundTripped).toEqual({ legacy: false, requestId: REQ, target: 'destination', answer: 'confirmed',
      rejectionId: REF, confirmedAt: '2026-12-18T05:43:25.123456+00:00', rejectedAt: '2026-12-18T05:43:10+00:00', rideVersion: 12 });
    expect(mockRpc).not.toHaveBeenCalledWith('rider_confirm_driver_arrival', expect.anything());
  });

  it('saves a no with a null reversal id and returns the refusal UUID', async () => {
    mockRpc.mockResolvedValue({ data: { request_id: REQ, target: 'pickup', answer: 'rejected', rejection_id: REF,
      confirmed_at: null, rejected_at: '2026-12-18T05:43:10+00:00', ride_version: 7 }, error: null });
    const result = await rideService.respondDriverArrival('ride-1', { requestId: REQ, confirm: false });
    expect(mockRpc.mock.calls[0]?.[1]).toMatchObject({ p_confirm: false, p_reverses_rejection_id: null });
    expect(result).toMatchObject({ legacy: false, answer: 'rejected', rejectionId: REF });
  });

  it('turns a server refusal into an ARRIVAL_ code', async () => {
    mockRpc.mockResolvedValue({ data: { error: 'refusal_changed' }, error: null });
    await expect(rideService.respondDriverArrival('ride-1', { requestId: REQ, confirm: true }))
      .rejects.toMatchObject({ code: 'ARRIVAL_REFUSAL_CHANGED' });
  });

  it('never reports a no as saved when the RPC is missing, and keeps the legacy yes', async () => {
    const missing = { code: 'PGRST202', message: 'Could not find the function public.rider_respond_driver_arrival' };
    mockRpc.mockResolvedValue({ data: null, error: missing });
    await expect(rideService.respondDriverArrival('ride-1', { requestId: REQ, confirm: false }))
      .rejects.toMatchObject({ code: 'ARRIVAL_RESPONSE_UNAVAILABLE' });
    expect(mockRpc).not.toHaveBeenCalledWith('rider_confirm_driver_arrival', expect.anything());
    mockRpc.mockReset();
    mockRpc.mockImplementation((fn: string) => Promise.resolve(fn === 'rider_confirm_driver_arrival'
      ? { data: null, error: null } : { data: null, error: missing }));
    await expect(rideService.respondDriverArrival('ride-1', { requestId: REQ, confirm: true })).resolves.toEqual({ legacy: true });
    expect(mockRpc).toHaveBeenCalledWith('rider_confirm_driver_arrival', { p_ride_id: 'ride-1' });
  });

  it('without a request UUID (server without 00783) uses only the legacy yes', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null });
    await expect(rideService.respondDriverArrival('ride-1', { requestId: null, confirm: true })).resolves.toEqual({ legacy: true });
    expect(mockRpc).toHaveBeenCalledWith('rider_confirm_driver_arrival', { p_ride_id: 'ride-1' });
    await expect(rideService.respondDriverArrival('ride-1', { requestId: null, confirm: false }))
      .rejects.toMatchObject({ code: 'ARRIVAL_RESPONSE_UNAVAILABLE' });
  });

  it('a failed write or a reply for another request is not a saved answer', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: '', message: 'TypeError: Network request failed' } });
    await expect(rideService.respondDriverArrival('ride-1', { requestId: REQ, confirm: false })).rejects.toBeTruthy();
    mockRpc.mockResolvedValue({ data: { request_id: 'other', answer: 'rejected', rejection_id: REF }, error: null });
    await expect(rideService.respondDriverArrival('ride-1', { requestId: REQ, confirm: false }))
      .rejects.toMatchObject({ code: 'ARRIVAL_RESPONSE_FAILED' });
  });
});

// Review B2: a session that started before 00783 learns the arrival columns are missing. Once
// 00783 is applied, the same session (no restart) must read the request UUID again and answer
// through rider_respond_driver_arrival, never through the legacy adapter.
describe('the arrival columns come back in the same session once 00783 is applied (TG-160)', () => {
  const REQ = '5a2f6c1e-9b0d-4f7e-8a1c-2d3e4f5a6b7c';
  afterEach(() => { vi.useRealTimers(); resetRideProjectionSchemaCache(); });

  it('reads the request UUID after the retry window and answers it with the new RPC', async () => {
    resetRideProjectionSchemaCache();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-18T05:40:00Z'));
    let migrated = false;
    const asked: string[] = [];
    mockFrom.mockImplementation(() => {
      let columns = '';
      const chain = {
        select: (c: string) => { columns = c; asked.push(c); return chain; },
        eq: () => chain,
        maybeSingle: () => Promise.resolve(!migrated && columns.includes('gps_override_request_id')
          ? { data: null, error: { code: '42703', message: 'column rides.gps_override_request_id does not exist' } }
          : { data: { id: 'ride-1', status: 'in_progress', gps_override_requested_at: '2026-12-18T05:43:00Z',
            gps_override_confirmed_at: null, driver_gps_status: null,
            ...(columns.includes('gps_override_request_id') ? { gps_override_request_id: REQ, gps_override_target: 'destination',
              gps_override_rejection_id: null, gps_override_rejected_at: null } : {}) }, error: null }),
      };
      return chain as never;
    });
    const before = await rideService.getRideById('ride-1');
    expect(riderArrivalPrompt(before as never)).toEqual({ kind: 'legacy' });
    // 00783 is applied while the app stays open.
    migrated = true;
    vi.setSystemTime(new Date(Date.now() + MISSING_COLUMN_RETRY_MS + 1));
    const after = await rideService.getRideById('ride-1');
    expect(asked.at(-1)).toContain('gps_override_request_id');
    const prompt = riderArrivalPrompt(after as never);
    expect(prompt).toEqual({ kind: 'pending', requestId: REQ, target: 'destination' });
    mockRpc.mockReset();
    mockRpc.mockResolvedValue({ data: { request_id: REQ, target: 'destination', answer: 'confirmed', rejection_id: null,
      confirmed_at: '2026-12-18T05:44:00Z', rejected_at: null, ride_version: 12 }, error: null });
    await rideService.respondDriverArrival('ride-1', { requestId: prompt.kind === 'pending' ? prompt.requestId : null, confirm: true });
    expect(mockRpc).toHaveBeenCalledWith('rider_respond_driver_arrival', expect.objectContaining({ p_request_id: REQ }));
    expect(mockRpc).not.toHaveBeenCalledWith('rider_confirm_driver_arrival', expect.anything());
    mockFrom.mockImplementation((_table?: string) => createMockQueryChain());
  });
});

describe('scheduled forecast quotes (TG-90)', () => {
  const trip = { service_type: 'triciclo_basico' as const, pickup_lat: 23.1352, pickup_lng: -82.3599, dropoff_lat: 23.1375, dropoff_lng: -82.3964 };
  const at = '2026-12-29T12:30:00Z';
  // The weather is shared between quotes for 20 seconds: a minute per test.
  let minute = 0;
  afterEach(() => { vi.useRealTimers(); });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2099, 0, 1, 12, ++minute) });
    vi.clearAllMocks(); mockRpc.mockReset();
    const chain = createMockQueryChain({ data: [], error: null });
    chain.single.mockResolvedValue({ data: { ...TRICICLO_CONFIG, base_fare_cup: 0, per_km_rate_cup: 0, per_minute_rate_cup: 0 }, error: null });
    chain.maybeSingle.mockResolvedValue({ data: null, error: null });
    mockFrom.mockImplementation(() => chain);
    mockFetchRoute.mockResolvedValue({ distance_m: 4000, duration_s: 300, geometry: [] });
  });
  function weather(data: unknown, error: unknown = null) {
    mockRpc.mockImplementation((name: string) => Promise.resolve(name === 'get_weather_forecast_surge'
      ? { data, error } : { data: name === 'get_weather_surge_at' ? 3 : null, error: null }));
  }
  it('uses the forecast and never current weather, with the clear-price alternative', async () => {
    weather({ source: 'forecast', multiplier: 1.7, potential_multiplier: 1.7, pop: 0.5, condition: 'rain' });
    const fare = await rideService.getLocalFareEstimate({ ...trip, scheduled_at: at });
    expect(fare).toMatchObject({ estimated_fare_cup: 5100, surge_multiplier: 1.7, is_forecast: true, forecast_pop: 0.5, fare_if_clear_cup: 3000 });
    expect(mockRpc).toHaveBeenCalledWith('get_weather_forecast_surge', { p_at: at, p_lat: trip.pickup_lat, p_lng: trip.pickup_lng });
    expect(mockRpc.mock.calls.some(([name]) => name === 'get_weather_surge')).toBe(false);
  });
  it.each([0.3, 0.49])('possible rain at %f stays at 3000, with a 5100 advisory', async pop => {
    weather({ source: 'forecast', multiplier: 1, potential_multiplier: 1.7, pop, condition: 'rain' });
    const fare = await rideService.getLocalFareEstimate({ ...trip, scheduled_at: at });
    expect(fare).toMatchObject({ estimated_fare_cup: 3000, surge_multiplier: 1, fare_if_rain_cup: 5100 });
    expect(fare.fare_if_clear_cup).toBeUndefined();
  });
  it.each([
    [null, { code: 'PGRST202' }], [null, null],
    [{ source: 'stale', multiplier: 1.7, pop: 0.9 }, null],
  ])('an unavailable forecast is flat, without borrowing current rain', async (data, error) => {
    weather(data, error);
    expect(await rideService.getLocalFareEstimate({ ...trip, scheduled_at: '2027-01-02T12:30:00Z' }))
      .toMatchObject({ estimated_fare_cup: 3000, surge_multiplier: 1, is_forecast: true, forecast_source: 'none' });
    expect(mockRpc.mock.calls.some(([name]) => name === 'get_weather_surge')).toBe(false);
  });
  it('a thrown RPC failure also degrades to 1.0', async () => {
    mockRpc.mockRejectedValue(new Error('offline'));
    expect((await rideService.getLocalFareEstimate({ ...trip, scheduled_at: at })).surge_multiplier).toBe(1);
  });
  it('immediate quotes retain current weather and have no forecast note', async () => {
    weather(null);
    const fare = await rideService.getLocalFareEstimate(trip);
    expect(fare.estimated_fare_cup).toBe(9000);
    expect(fare.is_forecast).toBeUndefined();
    expect(mockRpc.mock.calls.some(([name]) => name === 'get_weather_forecast_surge')).toBe(false);
  });
  // 00856: a sport moto is a service like any other, without the fare of the moto less 200 CUP.
  it('a sport moto for later takes the forecast and the band of its hour, at the price of the moto', async () => {
    const bands = [
      { id: 'morning', time_window_start: '06:00:00', time_window_end: '12:00:00', min_fare_cup: 3000 },
      { id: 'evening', time_window_start: '18:00:00', time_window_end: '24:00:00', min_fare_cup: 8000 },
    ].map((band) => ({ base_fare_cup: 0, per_km_rate_cup: 0, per_minute_rate_cup: 0, ...band }));
    const read: string[] = [];
    (mockFrom as unknown as { mockImplementation: (fn: (table: string) => unknown) => void }).mockImplementation((table) => {
      read.push(table);
      const chain = createMockQueryChain({ data: table === 'pricing_rules' ? bands : [], error: null });
      // The floor of the sport moto is under its band: it must never be the price.
      chain.single.mockResolvedValue({ data: { ...TRICICLO_CONFIG, min_fare_cup: 2800, base_fare_cup: 0, per_km_rate_cup: 0, per_minute_rate_cup: 0 }, error: null });
      chain.maybeSingle.mockResolvedValue({ data: table === 'platform_config' ? { value: -200 } : null, error: null });
      return chain;
    });
    weather({ source: 'forecast', multiplier: 1.7, potential_multiplier: 1.7, pop: 0.5, condition: 'rain' });
    const moto = await rideService.getLocalFareEstimate({ ...trip, service_type: 'moto_standard', scheduled_at: at });
    read.length = 0;
    const sport = await rideService.getLocalFareEstimate({ ...trip, service_type: 'moto_deportiva', scheduled_at: at });
    const price = { estimated_fare_cup: 5100, fare_if_clear_cup: 3000, surge_multiplier: 1.7, is_forecast: true, forecast_source: 'forecast' };
    expect(moto).toMatchObject(price);
    expect(sport).toMatchObject({ ...price, service_type: 'moto_deportiva' });
    expect(read).toContain('pricing_rules');
    expect(read).not.toContain('platform_config');
    expect(mockRpc.mock.calls.some(([name]) => name === 'get_weather_surge')).toBe(false);
  });
  // The server refuses a ride under the minimum of its service, so no price it announces is under it either.
  it('the price with clear weather and the one with rain are never under the minimum of the service', async () => {
    const withVariant = (multiplier: number) => {
      mockGetUser.mockResolvedValue({ data: { user: { id: 'rider-b' } }, error: null });
      const chain = createMockQueryChain({ data: [], error: null });
      chain.single.mockResolvedValue({ data: { ...TRICICLO_CONFIG, base_fare_cup: 0, per_km_rate_cup: 0, per_minute_rate_cup: 0 }, error: null });
      chain.maybeSingle.mockResolvedValue({ data: null, error: null });
      const experiment = createMockQueryChain({ data: { id: 'exp', variant_a_multiplier: multiplier, variant_b_multiplier: multiplier }, error: null });
      mockFrom.mockImplementation((...args: unknown[]) => (args[0] === 'pricing_experiments' ? experiment : chain));
    };
    withVariant(0.7);
    weather({ source: 'forecast', multiplier: 1.7, potential_multiplier: 1.7, pop: 0.5, condition: 'rain' });
    expect(await rideService.getLocalFareEstimate({ ...trip, scheduled_at: at })).toMatchObject({ estimated_fare_cup: 3570, fare_if_clear_cup: 3000 });
    withVariant(0.5);
    weather({ source: 'forecast', multiplier: 1, potential_multiplier: 1.7, pop: 0.4, condition: 'rain' });
    expect(await rideService.getLocalFareEstimate({ ...trip, scheduled_at: '2026-12-29T15:30:00Z' })).toMatchObject({ estimated_fare_cup: 3000, fare_if_rain_cup: 3000 });
  });
  it('different scheduled slots have separate deduplication keys', async () => {
    weather({ source: 'forecast', multiplier: 1, potential_multiplier: 1, pop: 0, condition: 'clear' });
    await Promise.all([rideService.getLocalFareEstimate({ ...trip, scheduled_at: at }),
      rideService.getLocalFareEstimate({ ...trip, scheduled_at: '2026-12-29T15:30:00Z' })]);
    expect(mockRpc.mock.calls.filter(([name]) => name === 'get_weather_forecast_surge')).toHaveLength(2);
  });
});

it('scheduled rides project the server price after an early support offer (TG-90)', async () => {
  resetRideProjectionSchemaCache();
  const chain = createMockQueryChain({ data: [{ id: 'early', is_scheduled: true, status: 'searching', scheduled_notified: false,
    scheduled_quoted_fare_cup: 2000, scheduled_repriced_fare_cup: 3400, scheduled_price_rose: true }], error: null });
  mockFrom.mockImplementation(() => chain);
  const rides = await rideService.getScheduledRides('user-1');
  expect(chain.select.mock.calls[0]?.[0]).toContain('scheduled_repriced_fare_cup');
  expect(rides[0]).toMatchObject({ scheduled_quoted_fare_cup: 2000, scheduled_repriced_fare_cup: 3400, scheduled_price_rose: true });
});

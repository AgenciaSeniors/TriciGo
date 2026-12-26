// ============================================================
// TG-129 part 1: the anonymous server read behind the service-page prices.
// The client is fake: no test contacts a backend.
// ============================================================

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { AIRPORT_ROUTES, getRouteBySlug } from '../lib/airport-routes';
import { tripKey } from '../lib/public-fares';
import { createPublicFaresReader, PUBLIC_FARE_VEHICLES, ZONE_PROBE } from '../lib/public-fares-server';

interface Answer {
  data: unknown;
  error: { code?: string; message: string } | null;
}

/** A fake supabase-js client. Each table answers what the test says, and every call is logged. */
function fakeClient(answers: Record<string, (args?: Record<string, number>) => Answer | Promise<Answer>>, log: string[]) {
  return {
    rpc(name: string, args: Record<string, number>) {
      const q = {
        abortSignal() {
          return q;
        },
        then(resolve: (a: Answer) => unknown, reject: (e: unknown) => unknown) {
          log.push(`rpc:${name} ${JSON.stringify(args)}`);
          const answer = answers[`rpc:${name}`];
          // A function that is not in the database: PostgREST's 404.
          const missing: Answer = { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name}` } };
          return Promise.resolve(answer ? answer(args) : missing).then(resolve, reject);
        },
      };
      return q;
    },
    from(table: string) {
      const calls: string[] = [table];
      const q = {
        select(cols: string) {
          calls.push(`select:${cols}`);
          return q;
        },
        in(col: string, vals: string[]) {
          calls.push(`in:${col}=${vals.join(',')}`);
          return q;
        },
        eq(col: string, v: unknown) {
          calls.push(`eq:${col}=${v}`);
          return q;
        },
        is(col: string, v: unknown) {
          calls.push(`is:${col}=${v}`);
          return q;
        },
        abortSignal() {
          return q;
        },
        maybeSingle() {
          return q;
        },
        then(resolve: (a: Answer) => unknown, reject: (e: unknown) => unknown) {
          log.push(calls.join(' '));
          return Promise.resolve(answers[table]()).then(resolve, reject);
        },
      };
      return q;
    },
  };
}

const CONFIG = [{ slug: 'moto_standard', min_fare_cup: 100, free_wait_minutes: 5, per_wait_minute_rate_cup: 79 }];
const RULE = {
  service_type: 'moto_standard',
  time_window_start: '06:00:00',
  time_window_end: '12:00:00',
  day_of_week: null,
  base_fare_cup: 100,
  per_km_rate_cup: 200,
  per_minute_rate_cup: 10,
  min_fare_cup: 580,
  per_wait_minute_rate_cup: null,
};

function answers(over: Partial<Record<string, (args?: Record<string, number>) => Answer | Promise<Answer>>> = {}) {
  return {
    service_type_configs: () => ({ data: CONFIG, error: null }),
    pricing_rules: () => ({ data: [RULE], error: null }),
    platform_config: () => ({ data: { value: 20 }, error: null }),
    ...over,
  } as Record<string, (args?: Record<string, number>) => Answer | Promise<Answer>>;
}

/** The same answer for the trip of every airport page. */
const everyTrip = (rows: unknown[], read: boolean) => Object.fromEntries(AIRPORT_ROUTES.map((r) => [tripKey(r.trip.stop), { rows, read }]));
const rpcLog = (pickup: { lat: number; lng: number }, dropoff: { lat: number; lng: number }) =>
  `rpc:get_zone_fare_minimums ${JSON.stringify({ p_pickup_lat: pickup.lat, p_pickup_lng: pickup.lng, p_dropoff_lat: dropoff.lat, p_dropoff_lng: dropoff.lng })}`;

afterEach(() => {
  vi.useRealTimers();
});

describe('public fares: what is read', () => {
  it('reads only the four vehicles, active and unzoned, with the columns the page needs', async () => {
    const log: string[] = [];
    const read = createPublicFaresReader({ client: () => fakeClient(answers(), log) as never, now: () => 0 });
    const result = await read();
    expect(result).toEqual({ ok: true, data: { configs: CONFIG, rules: [RULE], maxBillableWaitMinutes: 20, zoneMinimums: [], tripMinimums: everyTrip([], false) } });
    const vehicles = PUBLIC_FARE_VEHICLES.join(',');
    expect(PUBLIC_FARE_VEHICLES).toEqual(['moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort']);
    // The zone read runs alongside the three table reads: the order is not fixed.
    expect([...log].sort()).toEqual([
      `service_type_configs select:slug, min_fare_cup, free_wait_minutes, per_wait_minute_rate_cup in:slug=${vehicles} eq:is_active=true`,
      `pricing_rules select:service_type, time_window_start, time_window_end, day_of_week, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup, per_wait_minute_rate_cup in:service_type=${vehicles} eq:is_active=true is:zone_id=null`,
      'platform_config select:value eq:key=max_billable_wait_minutes',
      rpcLog(ZONE_PROBE.pickup, ZONE_PROBE.dropoff),
      ...AIRPORT_ROUTES.map(({ trip: { stop: [lat, lng] } }) => rpcLog({ lat: 22.99803, lng: -82.40797 }, { lat, lng })),
    ].sort());
  });

  it('reads the wait cap as text too (the panel saves it as text), and no cap when it is unreadable', async () => {
    let cap: Answer = { data: { value: '20' }, error: null };
    const read = createPublicFaresReader({
      client: () => fakeClient(answers({ platform_config: () => cap }), []) as never,
      now: () => 0,
      ttlMs: 0,
    });
    expect(await read()).toMatchObject({ ok: true, data: { maxBillableWaitMinutes: 20 } });
    cap = { data: null, error: { code: '42501', message: 'permission denied' } };
    expect(await read()).toMatchObject({ ok: true, data: { maxBillableWaitMinutes: null } });
    cap = { data: { value: 'mucho' }, error: null };
    expect(await read()).toMatchObject({ ok: true, data: { maxBillableWaitMinutes: null } });
  });
});

describe('public fares: failures', () => {
  it('fails on denied access', async () => {
    const read = createPublicFaresReader({
      client: () =>
        fakeClient(answers({ pricing_rules: () => ({ data: null, error: { code: '42501', message: 'permission denied' } }) }), []) as never,
      now: () => 0,
    });
    expect(await read()).toEqual({ ok: false, reason: 'error' });
  });

  it('fails on an empty result', async () => {
    const read = createPublicFaresReader({
      client: () => fakeClient(answers({ service_type_configs: () => ({ data: [], error: null }) }), []) as never,
      now: () => 0,
    });
    expect(await read()).toEqual({ ok: false, reason: 'empty' });
  });

  it('fails with no Supabase env', async () => {
    const read = createPublicFaresReader({ client: () => null, now: () => 0 });
    expect(await read()).toEqual({ ok: false, reason: 'env' });
  });

  it('gives up after 2,000 ms and recovers on the next request', async () => {
    vi.useFakeTimers();
    let hang = true;
    const read = createPublicFaresReader({
      client: () =>
        fakeClient(
          answers({
            pricing_rules: () => (hang ? new Promise<Answer>(() => {}) : { data: [RULE], error: null }),
          }),
          [],
        ) as never,
      now: () => Date.now(),
    });
    const first = read();
    await vi.advanceTimersByTimeAsync(1999);
    let settled = false;
    void first.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await first).toEqual({ ok: false, reason: 'timeout' });
    hang = false;
    expect(await read()).toMatchObject({ ok: true });
  });
});

describe('public fares: freshness (a short server cache, R2)', () => {
  it('N visits inside the window make one read, and a change shows after it', async () => {
    let clock = 0;
    let min = 580;
    const log: string[] = [];
    const read = createPublicFaresReader({
      client: () =>
        fakeClient(answers({ pricing_rules: () => ({ data: [{ ...RULE, min_fare_cup: min }], error: null }) }), log) as never,
      now: () => clock,
      ttlMs: 600_000,
    });
    const visits = await Promise.all(Array.from({ length: 25 }, () => read()));
    clock = 599_999;
    visits.push(await read());
    expect(log.filter((l) => l.startsWith('pricing_rules'))).toHaveLength(1);
    expect(visits.every((v) => v.ok && v.data.rules[0].min_fare_cup === 580)).toBe(true);

    min = 625;
    clock = 600_000;
    const after = await read();
    expect(after.ok && after.data.rules[0].min_fare_cup).toBe(625);
    expect(log.filter((l) => l.startsWith('pricing_rules'))).toHaveLength(2);
  });

  it('does not keep a failure: the next request reads again', async () => {
    let fail = true;
    const log: string[] = [];
    const read = createPublicFaresReader({
      client: () =>
        fakeClient(
          answers({
            service_type_configs: () => (fail ? { data: null, error: { message: 'down' } } : { data: CONFIG, error: null }),
          }),
          log,
        ) as never,
      now: () => 0,
      ttlMs: 600_000,
    });
    expect(await read()).toEqual({ ok: false, reason: 'error' });
    fail = false;
    expect(await read()).toMatchObject({ ok: true });
  });
});

// The zone minimums of 00725 (the airport). The migration is not applied in
// production: the function may not exist, fail or hang, and none of that may
// cost the page its prices.
describe('public fares: zone minimums (get_zone_fare_minimums, 00725)', () => {
  const AIRPORT_ROWS = [
    { service_type: 'auto_confort', min_fare_cup: 29400, zone_name: 'Aeropuerto José Martí' },
    { service_type: 'auto_standard', min_fare_cup: 24500, zone_name: 'Aeropuerto José Martí' },
  ];

  it('(a) the function does not exist (PGRST202, 404, 42883): prices, and no zone minimum', async () => {
    for (const error of [
      { code: 'PGRST202', message: 'Could not find the function' },
      { code: '42883', message: 'function public.get_zone_fare_minimums does not exist' },
      { message: 'Not Found' },
    ]) {
      const read = createPublicFaresReader({
        client: () => fakeClient(answers({ 'rpc:get_zone_fare_minimums': () => ({ data: null, error }) }), []) as never,
        now: () => 0,
      });
      expect(await read()).toEqual({ ok: true, data: { configs: CONFIG, rules: [RULE], maxBillableWaitMinutes: 20, zoneMinimums: [], tripMinimums: everyTrip([], false) } });
    }
  });

  it('(b) returns the active rows, with their CUP amounts', async () => {
    const read = createPublicFaresReader({
      client: () => fakeClient(answers({ 'rpc:get_zone_fare_minimums': () => ({ data: AIRPORT_ROWS, error: null }) }), []) as never,
      now: () => 0,
    });
    expect(await read()).toMatchObject({ ok: true, data: { zoneMinimums: AIRPORT_ROWS, tripMinimums: everyTrip(AIRPORT_ROWS, true) } });
  });

  // The answer for the Capitolio was used for every destination. The server looks at both ends:
  // with the zone of Playas del Este on, its page would have said less than what is charged.
  it('asks for each airport trip, and one that fails leaves the others known', async () => {
    const beach = getRouteBySlug('playas-del-este')!.trip.stop;
    const miramar = getRouteBySlug('miramar')!.trip.stop;
    const beachRow = { service_type: 'auto_standard', min_fare_cup: 50000, zone_name: 'Playas del Este' };
    const read = createPublicFaresReader({
      client: () => fakeClient(answers({
        'rpc:get_zone_fare_minimums': (args) => {
          if (args!.p_dropoff_lat === miramar[0]) return Promise.reject(new TypeError('Network request failed'));
          return { data: args!.p_dropoff_lat === beach[0] ? [...AIRPORT_ROWS, beachRow] : AIRPORT_ROWS, error: null };
        },
      }), []) as never,
      now: () => 0,
    });
    const result = await read();
    expect(result).toMatchObject({ ok: true, data: { zoneMinimums: AIRPORT_ROWS } });
    expect(result.ok && result.data.tripMinimums).toEqual({
      ...everyTrip(AIRPORT_ROWS, true),
      [tripKey(beach)]: { rows: [...AIRPORT_ROWS, beachRow], read: true },
      [tripKey(miramar)]: { rows: [], read: false },
    });
  });

  it('drops rows that are not a usable amount', async () => {
    const rows = [
      ...AIRPORT_ROWS,
      { service_type: 'auto_standard', min_fare_cup: null, zone_name: 'X' },
      { service_type: 'auto_standard', min_fare_cup: -5, zone_name: 'X' },
      { service_type: 'auto_standard', min_fare_cup: 100, zone_name: '' },
      { service_type: 7, min_fare_cup: 100, zone_name: 'X' },
    ];
    const read = createPublicFaresReader({
      client: () => fakeClient(answers({ 'rpc:get_zone_fare_minimums': () => ({ data: rows, error: null }) }), []) as never,
      now: () => 0,
    });
    expect(await read()).toMatchObject({ ok: true, data: { zoneMinimums: AIRPORT_ROWS, tripMinimums: everyTrip(AIRPORT_ROWS, false) } });
  });

  it('(c) an error, a thrown call or a non-array keeps the prices and shows no zone minimum', async () => {
    const cases: [() => Answer | Promise<Answer>, boolean][] = [
      [() => ({ data: null, error: { code: '42501', message: 'permission denied' } }), false],
      [() => Promise.reject(new TypeError('Network request failed')), false],
      [() => ({ data: { not: 'a list' }, error: null }), false],
      // It answered: no minimum applies today.
      [() => ({ data: [], error: null }), true],
    ];
    for (const [answer, asked] of cases) {
      const read = createPublicFaresReader({
        client: () => fakeClient(answers({ 'rpc:get_zone_fare_minimums': answer }), []) as never,
        now: () => 0,
      });
      expect(await read()).toEqual({ ok: true, data: { configs: CONFIG, rules: [RULE], maxBillableWaitMinutes: 20, zoneMinimums: [], tripMinimums: everyTrip([], asked) } });
    }
  });

  it('a hanging zone read never costs the prices', async () => {
    vi.useFakeTimers();
    const read = createPublicFaresReader({
      client: () => fakeClient(answers({ 'rpc:get_zone_fare_minimums': () => new Promise<Answer>(() => {}) }), []) as never,
      now: () => Date.now(),
    });
    const pending = read();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await pending).toEqual({ ok: true, data: { configs: CONFIG, rules: [RULE], maxBillableWaitMinutes: 20, zoneMinimums: [], tripMinimums: everyTrip([], false) } });
  });

  it('the probe goes from the airport terminal 3 to the Capitolio', () => {
    expect(ZONE_PROBE).toEqual({ pickup: { lat: 22.9972, lng: -82.407 }, dropoff: { lat: 23.1352, lng: -82.3597 } });
  });
});

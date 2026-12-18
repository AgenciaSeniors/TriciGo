// ============================================================
// TG-129 part 1: the anonymous server read behind the service-page prices.
// The client is fake: no test contacts a backend.
// ============================================================

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { createPublicFaresReader, PUBLIC_FARE_VEHICLES } from '../lib/public-fares-server';

interface Answer {
  data: unknown;
  error: { code?: string; message: string } | null;
}

/** A fake supabase-js client. Each table answers what the test says, and every call is logged. */
function fakeClient(answers: Record<string, () => Answer | Promise<Answer>>, log: string[]) {
  return {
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

function answers(over: Partial<Record<string, () => Answer | Promise<Answer>>> = {}) {
  return {
    service_type_configs: () => ({ data: CONFIG, error: null }),
    pricing_rules: () => ({ data: [RULE], error: null }),
    platform_config: () => ({ data: { value: 20 }, error: null }),
    ...over,
  } as Record<string, () => Answer | Promise<Answer>>;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('public fares: what is read', () => {
  it('reads only the four vehicles, active and unzoned, with the columns the page needs', async () => {
    const log: string[] = [];
    const read = createPublicFaresReader({ client: () => fakeClient(answers(), log) as never, now: () => 0 });
    const result = await read();
    expect(result).toEqual({ ok: true, data: { configs: CONFIG, rules: [RULE], maxBillableWaitMinutes: 20 } });
    const vehicles = PUBLIC_FARE_VEHICLES.join(',');
    expect(PUBLIC_FARE_VEHICLES).toEqual(['moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort']);
    expect(log).toEqual([
      `service_type_configs select:slug, min_fare_cup, free_wait_minutes, per_wait_minute_rate_cup in:slug=${vehicles} eq:is_active=true`,
      `pricing_rules select:service_type, time_window_start, time_window_end, day_of_week, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup, per_wait_minute_rate_cup in:service_type=${vehicles} eq:is_active=true is:zone_id=null`,
      'platform_config select:value eq:key=max_billable_wait_minutes',
    ]);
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

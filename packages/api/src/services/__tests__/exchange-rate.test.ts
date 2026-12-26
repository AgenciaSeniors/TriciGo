import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// TG-111: the USD/CUP rate is cached in memory for 60 s. Reads can answer out
// of order (a slow answer after a newer one), and an older answer must never
// replace a newer rate, a rate the admin just set, or an invalidation.
//
// exchange_rates answers only when a test says so; the admin's fallback
// setting has no row, so a read takes its rate from exchange_rates.
type Answer = { data: unknown; error: unknown };

let pending: Array<(answer: Answer) => void>;
let queries: string[];
let clock: number;
let configRate: number | null = null;
/** What the row in force at a date answers (the first is for the booking, the second for the charge), and the dates asked. */
let inForce: Answer[];
let askedAt: string[];

function from(table: string) {
  const builder = {
    select: () => builder,
    eq: () => builder,
    lte: (column: string, at: string) => { askedAt.push(`${table}.${column} <= ${at}`); return builder; },
    order: (column: string, { ascending }: { ascending: boolean }) => { askedAt.push(`${column} ${ascending ? 'asc' : 'desc'}`); return builder; },
    limit: () => builder,
    maybeSingle: async () => inForce.shift() ?? { data: null, error: null },
    single: (): Promise<Answer> => {
      queries.push(table);
      if (table !== 'exchange_rates') {
        return Promise.resolve(configRate === null ? { data: null, error: { code: 'PGRST116', message: 'no row' } } : { data: { value: configRate }, error: null });
      }
      return new Promise<Answer>((resolve) => {
        pending.push(resolve);
      });
    },
  };
  return builder;
}

const rpc = vi.fn(() => Promise.resolve({ data: null, error: null }));

vi.mock('../../client', () => ({
  getSupabaseClient: () => ({ from, rpc }),
}));

import { DEFAULT_EXCHANGE_RATE } from '@tricigo/utils';
import { exchangeRateService } from '../exchange-rate.service';

const answer = (index: number, rate: number, source?: string) => pending[index]!({ data: { usd_cup_rate: rate, source }, error: null });
// The exchange_rates read fails; the fallback setting has no row either, so the
// read answers with a local stand-in.
const fail = (index: number) => pending[index]!({ data: null, error: { code: '08006', message: 'network down' } });
const rateReads = () => queries.filter((table) => table === 'exchange_rates').length;

beforeEach(() => {
  pending = [];
  configRate = null;
  queries = [];
  askedAt = [];
  inForce = [];
  clock = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  rpc.mockClear();
  exchangeRateService.invalidateCache();
});

afterEach(() => {
  vi.restoreAllMocks();
});

// TG-489: elTOQUE's terms ask to be named as the source of its rate, so a screen has to know
// whether the rate it shows is theirs or one an admin typed.
describe('exchangeRateService.getConfirmedRate (TG-489)', () => {
  const ask = () => exchangeRateService.getConfirmedRate();
  async function read(rate: number, source?: string) {
    exchangeRateService.invalidateCache();
    const reading = ask();
    answer(pending.length - 1, rate, source);
    return reading;
  }

  it.each([
    ['eltoque_api', true],
    ['eltoque_scraping', true],
    ['manual', false],
    [undefined, false],
  ])('a rate whose source is %s: %s', async (source, fromElToque) => {
    await expect(read(970, source)).resolves.toEqual({ rate: 970, fromElToque });
    // From the cache too.
    await expect(ask()).resolves.toEqual({ rate: 970, fromElToque });
  });

  it('is nobody\'s after a rate typed by an admin, and for the fallback setting', async () => {
    await read(970, 'eltoque_api');
    await exchangeRateService.setManualRate(970);
    await expect(ask()).resolves.toEqual({ rate: 970, fromElToque: false });

    exchangeRateService.invalidateCache();
    configRate = 970;
    const reading = ask();
    fail(pending.length - 1);
    await expect(reading).resolves.toEqual({ rate: 970, fromElToque: false });
  });

  it('is null when nothing was ever read', async () => {
    const reading = ask();
    fail(pending.length - 1);
    await expect(reading).resolves.toBeNull();
  });

  it('the last rate read keeps its source while nothing newer can be read', async () => {
    await read(970, 'eltoque_api');
    clock += 60_000;
    const reading = ask();
    fail(pending.length - 1);
    await expect(reading).resolves.toEqual({ rate: 970, fromElToque: true });
  });

  // Two screens read at once: each keeps the answer of its own read.
  it('each answer has its own source when two reads cross, also with the same number', async () => {
    const wallet = ask();
    const trips = ask();
    answer(1, 970, 'eltoque_api');
    await expect(trips).resolves.toEqual({ rate: 970, fromElToque: true });
    answer(0, 970, 'manual');
    await expect(wallet).resolves.toEqual({ rate: 970, fromElToque: false });
    // The cache is the one of the newest read.
    await expect(ask()).resolves.toEqual({ rate: 970, fromElToque: true });
  });

  it('an answer already given does not change with a later read of the same number', async () => {
    const wallet = await read(970, 'manual');
    clock += 61_000;
    const later = ask();
    answer(pending.length - 1, 970, 'eltoque_api');
    await expect(later).resolves.toEqual({ rate: 970, fromElToque: true });
    expect(wallet).toEqual({ rate: 970, fromElToque: false });
  });
});

// A ride keeps the number and not where it came from: the rows in force when it was made and when it
// was charged say it. It takes the one of the booking, or the one of the charge if that one was old.
describe('exchangeRateService.wasRideRateFromElToque (TG-489)', () => {
  const at = '2026-12-20T15:00:00Z';
  const paidAt = '2026-12-20T15:10:00Z';
  const ride = { exchange_rate_usd_cup: 520, created_at: at, completed_at: null };

  it.each([
    ['elTOQUE, by its API', { usd_cup_rate: 520, source: 'eltoque_api' }, true],
    ['elTOQUE, as text', { usd_cup_rate: '520.00', source: 'eltoque_scraping' }, true],
    ['typed by an admin', { usd_cup_rate: 520, source: 'manual' }, false],
    ['no source', { usd_cup_rate: 520 }, false],
    ['elTOQUE, with another number', { usd_cup_rate: 521, source: 'eltoque_api' }, false],
    ['none', null, false],
  ])('the row in force is of %s', async (_whose, row, expected) => {
    inForce = [{ data: row, error: null }];
    await expect(exchangeRateService.wasRideRateFromElToque(ride)).resolves.toBe(expected);
    expect(askedAt).toEqual([`exchange_rates.created_at <= ${at}`, 'created_at desc']);
  });

  const theirs = (rate: number) => ({ usd_cup_rate: rate, source: 'eltoque_api' });
  const typed = (rate: number) => ({ usd_cup_rate: rate, source: 'manual' });
  it.each([
    ['the one of the booking, and the same one was in force when it was charged', theirs(520), theirs(520), true],
    ['the one of the booking, and another one came before it was charged', theirs(520), theirs(530), true],
    ['the one of the charge, because the one of the booking was old', theirs(500), theirs(520), true],
    ['the one of the charge, after an old one of an admin', typed(500), theirs(520), true],
    ['of either, and an admin typed the same number in between', theirs(520), typed(520), false],
    ['of either, and the first was of an admin', typed(520), theirs(520), false],
    ['of neither', theirs(500), theirs(530), false],
  ])('of a charged ride it can be %s', async (_which, booked, charged, expected) => {
    inForce = [{ data: booked, error: null }, { data: charged, error: null }];
    await expect(exchangeRateService.wasRideRateFromElToque({ ...ride, completed_at: paidAt })).resolves.toBe(expected);
    expect(askedAt.filter((q) => q.includes('<='))).toEqual([`exchange_rates.created_at <= ${at}`, `exchange_rates.created_at <= ${paidAt}`]);
  });

  it('is not theirs when only one of the two can be read', async () => {
    inForce = [{ data: theirs(520), error: null }, { data: null, error: { code: '08006', message: 'network down' } }];
    await expect(exchangeRateService.wasRideRateFromElToque({ ...ride, completed_at: paidAt })).resolves.toBe(false);
  });

  it('is not theirs when it cannot be read', async () => {
    inForce = [{ data: null, error: { code: '08006', message: 'network down' } }];
    await expect(exchangeRateService.wasRideRateFromElToque(ride)).resolves.toBe(false);
  });
});

describe('exchangeRateService cache order (TG-111)', () => {
  it('an older read that answers last does not replace the newer rate', async () => {
    const older = exchangeRateService.getUsdCupRate();
    const newer = exchangeRateService.getUsdCupRate();
    expect(pending).toHaveLength(2);

    answer(1, 800);
    await expect(newer).resolves.toBe(800);
    answer(0, 970);
    // Each caller still gets what its own read answered.
    await expect(older).resolves.toBe(970);

    const before = rateReads();
    await expect(exchangeRateService.getUsdCupRate()).resolves.toBe(800);
    expect(rateReads()).toBe(before);
  });

  it('the same for the confirmed rate the wallet uses', async () => {
    const older = exchangeRateService.getConfirmedUsdCupRate();
    const newer = exchangeRateService.getConfirmedUsdCupRate();
    expect(pending).toHaveLength(2);

    answer(1, 800);
    await expect(newer).resolves.toBe(800);
    answer(0, 970);
    await expect(older).resolves.toBe(970);

    const before = rateReads();
    await expect(exchangeRateService.getConfirmedUsdCupRate()).resolves.toBe(800);
    expect(rateReads()).toBe(before);
  });

  it('a read that started before setManualRate does not put the old rate back', async () => {
    const older = exchangeRateService.getUsdCupRate();
    await exchangeRateService.setManualRate(900);
    expect(rpc).toHaveBeenCalledWith('upsert_exchange_rate', expect.objectContaining({ p_usd_cup_rate: 900 }));

    answer(0, 970);
    await expect(older).resolves.toBe(970);

    const before = rateReads();
    await expect(exchangeRateService.getUsdCupRate()).resolves.toBe(900);
    await expect(exchangeRateService.getConfirmedUsdCupRate()).resolves.toBe(900);
    expect(rateReads()).toBe(before);
  });

  it('a read that started before invalidateCache does not refill the cache', async () => {
    const older = exchangeRateService.getUsdCupRate();
    exchangeRateService.invalidateCache();
    answer(0, 970);
    await expect(older).resolves.toBe(970);

    const next = exchangeRateService.getUsdCupRate();
    expect(pending).toHaveLength(2);
    answer(1, 800);
    await expect(next).resolves.toBe(800);
  });

  it('a newer read that reaches no server does not block an older one that did (empty cache)', async () => {
    const older = exchangeRateService.getUsdCupRate();
    const newer = exchangeRateService.getUsdCupRate();
    fail(1);
    // The built-in constant, not a rate anyone read.
    await expect(newer).resolves.toBe(DEFAULT_EXCHANGE_RATE);
    answer(0, 970);
    await expect(older).resolves.toBe(970);

    const before = rateReads();
    await expect(exchangeRateService.getUsdCupRate()).resolves.toBe(970);
    await expect(exchangeRateService.getConfirmedUsdCupRate()).resolves.toBe(970);
    expect(rateReads()).toBe(before);
  });

  it('a newer read that reaches no server does not keep an expired rate over a fresh one', async () => {
    const first = exchangeRateService.getUsdCupRate();
    answer(0, 900);
    await expect(first).resolves.toBe(900);

    clock += 60_000;
    const older = exchangeRateService.getUsdCupRate();
    const newer = exchangeRateService.getUsdCupRate();
    fail(2);
    // The last confirmed rate stands in while nothing newer is known.
    await expect(newer).resolves.toBe(900);
    answer(1, 800);
    await expect(older).resolves.toBe(800);

    const before = rateReads();
    await expect(exchangeRateService.getUsdCupRate()).resolves.toBe(800);
    await expect(exchangeRateService.usdToTrc(1)).resolves.toBe(800);
    expect(rateReads()).toBe(before);
  });

  it('a read that reaches no server, started before invalidateCache, does not refill the cache', async () => {
    const older = exchangeRateService.getUsdCupRate();
    exchangeRateService.invalidateCache();
    fail(0);
    await older;

    const next = exchangeRateService.getUsdCupRate();
    expect(pending).toHaveLength(2);
    answer(1, 800);
    await expect(next).resolves.toBe(800);
  });

  it('reads in order keep the latest rate, and the cache expires after 60 s', async () => {
    const first = exchangeRateService.getUsdCupRate();
    answer(0, 970);
    await expect(first).resolves.toBe(970);

    clock += 59_999;
    await expect(exchangeRateService.getUsdCupRate()).resolves.toBe(970);
    expect(rateReads()).toBe(1);

    clock += 1;
    const second = exchangeRateService.getUsdCupRate();
    expect(pending).toHaveLength(2);
    answer(1, 800);
    await expect(second).resolves.toBe(800);

    await expect(exchangeRateService.getUsdCupRate()).resolves.toBe(800);
    expect(rateReads()).toBe(2);
  });
});


describe('TG-167 confirmed conversions', () => {
  it.each(['trcToUsd', 'usdToTrc'] as const)('%s returns null without a rate, including a cached constant', async (method) => {
    const legacy = exchangeRateService.getUsdCupRate();
    fail(0);
    await legacy;
    const converted = exchangeRateService[method](970);
    if (pending[1]) fail(1);
    await expect(converted).resolves.toBeNull();
  });
  it('preserves zero and both rounding directions at a current rate', async () => {
    const converted = exchangeRateService.trcToUsd(1000);
    answer(0, 970);
    await expect(converted).resolves.toBe(1.03);
    await expect(exchangeRateService.usdToTrc(1.234)).resolves.toBe(1197);
    await expect(exchangeRateService.usdToTrc(0)).resolves.toBe(0);
    await expect(exchangeRateService.trcToUsd(0)).resolves.toBe(0);
  });
  it('uses a configured rate and then the last confirmed rate on a failed refresh', async () => {
    configRate = 520;
    const configured = exchangeRateService.trcToUsd(1040);
    fail(0);
    await expect(configured).resolves.toBe(2);
    configRate = null;
    clock += 60_000;
    const last = exchangeRateService.usdToTrc(2);
    fail(1);
    await expect(last).resolves.toBe(1040);
  });
  it('a rejected confirmed source never aborts a conversion', async () => {
    const warm = exchangeRateService.getUsdCupRate();
    answer(0, 520);
    await warm;
    vi.spyOn(exchangeRateService, 'getConfirmedUsdCupRate').mockRejectedValue(new Error('offline'));
    await expect(exchangeRateService.usdToTrc(2)).resolves.toBeNull();
    await expect(exchangeRateService.trcToUsd(1040)).resolves.toBeNull();
  });
});

describe('TG-167 uncached fresh reader', () => {
  it('uses the server RPC despite a conflicting warm display cache, without replacing it', async () => {
    const display = exchangeRateService.getConfirmedUsdCupRate();
    answer(0, 800);
    await display;
    rpc.mockResolvedValueOnce({ data: '970', error: null } as never);
    await expect(exchangeRateService.getFreshUsdCupRate()).resolves.toBe(970);
    expect(rpc).toHaveBeenCalledWith('get_fresh_exchange_rate');
    await expect(exchangeRateService.getConfirmedUsdCupRate()).resolves.toBe(800);
  });
  it.each([null, '', 'bad', true, {}, [], NaN, Infinity, 0, 99, 5001])('rejects the invalid fresh value %s', async (value) => {
    rpc.mockResolvedValueOnce({ data: value, error: null } as never);
    await expect(exchangeRateService.getFreshUsdCupRate()).resolves.toBeNull();
  });
  it.each([100, 300, 520, 5000])('accepts a real server rate of %s', async (value) => {
    rpc.mockResolvedValueOnce({ data: value, error: null } as never);
    await expect(exchangeRateService.getFreshUsdCupRate()).resolves.toBe(value);
  });
  it('treats a missing RPC, stale answer or rejected request as unavailable', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } } as never);
    await expect(exchangeRateService.getFreshUsdCupRate()).resolves.toBeNull();
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(exchangeRateService.getFreshUsdCupRate()).resolves.toBeNull();
    rpc.mockRejectedValueOnce(new Error('offline') as never);
    await expect(exchangeRateService.getFreshUsdCupRate()).resolves.toBeNull();
  });
});

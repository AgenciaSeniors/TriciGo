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
/** What the row in force at a date answers, and the date that was asked. */
let inForce: Answer;
let askedAt: string[];

function from(table: string) {
  const builder = {
    select: () => builder,
    eq: () => builder,
    lte: (column: string, at: string) => { askedAt.push(`${table}.${column} <= ${at}`); return builder; },
    order: (column: string, { ascending }: { ascending: boolean }) => { askedAt.push(`${column} ${ascending ? 'asc' : 'desc'}`); return builder; },
    limit: () => builder,
    maybeSingle: async () => inForce,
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
  inForce = { data: null, error: null };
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
describe('exchangeRateService.isRateFromElToque (TG-489)', () => {
  async function read(rate: number, source?: string) {
    exchangeRateService.invalidateCache();
    const reading = exchangeRateService.getConfirmedUsdCupRate();
    answer(pending.length - 1, rate, source);
    await expect(reading).resolves.toBe(rate);
  }

  it.each([
    ['eltoque_api', true],
    ['eltoque_scraping', true],
    ['manual', false],
    [undefined, false],
  ])('a rate whose source is %s: %s', async (source, expected) => {
    await read(970, source);
    expect(exchangeRateService.isRateFromElToque(970)).toBe(expected);
  });

  it('is false before any read, after a rate typed by an admin, and for the fallback setting', async () => {
    expect(exchangeRateService.isRateFromElToque(null)).toBe(false);
    expect(exchangeRateService.isRateFromElToque(1234)).toBe(false);

    await read(970, 'eltoque_api');
    await exchangeRateService.setManualRate(900);
    expect(exchangeRateService.isRateFromElToque(900)).toBe(false);

    exchangeRateService.invalidateCache();
    configRate = 650;
    const reading = exchangeRateService.getConfirmedUsdCupRate();
    fail(pending.length - 1);
    await expect(reading).resolves.toBe(650);
    expect(exchangeRateService.isRateFromElToque(650)).toBe(false);
  });

  it('the last rate read keeps its source while nothing newer can be read', async () => {
    await read(970, 'eltoque_api');
    clock += 60_000;
    const reading = exchangeRateService.getConfirmedUsdCupRate();
    fail(pending.length - 1);
    await expect(reading).resolves.toBe(970);
    expect(exchangeRateService.isRateFromElToque(970)).toBe(true);
  });

  // Two screens read at once: the wallet keeps its answer, and the cache the one of the other.
  it('each rate keeps its own source when two reads cross', async () => {
    const wallet = exchangeRateService.getConfirmedUsdCupRate();
    const trips = exchangeRateService.getConfirmedUsdCupRate();
    answer(1, 970, 'eltoque_api');
    await trips;
    answer(0, 900, 'manual');
    await expect(wallet).resolves.toBe(900);
    expect(exchangeRateService.isRateFromElToque(900)).toBe(false);
    expect(exchangeRateService.isRateFromElToque(970)).toBe(true);
  });

  it('the same number takes the source of its newest read, whichever answers last', async () => {
    const older = exchangeRateService.getConfirmedUsdCupRate();
    const newer = exchangeRateService.getConfirmedUsdCupRate();
    answer(1, 970, 'manual');
    await newer;
    answer(0, 970, 'eltoque_api');
    await older;
    expect(exchangeRateService.isRateFromElToque(970)).toBe(false);
  });

  it('an older read that answers last does not change whose rate it is', async () => {
    const older = exchangeRateService.getConfirmedUsdCupRate();
    const newer = exchangeRateService.getConfirmedUsdCupRate();
    answer(1, 900, 'manual');
    await newer;
    answer(0, 970, 'eltoque_api');
    await older;
    expect(exchangeRateService.isRateFromElToque(900)).toBe(false);
  });
});

// A ride keeps the number and not where it came from: the row in force when it was made says it.
describe('exchangeRateService.wasRateFromElToque (TG-489)', () => {
  const at = '2026-12-20T15:00:00Z';

  it.each([
    ['elTOQUE, by its API', { usd_cup_rate: 520, source: 'eltoque_api' }, true],
    ['elTOQUE, as text', { usd_cup_rate: '520.00', source: 'eltoque_scraping' }, true],
    ['typed by an admin', { usd_cup_rate: 520, source: 'manual' }, false],
    ['no source', { usd_cup_rate: 520 }, false],
    ['elTOQUE, with another number', { usd_cup_rate: 521, source: 'eltoque_api' }, false],
    ['none', null, false],
  ])('the row in force is of %s', async (_whose, row, expected) => {
    inForce = { data: row, error: null };
    await expect(exchangeRateService.wasRateFromElToque(520, at)).resolves.toBe(expected);
    expect(askedAt).toEqual([`exchange_rates.created_at <= ${at}`, 'created_at desc']);
  });

  it('is not theirs when it cannot be read', async () => {
    inForce = { data: null, error: { code: '08006', message: 'network down' } };
    await expect(exchangeRateService.wasRateFromElToque(520, at)).resolves.toBe(false);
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

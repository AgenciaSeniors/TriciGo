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

function from(table: string) {
  const builder = {
    select: () => builder,
    eq: () => builder,
    single: (): Promise<Answer> => {
      queries.push(table);
      if (table !== 'exchange_rates') {
        return Promise.resolve({ data: null, error: { code: 'PGRST116', message: 'no row' } });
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

import { exchangeRateService } from '../exchange-rate.service';

const answer = (index: number, rate: number) => pending[index]!({ data: { usd_cup_rate: rate }, error: null });
const rateReads = () => queries.filter((table) => table === 'exchange_rates').length;

beforeEach(() => {
  pending = [];
  queries = [];
  clock = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  rpc.mockClear();
  exchangeRateService.invalidateCache();
});

afterEach(() => {
  vi.restoreAllMocks();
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

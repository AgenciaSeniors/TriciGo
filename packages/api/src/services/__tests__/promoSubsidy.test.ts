// TG-36: the lists read the same subsidy as the trip's own page, in one request per 50 trips.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const answer = vi.fn();
const inKeys = vi.fn();
vi.mock('../../client', () => ({
  getSupabaseClient: () => ({
    from: () => ({
      select: () => ({
        in: (_column: string, keys: string[]) => {
          inKeys(keys);
          return { eq: () => Promise.resolve(answer(keys)) };
        },
      }),
    }),
  }),
}));

import { withPromoSubsidy } from '../_promo-subsidy';

const promo = (id: string) => ({ id, discount_amount_cup: 500, shared_ride_discount_cup: 0 });

beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => { vi.restoreAllMocks(); });

describe('withPromoSubsidy', () => {
  it('asks only for the trips with a discount beyond the shared ride', async () => {
    answer.mockReturnValue({ data: [{ idempotency_key: 'promo_subsidy:a', ledger_entries: [{ amount: 425 }] }], error: null });
    const rides = [promo('a'), { id: 'b' }, { id: 'c', discount_amount_cup: 140, shared_ride_discount_cup: 140 }, promo('d')];
    expect((await withPromoSubsidy(rides)).map((r) => [r.id, r.promo_subsidy_cup]))
      .toEqual([['a', 425], ['b', 0], ['c', 0], ['d', 0]]);
    expect(inKeys.mock.calls).toEqual([[['promo_subsidy:a', 'promo_subsidy:d']]]);
  });

  it('asks nothing when no trip has one', async () => {
    expect(await withPromoSubsidy([{ id: 'b' }])).toEqual([{ id: 'b', promo_subsidy_cup: 0 }]);
    expect(inKeys).not.toHaveBeenCalled();
  });

  it('keeps the trips when the ledger cannot be read, and marks only those of the failed request', async () => {
    const rides = Array.from({ length: 60 }, (_, i) => promo(`r${i}`));
    answer.mockReturnValueOnce({ data: null, error: { message: 'down' } }).mockReturnValueOnce({ data: [], error: null });
    const rows = await withPromoSubsidy(rides);
    expect(rows).toHaveLength(60);
    expect(rows.filter((r) => r.promo_subsidy_cup === null)).toHaveLength(50);
    expect(rows.slice(50).every((r) => r.promo_subsidy_cup === 0)).toBe(true);
  });
});

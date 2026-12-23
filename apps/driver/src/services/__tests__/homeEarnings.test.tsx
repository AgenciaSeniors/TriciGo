// ============================================================
// TG-109: the home "Hoy" and "Ayer" cards add what the server paid the driver
// for a rider's discount, read from the ledger, on top of the net fares.
//
// The real query against the fake backend: the test sees the requests
// PostgREST would get. (.tsx so it runs with the screen tests' backend setup.)
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { fetchHomeEarnings } from '@/services/homeEarnings';

const DRIVER = 'dp109000-0000-4000-8000-000000000001';

const PROMO_TRIP = {
  id: 'a1090000-0000-4000-8000-000000000001',
  final_fare_cup: 1950,
  tip_amount: 0,
  completed_at: '2026-12-10T15:00:00Z',
  discount_amount_cup: 650,
  shared_ride_discount_cup: 0,
  promo_code_id: 'p1090000-0000-4000-8000-000000000001',
  partner_discount_cup: 0,
};
const PLAIN_TRIP = {
  ...PROMO_TRIP,
  id: 'a1090000-0000-4000-8000-000000000002',
  final_fare_cup: 1000,
  tip_amount: 100,
  discount_amount_cup: 0,
  promo_code_id: null,
};

let backend: FakeSupabase;
let ridesQuery: URLSearchParams | null;
let ledgerQuery: URLSearchParams | null;

beforeEach(() => {
  ridesQuery = null;
  ledgerQuery = null;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rides', (req) => {
    ridesQuery = new URL(req.path, 'http://x').searchParams;
    return json([PROMO_TRIP, PLAIN_TRIP]);
  });
  backend.onPath('/rest/v1/ledger_transactions', (req) => {
    ledgerQuery = new URL(req.path, 'http://x').searchParams;
    return json([{ idempotency_key: `promo_subsidy:${PROMO_TRIP.id}`, ledger_entries: [{ amount: 553 }] }]);
  });
});

describe('fetchHomeEarnings (the "Hoy" and "Ayer" cards)', () => {
  it('adds the cover the server paid for the promo trip, and the tip', async () => {
    const result = await fetchHomeEarnings(DRIVER, '2026-12-10T04:00:00.000Z', null, 0.15);

    // Each trip net of its own 15 % (TG-97): 1950 − 293 and 1000 − 150 = 2507, plus the 100 tip
    // and the 553 cover.
    expect(result).toEqual({ amount: 2507 + 100 + 553, trips: 2, gross: 2950 });
    expect(ridesQuery?.get('select')).toContain('promo_code_id');
    expect(ridesQuery?.get('select')).toContain('partner_discount_cup');
    expect(ridesQuery?.get('driver_id')).toBe(`eq.${DRIVER}`);
    expect(ridesQuery?.get('status')).toBe('in.(completed,disputed)');
    expect(ledgerQuery?.get('idempotency_key')).toBe(`in.(promo_subsidy:${PROMO_TRIP.id})`);
  });

  it('"Ayer" closes the window at today\'s midnight', async () => {
    await fetchHomeEarnings(DRIVER, '2026-12-09T04:00:00.000Z', '2026-12-10T04:00:00.000Z', 0.15);
    expect(ridesQuery?.getAll('completed_at')).toEqual([
      'gte.2026-12-09T04:00:00.000Z',
      'lt.2026-12-10T04:00:00.000Z',
    ]);
  });

  it('without the ledger it throws, so a card keeps its last figure instead of one without the cover', async () => {
    backend.onPath('/rest/v1/ledger_transactions', () => json({ message: 'timeout' }, { status: 500 }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(fetchHomeEarnings(DRIVER, '2026-12-10T04:00:00.000Z', null, 0.15)).rejects.toThrow();
  });

  it('without the ledger, a day with no covered discount still adds up', async () => {
    backend.onPath('/rest/v1/rides', () => json([PLAIN_TRIP]));
    backend.onPath('/rest/v1/ledger_transactions', () => json({ message: 'timeout' }, { status: 500 }));

    expect(await fetchHomeEarnings(DRIVER, '2026-12-10T04:00:00.000Z', null, 0.15)).toEqual({ amount: 850 + 100, trips: 1, gross: 1000 });
  });

  it("takes each trip's commission from its final snapshot, as Ganancias does", async () => {
    // A company ride charged at 10 %: the final snapshot says 195, not the live 15 % (293). A trip
    // with only an estimate snapshot keeps the live rate as the fallback.
    backend.onPath('/rest/v1/rides', (req) => {
      ridesQuery = new URL(req.path, 'http://x').searchParams;
      return json([
        { ...PROMO_TRIP, ride_pricing_snapshots: [
          { snapshot_type: 'estimate', commission_amount: 390 },
          { snapshot_type: 'final', commission_amount: 195 },
        ] },
        { ...PLAIN_TRIP, ride_pricing_snapshots: [{ snapshot_type: 'estimate', commission_amount: 999 }] },
      ]);
    });

    const result = await fetchHomeEarnings(DRIVER, '2026-12-10T04:00:00.000Z', null, 0.15);

    expect(result).toEqual({ amount: (1950 - 195) + (1000 - 150) + 100 + 553, trips: 2, gross: 2950 });
    expect(ridesQuery?.get('select')).toContain('ride_pricing_snapshots(snapshot_type,commission_amount)');
  });
});

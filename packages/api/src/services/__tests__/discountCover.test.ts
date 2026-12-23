// ============================================================
// TG-109: what the server paid the driver for a rider's discount, read from the
// ledger transaction `promo_subsidy:<ride id>` (00481, 00560).
//
// A real supabase-js client with a fake fetch: the test sees the request
// PostgREST would get, and answers with the rows RLS would let the caller read.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { setSupabaseClient } from '../../client';
import { attachDiscountCovers, fetchDiscountCovers } from '../_discount-cover';

const URL_BASE = 'https://fake-project.supabase.co';

interface LedgerRow {
  idempotency_key: string;
  ledger_entries: { amount: number }[];
}

let requests: URL[] = [];
let ledger: LedgerRow[] = [];
let failWith: number | null = null;

/** The keys of an `idempotency_key=in.(a,b)` filter. */
function keysOf(url: URL): string[] {
  const raw = url.searchParams.get('idempotency_key') ?? '';
  const match = /^in\.\((.*)\)$/.exec(raw);
  return match?.[1] ? match[1].split(',').map((k) => k.replace(/^"|"$/g, '')) : [];
}

async function fakeFetch(input: RequestInfo | URL): Promise<Response> {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  requests.push(url);
  if (failWith) {
    return new Response(JSON.stringify({ code: '57014', message: 'canceling statement due to statement timeout' }), {
      status: failWith,
      headers: { 'content-type': 'application/json' },
    });
  }
  const keys = new Set(keysOf(url));
  const rows = ledger.filter((r) => keys.has(r.idempotency_key));
  return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
}

const id = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

beforeEach(() => {
  requests = [];
  ledger = [];
  failWith = null;
  setSupabaseClient(createClient(URL_BASE, 'sb_publishable_test', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fakeFetch as typeof fetch },
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fetchDiscountCovers', () => {
  it("asks for the rides' cover transactions with the driver's entries", async () => {
    ledger = [{ idempotency_key: `promo_subsidy:${id(1)}`, ledger_entries: [{ amount: 553 }] }];

    const covers = await fetchDiscountCovers([id(1), id(2)]);

    expect(covers.get(id(1))).toBe(553);
    expect(covers.has(id(2))).toBe(false);
    expect(requests).toHaveLength(1);
    const [request] = requests as [URL];
    expect(request.pathname).toBe('/rest/v1/ledger_transactions');
    expect(request.searchParams.get('select')).toBe('idempotency_key,ledger_entries(amount)');
    expect(keysOf(request)).toEqual([`promo_subsidy:${id(1)}`, `promo_subsidy:${id(2)}`]);
    // The rule of getDriverPromoSubsidy (the trip detail): only a posted transaction was paid, so
    // the lists, the close and the receipt never say another amount than the detail.
    expect(request.searchParams.get('status')).toBe('eq.posted');
  });

  it("counts only the positive entry: an admin also reads the platform's", async () => {
    ledger = [{ idempotency_key: `promo_subsidy:${id(1)}`, ledger_entries: [{ amount: -553 }, { amount: 553 }] }];

    expect((await fetchDiscountCovers([id(1)])).get(id(1))).toBe(553);
  });

  it('splits a long list into requests of at most 100 keys', async () => {
    ledger = [{ idempotency_key: `promo_subsidy:${id(250)}`, ledger_entries: [{ amount: 100 }] }];
    const ids = Array.from({ length: 250 }, (_, i) => id(i + 1));

    const covers = await fetchDiscountCovers(ids);

    expect(requests.map((r) => keysOf(r).length)).toEqual([100, 100, 50]);
    expect(covers.get(id(250))).toBe(100);
  });

  it('asks nothing for no rides', async () => {
    expect((await fetchDiscountCovers([])).size).toBe(0);
    expect(requests).toHaveLength(0);
  });

  it('throws when the ledger cannot be read', async () => {
    failWith = 500;
    await expect(fetchDiscountCovers([id(1)])).rejects.toMatchObject({ code: '57014' });
  });
});

describe('attachDiscountCovers', () => {
  const promoRide = { id: id(1), discount_amount_cup: 650, shared_ride_discount_cup: 0, promo_code_id: 'p1', partner_discount_cup: 0 };
  const partnerRide = { id: id(2), discount_amount_cup: 300, shared_ride_discount_cup: 0, promo_code_id: null, partner_discount_cup: 300 };
  const sharedOnly = { id: id(3), discount_amount_cup: 462, shared_ride_discount_cup: 462, promo_code_id: null, partner_discount_cup: 0 };
  const plain = { id: id(4), discount_amount_cup: 0, shared_ride_discount_cup: 0, promo_code_id: null, partner_discount_cup: 0 };

  it('looks up only the rides whose discount the server covers, and sets 0 on the rest', async () => {
    ledger = [
      { idempotency_key: `promo_subsidy:${id(1)}`, ledger_entries: [{ amount: 553 }] },
      { idempotency_key: `promo_subsidy:${id(2)}`, ledger_entries: [{ amount: 255 }] },
    ];

    const rows = await attachDiscountCovers([promoRide, partnerRide, sharedOnly, plain]);

    expect(rows.map((r) => r.discount_cover_cup)).toEqual([553, 255, 0, 0]);
    expect(requests).toHaveLength(1);
    expect(keysOf(requests[0] as URL)).toEqual([`promo_subsidy:${id(1)}`, `promo_subsidy:${id(2)}`]);
  });

  it('makes no request when no ride has a covered discount', async () => {
    const rows = await attachDiscountCovers([sharedOnly, plain]);
    expect(rows.map((r) => r.discount_cover_cup)).toEqual([0, 0]);
    expect(requests).toHaveLength(0);
  });

  it('a covered ride with no cover transaction gets 0 (the cover came out at 0)', async () => {
    expect((await attachDiscountCovers([promoRide]))[0]?.discount_cover_cup).toBe(0);
  });

  it('never throws: without the ledger a covered ride is marked unknown, and a plain one is 0', async () => {
    failWith = 500;
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const rows = await attachDiscountCovers([promoRide, plain]);

    expect(rows).toHaveLength(2);
    expect('discount_cover_cup' in rows[0]!).toBe(false);
    expect(rows[0]?.discount_cover_unknown).toBe(true);
    expect(rows[1]?.discount_cover_cup).toBe(0);
    expect(rows[1]?.discount_cover_unknown).toBeUndefined();
    expect(console.warn).toHaveBeenCalled();
  });
});

describe('fetchDiscountCovers only puts ride ids in the filter', () => {
  it('drops a string that is not a ride id, so it cannot add keys of its own', async () => {
    const crafted = 'x","promo_subsidy:b2222222-0000-4000-8000-000000000002';
    await fetchDiscountCovers([crafted, id(1)]);
    expect(requests).toHaveLength(1);
    expect(keysOf(requests[0] as URL)).toEqual([`promo_subsidy:${id(1)}`]);
  });

  it('asks nothing when no id is a ride id', async () => {
    expect((await fetchDiscountCovers(['r-1', ''])).size).toBe(0);
    expect(requests).toHaveLength(0);
  });
});

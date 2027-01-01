// ============================================================
// TG-109: a past trip's detail says the same three figures as the close
// ("Cobras en efectivo", "Comisión", "Te quedan"), with the commission the
// server charged. A canceled trip says nothing was charged (TG-123).
//
// Under them go the lines of TG-332 (#1779), which add up to the same amounts
// (tripDetailFare.screen.test.tsx has that rule). A figure the server did not
// confirm is left out, never shown with "~" (TG332-R1-01).
//
// The real detail screen against the fake backend: the ride row and its latest
// pricing snapshot come from PostgREST like on the phone.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Dimensions } from 'react-native';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { fareAmount, formatCUP, formatTRC, TRICICOIN_NAME } from '@tricigo/utils';
import TripDetailScreen from '../../../app/trip/[id]';

const D = { ns: 'driver' };
const RIDE_ID = 'a1090000-0000-4000-8000-000000000001';

const RIDE = {
  id: RIDE_ID,
  customer_id: 'c1090000-0000-4000-8000-000000000001',
  driver_id: 'dp109000-0000-4000-8000-000000000001',
  status: 'completed',
  service_type: 'triciclo_basico',
  payment_method: 'cash',
  ride_mode: 'passenger',
  estimated_fare_cup: 2600,
  final_fare_cup: 2600,
  discount_amount_cup: 0,
  tip_amount: 0,
  pickup_address: 'El Capitolio',
  dropoff_address: 'Hotel Nacional',
  estimated_distance_m: 3000,
  estimated_duration_s: 600,
  created_at: '2026-12-08T12:00:00Z',
  completed_at: '2026-12-08T12:20:00Z',
};

const SNAPSHOT = {
  ride_id: RIDE_ID,
  snapshot_type: 'final',
  base_fare: 1000,
  per_km_rate: 400,
  per_minute_rate: 20,
  commission_rate: 0.15,
  commission_amount: 390,
};

const cell = (figure: 'cash' | 'commission' | 'net') =>
  document.querySelector<HTMLElement>(`[data-testid="driver-payment-${figure}"]`)?.textContent ?? '';

/** The first amount in a text ("-390 CUP (= 390 TriciCoin)" is -390). */
const amountIn = (text: string) => Number((text.match(/-?\d[\d.,]*/)?.[0] ?? 'NaN').replace(/[^0-9-]/g, ''));
const figure = (name: 'cash' | 'commission' | 'net') => amountIn(cell(name));
/** The amount of a line under the figures (its row holds the label and the amount). */
const rowAmount = (key: string, opts: Record<string, unknown> = {}) =>
  amountIn(getByText(tr(key, { ...D, ...opts })).parentElement!.children[1]?.textContent ?? '');
/** The last line, what stays, taken outside the figures above it. */
function keepRowAmount(): number {
  const label = [...document.querySelectorAll('*')].find((el) =>
    el.children.length === 0 && el.textContent === tr('trip.you_keep', D) && !el.closest('[data-testid="trip-detail-payment"]'));
  return amountIn(label?.parentElement?.children[1]?.textContent ?? '');
}

let backend: FakeSupabase;

/** The row with only the columns the read asked for, as PostgREST answers. */
function selected(path: string, row: Record<string, unknown>): Record<string, unknown> {
  const columns = new Set((new URL(`http://x${path}`).searchParams.get('select') ?? '').split(',').map((c) => c.trim()));
  if (columns.has('*') || columns.has('')) return row;
  return Object.fromEntries(Object.entries(row).filter(([column]) => columns.has(column)));
}

async function showDetail(ride: Record<string, unknown>, snapshot: Record<string, unknown> | null) {
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [selected(req.path, ride)]));
  backend.onPath('/rest/v1/ride_pricing_snapshots', (req) =>
    restRowsResponse(req, snapshot ? [snapshot] : []),
  );
  await renderScreen(TripDetailScreen);
  await waitFor(() => expect(screenText()).toContain('El Capitolio'));
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  setSearchParams({ id: RIDE_ID });
});

it('at 320 dp and 200 percent the commission label keeps a whole word and its amount moves below', async () => {
  const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
  try {
    await showDetail(RIDE, SNAPSHOT);
    const label = getByText(tr('trip.platform_commission_pct', { ns: 'driver', pct: 15 }));
    expect(parseFloat(label.style.minWidth)).toBeGreaterThanOrEqual(180);
    expect(label.parentElement!.style.flexWrap).toBe('wrap');
    expect(label.parentElement!.textContent).toContain('390 CUP');
    expect(label.parentElement!.textContent).toContain('390 TriciCoin');
  } finally { dimensions.mockRestore(); }
}, 30_000);

it('at 320 dp and 200 percent text wraps the completed pill within the heading', async () => {
  const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 800, scale: 2, fontScale: 2 });
  try {
    await showDetail(RIDE, SNAPSHOT);
    const title = getByText('Detalle del viaje');
    const row = title.parentElement!;
    const pill = row.lastElementChild as HTMLElement;
    expect(pill.textContent).toBe('Completado');
    expect(row.style.flexWrap).toBe('wrap');
    expect(title.style.flexBasis).toBe('55%');
    expect(title.style.maxWidth).toBe('100%');
    expect(pill.style.flexShrink).toBe('0');
    expect(pill.style.maxWidth).toBe('100%');
    expect(cell('cash')).toContain('2,600 CUP');
  } finally { dimensions.mockRestore(); }
});

describe("TG-109: a past trip's money", () => {
  it('a past trip says "Cobraste en efectivo", in the past tense (decision of 23/12)', async () => {
    await showDetail(RIDE, SNAPSHOT);
    expect(tr('trip_payment.cash_past', D)).toBe('Cobraste en efectivo');
    expect(screenText()).toContain('COBRASTE EN EFECTIVO');
    expect(screenText()).not.toContain(tr('trip_payment.cash', D).toUpperCase());
  }, 30000);

  it('a cash trip: the cash collected, the commission charged and what stayed, all exact', async () => {
    await showDetail(RIDE, SNAPSHOT);

    expect(screenText()).toContain(tr('trip_payment.cash_past', D).toUpperCase());
    expect(cell('cash')).toContain(formatCUP(2600));
    expect(cell('commission')).toBe(`${tr('trip_payment.commission', D)}${formatCUP(390)}`);
    expect(cell('net')).toBe(`${tr('trip_payment.net', D)}${formatCUP(2210)}`);
    expect(screenText()).not.toContain('~');
    // Where the commission comes from is said once, under the lines.
    expect(screenText().split(tr('trip.commission_deducted', D))).toHaveLength(2);
    expect(screenText()).not.toContain(tr('trip_payment.note_cash', D));
  }, 30000);

  it('only the estimate snapshot: the cash collected, and no commission the server never confirmed', async () => {
    await showDetail(RIDE, { ...SNAPSHOT, snapshot_type: 'estimate' });

    expect(cell('cash')).toBe(`${tr('trip_payment.cash_past', D).toUpperCase()}${formatCUP(2600)}`);
    expect(cell('commission')).toBe('');
    expect(cell('net')).toBe('');
    expect(screenText()).not.toContain('~');
    expect(screenText()).not.toContain(formatCUP(390));
    expect(screenText()).not.toContain(formatCUP(2210));
  }, 30000);

  it('a TriciCoin trip with only the estimate snapshot: nothing to collect, and nothing guessed', async () => {
    await showDetail({ ...RIDE, payment_method: 'tricicoin' }, { ...SNAPSHOT, snapshot_type: 'estimate' });

    expect(cell('cash')).toBe(`${tr('trip_payment.cash_past', D).toUpperCase()}${formatCUP(0)}`);
    expect(cell('net')).toBe('');
    expect(screenText()).toContain(tr('trip.tricicoin', D));
    expect(screenText()).not.toContain('~');
  }, 30000);

  it('a TriciCoin trip with a tip: what stayed leads, in TriciCoin, tip included', async () => {
    await showDetail(
      { ...RIDE, payment_method: 'tricicoin', tip_amount: 100 },
      { ...SNAPSHOT, commission_amount: 390 },
    );

    expect(screenText()).toContain(tr('trip_payment.net', D).toUpperCase());
    expect(cell('net')).toContain(formatTRC(2310));
    expect(cell('cash')).toBe(`${tr('trip_payment.cash_past', D)}${formatCUP(0)}`);
    expect(rowAmount('trip.tip')).toBe(100);
  }, 30000);

  describe("a promo trip: what TriciGo pays for the rider's discount", () => {
    // A 2,600 ride with a 650 promo: the rider paid 1,950 and the commission was 293.
    const promoRide = { ...RIDE, final_fare_cup: 1950, discount_amount_cup: 650 };
    const promoSnap = { ...SNAPSHOT, commission_amount: 293 };

    it('shows what the server paid, read from the ledger, as exact', async () => {
      // The ledger says 600: the rate changed after the ride (the live one would say 553).
      backend.onPath('/rest/v1/ledger_transactions', () =>
        json([{ idempotency_key: `promo_subsidy:${RIDE_ID}`, ledger_entries: [{ amount: 600 }] }]),
      );
      await showDetail(promoRide, promoSnap);

      // The ledger answers after the screen shows.
      await waitFor(() => expect(cell('net')).toBe(`${tr('trip_payment.net', D)}${formatCUP(1950 - 293 + 600)}`));
      expect(rowAmount('trip.promo_subsidy')).toBe(600);
      expect(keepRowAmount()).toBe(1950 - 293 + 600);
    }, 30000);

    it('without the ledger, the cash and the commission charged, and no guess of what stayed', async () => {
      // The server used the rate it snapshotted when the ride was created, and the subsidy can fail:
      // a recomputed one (553 here) would present a guess as what stayed.
      backend.onPath('/rest/v1/ledger_transactions', () =>
        json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 }),
      );
      await showDetail(promoRide, promoSnap);

      expect(cell('commission')).toBe(`${tr('trip_payment.commission', D)}${formatCUP(293)}`);
      expect(cell('cash')).toContain(formatCUP(1950));
      expect(cell('net')).toBe('');
      expect(screenText()).not.toContain('553');
      expect(screenText()).not.toContain(formatCUP(1657));
      expect(screenText()).not.toContain('~');
    }, 30000);
  });

  it('a charged card trip the line does not cover: the fare as charged, not as an estimate', async () => {
    await showDetail({ ...RIDE, payment_method: 'stripe' }, SNAPSHOT);

    expect(document.querySelector('[data-testid="trip-detail-payment"]')).toBeNull();
    expect(rowAmount('trip.total_fare')).toBe(2600);
    expect(screenText()).not.toContain(tr('ride_charge.estimated', { ns: 'common' }));
  }, 30000);

  // The card says the commission and what stayed twice, in the figures and in the lines that add
  // up: for every way of paying they have to be the same amounts.
  describe('the three figures and the lines under them never disagree', () => {
    const promo = { discount_amount_cup: 650 };
    const cases: [string, Record<string, unknown>, { commission: number; cover?: number; cash: number; net: number }][] = [
      ['cash, with a wait and a tip', { final_fare_cup: 2740, wait_time_charge_cup: 140, tip_amount: 100 }, { commission: 411, cash: 2740, net: 2429 }],
      ['TriciCoin', { payment_method: 'tricicoin' }, { commission: 390, cash: 0, net: 2210 }],
      ['mixed', { payment_method: 'mixed', cash_amount_cup: 1000, wallet_amount_cup: 1600 }, { commission: 390, cash: 1000, net: 2210 }],
      ['a promo code', { ...promo, final_fare_cup: 1950 }, { commission: 293, cover: 553, cash: 1950, net: 2210 }],
      ['a partner place', { discount_amount_cup: 260, final_fare_cup: 2340 }, { commission: 351, cover: 221, cash: 2340, net: 2210 }],
      ['a company, with its own rate', { payment_method: 'corporate', corporate_account_id: 'c1090000-0000-4000-8000-0000000000c0' }, { commission: 260, cash: 0, net: 2340 }],
    ];
    it.each(cases)('%s', async (_name, over, want) => {
      backend.onPath('/rest/v1/ledger_transactions', () =>
        json(want.cover ? [{ idempotency_key: `promo_subsidy:${RIDE_ID}`, ledger_entries: [{ amount: want.cover }] }] : []),
      );
      await showDetail({ ...RIDE, ...over }, { ...SNAPSHOT, commission_amount: want.commission });

      const wait = Number(over.wait_time_charge_cup ?? 0);
      const tip = Number(over.tip_amount ?? 0);
      const total = rowAmount('trip.total_fare');
      expect(total).toBe(Number(over.final_fare_cup ?? RIDE.final_fare_cup));
      expect(rowAmount('trip.trip_fare') + wait).toBe(total);
      expect(rowAmount('trip.platform_commission_pct', { pct: 15 })).toBe(-want.commission);
      expect(total - want.commission + tip + (want.cover ?? 0)).toBe(want.net);
      expect(keepRowAmount()).toBe(want.net);
      // One unit in the card: what went to the balance is TriciCoin in the figures and in the lines.
      const inBalance = over.payment_method === 'tricicoin' || over.payment_method === 'corporate';
      expect(screenText()).toContain(fareAmount(want.net, inBalance ? TRICICOIN_NAME : undefined));
      expect(screenText().includes(fareAmount(want.net))).toBe(!inBalance);

      expect(figure('cash')).toBe(want.cash);
      expect(figure('commission')).toBe(want.commission);
      expect(figure('net')).toBe(want.net);
      expect(screenText()).not.toContain('~');
    }, 30000);
  });

  it('a canceled trip: nothing was charged, no commission', async () => {
    await showDetail(
      { ...RIDE, status: 'canceled', final_fare_cup: null, completed_at: null, canceled_at: '2026-12-08T12:05:00Z' },
      { ...SNAPSHOT, snapshot_type: 'estimate' },
    );

    expect(screenText()).toContain(tr('ride_charge.not_charged', { ns: 'common' }));
    expect(document.querySelector('[data-testid="trip-detail-payment"]')).toBeNull();
    expect(screenText()).not.toContain(tr('trip_payment.commission', D));
    expect(screenText()).not.toContain(formatCUP(2600));
  }, 30000);
});

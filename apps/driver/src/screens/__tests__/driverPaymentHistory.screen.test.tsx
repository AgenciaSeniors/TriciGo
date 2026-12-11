// ============================================================
// TG-109: a past trip's detail says the same three figures as the close
// ("Cobras en efectivo", "Comisión", "Te quedan"), with the commission the
// server charged. A canceled trip says nothing was charged (TG-123).
//
// The real detail screen against the fake backend: the ride row and its latest
// pricing snapshot come from PostgREST like on the phone.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP, formatTRC } from '@tricigo/utils';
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

let backend: FakeSupabase;

async function showDetail(ride: Record<string, unknown>, snapshot: Record<string, unknown> | null) {
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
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

describe("TG-109: a past trip's money", () => {
  it('a cash trip: the cash collected, the commission charged and what stayed, all exact', async () => {
    await showDetail(RIDE, SNAPSHOT);

    expect(screenText()).toContain(tr('trip_payment.cash', D).toUpperCase());
    expect(cell('cash')).toContain(formatCUP(2600));
    expect(cell('commission')).toBe(`${tr('trip_payment.commission', D)}${formatCUP(390)}`);
    expect(cell('net')).toBe(`${tr('trip_payment.net', D)}${formatCUP(2210)}`);
    expect(screenText()).toContain(tr('trip_payment.note_cash', D));
    expect(screenText()).not.toContain('~');
    // The old names are gone.
    expect(screenText()).not.toContain(tr('trip.commission_deducted', D));
    expect(screenText()).not.toMatch(/\(= \d/);
  }, 30000);

  it('only the estimate snapshot: its commission was never charged, so the figures say "~"', async () => {
    await showDetail(RIDE, { ...SNAPSHOT, snapshot_type: 'estimate' });

    expect(cell('cash')).toContain(formatCUP(2600));
    expect(cell('cash')).not.toContain('~');
    expect(cell('commission')).toContain(`~${formatCUP(390)}`);
    expect(cell('net')).toContain(`~${formatCUP(2210)}`);
  }, 30000);

  it('a TriciCoin trip with a tip: what stayed leads, in TriciCoin, tip included', async () => {
    await showDetail(
      { ...RIDE, payment_method: 'tricicoin', tip_amount: 100 },
      { ...SNAPSHOT, commission_amount: 390 },
    );

    expect(screenText()).toContain(tr('trip_payment.net', D).toUpperCase());
    expect(cell('net')).toContain(formatTRC(2310));
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D)}${formatCUP(0)}`);
    expect(screenText()).toContain(tr('trip_payment.note_tricicoin_closed', D));
    expect(screenText()).toContain(tr('trip_payment.note_tip', { ...D, amount: formatTRC(100) }));
  }, 30000);

  describe("a promo trip: TriciGo's cover for the rider's discount", () => {
    // A 2,600 ride with a 650 promo: the rider paid 1,950 and the commission was 293.
    const promoRide = { ...RIDE, final_fare_cup: 1950, discount_amount_cup: 650, promo_code_id: 'p1090000-0000-4000-8000-000000000001' };
    const promoSnap = { ...SNAPSHOT, commission_amount: 293 };

    it('shows what the server paid, read from the ledger, as exact', async () => {
      // The ledger says 600: the rate changed after the ride (the live one would say 553).
      backend.onPath('/rest/v1/ledger_transactions', () =>
        json([{ idempotency_key: `promo_subsidy:${RIDE_ID}`, ledger_entries: [{ amount: 600 }] }]),
      );
      await showDetail(promoRide, promoSnap);

      // The ledger answers after the screen shows.
      await waitFor(() => expect(cell('net')).toBe(`${tr('trip_payment.net', D)}${formatCUP(1950 - 293 + 600)}`));
      expect(screenText()).toContain(tr('trip_payment.note_promo', { ...D, amount: formatTRC(600) }));
    }, 30000);

    it("without the ledger it falls back to the server's formula, marked \"~\"", async () => {
      // The server used the rate it snapshotted when the ride was created, and its cover block can
      // fail: a recomputed cover is an estimate even with the commission it charged.
      backend.onPath('/rest/v1/ledger_transactions', () =>
        json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 }),
      );
      await showDetail(promoRide, promoSnap);

      expect(cell('commission')).toBe(`${tr('trip_payment.commission', D)}${formatCUP(293)}`);
      expect(cell('net')).toBe(`${tr('trip_payment.net', D)}~${formatCUP(2210)}`);
      expect(screenText()).toContain(tr('trip_payment.note_promo', { ...D, amount: `~${formatTRC(553)}` }));
    }, 30000);
  });

  it('a charged card trip the line does not cover: the fare as charged, not as an estimate', async () => {
    await showDetail({ ...RIDE, payment_method: 'stripe' }, SNAPSHOT);

    expect(screenText()).toContain(`${tr('trip.total_fare', D)}: ${formatCUP(2600)}`);
    expect(screenText()).not.toContain(tr('ride_charge.estimated', { ns: 'common' }));
  }, 30000);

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

// ============================================================
// Driver app: the fare lines of a trip's detail (app/trip/[id].tsx), TG-332.
//
// A ride charged 3,040 CUP showed "Tarifa base 0 / Distancia 1,565 / Tiempo 0":
// the screen rebuilt each line from the snapshot's rates, but the charge is the
// price agreed at request time (strict pricing parity) plus the waiting charge,
// so the lines never added up. Now every amount shown is one the ride has and
// they add up; distance and time are shown without an amount.
// ============================================================

import { Dimensions } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, queryAllByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import TripDetailScreen from '../../../app/trip/[id]';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));

const DRIVER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Conductor Prueba',
  role: 'driver',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const RIDE_ID = '33200000-0000-4000-8000-000000000001';

const RIDE = {
  id: RIDE_ID,
  customer_id: '22222222-2222-4222-8222-222222222222',
  driver_id: '55555555-5555-4555-8555-555555555555',
  status: 'completed',
  ride_mode: 'passenger',
  service_type: 'moto_standard',
  payment_method: 'cash',
  pickup_address: 'El Capitolio',
  dropoff_address: '23 y 12, Vedado',
  pickup_lat: 23.1352,
  pickup_lng: -82.3597,
  dropoff_lat: 23.1418,
  dropoff_lng: -82.3806,
  estimated_fare_cup: 2900,
  final_fare_cup: 3040,
  final_fare_trc: 3040,
  wait_time_charge_cup: 140,
  discount_amount_cup: 0,
  surge_multiplier: 1,
  estimated_distance_m: 6600,
  actual_distance_m: 6600,
  estimated_duration_s: 1500,
  actual_duration_s: 1500,
  tip_amount: 100,
  created_at: '2026-12-10T15:00:00Z',
  accepted_at: '2026-12-10T15:01:00Z',
  pickup_at: '2026-12-10T15:08:00Z',
  completed_at: '2026-12-10T15:33:00Z',
  canceled_at: null,
  share_token: null,
  vehicle_id: null,
};

// The snapshot's rates are the ones that used to be multiplied: 6.6 km x 237 = 1,564.
const SNAPSHOT = {
  ride_id: RIDE_ID,
  snapshot_type: 'final',
  base_fare: 0,
  per_km_rate: 237,
  per_minute_rate: 0,
  commission_rate: 0.15,
  commission_amount: 456,
  subtotal: 2900,
  total: 2900,
  created_at: '2026-12-10T15:33:00Z',
};

let backend: FakeSupabase;
let ride: Record<string, unknown> = RIDE;
let snapshot: Record<string, unknown> = SNAPSHOT;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  ride = RIDE;
  snapshot = SNAPSHOT;
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
  backend.onPath('/rest/v1/ride_pricing_snapshots', (req) => restRowsResponse(req, [snapshot]));
  useAuthStore.getState().setUser(DRIVER as never);
  await backend.signIn(DRIVER);
});

/**
 * The amount shown next to a label (the label's row holds exactly two texts). Only the first amount
 * of the text counts: the commission is followed by its TriciCoin equivalent (TG-81).
 */
function amountOf(label: string): number {
  const row = getByText(label).parentElement!;
  const texts = Array.from(row.children).map((el) => el.textContent ?? '');
  expect(texts).toHaveLength(2);
  const first = (texts[1] ?? '').match(/-?\d[\d.,]*/);
  expect(first).not.toBeNull();
  return Number(first![0].replace(/[^0-9-]/g, ''));
}

describe('trip detail fare lines (TG-332)', { timeout: 30_000 }, () => {
  it('shows lines that add up to the 3,040 total', async () => {
    setSearchParams({ id: RIDE_ID });
    await renderScreen(TripDetailScreen);
    await waitFor(() => getByText(tr('trip.trip_fare', { ns: 'driver' })));

    const tripFare = amountOf(tr('trip.trip_fare', { ns: 'driver' }));
    const wait = amountOf(tr('trip.wait_charge', { ns: 'driver' }));
    const total = amountOf(tr('trip.total_fare', { ns: 'driver' }));
    const commission = amountOf(tr('trip.platform_commission_pct', { ns: 'driver', pct: 15 }));
    const tip = amountOf(tr('trip.tip', { ns: 'driver' }));
    const keep = amountOf(tr('trip.you_keep', { ns: 'driver' }));

    expect(tripFare).toBe(2900);
    expect(wait).toBe(140);
    expect(total).toBe(3040);
    expect(tripFare + wait).toBe(total);
    expect(commission).toBe(-456);
    expect(tip).toBe(100);
    expect(total + commission + tip).toBe(keep);
    expect(keep).toBe(2684);

    // The per-rate lines are gone: no "Tarifa base", no 1,564 / 1,565 amount.
    const text = screenText();
    expect(text).not.toContain(tr('trip.base_fare', { ns: 'driver' }));
    expect(text).not.toContain(formatCUP(1564));
    expect(text).not.toContain(formatCUP(1565));
  });

  it('shows distance and time as information, without an amount', async () => {
    setSearchParams({ id: RIDE_ID });
    await renderScreen(TripDetailScreen);
    await waitFor(() => getByText(tr('trip.distance_time', { ns: 'driver' })));

    const row = getByText(tr('trip.distance_time', { ns: 'driver' })).parentElement!;
    expect(row.textContent).toBe(
      tr('trip.distance_time', { ns: 'driver' }) + tr('trip.distance_time_value', { ns: 'driver', km: '6.6', min: 25 }),
    );
    expect(row.textContent).not.toMatch(/CUP|\$/);
  });

  // TG332-R1-01: a ride that was never charged shows no money the driver keeps.
  const ESTIMATE_SNAPSHOT = { ...SNAPSHOT, snapshot_type: 'estimate', commission_amount: 435, total: 2900 };
  const UNCHARGED = {
    final_fare_cup: null,
    final_fare_trc: null,
    completed_at: null,
    wait_time_charge_cup: 0,
    tip_amount: 0,
    cancellation_fee_cup: 0,
  };

  async function openWith(r: Record<string, unknown>, snap: Record<string, unknown> = ESTIMATE_SNAPSHOT) {
    ride = r;
    snapshot = snap;
    setSearchParams({ id: RIDE_ID });
    await renderScreen(TripDetailScreen);
    await waitFor(() => getByText(tr('trip.distance_time', { ns: 'driver' })));
  }

  function expectNoEarnings() {
    const text = screenText();
    expect(text).not.toContain(tr('trip.you_keep', { ns: 'driver' }));
    expect(text).not.toContain(tr('trip.platform_commission_pct', { ns: 'driver', pct: 15 }));
    expect(text).not.toContain(tr('trip.total_fare', { ns: 'driver' }));
    expect(text).not.toContain(formatCUP(2465));
    expect(text).not.toContain(formatCUP(435));
  }

  it('a canceled ride without a charge says nothing was charged', async () => {
    await openWith({ ...RIDE, ...UNCHARGED, status: 'canceled', canceled_at: '2026-12-10T15:05:00Z' });
    expectNoEarnings();
    expect(screenText()).toContain(tr('ride_charge.not_charged', { ns: 'common' }));
    expect(screenText()).not.toContain(formatCUP(2900));
  });

  it('a disputed ride that was never completed shows only an estimate', async () => {
    await openWith({ ...RIDE, ...UNCHARGED, status: 'disputed' });
    expectNoEarnings();
    expect(screenText()).toContain(tr('ride_charge.estimated', { ns: 'common' }));
  });

  it('a completed ride without a final fare shows only an estimate', async () => {
    await openWith({ ...RIDE, ...UNCHARGED, status: 'completed' });
    expectNoEarnings();
    expect(screenText()).toContain(tr('ride_charge.estimated', { ns: 'common' }));
  });

  it('a historical cancellation fee shows the fee, not earnings', async () => {
    await openWith({ ...RIDE, ...UNCHARGED, status: 'canceled', cancellation_fee_cup: 300 });
    expectNoEarnings();
    expect(screenText()).toContain(tr('ride_charge.cancellation_fee', { ns: 'common' }));
    expect(screenText()).toContain(formatCUP(300));
  });

  it('a disputed ride that was paid keeps its breakdown', async () => {
    await openWith({ ...RIDE, status: 'disputed' }, SNAPSHOT);
    expect(amountOf(tr('trip.you_keep', { ns: 'driver' }))).toBe(2684);
  });

  it('a paid ride with a final fare of 0 still shows the breakdown', async () => {
    await openWith(
      { ...RIDE, final_fare_cup: 0, final_fare_trc: 0, wait_time_charge_cup: 0, tip_amount: 0 },
      { ...SNAPSHOT, commission_amount: 0 },
    );
    expect(amountOf(tr('trip.total_fare', { ns: 'driver' }))).toBe(0);
    expect(amountOf(tr('trip.you_keep', { ns: 'driver' }))).toBe(0);
  });

  // TG332-R1-01 (round 2): a paid ride whose commission was never confirmed by a 'final'
  // snapshot keeps the charged fare, but no computed commission, deduction or net earnings.
  function expectNoConfirmedCommission() {
    const text = screenText();
    expect(text).not.toContain(tr('trip.platform_commission_pct', { ns: 'driver', pct: 15 }));
    expect(text).not.toContain(tr('trip.you_keep', { ns: 'driver' }));
    expect(text).not.toContain(tr('trip.commission_deducted', { ns: 'driver' }));
    expect(text).not.toContain(formatCUP(456));
    expect(text).not.toContain(formatCUP(2684));
    expect(text).not.toMatch(/TriciCoin\)/);
    expect(cardLabel()).not.toContain(tr('trip.you_keep', { ns: 'driver' }));
  }

  it('a paid ride with only an estimate snapshot shows no confirmed commission', async () => {
    await openWith(RIDE, ESTIMATE_SNAPSHOT);
    expectNoConfirmedCommission();
    expect(amountOf(tr('trip.total_fare', { ns: 'driver' }))).toBe(3040);
    expect(amountOf(tr('trip.wait_charge', { ns: 'driver' }))).toBe(140);
    expect(amountOf(tr('trip.tip', { ns: 'driver' }))).toBe(100);
  });

  it('a paid ride with no snapshot shows no confirmed commission', async () => {
    backend.onPath('/rest/v1/ride_pricing_snapshots', (req) => emptyRestResponse(req));
    ride = RIDE;
    setSearchParams({ id: RIDE_ID });
    await renderScreen(TripDetailScreen);
    await waitFor(() => getByText(tr('trip.total_fare', { ns: 'driver' })));
    expectNoConfirmedCommission();
    expect(amountOf(tr('trip.total_fare', { ns: 'driver' }))).toBe(3040);
  });

  // TG332-R1-02: the card groups its children for a screen reader, so its label carries every line.
  function cardLabel(): string {
    const el = getByText(tr('trip.distance_time', { ns: 'driver' })).closest('[aria-label]');
    expect(el).not.toBeNull();
    return el!.getAttribute('aria-label') ?? '';
  }

  it('the fare card reads every line to a screen reader', async () => {
    await openWith(RIDE, SNAPSHOT);
    const label = cardLabel();
    for (const [key, opts, amount] of [
      ['trip.trip_fare', {}, formatCUP(2900)],
      ['trip.wait_charge', {}, formatCUP(140)],
      ['trip.total_fare', {}, formatCUP(3040)],
      ['trip.platform_commission_pct', { pct: 15 }, formatCUP(456)],
      ['trip.tip', {}, formatCUP(100)],
      ['trip.you_keep', {}, formatCUP(2684)],
    ] as const) {
      expect(label).toContain(tr(key, { ns: 'driver', ...opts }));
      expect(label).toContain(amount);
    }
    expect(label).toContain(tr('trip.tc_equivalent', { ns: 'driver', tc: 456 }));
  });

  it('the screen reader label leaves out lines that are not shown', async () => {
    await openWith({ ...RIDE, wait_time_charge_cup: 0, tip_amount: 0, final_fare_cup: 2900, final_fare_trc: 2900 }, SNAPSHOT);
    const label = cardLabel();
    expect(label).not.toContain(tr('trip.wait_charge', { ns: 'driver' }));
    expect(label).not.toContain(tr('trip.tip', { ns: 'driver' }));
    expect(label).toContain(tr('trip.you_keep', { ns: 'driver' }));
  });

  it('the screen reader label of an uncharged ride says nothing was charged', async () => {
    await openWith({ ...RIDE, ...UNCHARGED, status: 'canceled' });
    const label = cardLabel();
    expect(label).toContain(tr('ride_charge.not_charged', { ns: 'common' }));
    expect(label).not.toContain(tr('trip.you_keep', { ns: 'driver' }));
  });

  // TG332-R1-01 (round 3): a promo discount is topped up by the server's subsidy
  // (complete_ride_and_pay, 00481/00537/00560), credited in its own ledger transaction.
  // Gross 3,040, promo 1,000, final 2,040, commission 306, tip 100, subsidy 850.
  const PROMO_RIDE = {
    ...RIDE,
    discount_amount_cup: 1000,
    shared_ride_discount_cup: 0,
    promo_code_id: '44444444-4444-4444-8444-444444444444',
    final_fare_cup: 2040,
    final_fare_trc: 2040,
  };
  const PROMO_SNAPSHOT = { ...SNAPSHOT, commission_amount: 306 };
  const SUBSIDY_PATH = '/rest/v1/ledger_transactions';

  it('a paid promo subsidy is a line and part of what the driver keeps', async () => {
    backend.onPath(SUBSIDY_PATH, (req) => restRowsResponse(req, [{ id: 'tx-1', ledger_entries: [{ amount: 850 }] }]));
    await openWith(PROMO_RIDE, PROMO_SNAPSHOT);
    const total = amountOf(tr('trip.total_fare', { ns: 'driver' }));
    const commission = amountOf(tr('trip.platform_commission_pct', { ns: 'driver', pct: 15 }));
    const tip = amountOf(tr('trip.tip', { ns: 'driver' }));
    const subsidy = amountOf(tr('trip.promo_subsidy', { ns: 'driver' }));
    const keep = amountOf(tr('trip.you_keep', { ns: 'driver' }));
    expect(total).toBe(2040);
    expect(commission).toBe(-306);
    expect(tip).toBe(100);
    expect(subsidy).toBe(850);
    expect(keep).toBe(2684);
    expect(total + commission + tip + subsidy).toBe(keep);
    const label = cardLabel();
    expect(label).toContain(`${tr('trip.promo_subsidy', { ns: 'driver' })}: +${formatCUP(850)}`);
    expect(label).toContain(`${tr('trip.you_keep', { ns: 'driver' })}: ${formatCUP(2684)}`);
  });

  // With large text its name and "+850 CUP" do not fit side by side, and the amount broke in two (TG-109).
  it("the subsidy's amount never breaks: its name takes the second line", async () => {
    backend.onPath(SUBSIDY_PATH, (req) => restRowsResponse(req, [{ id: 'tx-1', ledger_entries: [{ amount: 850 }] }]));
    await openWith(PROMO_RIDE, PROMO_SNAPSHOT);
    const amount = queryAllByText(`+${formatCUP(850)}`)[0]!;
    const row = amount.parentElement!;
    expect(row.firstElementChild!.textContent).toBe(tr('trip.promo_subsidy', { ns: 'driver' }));
    expect(getComputedStyle(amount).flexShrink).toBe('0');
    expect(getComputedStyle(row.firstElementChild!).flexShrink).toBe('1');
    expect(getComputedStyle(row).flexWrap).toBe('wrap');
  });

  it.each(['total_fare', 'you_keep'])('with text twice as large, the amount of %s takes its own line, whole', async (key) => {
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 } as never);
    backend.onPath(SUBSIDY_PATH, (req) => emptyRestResponse(req));
    await openWith(PROMO_RIDE, PROMO_SNAPSHOT);
    const row = queryAllByText(tr(`trip.${key}`, { ns: 'driver' })).map((el) => el.parentElement!).find((el) => /\d CUP$/.test(el.lastElementChild!.textContent!))!;
    expect(getComputedStyle(row).flexWrap).toBe('wrap');
    expect(getComputedStyle(row.firstElementChild!).flexGrow).toBe('1');
    expect(getComputedStyle(row.lastElementChild!).flexShrink).toBe('0');
    vi.mocked(Dimensions.get).mockRestore();
  });

  it('a promo whose subsidy was not paid adds nothing to what the driver keeps', async () => {
    backend.onPath(SUBSIDY_PATH, (req) => emptyRestResponse(req));
    await openWith(PROMO_RIDE, PROMO_SNAPSHOT);
    expect(screenText()).not.toContain(tr('trip.promo_subsidy', { ns: 'driver' }));
    expect(amountOf(tr('trip.you_keep', { ns: 'driver' }))).toBe(1834);
    expect(cardLabel()).toContain(`${tr('trip.you_keep', { ns: 'driver' })}: ${formatCUP(1834)}`);
  });

  it('a promo whose subsidy could not be read shows no total of what the driver keeps', async () => {
    backend.onPath(SUBSIDY_PATH, () => json({ code: '500', message: 'boom' }, { status: 500 }));
    await openWith(PROMO_RIDE, PROMO_SNAPSHOT);
    expect(amountOf(tr('trip.platform_commission_pct', { ns: 'driver', pct: 15 }))).toBe(-306);
    expect(screenText()).not.toContain(tr('trip.you_keep', { ns: 'driver' }));
    expect(screenText()).not.toContain(formatCUP(1834));
    expect(screenText()).not.toContain(formatCUP(2684));
    expect(cardLabel()).not.toContain(tr('trip.you_keep', { ns: 'driver' }));

    // It says what is missing, and asking again brings it (TG-36).
    expect(screenText()).toContain(tr('earnings.subsidy_unread', { ns: 'driver' }));
    backend.onPath(SUBSIDY_PATH, () => json([{ id: 'lt-1', ledger_entries: [{ amount: 850 }] }]));
    await press(getButton('Reintentar'));
    await waitFor(() => expect(amountOf(tr('trip.you_keep', { ns: 'driver' }))).toBe(2684));
    expect(screenText()).not.toContain(tr('earnings.subsidy_unread', { ns: 'driver' }));
  });
});

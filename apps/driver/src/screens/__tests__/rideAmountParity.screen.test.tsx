// ============================================================
// TG-102 R1-02: one unit for a trip's money on every driver screen.
//
// The cross-review found the same TriciCoin trip as "Tarifa total 4,268
// TriciCoin" on the trip summary, "Tarifa total 4,268 CUP" and "Propina +40
// CUP" on its detail, and "Cobrado al cliente: 4,308 CUP" in the trips list.
//
// The rule (driverRideUnit, @tricigo/utils): a trip that goes to the driver's
// TriciCoin balance (paid with TriciCoin, split or not, or by a company; Eduardo,
// 25/12) shows its fare, its breakdown, the tip and the totals in TriciCoin;
// cash and mixed in CUP. The number always comes
// from the CUP fields. The commission comes off the driver's TriciCoin balance
// whatever the method: on a TriciCoin trip it reads "-X TriciCoin", on the
// others "-X CUP (= X TriciCoin)" (Eduardo, 23/12).
//
// The reviewer's trip: estimated 4,568, discount 300, final 4,268, tip 40,
// charged to the rider 4,308. (The active trip's "Vas a ganar" is checked in
// driverTripDistances.screen.test.tsx, which has the mocks that screen needs.)
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ride } from '@tricigo/types';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { exchangeRateService } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import TripDetailScreen from '../../../app/trip/[id]';
import TripsScreen from '../../../app/(tabs)/trips';
import { TripCompleteView } from '@/components/trip/TripCompleteView';
import { IncomingRideCard } from '@/components/IncomingRideCard';

vi.mock('@/hooks/useDriverRide', () => ({ useDriverRideActions: () => ({ clearCompletedTrip: vi.fn() }) }));
vi.mock('expo-sharing', () => ({ shareAsync: vi.fn(), isAvailableAsync: vi.fn(() => Promise.resolve(false)) }));

const DRIVER_USER = 'd0000000-0000-4000-8000-000000000001';
const DRIVER_PROFILE = 'dp000000-0000-4000-8000-000000000001';
const RIDE_ID = 'r0000000-0000-4000-8000-000000000001';

const BASE = {
  id: RIDE_ID, customer_id: 'c0000000-0000-4000-8000-000000000001', driver_id: DRIVER_PROFILE, status: 'completed',
  service_type: 'triciclo_basico', payment_method: 'tricicoin', is_split: false, ride_mode: 'passenger',
  estimated_fare_cup: 4568, estimated_fare_trc: 4568, final_fare_cup: 4268, final_fare_trc: 4268,
  discount_amount_cup: 300, tip_amount: 40, wait_time_charge_cup: 0,
  estimated_distance_m: 3200, actual_distance_m: 3100, estimated_duration_s: 900, actual_duration_s: 840,
  pickup_address: 'Capitolio', dropoff_address: 'Hotel Nacional', exchange_rate_usd_cup: 980,
  created_at: new Date().toISOString(), completed_at: new Date().toISOString(),
  ride_pricing_snapshots: [],
};
/** Rides completed before 00379 hold USD cents in the *_trc fields (435 = $4.35). */
const LEGACY = { ...BASE, estimated_fare_trc: 466, final_fare_trc: 435 };

const CASES = [
  { name: 'tricicoin', ride: BASE, unit: 'TriciCoin' },
  { name: 'tricicoin, legacy *_trc', ride: LEGACY, unit: 'TriciCoin' },
  { name: 'split tricicoin', ride: { ...BASE, is_split: true }, unit: 'TriciCoin' },
  { name: 'corporate', ride: { ...BASE, payment_method: 'corporate' }, unit: 'TriciCoin' },
  { name: 'cash', ride: { ...BASE, payment_method: 'cash' }, unit: 'CUP' },
  { name: 'mixed', ride: { ...BASE, payment_method: 'mixed' }, unit: 'CUP' },
] as const;
const OTHER = (unit: string) => (unit === 'CUP' ? 'TriciCoin' : 'CUP');
/** The commission line names both units on every trip: take it out before checking the rest. */
const withoutCommission = (text: string) => text.replace(/-[\d,]+ CUP \(= [\d,]+ TriciCoin\)/g, '').replace(/1 CUP = 1 TriciCoin/g, '');
/** Cash is always in CUP (TG-109): a trip that goes to the driver's TriciCoin balance says that there is none to collect. */
const withoutNoCash = (text: string) => text.replace(/Cobra(?:s|ste) en efectivo~?0 CUP/g, '');
/** One of the three figures of TG-109, with its name: what stays, the cash or the commission. */
const figure = (name: 'net' | 'cash' | 'commission') =>
  document.querySelector(`[data-testid="driver-payment-${name}"]`)?.textContent ?? '';
/** What the commission line says on a trip in `unit`. */
const commissionText = (unit: string, amount: string) =>
  (unit === 'TriciCoin' ? `-${amount} TriciCoin` : `-${amount} CUP (= ${amount} TriciCoin)`);
const LEGACY_NUMBERS = /\b(?:435|466|475|506|396)\b/;

let backend: FakeSupabase;

beforeEach(async () => {
  exchangeRateService.invalidateCache();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 980, is_current: true }]));
  await backend.signIn({ id: DRIVER_USER });
  useAuthStore.setState({ user: { id: DRIVER_USER } as never, isAuthenticated: true });
  useDriverStore.setState({ profile: { id: DRIVER_PROFILE, user_id: DRIVER_USER } as never });
  useDriverRideStore.setState({ activeTrip: null });
});

describe.each(CASES)('TG-102 R1-02 driver parity: a $name trip', ({ ride, unit }) => {
  const other = OTHER(unit);
  const amounts = () => withoutCommission(withoutNoCash(screenText()));

  it('the trip summary: total fare, tip and what is kept in one unit', async () => {
    useDriverRideStore.setState({ activeTrip: ride as never });
    // The commission is the one the server charged (useDriverFareMoney, TG-36).
    backend.onPath('/rest/v1/ride_pricing_snapshots', (req) =>
      restRowsResponse(req, [{ ride_id: RIDE_ID, snapshot_type: 'final', commission_rate: 0.15, commission_amount: 640 }]),
    );
    await renderScreen(TripCompleteView);
    await waitFor(() => expect(screenText()).toContain(commissionText(unit, '640')));
    expect(screenText()).toContain(`Tarifa total4,268 ${unit}`);
    expect(screenText()).toContain(`+40 ${unit}`);
    expect(screenText()).toContain(`Te quedas con3,668 ${unit}`);
    if (unit === 'TriciCoin') expect(screenText()).not.toContain('(= 640 TriciCoin)');
    expect(amounts()).not.toMatch(new RegExp(`\\d ${other}`));
    expect(amounts()).not.toMatch(LEGACY_NUMBERS);
  }, 30000);

  it('the trip detail: hero, breakdown, tip and total in one unit', async () => {
    setSearchParams({ id: RIDE_ID });
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
    backend.onPath('/rest/v1/ride_pricing_snapshots', (req) =>
      restRowsResponse(req, [{ ride_id: RIDE_ID, snapshot_type: 'final', base_fare: 500, per_km_rate: 300, per_minute_rate: 20, commission_rate: 0.15, commission_amount: 640 }]),
    );
    await renderScreen(TripDetailScreen);
    await waitFor(() => expect(screenText()).toContain(`Tarifa total4,268 ${unit}`));
    expect(screenText()).toContain(`Propina+40 ${unit}`);
    expect(screenText()).toContain(`Te quedas con3,668 ${unit}`);
    expect(amounts()).not.toMatch(new RegExp(`\\d ${other}`));
    expect(amounts()).not.toMatch(LEGACY_NUMBERS);
    expect(screenText()).toContain(commissionText(unit, '640'));
    if (unit === 'TriciCoin') expect(screenText()).not.toContain('(= 640 TriciCoin)');
  }, 30000);

  it('the trips list: earned, charged to the rider and tip in one unit, the method named', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
    await renderScreen(TripsScreen);
    await waitFor(() => expect(screenText()).toContain(`Cobrado al cliente: 4,308 ${unit}`));
    expect(screenText()).toContain(`Incluye propina +40 ${unit}`);
    expect(amounts()).not.toMatch(new RegExp(`\\d ${other}`));
    expect(amounts()).not.toMatch(LEGACY_NUMBERS);
    const method = { tricicoin: 'TriciCoin', corporate: tr('payment.corporate', { ns: 'driver' }), cash: 'Efectivo', mixed: 'Mixto' }[ride.payment_method];
    expect(screenText()).toMatch(new RegExp(`propina \\+40 ${unit}${method}`));
  }, 30000);

  // Eduardo, 23/12: the offer counts what the rider will pay, the estimate minus the discount
  // (4,568 − 300), not the gross estimate. With TG-109 it says it in three figures: that fare is
  // the cash to collect, 640 is its commission, and 3,628 is what stays.
  it('the offer card: the three figures of the fare after the discount, in the ride unit', async () => {
    const offer = {
      ...ride, status: 'searching', final_fare_cup: null, final_fare_trc: null, tip_amount: 0,
      pickup_location: { latitude: 23.1352, longitude: -82.3597 }, dropoff_location: { latitude: 23.1436, longitude: -82.3828 },
      offer_expires_at: new Date(Date.now() + 60_000).toISOString(),
    } as unknown as Ride;
    await renderScreen(IncomingRideCard, { onAccept: () => {}, driverCustomRateCup: null, serviceConfig: null, ride: offer });
    await waitFor(() => expect(screenText()).toContain('Hotel Nacional'), 3000);
    expect(figure('net')).toBe(`TE QUEDAN~3,628 ${unit}`);
    expect(figure('cash')).toMatch(unit === 'CUP' ? /^Cobras en efectivo~4,268 CUP$/ : /^Cobras en efectivo~?0 CUP$/);
    // The commission of a company ride is the one of its contract, which the offer does not know.
    expect(figure('commission')).toBe(ride.payment_method === 'corporate' ? '' : `Comisión~640 ${unit}`);
    expect(screenText()).not.toContain('4,568');
    expect(figure('net') + figure('cash') + figure('commission')).not.toMatch(LEGACY_NUMBERS);
  }, 30000);
});

// ============================================================
// TG-102 R1-02: one unit for a ride's money on every rider screen.
//
// The cross-review found the same TriciCoin ride in TriciCoin on the completion
// and in CUP on its discount line, and the completion reading final_fare_trc,
// which on a legacy ride (before 00379) holds USD cents: "475 TriciCoin" for a
// ride the history showed as 4,308.
//
// The rule (formatRideAmount, @tricigo/utils): a ride paid in full with
// TriciCoin and not split shows its fare, discount, waiting charge, tip and
// totals in TriciCoin; cash, mixed, corporate and split rides in CUP. The
// number always comes from the CUP fields.
//
// The reviewer's ride: estimated 4,568, discount 300, final 4,268, tip 40,
// charged 4,308. It renders on the active ride, the completion, the history
// list and the detail, and on two cards those screens carry: "Sube tu oferta"
// and the question that closes a trip. (The booking sheet and the search screen
// price an estimate, not a ride row: the review checked them and they follow the
// rule.)
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import { renderScreen, screenText, waitFor, getByText, getButton, getField, press, typeInto } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { exchangeRateService, setOnlineStatus } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideActiveView } from '@/components/RideActiveView';
import { RideCompleteView } from '@/components/RideCompleteView';
import { FareRaiseCard } from '@/components/FareRaiseCard';
import RidesScreen from '../../../app/(tabs)/rides';
import RideDetailScreen from '../../../app/ride/[id]';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
vi.mock('@/hooks/useDriverPosition', () => ({
  useDriverPositionWithCache: () => ({ position: null, isCached: false, cachedAt: null, isStale: false }),
  useDriverPosition: () => null,
}));
vi.mock('@/services/mapbox.service', () => ({ getRouteETA: async () => null }));
vi.mock('@/hooks/useETA', () => ({ useETA: () => ({ etaMinutes: null, etaPhase: null, isCalculating: false }) }));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  fetchRoute: async () => null,
  fetchMultiStopRoute: async () => null,
}));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba',
  role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const DRIVER_PROFILE_ID = '44444444-4444-4444-8444-444444444444';
const DRIVER_USER_ID = '55555555-5555-4555-8555-555555555555';

/** The reviewer's ride: 4,568 − 300 = 4,268, plus a 40 tip = 4,308. */
const BASE = {
  id: RIDE_ID, customer_id: RIDER.id, driver_id: DRIVER_PROFILE_ID, status: 'completed',
  ride_mode: 'passenger', service_type: 'triciclo_basico', payment_method: 'tricicoin', is_split: false,
  pickup_address: 'El Capitolio', dropoff_address: 'Hotel Nacional',
  pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1436, dropoff_lng: -82.3815,
  pickup_location: '0101000020E6100000C2172653059754C0516B9A779C223740',
  dropoff_location: '0101000020E6100000E3361AC05B9854C0A3923A014D243740',
  estimated_fare_cup: 4568, estimated_fare_trc: 4568, final_fare_cup: 4268, final_fare_trc: 4268,
  discount_amount_cup: 300, tip_amount: 40, wait_time_charge_cup: 0,
  estimated_distance_m: 3200, actual_distance_m: 3100, estimated_duration_s: 900, actual_duration_s: 840,
  exchange_rate_usd_cup: 980,
  created_at: '2026-12-08T12:00:00Z', accepted_at: '2026-12-08T12:01:00Z', pickup_at: '2026-12-08T12:05:00Z',
  completed_at: '2026-12-08T12:20:00Z', canceled_at: null, share_token: null, vehicle_id: null,
};
/** Rides completed before 00379 hold USD cents in the *_trc fields (435 = $4.35). */
const LEGACY = { ...BASE, estimated_fare_trc: 466, final_fare_trc: 435 };

const CASES = [
  { name: 'tricicoin', ride: BASE, unit: 'TriciCoin' },
  { name: 'tricicoin, legacy *_trc', ride: LEGACY, unit: 'TriciCoin' },
  { name: 'cash', ride: { ...BASE, payment_method: 'cash' }, unit: 'CUP' },
  { name: 'mixed', ride: { ...BASE, payment_method: 'mixed' }, unit: 'CUP' },
] as const;
const OTHER = (unit: string) => (unit === 'CUP' ? 'TriciCoin' : 'CUP');
/** Legacy numbers that a *_trc read would print. */
const LEGACY_NUMBERS = /\b(?:435|466|475|506)\b/;

/** What the server writes when it charges a mixed ride (00637). The other methods do not read it. */
const MIXED_PAID = { wallet_amount_cup: 1000, cash_amount_cup: 3268 };
/** How the ride is paid (TG-109): what leaves the balance in TriciCoin, the cash in CUP. It has its own check. */
const paymentLine = () => document.querySelector('[data-testid="ride-payment-line"]')?.textContent ?? '';
const amounts = () => screenText().replace(paymentLine(), '');

let backend: FakeSupabase;
const initialOS = Platform.OS;

beforeEach(async () => {
  setOnlineStatus(true);
  exchangeRateService.invalidateCache();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 980, is_current: true }]));
  backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () =>
    json([{ user_id: DRIVER_USER_ID, rating_avg: 4.8, total_rides_completed: 120 }]),
  );
  backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{ full_name: 'Carlos Pérez', phone: null, avatar_url: null }]));
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});
afterEach(() => { (Platform as { OS: string }).OS = initialOS; });

describe.each(CASES)('TG-102 R1-02 rider parity: a $name ride', ({ ride, unit }) => {
  const other = OTHER(unit);

  it('the active ride: the fare to pay and the struck-through fare in one unit', async () => {
    useRideStore.setState({ activeRide: { ...ride, status: 'in_progress', final_fare_cup: null, final_fare_trc: null, tip_amount: 0 } as never });
    await renderScreen(RideActiveView);
    await waitFor(() => expect(screenText()).toContain(`4,268 ${unit}`));
    expect(screenText()).toContain(`4,568 ${unit}`);
    expect(paymentLine()).toContain(unit === 'CUP' ? 'Pago en efectivo: ~4,268 CUP' : 'Pago con tu saldo: ~4,268 TriciCoin');
    expect(screenText()).not.toMatch(new RegExp(`\\d ${other}`));
    expect(screenText()).not.toMatch(LEGACY_NUMBERS);
  }, 30000);

  it('the question that closes the trip: what a yes charges', async () => {
    useRideStore.setState({ activeRide: { ...ride, status: 'in_progress', final_fare_cup: null, final_fare_trc: null, tip_amount: 0,
      finish_requested_at: '2026-12-08T12:19:00Z' } as never });
    await renderScreen(RideActiveView);
    await waitFor(() => expect(screenText()).toContain(`Si confirmas, se cobran unos 4,268 ${unit}.`));
    expect(screenText()).not.toMatch(new RegExp(`\\d ${other}`));
  }, 30000);

  it('"Sube tu oferta": the price to keep and the one to pay', async () => {
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [
      { key: 'fare_raise_enabled', value: true }, { key: 'fare_raise_steps_pct', value: [10] },
      { key: 'fare_raise_after_s', value: 0 },
    ]));
    await renderScreen(FareRaiseCard, {
      ride: { ...ride, status: 'searching', driver_id: null, final_fare_cup: null, tip_amount: 0,
        created_at: new Date(Date.now() - 60_000).toISOString() } as never,
      onRaised: () => {},
    });
    await waitFor(() => expect(screenText()).toContain(`el precio sigue en 4,268 ${unit}`));
    expect(screenText()).toMatch(new RegExp(`\\+10 %: pagas [\\d,]+ ${unit}`));
    expect(screenText()).not.toMatch(new RegExp(`\\d ${other}`));
  }, 30000);

  // The lines are the ones of every other place that shows this price (FareLines, TG-36).
  it('the completion: the total, its lines and the method', async () => {
    useRideStore.setState({
      activeRide: { ...ride, ...MIXED_PAID } as never,
      rideWithDriver: {
        id: RIDE_ID, status: 'completed', driver_user_id: DRIVER_USER_ID, driver_name: 'Carlos Pérez',
        driver_avatar_url: null, driver_rating: 4.9, driver_total_rides: 10, vehicle_make: 'Triciclo',
        vehicle_model: 'Eléctrico', vehicle_color: 'Rojo', vehicle_plate: 'P000000', vehicle_year: 2024,
      } as never,
    });
    await renderScreen(RideCompleteView);
    await waitFor(() => expect(screenText()).toContain(`4,308 ${unit}`));
    expect(screenText()).toContain(`Tarifa del viaje4,568 ${unit}Descuento-300 ${unit}Propina+40 ${unit}`);
    expect(paymentLine()).toBe({
      tricicoin: 'Cobrado de tu saldo: 4,308 TriciCoin',
      cash: 'Pago en efectivo al conductor: 4,268 CUPLa propina, 40 TriciCoin, se cobró de tu saldo.',
      mixed: 'Cobrado de tu saldo: 1,040 TriciCoin · En efectivo al conductor: 3,268 CUP',
    }[ride.payment_method]);
    expect(amounts()).not.toMatch(new RegExp(`\\d ${other}`));
    expect(screenText()).not.toMatch(LEGACY_NUMBERS);
  }, 30000);

  // Eduardo, 23/12: the tip of a mixed ride is written in CUP. What is charged
  // does not change; only the unit on the chips, the field and the button.
  it('the tip: chips, the custom amount and the button in one unit', async () => {
    useRideStore.setState({
      activeRide: { ...ride, ...MIXED_PAID, tip_amount: 0 } as never,
      rideWithDriver: {
        id: RIDE_ID, status: 'completed', driver_user_id: DRIVER_USER_ID, driver_name: 'Carlos Pérez',
        driver_avatar_url: null, driver_rating: 4.9, driver_total_rides: 10, vehicle_make: 'Triciclo',
        vehicle_model: 'Eléctrico', vehicle_color: 'Rojo', vehicle_plate: 'P000000', vehicle_year: 2024,
      } as never,
    });
    await renderScreen(RideCompleteView);
    if (ride.payment_method === 'cash') {
      await waitFor(() => expect(screenText()).toContain('4,268 CUP'));
      expect(screenText()).not.toContain('¿Dejar propina?');
      return;
    }
    await waitFor(() => expect(screenText()).toContain('¿Dejar propina?'));
    // 10 % of 4,268, rounded as tipAmountForPercent does.
    expect(getButton(new RegExp(`^10% · [\\d,]+ ${unit}$`))).toBeTruthy();
    expect(amounts()).not.toMatch(new RegExp(`\\d ${other}`));
    await press(getButton('Otra cantidad'));
    const field = getField(`Escribe un monto en ${unit}`);
    await typeInto(field, '50');
    await waitFor(() => expect(screenText()).toContain(`= 50 ${unit}`));
    expect(getButton(`Dar propina · 50 ${unit}`)).toBeTruthy();
    expect(amounts()).not.toMatch(new RegExp(`\\d ${other}`));
  }, 30000);

  it.each(['ios', 'web'])('the history list on %s: total and tip in one unit', async (os) => {
    (Platform as { OS: string }).OS = os;
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
    await renderScreen(RidesScreen);
    await waitFor(() => expect(screenText()).toContain(`4,308 ${unit}`));
    expect(screenText()).toContain(`+40 ${unit}`);
    expect(screenText()).not.toMatch(new RegExp(`\\d ${other}`));
    expect(screenText()).not.toMatch(LEGACY_NUMBERS);
  }, 30000);

  it('an old cancellation fee: the list and the detail in one unit', async () => {
    const canceled = { ...ride, status: 'canceled', final_fare_cup: null, final_fare_trc: null, tip_amount: 0,
      completed_at: null, canceled_at: '2026-12-08T12:20:00Z', cancellation_fee_cup: 200 };
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [canceled]));
    const list = await renderScreen(RidesScreen);
    await waitFor(() => expect(screenText()).toContain(`200 ${unit}`));
    expect(screenText()).not.toMatch(new RegExp(`\\d ${other}`));
    await list.unmount();
    setSearchParams({ id: RIDE_ID });
    await renderScreen(RideDetailScreen);
    await waitFor(() => expect(document.querySelector('[data-testid="ride-detail-total"]')?.textContent).toBe(`200 ${unit}`));
    expect(screenText()).not.toMatch(new RegExp(`\\d ${other}`));
  }, 30000);

  it('the detail: fare, discount, tip and total in one unit, the method named', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
    setSearchParams({ id: RIDE_ID });
    await renderScreen(RideDetailScreen);
    await waitFor(() => getByText('Detalle del viaje'));
    await waitFor(() => expect(document.querySelector('[data-testid="ride-detail-total"]')?.textContent).toBe(`4,308 ${unit}`));
    expect(screenText()).toContain(`-300 ${unit}`);
    expect(screenText()).toContain(`+40 ${unit}`);
    expect(screenText()).not.toMatch(new RegExp(`\\d ${other}`));
    expect(screenText()).not.toMatch(LEGACY_NUMBERS);
    if (ride.payment_method === 'tricicoin') expect(screenText()).toContain('Método de pagoTriciCoin');
  }, 30000);
});

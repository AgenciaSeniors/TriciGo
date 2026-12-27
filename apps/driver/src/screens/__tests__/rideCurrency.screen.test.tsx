// A ride has one currency wherever the driver reads it (TG-102): TriciCoin when it reaches the driver's
// TriciCoin balance (paid with TriciCoin, split or not, or by a company), CUP in cash or mixed. The offer and the end of the trip said
// TriciCoin while the trip, "Ya terminé el viaje", the detail and the list said CUP.
// The offer has its own test, offerCardCurrency.screen.test.tsx, with the cases of its push. So does the
// assistant: its greeting in assistant.screen.test.tsx, its answers in facts.test.ts of its function.
import type { ComponentType } from 'react';
import type { Ride } from '@tricigo/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { serveFareRide } from '@tricigo/screen-test/fare-backend';
import { FARE_DRIVER_USER_ID, FARE_RIDES, PAID_FARE_RIDES, type FareRideCase } from '@tricigo/screen-test/fare-rides';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('@/hooks/useDriverRide', () => ({ useDriverRideActions: () => ({ clearCompletedTrip: vi.fn() }) }));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('@/components/ExcessDistanceSheet', () => ({ ExcessDistanceSheet: () => null }));

import TripDetailScreen from '../../../app/trip/[id]';
import TripsScreen from '../../../app/(tabs)/trips';
import { TripCompleteView } from '@/components/trip/TripCompleteView';
import { FinishRideSheet } from '@/components/trip/FinishRideSheet';
import { WaitTimer } from '@/components/trip/WaitTimer';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';

const D = { ns: 'driver' };
let backend: FakeSupabase;
let current: FareRideCase;

function show(c: FareRideCase) {
  current = c;
  setSearchParams({ id: c.ride.id });
  useDriverRideStore.setState({ activeTrip: c.ride as unknown as Ride });
}

/**
 * Everything the driver reads or hears, without the texts that name both currencies on purpose and
 * the cash to collect, which is always in CUP, also when it is 0 (TG-109).
 */
function said(): string {
  const labels = [...document.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label'));
  return [screenText(), ...labels].join(' | ')
    .replaceAll(tr('trip.commission_deducted', D), '')
    .replace(new RegExp(`(?:${tr('trip_payment.cash', D)}|${tr('trip_payment.cash_past', D)}):? ?~?[\\d,]+ CUP`, 'gi'), '')
    .replace(/\(= [\d,]+ TriciCoin\)/g, '');
}
const units = () => new Set([...said().matchAll(/\d (CUP|TriciCoin)/g)].map((m) => m[1]));

beforeEach(async () => {
  backend = installFakeSupabase();
  serveFareRide(backend, () => current);
  await backend.signIn({ id: FARE_DRIVER_USER_ID });
  useAuthStore.setState({ user: { id: FARE_DRIVER_USER_ID } } as never);
  useDriverStore.setState({ profile: { id: 'driver-1', user_id: FARE_DRIVER_USER_ID } } as never);
});

const inTriciCoin = PAID_FARE_RIDES.filter((c) => ['tricicoin', 'corporate'].includes(c.ride.payment_method));
const paidWithTriciCoin = inTriciCoin.find((c) => c.ride.payment_method === 'tricicoin')!;
const split = { ...paidWithTriciCoin, name: 'split, in TriciCoin', ride: { ...paidWithTriciCoin.ride, is_split: true } };
const SCREENS = [
  ['the detail', TripDetailScreen, () => getByText('Te quedas con')],
  ['the end of the trip', TripCompleteView, () => getByText('Te quedas con')],
  ['Mis viajes', TripsScreen, () => getByText(tr('trips_history.you_earned', D))],
] as const;

describe('a charged ride', () => {
  it.each([...inTriciCoin, split].flatMap((c) => SCREENS.map(([where, Screen, ready]) => [c.name, where, c, Screen, ready] as const)))(
    '%s: %s says only TriciCoin', async (_, __, c, Screen, ready) => {
      show(c);
      await renderScreen(Screen as ComponentType);
      await waitFor(ready);
      await flush();
      expect(units()).toEqual(new Set(['TriciCoin']));
      // The commission is already in TriciCoin: "-570 TriciCoin (= 570 TriciCoin)" says it twice.
      expect(screenText()).not.toContain('(= ');
    });

  it('covers a ride a company pays', () => {
    expect(inTriciCoin.some((c) => c.ride.payment_method === 'corporate')).toBe(true);
  });

  it.each(['cash', 'mixed'].flatMap((method) => SCREENS.map(([where, Screen, ready]) => [method, where, Screen, ready] as const)))(
    'paid with %s: %s says what is left in CUP', async (method, _, Screen, ready) => {
      const c = PAID_FARE_RIDES.find((r) => r.ride.payment_method === method)!;
      show(c);
      await renderScreen(Screen as ComponentType);
      await waitFor(ready);
      await flush();
      expect(said()).toContain(c.driver!.keeps);
      expect(said()).not.toContain(c.driver!.keeps.replace('CUP', 'TriciCoin'));
    });
});

it('a TriciCoin ride nobody charged: no amount, in either currency (TG-109)', async () => {
  const c = FARE_RIDES.find((r) => r.name === 'canceled before a driver took it')!;
  show({ ...c, ride: { ...c.ride, payment_method: 'tricicoin' } });
  await renderScreen(TripsScreen);
  await waitFor(() => expect(said()).toContain(tr('ride_charge.not_charged', { ns: 'common' })));
  expect(units()).toEqual(new Set());
});

it('Mis viajes, a TriciCoin ride with the old cancellation fee: in TriciCoin', async () => {
  const c = FARE_RIDES.find((r) => r.name === 'canceled before a driver took it')!;
  show({ ...c, ride: { ...c.ride, payment_method: 'tricicoin', cancellation_fee_cup: 300 } });
  await renderScreen(TripsScreen);
  await waitFor(() => expect(said()).toContain('300 TriciCoin'));
  expect(units()).toEqual(new Set(['TriciCoin']));
});

it('the detail of a TriciCoin ride with the old cancellation fee: in TriciCoin', async () => {
  const c = FARE_RIDES.find((r) => r.name === 'canceled before a driver took it')!;
  show({ ...c, ride: { ...c.ride, payment_method: 'tricicoin', cancellation_fee_cup: 300 } });
  await renderScreen(TripDetailScreen);
  await waitFor(() => expect(said()).toContain('300 TriciCoin'));
  expect(units()).toEqual(new Set(['TriciCoin']));
});

describe('"Ya terminé el viaje"', () => {
  const props = {
    visible: true, busy: false, cashAvailable: true, cashAllowed: true, fromCancel: false, pickupAddress: 'El Capitolio',
    dropoffAddress: 'Hotel Nacional', rideShortCode: 'e1000000',
    onConfirm: () => {}, onCollectCash: () => {}, onClose: () => {}, onCancelAnyway: () => {},
  };
  const paid = (payment_method: string) => ({ ride: { status: 'in_progress', payment_method, estimated_fare_cup: 2500, wallet_ratio: 0.4 }, commissionRate: 0.15 });
  // TG-109: what stays, in the currency it reaches the driver in, and the cash to collect, always in CUP.
  it.each([
    ['tricicoin', '~2,125 TriciCoin', '~0 CUP'], ['cash', '~2,125 CUP', '~2,500 CUP'],
    ['mixed', '~2,125 CUP', '~1,500 CUP'], ['corporate', '~2,125 TriciCoin', '0 CUP'],
  ])('paid with %s: %s stays and %s is collected', async (paymentMethod, net, cash) => {
      await renderScreen(FinishRideSheet, { ...props, ...paid(paymentMethod), phase: 'confirm' });
      const figure = (name: string) => document.querySelector(`[data-testid="driver-payment-${name}"]`)?.textContent;
      await waitFor(() => expect(figure('net')).toContain(net));
      expect(figure('cash')).toContain(cash);
    });

  it('what to collect in cash stays in CUP', async () => {
    await renderScreen(FinishRideSheet, { ...props, ...paid('tricicoin'), phase: 'awaiting_rider' });
    await waitFor(() => expect(screenText()).toContain('Cobrar ~2,500 CUP en efectivo'));
  });
});

describe('the wait at the pickup', () => {
  const rules = { freeMinutes: 5, maxBillableMinutes: 20, serviceRate: 79, bands: [] };
  it.each([['tricicoin', '79 TriciCoin'], ['corporate', '79 TriciCoin'], ['cash', '79 CUP'], [undefined, '79 CUP']])('paid with %s: %s a minute', async (paymentMethod, rate) => {
    await renderScreen(WaitTimer, { startsAt: new Date(Date.now() - 8 * 60_000).toISOString(), rules, paymentMethod });
    await waitFor(() => expect(screenText()).toContain(rate));
    expect(units().size).toBe(1);
  });
});

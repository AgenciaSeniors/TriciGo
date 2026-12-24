// ============================================================
// TG-36: the rider reads the same price, with the same words, wherever the app shows it: the end
// of the ride, its detail, the history and the PDF, for each ride of fareRides.ts. The web
// (apps/web fareEverywhere) and the e-mail (send-ride-receipt/index.fare.test.ts) read the same rides.
//
// Before: the detail and the PDF had "Tarifa base" and per-km lines that did not add up to the
// total, the end of the ride did not say the airport, the weather or the raise, and a stop had no line.
// ============================================================
import type { ComponentType } from 'react';
import type { Ride } from '@tricigo/types';
import { i18n } from '@tricigo/i18n';
import { rideService, setOnlineStatus } from '@tricigo/api';
import { cubaTimeZone, FARE_WORDS, generateReceiptHTML } from '@tricigo/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { fareLinesOnScreen, fareReasonsOnScreen, receiptRows, serveFareRide } from '@tricigo/screen-test/fare-backend';
import { FARE_RIDER_ID, FARE_RIDES, PAID_FARE_RIDES, readCup, sumRead, type FareRideCase, type ReadLine } from '@tricigo/screen-test/fare-rides';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { setDeviceTimeZone } from '@tricigo/screen-test/timeZone';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));

import RideDetailScreen from '../../../app/ride/[id]';
import RidesScreen from '../../../app/(tabs)/rides';
import { RideCompleteView } from '@/components/RideCompleteView';

// A clock of another country: the screens say whose hour the time band is, like the receipt.
const ABROAD = 'America/Sao_Paulo';
setDeviceTimeZone(ABROAD);

let backend: FakeSupabase;
let current: FareRideCase;
const named = (name: string) => FARE_RIDES.find((c) => c.name === name)!;

/** In the app, a ride paid from the wallet is read in TriciCoin (1 TriciCoin = 1 CUP). */
const inApp = (c: FareRideCase, amount: string) => (c.ride.payment_method === 'tricicoin' ? amount.replace('CUP', 'TriciCoin') : amount);

function show(c: FareRideCase) {
  current = c;
  setSearchParams({ id: c.ride.id });
  useRideStore.setState({ activeRide: c.ride as unknown as Ride });
}

/** The lines, the reasons and the total of the screen, checked and added up as a person would. */
function expectSamePrice(c: FareRideCase) {
  const lines = fareLinesOnScreen();
  // A screen may leave out the breakdown of a price with one line: the total is that line.
  if (lines.length > 0 || c.lines.length > 1) {
    expect(lines).toEqual(c.lines.map(([label, amount]): ReadLine => [label, inApp(c, amount)]));
    expect(sumRead(lines)).toBe(readCup(c.total!));
  }
  expect(fareReasonsOnScreen()).toEqual(c.reasons);
  expect(screenText()).toContain(inApp(c, c.total!));
}

beforeEach(async () => {
  setOnlineStatus(true);
  backend = installFakeSupabase();
  serveFareRide(backend, () => current);
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser({ id: FARE_RIDER_ID, role: 'customer', is_active: true } as never);
  await backend.signIn({ id: FARE_RIDER_ID });
});

afterEach(async () => { if (i18n.language !== 'es') await i18n.changeLanguage('es'); });

describe('a charged ride says the same price everywhere (TG-36)', { timeout: 30_000 }, () => {
  it.each(PAID_FARE_RIDES.map((c) => [c.name, c] as const))('%s', async (_, c) => {
    show(c);
    for (const Screen of [RideDetailScreen, RideCompleteView]) {
      const screen = await renderScreen(Screen as ComponentType);
      await waitFor(() => expectSamePrice(c));
      if (c.ride.payment_method === 'mixed') {
        // The end of the ride says it with the rider's payment line (TG-109): the same two amounts.
        expect(screenText()).toContain(Screen === RideCompleteView
          ? 'Cobrado de tu saldo: 950 TriciCoin · En efectivo a tu conductor: 750 CUP'
          : 'Pagado: 950 CUP con TriciCoin + 750 CUP en efectivo');
      }
      await screen.unmount();
    }

    const history = await renderScreen(RidesScreen);
    await waitFor(() => expect(screenText()).toContain(inApp(c, c.total!)));
    await history.unmount();

    const rows = receiptRows(generateReceiptHTML(await rideService.getReceiptData(c.ride.id, 'passenger'), 'es'));
    expect(rows).toEqual(expect.arrayContaining([...c.lines, ['Total cobrado', c.total!]]));
  });

  it.each(['en', 'pt'] as const)('in %s, with the words of the receipt', async (language) => {
    await i18n.changeLanguage(language);
    const c = named('stop, raise, promotion, waiting, weather and tip');
    show(c);
    const words = FARE_WORDS[language];
    for (const Screen of [RideDetailScreen, RideCompleteView]) {
      const screen = await renderScreen(Screen as ComponentType);
      await waitFor(() => expect(fareLinesOnScreen()).toHaveLength(6));
      expect(fareLinesOnScreen()[0]![0]).toBe(words.trip);
      expect(sumRead(fareLinesOnScreen())).toBe(7040);
      const said = [...fareLinesOnScreen().map(([label]) => label), ...fareReasonsOnScreen()].join(' ');
      expect(said).not.toMatch(/Tarifa del viaje|Propina|Descuento|franja|mal tiempo/);
      await screen.unmount();
    }
  });
});

describe('a ride that was not charged', () => {
  it('has no lines, no total and no receipt', async () => {
    const c = named('canceled before a driver took it');
    show(c);
    await renderScreen(RideDetailScreen);
    await waitFor(() => getByText(tr('ride_charge.not_charged', { ns: 'common' })));
    expect(fareLinesOnScreen()).toEqual([]);
    expect(screenText()).not.toContain('6,384');
    await expect(rideService.getReceiptData(c.ride.id, 'passenger')).rejects.toThrow('RIDE_NOT_CHARGED');
  });
});

describe('while the record of the price cannot be read', () => {
  it('the lines still add up, and the stop gets its own when the read works', async () => {
    const c = named('with a stop, crossing the airport zone above its minimum');
    show(c);
    let fails = true;
    backend.onPath('/rest/v1/ride_pricing_snapshots', () => (fails ? json({ code: '57014', message: 'timeout' }, { status: 500 }) : json(c.snapshots)));
    await renderScreen(RideDetailScreen);
    await waitFor(() => expect(screenText()).toContain(c.total!));
    expect(sumRead(fareLinesOnScreen())).toBe(9000);
    expect(fareReasonsOnScreen()).toEqual([]);
    fails = false;
    await waitFor(() => expectSamePrice(c), 8_000);
  }, 20_000);
});

describe('the hour of the time band (TG-36)', () => {
  it.each([
    [ABROAD, 'Precio de la franja de 00:00 a 06:00 (hora de Cuba)'],
    // Already the hour of Havana: "(Cuba time)" would say nothing.
    [cubaTimeZone(), 'Precio de la franja de 00:00 a 06:00'],
  ])('on a clock in %s', async (zone, words) => {
    setDeviceTimeZone(zone);
    try {
      show(named('early morning, in cash'));
      await renderScreen(RideDetailScreen);
      await waitFor(() => expect(fareReasonsOnScreen()).toEqual([words]));
    } finally {
      setDeviceTimeZone(ABROAD);
    }
  });
});

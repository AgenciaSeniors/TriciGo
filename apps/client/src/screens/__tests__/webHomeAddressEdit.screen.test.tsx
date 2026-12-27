// ============================================================
// TG-100, cross-review pr1578-tg100-sync-c2 (B2): the Expo Web home with its real
// address fields.
//
// Only the ✕ of a field told the form that its point was gone. Editing or erasing
// a chosen address with the keyboard left the old point, its prices and the
// confirmation alive: the field was empty and the ride went to the old address.
// Now the point goes with the first edit; the text being typed stays, and the
// rider chooses an address again.
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import * as React from 'react';
import { getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { textElement } from './renderedContrast';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null }));

import { rideService } from '@tricigo/api/services/ride';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Ana', role: 'customer' };
const phone = Platform.OS;
const PLACES = [
  { address: 'El Capitolio', latitude: 23.1352, longitude: -82.3597, timestamp: 3 },
  { address: 'Hotel Nacional', latitude: 23.1431, longitude: -82.3810, timestamp: 2 },
  { address: 'Coppelia', latitude: 23.1393, longitude: -82.3828, timestamp: 1 },
];
const FIELD = { origin: 'home.web_pickup_placeholder', destination: 'home.web_dropoff_placeholder' } as const;
type End = keyof typeof FIELD;
const field = (end: End) => getField(tr(FIELD[end], { ns: 'rider' })) as HTMLInputElement;

let backend: FakeSupabase;
let asked: Array<{ service: string; resolve: (v: unknown) => void }> = [];
const fare = { estimated_fare_cup: 250, estimated_fare_trc: 250, estimated_duration_s: 600, estimated_distance_m: 3000 };
async function answerPrices() {
  const batch = asked; asked = [];
  await React.act(async () => { for (const a of batch) a.resolve(fare); });
}
type SendOptions = { stillConfirmed: () => boolean };
const card = () => textElement('Auto').closest('button') as HTMLElement;
const requestButton = () => Array.from(document.querySelectorAll('button')).find((b) => b.style.width === '100%' && b.style.padding === '14px')!;

/** Picks a recent address from the list the empty field shows. */
async function choose(end: End, address: string) {
  await React.act(async () => { field(end).blur(); field(end).focus(); });
  // Past the 200 ms in which leaving the field closes its list: coming back cancels that. The list used to
  // close on a slow run, and for a rider who leaves the field and returns.
  await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 230)); });
  await press(await waitFor(() => getByText(address), 5000));
  await waitFor(() => expect(field(end).value).toBe(address));
}

beforeEach(async () => {
  (Platform as { OS: string }).OS = 'web';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, []));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  await AsyncStorage.setItem('@tricigo/recent_addresses', JSON.stringify(PLACES));
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  asked = [];
  vi.spyOn(rideService, 'getLocalFareEstimate').mockImplementation(((p: { service_type: string }) =>
    new Promise((resolve) => { asked.push({ service: p.service_type, resolve }); })) as never);
});

afterEach(() => {
  (Platform as { OS: string }).OS = phone;
  vi.restoreAllMocks();
});

/** El Capitolio to the Hotel Nacional in an Auto at 250 CUP, ready to request. */
async function pricedAuto() {
  const createRide = vi.spyOn(rideService, 'createRide').mockRejectedValue(new Error('not in this test'));
  await renderScreen(HomeScreen);
  await waitFor(() => textElement('Auto'), 10000);
  await choose('origin', 'El Capitolio');
  await choose('destination', 'Hotel Nacional');
  await waitFor(() => expect(asked.length).toBeGreaterThan(3), 5000);
  await answerPrices();
  await press(card());
  expect(requestButton().disabled).toBe(false);
  return createRide;
}

// Fourth review of #1578, B1: the browser answered where it is while the rider was writing another origin.
it.each([['erased', ''], ['edited', 'El Capit'], ['written before choosing any', 'Hotel N']])('the position of the browser comes late, with the origin %s: the text stays and nothing can be requested', async (how, text) => {
  let answer: ((p: unknown) => void) | null = null;
  vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), { geolocation: { getCurrentPosition: (ok: never) => { answer = ok; } } }));
  try {
    if (how === 'written before choosing any') {
      await renderScreen(HomeScreen);
      await waitFor(() => textElement('Auto'), 10000);
    } else await pricedAuto();
    expect(answer).toBeTypeOf('function');
    await typeInto(field('origin'), text);
    asked = [];
    await React.act(async () => { answer!({ coords: { latitude: 23.111, longitude: -82.44 } }); });
    await React.act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(field('origin').value).toBe(text);
    expect(asked).toHaveLength(0);
    expect(requestButton().disabled).toBe(true);
  } finally { vi.unstubAllGlobals(); }
}, 40000);

it('«Usar mi ubicación» answers late too: the origin written since stays, and with nothing written it is filled', async () => {
  let answer: ((p: unknown) => void) | null = null;
  vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), { geolocation: { getCurrentPosition: (ok: never) => { answer = ok; } } }));
  const late = async () => {
    await React.act(async () => { answer!({ coords: { latitude: 23.111, longitude: -82.44 } }); });
    await React.act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  };
  try {
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Auto'), 10000);
    await press(getByText(tr('ride.use_my_location', { ns: 'rider' })));
    await typeInto(field('origin'), 'Hotel N');
    await late();
    expect(field('origin').value).toBe('Hotel N');

    await press(getByText(tr('ride.use_my_location', { ns: 'rider' })));
    await late();
    expect(field('origin').value).not.toBe('Hotel N');
    expect(field('origin').value).not.toBe('');
  } finally { vi.unstubAllGlobals(); }
}, 40000);

const EDITS: Array<[End, string, string]> = [
  ['origin', 'erased', ''],
  ['origin', 'edited', 'El Capit'],
  ['destination', 'erased', ''],
  ['destination', 'edited', 'Hotel Nac'],
];

describe.each(EDITS)('the %s %s with the keyboard', (end, _, text) => {
  it('before the request: the text stays, the prices go and nothing can be requested until an address is chosen', async () => {
    const createRide = await pricedAuto();
    await typeInto(field(end), text);
    expect(field(end).value).toBe(text);
    expect(screenText()).not.toContain('250');
    expect(card().getAttribute('aria-disabled')).toBe('true');
    expect(requestButton().disabled).toBe(true);

    await typeInto(field(end), '');
    await choose(end, 'Coppelia');
    await waitFor(() => expect(asked.length).toBeGreaterThan(3), 5000);
    await answerPrices();
    await press(requestButton());
    await waitFor(() => expect(asked).toHaveLength(1), 5000);
    await answerPrices();
    await waitFor(() => expect(createRide).toHaveBeenCalledTimes(1), 5000);
    expect(createRide.mock.calls[0]?.[0]).toMatchObject(end === 'origin'
      ? { pickup_address: 'Coppelia', dropoff_address: 'Hotel Nacional' }
      : { pickup_address: 'El Capitolio', dropoff_address: 'Coppelia' });
  }, 40000);

  it('while the price is asked again: the old address is not sent', async () => {
    const createRide = await pricedAuto();
    await press(requestButton());
    await waitFor(() => expect(asked).toHaveLength(1), 5000);
    await typeInto(field(end), text);
    await answerPrices();
    expect(createRide).not.toHaveBeenCalled();
    expect(field(end).value).toBe(text);
    expect(screenText()).not.toContain('250');
    expect(screenText()).toContain(tr('home.web_booking_changed', { ns: 'rider' }));
  }, 40000);

  it('once the ride is on its way to the server: it is no longer the one confirmed', async () => {
    const createRide = await pricedAuto();
    createRide.mockImplementation(() => new Promise(() => {}));
    await press(requestButton());
    await waitFor(() => expect(asked).toHaveLength(1), 5000);
    await answerPrices();
    await waitFor(() => expect(createRide).toHaveBeenCalledTimes(1), 5000);
    const { stillConfirmed } = createRide.mock.calls[0]?.[1] as SendOptions;
    expect(stillConfirmed()).toBe(true);
    await typeInto(field(end), text);
    let confirmed = true;
    await React.act(async () => { confirmed = stillConfirmed(); });
    expect(confirmed).toBe(false);
  }, 40000);
});

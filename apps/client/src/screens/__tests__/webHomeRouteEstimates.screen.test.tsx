// ============================================================
// TG-100, cross-review of #1578 round 1 (B1, B2): the Expo Web home service
// cards follow the route on screen, never a quote asked for an older one.
//
// B1: clearing or replacing the pickup or the drop-off emptied the prices but
// left the request in flight alive, so its late answer brought back prices
// (and a card that could be chosen) for a route no longer on screen. And a
// new route could not ask while the old request was loading.
//
// B2: while the prices load a card has no estimate yet and could be chosen,
// and it stayed chosen after the answer came back without its price.
// Decision: a card without an estimate cannot be chosen; it keeps its loading
// bar while loading. When the answer brings no price for the chosen service, it
// stays chosen, its card and the fare line say it is not available and the
// request button stays off (Eduardo, 23/12). Nothing moves to another price on
// its own.
//
// Round 2 (B1): the confirmation asks the price again before it sends the ride.
// If the trip on screen changes meanwhile, that answer prices nothing and no
// ride is sent: the rider confirms again.
//
// Cycle 2: also when the trip changed and came back to the one confirmed (its price
// was asked again meanwhile, and may be gone), and a Moto Deportiva that becomes
// available while the prices load is priced too.
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import * as React from 'react';
import { press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { contrast, toHex } from '../../__tests__/contrast';
import { textElement } from './renderedContrast';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null }));
// The address field becomes two buttons: one that picks a given point, one that clears it.
vi.mock('@/components/WebAddressInput', () => ({
  WebAddressInput: (props: { placeholder: string; onSelect: (r: unknown) => void; onClear?: () => void }) => {
    const which = props.placeholder.startsWith('Origen') ? 'pickup' : 'dropoff';
    return React.createElement('div', null,
      React.createElement('button', {
        type: 'button', 'data-testid': `pick-${which}`,
        onClick: () => props.onSelect((globalThis as Record<string, unknown>)[`__next_${which}`]),
      }, `pick ${which}`),
      React.createElement('button', { type: 'button', 'data-testid': `clear-${which}`, onClick: () => props.onClear?.() }, `clear ${which}`),
    );
  },
}));

import { rideService } from '@tricigo/api/services/ride';
import { AppError } from '@tricigo/api';
import { useMotoDeportivaStore } from '@/hooks/useMotoDeportivaStatus';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { themeStore } from '@/stores/theme.store';
import HomeScreen from '../../../app/(tabs)/index';

/** The real quote, before each case replaces it. */
const quoteTheServer = rideService.getLocalFareEstimate.bind(rideService);
const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Ana', role: 'customer' };
const phone = Platform.OS;
let backend: FakeSupabase;

const CAPITOLIO = { address: 'El Capitolio', latitude: 23.1352, longitude: -82.3597 };
const NACIONAL = { address: 'Hotel Nacional', latitude: 23.1431, longitude: -82.3810 };
const COPPELIA = { address: 'Coppelia', latitude: 23.1393, longitude: -82.3828 };

interface Pending { service: string; resolve: (v: unknown) => void; reject: (e: unknown) => void }
let pending: Pending[] = [];
const fare = (cup: number) => ({ estimated_fare_cup: cup, estimated_fare_trc: cup, estimated_duration_s: 600, estimated_distance_m: 3000 });
/** Answers every pending request with `price(service)` (null = no price for that service). */
async function answerAll(price: (service: string) => number | null) {
  const batch = pending; pending = [];
  await React.act(async () => {
    for (const p of batch) { const cup = price(p.service); p.resolve(cup == null ? null : fare(cup)); }
  });
  await new Promise((r) => setTimeout(r, 0));
}

const card = (name: string) => {
  const button = textElement(name).closest('button');
  if (!button) throw new Error(`no card for ${name}`);
  return button as HTMLElement;
};
const chosen = (button: HTMLElement) => button.style.border.startsWith('2px');
const testId = (id: string) => {
  const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!el) throw new Error(`no ${id}`);
  return el;
};
async function pick(which: 'pickup' | 'dropoff', point: typeof CAPITOLIO) {
  (globalThis as Record<string, unknown>)[`__next_${which}`] = point;
  await press(testId(`pick-${which}`));
}

beforeEach(async () => {
  (Platform as { OS: string }).OS = 'web';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, []));
  backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'busy', waiting: false }));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useRideStore.setState({ guestRidesEnabled: false } as never);
  useMotoDeportivaStore.setState({ status: null });
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  pending = [];
  vi.spyOn(rideService, 'getLocalFareEstimate').mockImplementation(((params: { service_type: string }) =>
    new Promise((resolve, reject) => { pending.push({ service: params.service_type, resolve, reject }); })) as never);
});

afterEach(() => {
  (Platform as { OS: string }).OS = phone;
  themeStore.setState({ resolvedScheme: 'light' } as never);
  vi.restoreAllMocks();
});

const PRICED = ['Triciclo', 'Moto', 'Auto', 'Confort'];

describe('B1: a late quote never brings back a route that is gone', () => {
  it('clearing the drop-off while the prices load: the late answer prices nothing', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Auto'), 10000);
    await pick('pickup', CAPITOLIO);
    await pick('dropoff', NACIONAL);
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);
    await press(testId('clear-dropoff'));
    await answerAll(() => 250);

    expect(screenText()).not.toContain('250');
    for (const name of PRICED) expect(card(name).getAttribute('aria-disabled'), name).toBe('true');
    await press(card('Auto'));
    expect(chosen(card('Auto'))).toBe(false);
  }, 30000);

  it('clearing the pickup while the prices load: the late answer prices nothing', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Auto'), 10000);
    await pick('pickup', CAPITOLIO);
    await pick('dropoff', NACIONAL);
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);
    await press(testId('clear-pickup'));
    await answerAll(() => 250);

    expect(screenText()).not.toContain('250');
    for (const name of PRICED) expect(card(name).getAttribute('aria-disabled'), name).toBe('true');
  }, 30000);

  it('replacing the drop-off asks for the new route at once and ignores the old answer', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Auto'), 10000);
    await pick('pickup', CAPITOLIO);
    await pick('dropoff', NACIONAL);
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);
    const oldBatch = pending; pending = [];
    await pick('dropoff', COPPELIA);
    // The new route asks without waiting for the old request.
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);
    const newBatch = pending; pending = [];

    // The old answer arrives last: nothing of it is shown, and the new one is still loading.
    pending = oldBatch; await answerAll(() => 250);
    expect(screenText()).not.toContain('250');
    pending = newBatch; await answerAll(() => 333);
    await waitFor(() => expect(screenText()).toContain('333'), 5000);
    expect(screenText()).not.toContain('250');
    expect(card('Auto').getAttribute('aria-disabled')).toBe('false');
  }, 30000);

  it('the old answer arriving after the new one does not overwrite it', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Auto'), 10000);
    await pick('pickup', CAPITOLIO);
    await pick('dropoff', NACIONAL);
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);
    const oldBatch = pending; pending = [];
    await pick('dropoff', COPPELIA);
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);
    await answerAll(() => 333);
    await waitFor(() => expect(screenText()).toContain('333'), 5000);
    pending = oldBatch; await answerAll(() => 250);
    expect(screenText()).not.toContain('250');
    expect(screenText()).toContain('333');
  }, 30000);
});

const requestButton = () => {
  const button = Array.from(document.querySelectorAll('button')).find((b) => b.style.width === '100%' && b.style.padding === '14px');
  if (!button) throw new Error('no request button');
  return button;
};

describe('B1: a confirmation belongs to the trip it was tapped for', () => {
  const again = () => tr('home.web_booking_changed', { ns: 'rider' });
  type SendOptions = { stillConfirmed: () => boolean };

  /** Auto priced at 250 CUP from El Capitolio to the Hotel Nacional and «Solicitar» tapped: its price is being asked again. */
  async function confirmAuto(beforeTheTap?: () => Promise<void>) {
    const createRide = vi.spyOn(rideService, 'createRide').mockRejectedValue(new Error('not in this test'));
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Auto'), 10000);
    await pick('pickup', CAPITOLIO);
    await pick('dropoff', NACIONAL);
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);
    await answerAll(() => 250);
    await press(card('Auto'));
    await beforeTheTap?.();
    await press(requestButton());
    await waitFor(() => expect(pending.map((p) => p.service)).toEqual(['auto_standard']), 5000);
    const asked = pending; pending = [];
    return {
      createRide,
      answer: async (cup: number) => { pending = asked; await answerAll(() => cup); },
      refuse: async (error: unknown) => {
        await React.act(async () => { asked.forEach((p) => p.reject(error)); });
        await new Promise((r) => setTimeout(r, 0));
      },
    };
  }

  it('nothing changed: the ride is sent, and it is still the one confirmed', async () => {
    const { createRide, answer } = await confirmAuto();
    await answer(250);
    expect(createRide).toHaveBeenCalledTimes(1);
    expect(createRide.mock.calls[0]?.[0]).toMatchObject({ dropoff_latitude: NACIONAL.latitude, estimated_fare_cup: 250 });
    expect((createRide.mock.calls[0]?.[1] as SendOptions).stillConfirmed()).toBe(true);
  }, 30000);

  it.each([['the same price', 250], ['another price', 410]])('the drop-off was replaced: %s for the old one sends nothing and changes no price', async (_, cup) => {
    const { createRide, answer } = await confirmAuto();
    await pick('dropoff', COPPELIA);
    await waitFor(() => expect(pending.length).toBeGreaterThan(1), 5000);
    await answerAll(() => 333);
    await answer(cup);
    expect(createRide).not.toHaveBeenCalled();
    expect(card('Auto').textContent).toContain('333');
    expect(screenText()).not.toContain('410');
    expect(screenText()).toContain(again());
    await waitFor(() => expect(requestButton().disabled).toBe(false), 5000);
    expect(requestButton().textContent).toContain('333');
  }, 30000);

  it('the drop-off was cleared: nothing is sent and no price comes back', async () => {
    const { createRide, answer } = await confirmAuto();
    await press(testId('clear-dropoff'));
    await answer(250);
    expect(createRide).not.toHaveBeenCalled();
    expect(card('Auto').textContent).not.toContain('250');
    expect(requestButton().disabled).toBe(true);
  }, 30000);

  it('another service was chosen: the first one is not sent', async () => {
    const { createRide, answer } = await confirmAuto();
    await press(card('Moto'));
    await answer(250);
    expect(createRide).not.toHaveBeenCalled();
    expect(screenText()).toContain(again());
  }, 30000);

  it('the drop-off changed and came back, with no price for Auto now: the old confirmation sends nothing and brings no price back', async () => {
    const { createRide, answer } = await confirmAuto();
    await pick('dropoff', COPPELIA);
    await waitFor(() => expect(pending.length).toBeGreaterThan(1), 5000);
    await answerAll(() => 333);
    await pick('dropoff', NACIONAL);
    await waitFor(() => expect(pending.length).toBeGreaterThan(1), 5000);
    await answerAll((service) => (service === 'auto_standard' ? null : 260));
    await answer(250);
    expect(createRide).not.toHaveBeenCalled();
    expect(card('Auto').textContent).toContain(tr('home.web_not_available', { ns: 'rider' }));
    expect(card('Auto').textContent).not.toContain('250');
    expect(screenText()).toContain(again());
    expect(requestButton().disabled).toBe(true);
  }, 30000);

  it('another service chosen and the first one again: the rider confirms again', async () => {
    const { createRide, answer } = await confirmAuto();
    await press(card('Moto'));
    await press(card('Auto'));
    await answer(250);
    expect(createRide).not.toHaveBeenCalled();
    expect(screenText()).toContain(again());
  }, 30000);

  it('another payment method while the price is asked again: the ride is not sent with the old one', async () => {
    const { createRide, answer } = await confirmAuto();
    await press(textElement(tr('payment.mixed', { ns: 'rider' })));
    await answer(250);
    expect(createRide).not.toHaveBeenCalled();
    expect(screenText()).toContain(again());
  }, 30000);

  it('the drop-off changed and came back once the ride is on its way: it is no longer the one confirmed', async () => {
    const { createRide, answer } = await confirmAuto();
    createRide.mockImplementation(() => new Promise(() => {}));
    await answer(250);
    await waitFor(() => expect(createRide).toHaveBeenCalledTimes(1), 5000);
    const { stillConfirmed } = createRide.mock.calls[0]?.[1] as SendOptions;
    await pick('dropoff', COPPELIA);
    await pick('dropoff', NACIONAL);
    let confirmed = true;
    await React.act(async () => { confirmed = stillConfirmed(); });
    expect(confirmed).toBe(false);
  }, 30000);

  // Cycle 3 (B1): the prices were asked again for the same two points. The confirmed one is gone with them.
  const motoAvailable = () => React.act(async () => { useMotoDeportivaStore.getState().setStatus({ status: 'available', waiting: false }); });
  /** Every card is priced again and Auto comes back with no price. */
  async function newRoundWithoutAuto() {
    await waitFor(() => expect(pending.length).toBeGreaterThan(1), 5000);
    await answerAll((service) => (service === 'auto_standard' ? null : 260));
  }
  function expectAutoGone() {
    expect(chosen(card('Auto')), 'Auto stays chosen').toBe(true);
    expect(card('Auto').textContent).toContain(tr('home.web_not_available', { ns: 'rider' }));
    expect(card('Auto').textContent).not.toContain('250');
    expect(requestButton().disabled).toBe(true);
  }

  it('the prices were asked again for the same trip and Auto has none now: the old confirmation sends nothing and brings no price back', async () => {
    const { createRide, answer } = await confirmAuto();
    await motoAvailable();
    await newRoundWithoutAuto();
    await answer(250);
    expect(createRide).not.toHaveBeenCalled();
    expectAutoGone();
    expect(screenText()).toContain(tr('home.web_prices_changed', { ns: 'rider' }));
  }, 30000);

  it('another address on the same point: the same', async () => {
    const { createRide, answer } = await confirmAuto();
    await pick('dropoff', { ...NACIONAL, address: 'Calle 21 y O, Vedado' });
    await newRoundWithoutAuto();
    await answer(250);
    expect(createRide).not.toHaveBeenCalled();
    expectAutoGone();
    expect(screenText()).toContain(again());
  }, 30000);

  it('the prices asked again once the ride is on its way: it is no longer the one confirmed', async () => {
    const { createRide, answer } = await confirmAuto();
    createRide.mockImplementation(() => new Promise(() => {}));
    await answer(250);
    await waitFor(() => expect(createRide).toHaveBeenCalledTimes(1), 5000);
    const { stillConfirmed } = createRide.mock.calls[0]?.[1] as SendOptions;
    expect(stillConfirmed()).toBe(true);
    await motoAvailable();
    await newRoundWithoutAuto();
    let confirmed = true;
    await React.act(async () => { confirmed = stillConfirmed(); });
    expect(confirmed).toBe(false);
  }, 30000);

  // Cycle 3 (B2): the price asked again is refused.
  it('Auto lost its price configuration since the quote: it stays chosen, says so, and nothing is sent', async () => {
    const { createRide, refuse } = await confirmAuto();
    await refuse(new AppError('Service type config not found for auto_standard', 'SERVICE_NOT_PRICED', 404));
    expect(createRide).not.toHaveBeenCalled();
    expectAutoGone();
    expect(screenText()).toContain(tr('home.web_service_unavailable_hint', { ns: 'rider' }));
    expect(card('Moto').textContent, 'the others keep their price').toContain('250');
  }, 30000);

  // Cycle 4 (B1): the same with the real query, on what PostgREST answers when no row matches (406, PGRST116).
  it('the server has no price configuration for Auto any more: nothing is sent', async () => {
    const { createRide, refuse } = await confirmAuto();
    const error = await quoteTheServer({
      service_type: 'auto_standard', pickup_lat: CAPITOLIO.latitude, pickup_lng: CAPITOLIO.longitude,
      dropoff_lat: NACIONAL.latitude, dropoff_lng: NACIONAL.longitude,
    }).then(() => { throw new Error('it was priced'); }, (e: unknown) => e);
    expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/service_type_configs'))).toBe(true);
    await refuse(error);
    expect(createRide).not.toHaveBeenCalled();
    expectAutoGone();
  }, 30000);

  it('the server could not be read: the ride goes with the price confirmed', async () => {
    backend.onPath('/rest/v1/service_type_configs', () => json({ code: '57014', message: 'canceling statement due to statement timeout', details: null, hint: null }, { status: 500 }));
    const { createRide, refuse } = await confirmAuto();
    const error = await quoteTheServer({
      service_type: 'auto_standard', pickup_lat: CAPITOLIO.latitude, pickup_lng: CAPITOLIO.longitude,
      dropoff_lat: NACIONAL.latitude, dropoff_lng: NACIONAL.longitude,
    }).then(() => { throw new Error('it was priced'); }, (e: unknown) => e);
    await refuse(error);
    expect(createRide).toHaveBeenCalledTimes(1);
  }, 30000);

  // Cycle 4 (R3): the discount on screen is part of what is confirmed.
  const promoField = () => document.querySelector<HTMLInputElement>(`input[placeholder="${tr('home.web_promo_placeholder', { ns: 'rider' })}"]`)!;
  async function applyPromo() {
    vi.spyOn(rideService, 'validatePromoCode').mockResolvedValue({ valid: true, promotion: { id: 'promo-1' }, discountAmount: 50 } as never);
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(promoField(), 'SAVE');
      promoField().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(textElement(tr('ride.apply_promo', { ns: 'rider' })));
    await waitFor(() => textElement(tr('home.web_promo_remove', { ns: 'rider' })), 5000);
  }

  it('a discount applied before the tap goes with the ride', async () => {
    const { createRide, answer } = await confirmAuto(applyPromo);
    await answer(250);
    expect(createRide).toHaveBeenCalledTimes(1);
    expect(createRide.mock.calls[0]?.[0]).toMatchObject({ promo_code_id: 'promo-1', discount_amount_cup: 50 });
  }, 30000);

  it('a discount applied while the price is asked again: the ride is not sent without it', async () => {
    const { createRide, answer } = await confirmAuto();
    await applyPromo();
    await answer(250);
    expect(createRide).not.toHaveBeenCalled();
    expect(screenText()).toContain(again());
  }, 30000);

  it('a discount removed while the price is asked again: the ride is not sent with it', async () => {
    const { createRide, answer } = await confirmAuto(applyPromo);
    await press(textElement(tr('home.web_promo_remove', { ns: 'rider' })));
    await answer(250);
    expect(createRide).not.toHaveBeenCalled();
    expect(screenText()).toContain(again());
  }, 30000);

  it('a network failure is not a lost service: the ride goes with the price confirmed', async () => {
    const { createRide, refuse } = await confirmAuto();
    await refuse(new TypeError('Failed to fetch'));
    expect(createRide).toHaveBeenCalledTimes(1);
    expect(createRide.mock.calls[0]?.[0]).toMatchObject({ estimated_fare_cup: 250 });
  }, 30000);

  // Cycle 3 (R1): who travels and who receives are part of what was confirmed.
  it('the passenger changed while the price is asked again: the ride is not sent with the person before', async () => {
    useRideStore.setState({ guestRidesEnabled: true } as never);
    const { createRide, answer } = await confirmAuto();
    await press(textElement(tr('guest_ride.guest', { ns: 'rider' })));
    await answer(250);
    expect(createRide).not.toHaveBeenCalled();
    expect(screenText()).toContain(again());
  }, 30000);

  it('the drop-off replaced once the ride is on its way to the server: it is no longer the one confirmed', async () => {
    const { createRide, answer } = await confirmAuto();
    let fail!: (error: unknown) => void;
    createRide.mockImplementation(() => new Promise((_, reject) => { fail = reject; }));
    await answer(250);
    await waitFor(() => expect(createRide).toHaveBeenCalledTimes(1), 5000);
    const { stillConfirmed } = createRide.mock.calls[0]?.[1] as SendOptions;
    expect(stillConfirmed()).toBe(true);
    await pick('dropoff', COPPELIA);
    let confirmed = true;
    await React.act(async () => { confirmed = stillConfirmed(); });
    expect(confirmed).toBe(false);
    expect(screenText()).toContain(again());
    // What createRide does then: it writes nothing and says so.
    await React.act(async () => { fail(Object.assign(new Error('changed'), { code: 'BOOKING_CHANGED' })); });
    expect(screenText()).toContain(again());
  }, 30000);
});

describe('B2: a card without a price cannot be chosen', () => {
  it('while the prices load no card can be chosen, and a missing price after the answer keeps it off', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Auto'), 10000);
    await pick('pickup', CAPITOLIO);
    await pick('dropoff', NACIONAL);
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);

    // Loading: the cards keep their loading bar (no «No disponible»), and cannot be chosen.
    const notAvailable = tr('home.web_not_available', { ns: 'rider' });
    expect(card('Auto').textContent).not.toContain(notAvailable);
    expect(card('Auto').getAttribute('aria-disabled')).toBe('true');
    await press(card('Auto'));
    expect(chosen(card('Auto')), 'Auto chosen while loading').toBe(false);
    expect(chosen(card('Triciclo')), 'the default stays chosen').toBe(true);

    await answerAll((s) => (s === 'auto_standard' ? null : s === 'moto_standard' ? 480 : 900));
    expect(card('Auto').textContent).toContain(notAvailable);
    await press(card('Auto'));
    expect(chosen(card('Auto'))).toBe(false);
    expect(chosen(card('Triciclo'))).toBe(true);

    // A priced card can be chosen and the request button follows it.
    await press(card('Moto'));
    expect(chosen(card('Moto'))).toBe(true);
    expect(chosen(card('Triciclo'))).toBe(false);
    expect(screenText()).toMatch(/Solicitar Moto · [^\n]*480/);
  }, 30000);

  it('the default service whose price comes back missing stays chosen, says so, and cannot be requested (Eduardo, 23/12)', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Auto'), 10000);
    expect(chosen(card('Triciclo')), 'the default is chosen before any price').toBe(true);
    await pick('pickup', CAPITOLIO);
    await pick('dropoff', NACIONAL);
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);
    expect(chosen(card('Triciclo')), 'and while they load').toBe(true);
    await answerAll((s) => (s === 'triciclo_basico' ? null : 700));

    for (const name of PRICED) expect(chosen(card(name)), name).toBe(name === 'Triciclo');
    expect(card('Triciclo').textContent).toContain(tr('home.web_not_available', { ns: 'rider' }));
    expect(requestButton().disabled, 'request button off').toBe(true);
    // The fare line says why there is no price, and does not ask for the two points it already has.
    expect(screenText()).toContain(tr('home.web_service_unavailable_hint', { ns: 'rider' }));
    expect(screenText()).not.toContain(tr('home.web_estimate_hint', { ns: 'rider' }));
  }, 30000);

  it('a service chosen on the previous route keeps the mark when the new one has no price for it, and nothing else is picked for the rider', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Auto'), 10000);
    await pick('pickup', CAPITOLIO);
    await pick('dropoff', NACIONAL);
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);
    await answerAll(() => 250);
    await press(card('Auto'));
    expect(chosen(card('Auto'))).toBe(true);
    await pick('dropoff', COPPELIA);
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);
    await answerAll((s) => (s === 'auto_standard' ? null : 333));

    for (const name of PRICED) expect(chosen(card(name)), name).toBe(name === 'Auto');
    expect(card('Auto').textContent).toContain(tr('home.web_not_available', { ns: 'rider' }));
    expect(requestButton().disabled).toBe(true);
    await press(card('Triciclo'));
    expect(chosen(card('Triciclo'))).toBe(true);
    expect(requestButton().disabled).toBe(false);
    expect(requestButton().textContent).toContain('333');
  }, 30000);
});

describe('R3: a Moto Deportiva that becomes available while the prices load', () => {
  it('is priced too, and can be chosen', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Ocupada · en un viaje'), 10000);
    await pick('pickup', CAPITOLIO);
    await pick('dropoff', NACIONAL);
    await waitFor(() => expect(pending).toHaveLength(4), 5000);
    const first = pending; pending = [];
    await React.act(async () => { useMotoDeportivaStore.getState().setStatus({ status: 'available', waiting: false }); });
    await waitFor(() => expect(pending.map((p) => p.service)).toContain('moto_deportiva'), 5000);
    const second = pending;
    pending = first; await answerAll(() => 250);
    pending = second; await answerAll(() => 333);
    expect(card('Moto Deportiva').getAttribute('aria-disabled')).toBe('false');
    expect(card('Moto Deportiva').textContent).toContain('333');
    expect(screenText()).not.toContain('250');
  }, 30000);

  // Cycle 7 (B1): the refusal took its price away, and when it turned busy a Moto at its own price was ready to be asked for.
  it('its price is refused and then it is busy: it stays chosen, and no other service takes its place', async () => {
    const createRide = vi.spyOn(rideService, 'createRide').mockRejectedValue(new Error('not in this test'));
    useMotoDeportivaStore.setState({ status: { status: 'available', waiting: false } } as never);
    backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'available', waiting: false }));
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Moto Deportiva'), 10000);
    await pick('pickup', CAPITOLIO);
    await pick('dropoff', NACIONAL);
    await waitFor(() => expect(pending.map((p) => p.service)).toContain('moto_deportiva'), 5000);
    await answerAll((service) => (service === 'moto_deportiva' ? 250 : 450));
    await press(card('Moto Deportiva'));
    await press(requestButton());
    await waitFor(() => expect(pending.map((p) => p.service)).toEqual(['moto_deportiva']), 5000);
    const asked = pending; pending = [];
    await React.act(async () => { asked.forEach((p) => p.reject(new AppError('no price', 'SERVICE_NOT_PRICED', 404))); });
    const status = (value: string) => React.act(async () => { useMotoDeportivaStore.getState().setStatus({ status: value, waiting: false } as never); });
    const stays = () => {
      expect(chosen(textElement('Moto Deportiva').closest<HTMLElement>('[role="group"], button')!)).toBe(true);
      expect(chosen(card('Moto')), 'Moto is not picked for the rider').toBe(false);
      expect(requestButton().disabled).toBe(true);
    };
    await waitFor(stays, 5000);
    await status('busy');
    stays();
    // Another route asks for the prices again, without it while it is busy.
    await pick('dropoff', COPPELIA);
    await waitFor(() => expect(pending).toHaveLength(4), 5000);
    await answerAll(() => 460);
    stays();
    expect(createRide).not.toHaveBeenCalled();

    // Free again and with a price, it can be asked for.
    await status('available');
    await waitFor(() => expect(pending.map((p) => p.service)).toContain('moto_deportiva'), 5000);
    await answerAll(() => 260);
    expect(chosen(card('Moto Deportiva'))).toBe(true);
    expect(requestButton().disabled).toBe(false);
  }, 30000);

  // Eduardo, 25/12: before, the choice went to Moto by itself, with its own price ready to be asked for.
  it.each([
    ['busy', 'moto_deportiva.busy'], ['offline', 'moto_deportiva.unavailable'], ['hidden', 'moto_deportiva.unavailable'],
  ])('it is chosen and then %s: it stays chosen, says why, and comes back with a price', async (value, key) => {
    const status = (v: string) => React.act(async () => { useMotoDeportivaStore.getState().setStatus({ status: v, waiting: false } as never); });
    backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'available', waiting: false }));
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Moto Deportiva'), 10000);
    await pick('pickup', CAPITOLIO);
    await pick('dropoff', NACIONAL);
    await waitFor(() => expect(pending.map((p) => p.service)).toContain('moto_deportiva'), 5000);
    await answerAll((service) => (service === 'moto_deportiva' ? 250 : 450));
    await press(card('Moto Deportiva'));
    expect(requestButton().textContent).toContain('250');

    await status(value);
    const reason = tr(key, { ns: 'rider' });
    const group = textElement('Moto Deportiva').closest<HTMLElement>('[role="group"]')!;
    expect(chosen(group)).toBe(true);
    expect(group.textContent).toContain(reason);
    expect(chosen(card('Moto')), 'Moto is not picked for the rider').toBe(false);
    expect(requestButton().disabled).toBe(true);
    expect(requestButton().textContent).toBe(tr('ride.request', { ns: 'rider' }));
    // The reason is on its card and on the fare line.
    expect(screenText().split(reason)).toHaveLength(3);

    await status('available');
    await waitFor(() => expect(pending.map((p) => p.service)).toContain('moto_deportiva'), 5000);
    await answerAll(() => 260);
    expect(chosen(card('Moto Deportiva'))).toBe(true);
    expect(requestButton().textContent).toContain('260');
    expect(requestButton().disabled).toBe(false);
  }, 30000);
});

// Codex, R1 and R2 of the second review of #1578: offline, the four prices failed and the home said that
// the service does not cover the route, with no way to ask again.
describe('the prices could not be read', () => {
  const unread = () => tr('home.web_price_unread', { ns: 'rider' });
  const notAvailable = () => tr('home.web_not_available', { ns: 'rider' });
  const retry = () => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === tr('retry'));
  async function rejectAll(reason: (service: string) => unknown) {
    const batch = pending; pending = [];
    await React.act(async () => { for (const p of batch) p.reject(reason(p.service)); });
    await new Promise((r) => setTimeout(r, 0));
  }
  async function askForPrices() {
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Auto'), 10000);
    await pick('pickup', CAPITOLIO);
    await pick('dropoff', NACIONAL);
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);
  }

  it.each([
    ['«Reintentar»', async () => { await press(retry()!); }],
    ['the connection back', async () => { await React.act(async () => { window.dispatchEvent(new Event('online')); }); }],
  ])('it says so, and %s brings them without touching the addresses', async (_, again) => {
    await askForPrices();
    await rejectAll(() => new TypeError('Failed to fetch'));
    expect(screenText()).toContain(unread());
    expect(screenText()).not.toContain(tr('home.web_service_unavailable_hint', { ns: 'rider' }));
    for (const name of PRICED) {
      expect(card(name).textContent, name).toContain(tr('home.web_no_price', { ns: 'rider' }));
      expect(card(name).textContent, name).not.toContain(notAvailable());
    }
    expect(requestButton().disabled).toBe(true);
    expect(pending, 'nothing is asked by itself').toHaveLength(0);

    await again();
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);
    await answerAll(() => 480);
    expect(screenText()).not.toContain(unread());
    expect(retry()).toBeUndefined();
    expect(requestButton().disabled).toBe(false);
    expect(requestButton().textContent).toContain('480');
  }, 30000);

  // Fourth review of #1578, R1.
  it('only one could not be read, and not the chosen one: it can be asked again', async () => {
    await askForPrices();
    const batch = pending; pending = [];
    await React.act(async () => {
      for (const p of batch) {
        if (p.service === 'auto_standard') p.reject(new TypeError('Failed to fetch'));
        else p.resolve(fare(450));
      }
    });
    await waitFor(() => expect(card('Auto').textContent).toContain(tr('home.web_no_price', { ns: 'rider' })));
    expect(card('Auto').title).toBe(unread());
    expect(requestButton().textContent).toContain('450');

    await press(retry()!);
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);
    await answerAll(() => 480);
    expect(card('Auto').textContent).toContain('480');
    expect(card('Auto').title).toBe('');
    expect(retry()).toBeUndefined();
  }, 30000);

  it('a service without a price in the server is still «No disponible», with nothing to retry', async () => {
    await askForPrices();
    await rejectAll(() => new AppError('no', 'SERVICE_NOT_PRICED', 409));
    expect(screenText()).toContain(tr('home.web_service_unavailable_hint', { ns: 'rider' }));
    expect(card('Triciclo').textContent).toContain(notAvailable());
    expect(retry()).toBeUndefined();
  }, 30000);

  it.each(['light', 'dark'] as const)('%s: the request button can be read while it is off', async (scheme) => {
    themeStore.setState({ resolvedScheme: scheme } as never);
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Auto'), 10000);
    const { background, color } = requestButton().style;
    expect(requestButton().disabled).toBe(true);
    expect(contrast(toHex(color), toHex(background)), `${color} on ${background}`).toBeGreaterThanOrEqual(4.5);
  }, 30000);
});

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
// bar while loading. A choice made before (the default) is kept when its
// price comes back missing: the card says «No disponible», the fare line
// shows the hint and the request button stays off, as the screen already does
// for an unavailable service. Nothing moves to another price on its own.
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import * as React from 'react';
import { press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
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
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { themeStore } from '@/stores/theme.store';
import HomeScreen from '../../../app/(tabs)/index';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Ana', role: 'customer' };
const phone = Platform.OS;
let backend: FakeSupabase;

const CAPITOLIO = { address: 'El Capitolio', latitude: 23.1352, longitude: -82.3597 };
const NACIONAL = { address: 'Hotel Nacional', latitude: 23.1431, longitude: -82.3810 };
const COPPELIA = { address: 'Coppelia', latitude: 23.1393, longitude: -82.3828 };

interface Pending { service: string; resolve: (v: unknown) => void }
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
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  pending = [];
  vi.spyOn(rideService, 'getLocalFareEstimate').mockImplementation(((params: { service_type: string }) =>
    new Promise((resolve) => { pending.push({ service: params.service_type, resolve }); })) as never);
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

  it('the default service whose price comes back missing stays chosen, says «No disponible» and the request stays off', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => textElement('Auto'), 10000);
    expect(chosen(card('Triciclo')), 'the default is chosen before any price').toBe(true);
    await pick('pickup', CAPITOLIO);
    await pick('dropoff', NACIONAL);
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 5000);
    await answerAll((s) => (s === 'triciclo_basico' ? null : 700));

    expect(chosen(card('Triciclo'))).toBe(true);
    expect(card('Triciclo').textContent).toContain(tr('home.web_not_available', { ns: 'rider' }));
    const request = Array.from(document.querySelectorAll('button')).find((b) => b.style.width === '100%' && b.style.padding === '14px');
    expect(request?.disabled, 'request button off').toBe(true);
  }, 30000);
});

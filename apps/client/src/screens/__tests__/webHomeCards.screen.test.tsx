// ============================================================
// TG-100 round 2 (B2): the Expo Web home before a trip is chosen.
//
// With no origin and destination the service list was drawn at opacity 0.5,
// the fare card at 0.6 and a Moto Deportiva that cannot be asked for at 0.55.
// The subtitles and the hint under those opacities fell to 2.1–3.1:1. The
// informative text now keeps full opacity; only the pictures are dimmed.
// Measured on the rendered screen, through every ancestor's background and
// opacity, in both themes.
//
// Eduardo's answer 4 on #1578: a dimmed picture alone does not say a card
// cannot be chosen. A card that cannot be chosen (no route yet, no estimate
// for the route, or a Moto Deportiva that cannot be asked for) shows a visible
// «No disponible» label next to its name, ignores a tap or a click and does not
// show the link cursor. The Moto Deportiva "Avísame" still works.
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import { act, createElement } from 'react';
import { press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { painted, textElement } from './renderedContrast';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null }));
// Each address field is a button that picks its point.
vi.mock('@/components/WebAddressInput', () => ({
  WebAddressInput: ({ placeholder, onSelect }: { placeholder: string; onSelect: (r: unknown) => void }) => {
    const origin = placeholder.startsWith('Origen');
    return createElement('button', {
      type: 'button', 'data-testid': origin ? 'pick-pickup' : 'pick-dropoff',
      onClick: () => onSelect(origin
        ? { address: 'El Capitolio', latitude: 23.1352, longitude: -82.3597 }
        : { address: 'Hotel Nacional', latitude: 23.1431, longitude: -82.381 }),
    });
  },
}));

import { rideService } from '@tricigo/api/services/ride';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { themeStore } from '@/stores/theme.store';
import HomeScreen from '../../../app/(tabs)/index';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Ana', role: 'customer' };
const PAGE = { light: '#f5f5f5', dark: '#0A0E1A' } as const;
const phone = Platform.OS;
let backend: FakeSupabase;

beforeEach(async () => {
  (Platform as { OS: string }).OS = 'web';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, []));
  // A pilot on a ride: the card shows, and cannot be asked for (motoLocked).
  backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'busy', waiting: false }));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

afterEach(() => {
  (Platform as { OS: string }).OS = phone;
  themeStore.setState({ resolvedScheme: 'light' } as never);
});

describe.each(['light', 'dark'] as const)('Expo Web home with no trip, %s theme', (mode) => {
  it('keeps every subtitle, the Moto Deportiva state and the estimate hint at 4.5:1 or more', async () => {
    themeStore.setState({ resolvedScheme: mode } as never);
    await renderScreen(HomeScreen);
    await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
    await waitFor(() => textElement('Ocupada · en un viaje'), 10000);

    const texts = [
      'Hasta 3 personas', 'Rápido', 'Exclusiva', 'Cómodo', 'Premium',
      'Ocupada · en un viaje',
      'Selecciona origen y destino para ver el estimado',
    ];
    for (const text of texts) {
      const p = painted(textElement(text), PAGE[mode]);
      expect(p.ratio, `${mode} "${text}": ${p.text} on ${p.background}`).toBeGreaterThanOrEqual(4.5);
    }
  }, 30000);
});

// ---------- the plain fields: their example text is painted by a ::placeholder rule ----------

/** The colour the page's own rules give the example text of `field` (the last rule that matches). */
function exampleInk(field: Element): string | undefined {
  let ink: string | undefined;
  for (const sheet of Array.from(document.styleSheets)) {
    for (const rule of Array.from(sheet.cssRules) as CSSStyleRule[]) {
      const base = /^(.+)::placeholder$/.exec(rule.selectorText ?? '')?.[1];
      if (base && field.matches(base) && rule.style.color) ink = rule.style.color;
    }
  }
  return ink;
}

describe.each(['light', 'dark'] as const)('the promo code field of the web home, %s theme', (mode) => {
  it('shows its example text at 4.5:1 or more, not in the #9ca3af of the base sheet', async () => {
    themeStore.setState({ resolvedScheme: mode } as never);
    await renderScreen(HomeScreen);
    await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
    const hint = tr('home.web_promo_placeholder', { ns: 'rider' });
    await waitFor(() => { if (!document.querySelector(`input[placeholder="${hint}"]`)) throw new Error('no promo field'); }, 10000);
    const field = document.querySelector(`input[placeholder="${hint}"]`)!;
    const p = painted(field, PAGE[mode], exampleInk(field) ?? '#9ca3af');
    expect(p.ratio, `${mode}: ${p.text} on ${p.background}`).toBeGreaterThanOrEqual(4.5);
    expect(exampleInk(field), 'its own ink').toBeDefined();
  }, 30000);
});

// ---------- answer 4: a card that cannot be chosen says so and does nothing ----------

const CARDS = ['Triciclo', 'Moto', 'Moto Deportiva', 'Auto', 'Confort'];
const card = (name: string) => {
  const button = textElement(name).closest<HTMLElement>('button, [role="group"]');
  if (!button) throw new Error(`no card for ${name}`);
  return button;
};
const chosen = (button: HTMLElement) => button.style.border.startsWith('2px');
/** The «No disponible» label inside a card, if any. */
const labelIn = (button: HTMLElement) =>
  Array.from(button.querySelectorAll<HTMLElement>('*')).find(
    (n) => n.textContent === tr('home.web_not_available', { ns: 'rider' }) && !Array.from(n.children).some((c) => c.textContent === n.textContent),
  );

describe.each(['light', 'dark'] as const)('Expo Web home cards that cannot be chosen, %s theme', (mode) => {
  it('label every card before a route, at 4.5:1 next to its name, and ignore a click', async () => {
    themeStore.setState({ resolvedScheme: mode } as never);
    await renderScreen(HomeScreen);
    await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
    await waitFor(() => textElement('Ocupada · en un viaje'), 10000);

    for (const name of CARDS) {
      const button = card(name);
      const label = labelIn(button);
      expect(label, `${name}: a visible «No disponible» label`).toBeDefined();
      expect(label!.parentElement!.contains(textElement(name)), `${name}: the label sits next to the name`).toBe(true);
      const p = painted(label!, PAGE[mode]);
      expect(p.ratio, `${mode} ${name} label: ${p.text} on ${p.background}`).toBeGreaterThanOrEqual(4.5);
      // A Moto Deportiva that cannot be asked for is a group, not a control: its label says it.
      expect(button.getAttribute('aria-disabled'), `${name}: aria-disabled`).toBe(button.tagName === 'BUTTON' ? 'true' : null);
      expect(getComputedStyle(button).cursor, `${name}: no link cursor`).not.toBe('pointer');
    }

    // Triciclo is the default choice; a click on another card must not move it.
    expect(chosen(card('Triciclo'))).toBe(true);
    for (const name of ['Moto', 'Auto', 'Confort', 'Moto Deportiva']) {
      await press(card(name));
      expect(chosen(card(name)), `${name} was chosen by a click`).toBe(false);
    }
    expect(chosen(card('Triciclo'))).toBe(true);
  }, 30000);
});

it('keeps "Avísame" working on a Moto Deportiva that cannot be asked for', async () => {
  backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'offline', waiting: false }));
  const joins: unknown[] = [];
  backend.onPath('/rest/v1/rpc/set_moto_deportiva_waitlist', (req) => {
    joins.push(req.body);
    return json({ waiting: true });
  });
  await renderScreen(HomeScreen);
  const notify = await waitFor(() => textElement(tr('moto_deportiva.notify_me', { ns: 'rider' })), 10000);
  expect(labelIn(card('Moto Deportiva')), 'the card says it is not available').toBeDefined();
  await press(notify);
  await waitFor(() => expect(joins).toEqual([{ p_join: true }]), 5000);
}, 30000);

// R1 (cross-review of #1578): "Avísame" is its own button, outside the card, and takes a real
// pointer and the keyboard before a route is set; the card stays impossible to choose.
it('"Avísame" is a separate, focusable button that a pointer reaches before a route', async () => {
  backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'offline', waiting: false }));
  const joins: unknown[] = [];
  backend.onPath('/rest/v1/rpc/set_moto_deportiva_waitlist', (req) => {
    joins.push(req.body);
    return json({ waiting: true });
  });
  await renderScreen(HomeScreen);
  const label = await waitFor(() => textElement(tr('moto_deportiva.notify_me', { ns: 'rider' })), 10000);
  const notify = label.closest('button');
  expect(notify, 'Avísame is a <button>').not.toBeNull();
  expect(notify!.getAttribute('type')).toBe('button');
  expect(notify!.parentElement!.closest('button'), 'not inside another button').toBeNull();
  expect(notify!.tabIndex, 'reachable with Tab').toBe(0);
  // Cycle 4 (R1): aria-disabled reaches everything inside, and a screen reader would call this button disabled.
  expect(notify!.closest('[aria-disabled="true"], :disabled'), 'not disabled for a screen reader').toBeNull();
  expect(card('Moto Deportiva').getAttribute('aria-label')).toBe('Moto Deportiva');
  for (let n: HTMLElement | null = notify; n; n = n.parentElement) {
    expect(getComputedStyle(n).pointerEvents, `pointer-events on ${n.tagName}`).not.toBe('none');
  }
  expect(parseFloat(notify!.style.minHeight), 'a tap target near 44 px').toBeGreaterThanOrEqual(36);
  await press(notify!);
  await waitFor(() => expect(joins).toEqual([{ p_join: true }]), 5000);
  expect(chosen(card('Triciclo')), 'the service did not change').toBe(true);
  expect(chosen(card('Moto Deportiva'))).toBe(false);
}, 30000);

// Cross-review pr1578-tg100-sync-c2 (B3): the brand orange is 3.3:1 on white, so a small text
// uses the readable orange of the apps (colors.link.onLight) in the light theme.
describe.each(['light', 'dark'] as const)('orange texts of the Expo Web home, %s theme', (mode) => {
  const readable = (el: HTMLElement, what: string) => {
    const p = painted(el, PAGE[mode]);
    expect(p.ratio, `${mode} ${what}: ${p.text} on ${p.background}`).toBeGreaterThanOrEqual(4.5);
  };

  it.each([[false, 'moto_deportiva.notify_me'], [true, 'moto_deportiva.notify_joined']] as const)('the waitlist button, waiting %s', async (waiting, key) => {
    backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'offline', waiting }));
    themeStore.setState({ resolvedScheme: mode } as never);
    await renderScreen(HomeScreen);
    await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
    readable(await waitFor(() => textElement(tr(key, { ns: 'rider' })), 10000), key);
  }, 30000);

  it('the price of the chosen card, the payment method and «Usar mi ubicación»', async () => {
    const spy = vi.spyOn(rideService, 'getLocalFareEstimate').mockResolvedValue({
      estimated_fare_cup: 250, estimated_fare_trc: 250, estimated_duration_s: 600, estimated_distance_m: 3000,
    } as never);
    try {
      themeStore.setState({ resolvedScheme: mode } as never);
      await renderScreen(HomeScreen);
      await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
      await waitFor(() => textElement('Auto'), 10000);
      for (const id of ['pick-pickup', 'pick-dropoff']) await press(document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!);
      const amount = await waitFor(() => {
        const el = Array.from(card('Triciclo').querySelectorAll<HTMLElement>('div')).find((n) => !n.children.length && /250/.test(n.textContent ?? ''));
        expect(el, 'the price on the chosen card').toBeDefined();
        return el!;
      }, 5000);
      expect(chosen(card('Triciclo'))).toBe(true);
      readable(amount, 'price of the chosen card');
      readable(textElement(tr('payment.cash', { ns: 'rider' })), 'chosen payment method');
      readable(textElement(tr('ride.use_my_location', { ns: 'rider' })), 'use my location');
    } finally {
      spy.mockRestore();
    }
  }, 30000);
});

// ============================================================
// Buttons and stars the driver has to read at a glance (measured on the emulator at 360 dp):
// 1. The offer: «Aceptar viaje» was cut from text at 112 %. The two buttons go one over the
//    other when they do not fit, and stay in view when the offer is taller than the screen.
// 2. «No me sirve» and «Vence en 58s» were 3.87:1; the empty stars, 1.11:1.
//
// jsdom has no layout: what decides it (the wrap, the heights, the scroll) is read from the
// styles. The boxes were measured in Chromium at 100 to 200 %: docs/qa/arrival-wait/offer.jpg.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import type { Ride } from '@tricigo/types';
import { midnightEmber } from '@tricigo/theme';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { contrast, toHex } from '../../../../client/src/__tests__/contrast';
import { IncomingRideCard } from '@/components/IncomingRideCard';
import { RiderRatingSheet } from '@/components/RiderRatingSheet';

const css = (el: Element) => window.getComputedStyle(el);
const ratio = (el: Element, bg: string) => contrast(toHex(css(el).color), bg);
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;

beforeEach(() => {
  installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('the offer card', () => {
  const ride = {
    id: 'e1000000-0000-0000-0000-000000000403', customer_id: 'c1000000-0000-0000-0000-000000000001', driver_id: null, service_type: 'moto_standard',
    ride_mode: 'passenger', status: 'searching', payment_method: 'cash', pickup_location: { latitude: 23.1352, longitude: -82.3597 }, pickup_address: 'El Capitolio',
    dropoff_location: { latitude: 23.1436, longitude: -82.3828 }, dropoff_address: 'Hotel Nacional', estimated_fare_cup: 2900, estimated_distance_m: 3000,
    estimated_duration_s: 600, scheduled_at: null, is_scheduled: false,
  };
  let accepting: () => void;
  const open = () => renderScreen(() => (
    <IncomingRideCard
      ride={{ ...ride, offer_expires_at: new Date(Date.now() + 58_000).toISOString() } as unknown as Ride}
      onAccept={() => new Promise<void>((done) => { accepting = done; })}
      driverCustomRateCup={null}
      serviceConfig={null}
    />
  ), {});
  const reject = () => getButton(tr('home.reject', { ns: 'driver' }));
  const accept = () => getButton(tr('home.accept', { ns: 'driver' }));

  it('puts the accept over the refusal, each on its own row, when they do not fit side by side', async () => {
    await open();
    const row = byId('offer-actions');
    expect([css(row).flexDirection, css(row).flexWrap]).toEqual(['row', 'wrap-reverse']);
    expect(Array.from(row.children)).toEqual([reject(), accept()]);
    for (const button of [reject(), accept()]) {
      // Alone in its row it takes all of it, and it grows with the text instead of cutting it.
      expect(Number(css(button).flexGrow)).toBeGreaterThan(0);
      expect(css(button).flexBasis).toBe('auto');
      expect([css(button).height, css(button).minHeight]).toEqual(['', '52px']);
    }
    // Side by side, the room left is the accept's.
    expect(Number(css(accept()).flexGrow) / Number(css(reject()).flexGrow)).toBeGreaterThanOrEqual(1000);
    expect(css(getByText(tr('home.accept_full', { ns: 'driver' }))).flexShrink).toBe('1');
  });

  it('scrolls the offer and keeps the two buttons and the bar out of the scroll', async () => {
    await open();
    const details = byId('offer-details');
    expect(details.textContent).toContain('Hotel Nacional');
    expect(details.contains(accept()) || details.contains(reject())).toBe(false);
    for (let el = details.parentElement!, i = 0; i < 2; i++, el = el.parentElement!) expect(css(el).flexShrink).toBe('1');
  });

  it('reads «No me sirve» and the time left at 4.5:1 or more', async () => {
    await open();
    const bg = midnightEmber.map.bg.elevated;
    expect(ratio(getByText(tr('home.reject_soft', { ns: 'driver' })), bg)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(getByText(/^Vence en \d+s$/), bg)).toBeGreaterThanOrEqual(4.5);
  });

  it('reads «Aceptar viaje» and «Aceptando…» at 4.5:1 or more on the orange', async () => {
    await open();
    const fill = toHex(css(accept()).backgroundColor);
    expect(fill.toUpperCase()).toBe(midnightEmber.accent[500]);
    expect(ratio(getByText(tr('home.accept_full', { ns: 'driver' })), fill)).toBeGreaterThanOrEqual(4.5);
    await press(accept());
    expect(ratio(getByText(tr('home.accepting_full', { ns: 'driver' })), fill)).toBeGreaterThanOrEqual(4.5);
    accepting();
  });

  it('still accepts once', async () => {
    await open();
    await press(accept());
    await waitFor(() => expect(getByText(tr('home.accepting_full', { ns: 'driver' }))).toBeTruthy(), 2000);
    accepting();
  });
});

it.each(['buttonLg', 'buttonMd'] as const)('%s has a line taller than its letters', (variant) => {
  const { fontSize, lineHeight } = midnightEmber.text[variant];
  expect(lineHeight / fontSize).toBeGreaterThanOrEqual(1.25);
});

it('the stars still to choose are seen on the card, and the chosen ones are the brand orange', async () => {
  await renderScreen(RiderRatingSheet, {
    rideId: 'r', reviewerId: 'd', riderId: 'p', riderName: 'Ana', riderAvatarUrl: null, onComplete: () => {}, onSkip: () => {},
  });
  const stars = () => Array.from(document.querySelectorAll('[role="radio"]')).map((el) => Array.from(el.querySelectorAll('*')).find((e) => e.textContent === '★')!);
  const CARD = '#1a1a2e'; // Card forceDark filled
  expect(stars()).toHaveLength(5);
  for (const star of stars()) expect(ratio(star, CARD)).toBeGreaterThanOrEqual(3);
  await press(stars()[2]!.closest('[role="radio"]') as HTMLElement);
  expect(stars().map((s) => toHex(css(s).color).toUpperCase() === midnightEmber.accent[500])).toEqual([true, true, true, false, false]);
});

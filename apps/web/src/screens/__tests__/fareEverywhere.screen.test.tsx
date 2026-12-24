// ============================================================
// TG-36: the web says the same price as the app, the PDF and the e-mail, with the same words:
// /rides/[id], /track/[id] and the downloaded receipt, for each ride of fareRides.ts.
//
// Before: /rides/[id] showed "Distancia · Tiempo" as if it were a charge and no airport, stop or
// raise; /track/[id] showed only the discount and the total.
// ============================================================
import type { ComponentType, ReactNode } from 'react';
import { i18n } from '@tricigo/i18n';
import { cubaTimeZone, FARE_WORDS } from '@tricigo/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { fareLinesOnScreen, fareReasonsOnScreen, receiptRows, serveFareRide } from '@tricigo/screen-test/fare-backend';
import { FARE_RIDER_ID, FARE_RIDES, PAID_FARE_RIDES, readCup, sumRead, type FareRideCase } from '@tricigo/screen-test/fare-rides';
import { tr } from '@tricigo/screen-test/i18n';
import { setDeviceTimeZone } from '@tricigo/screen-test/timeZone';

const route = vi.hoisted(() => ({ id: '' }));
vi.mock('next/navigation', () => {
  const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
  return {
    useRouter: () => router,
    useParams: () => ({ id: route.id }),
    useSearchParams: () => new URLSearchParams(),
    usePathname: () => `/rides/${route.id}`,
  };
});
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
// The map is a canvas the test cannot see; every dynamic() import is a stub.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import RideDetailPage from '@/app/rides/[id]/page';
import TrackRidePage from '@/app/track/[id]/page';

vi.setConfig({ testTimeout: 30_000 });
// A clock of another country: the screens say whose hour the time band is, like the receipt.
const ABROAD = 'America/Sao_Paulo';
setDeviceTimeZone(ABROAD);

let backend: FakeSupabase;
let current: FareRideCase;
const named = (name: string) => FARE_RIDES.find((c) => c.name === name)!;
const PAGES = [['/rides/[id]', RideDetailPage], ['/track/[id]', TrackRidePage]] as const;

function show(c: FareRideCase) {
  current = c;
  route.id = c.ride.id;
}

function expectSamePrice(c: FareRideCase) {
  const lines = fareLinesOnScreen();
  // A page may leave out the breakdown of a price with one line: the total is that line.
  if (lines.length > 0 || c.lines.length > 1) {
    expect(lines).toEqual(c.lines);
    expect(sumRead(lines)).toBe(readCup(c.total!));
  }
  expect(fareReasonsOnScreen()).toEqual(c.reasons);
  expect(screenText()).toContain(`${tr('fare_detail.total_charged', { ns: 'common' })}${c.total}`);
}

beforeEach(async () => {
  backend = installFakeSupabase();
  serveFareRide(backend, () => current);
  await backend.signIn({ id: FARE_RIDER_ID });
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (i18n.language !== 'es') await i18n.changeLanguage('es');
});

describe('a charged ride says the same price on every page (TG-36)', () => {
  it.each(PAID_FARE_RIDES.map((c) => [c.name, c] as const))('%s', async (_, c) => {
    show(c);
    for (const [, Page] of PAGES) {
      const page = await renderScreen(Page as ComponentType);
      await waitFor(() => expectSamePrice(c));
      if (c.ride.payment_method === 'mixed') {
        // The ride's page says it with the rider's payment line (TG-109): the same two amounts.
        expect(screenText()).toContain(Page === TrackRidePage
          ? 'Cobrado de tu saldo: 950 TriciCoin · En efectivo a tu conductor: 750 CUP'
          : 'Pagado: 950 CUP con TriciCoin + 750 CUP en efectivo');
      }
      await page.unmount();
    }

    let html = '';
    vi.spyOn(window, 'open').mockReturnValue({ document: { open() {}, write: (text: string) => { html += text; }, close() {} }, focus() {}, print() {}, close() {} } as never);
    await renderScreen(RideDetailPage);
    await press(await waitFor(() => getButton(tr('track.receipt_download', { ns: 'web' }))));
    await waitFor(() => expect(html).not.toBe(''));
    expect(receiptRows(html)).toEqual(expect.arrayContaining([...c.lines, ['Total cobrado', c.total!]]));
  });

  it.each(['en', 'pt'] as const)('in %s, with the words of the receipt', async (language) => {
    await i18n.changeLanguage(language);
    show(named('stop, raise, promotion, waiting, weather and tip'));
    for (const [, Page] of PAGES) {
      const page = await renderScreen(Page as ComponentType);
      await waitFor(() => expect(fareLinesOnScreen()).toHaveLength(6));
      expect(fareLinesOnScreen()[0]![0]).toBe(FARE_WORDS[language].trip);
      expect(sumRead(fareLinesOnScreen())).toBe(7040);
      expect(screenText()).toContain(FARE_WORDS[language].total_charged);
      const said = [...fareLinesOnScreen().map(([label]) => label), ...fareReasonsOnScreen()].join(' ');
      expect(said).not.toMatch(/Tarifa del viaje|Propina|Descuento|franja|mal tiempo/);
      await page.unmount();
    }
  });
});

describe('a ride that was not charged', () => {
  it.each(PAGES)('%s says so, with no lines and no price', async (_, Page) => {
    show(named('canceled before a driver took it'));
    await renderScreen(Page as ComponentType);
    await waitFor(() => expect(screenText()).toContain(tr('ride_charge.not_charged', { ns: 'common' })));
    expect(fareLinesOnScreen()).toEqual([]);
    expect(screenText()).not.toContain('6,384');
  });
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
      await renderScreen(RideDetailPage);
      await waitFor(() => expect(fareReasonsOnScreen()).toEqual([words]));
    } finally {
      setDeviceTimeZone(ABROAD);
    }
  });
});

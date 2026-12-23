// ============================================================
// TG-109: where the driver's money line goes on the trip panel. In the Android
// test of 18/12 the driver had to open the sheet at the destination to see how
// much to collect, and on the way to the rider the gesture bar was over the
// commission. The line is now pinned in the panel's footer, above the step's
// action, and the panel's heights count it.
//
// The real DriverTripView, DraggableSheet and layout callbacks. jsdom has no
// layout, so the heights come from HEIGHTS: they were measured in Chromium with
// this same tree and the app's fonts, at 360 x 800 and 320 x 480.
// ============================================================

import type { Ride } from '@tricigo/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Dimensions } from 'react-native';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP, formatTRC } from '@tricigo/utils';

vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
vi.mock('@react-native-community/netinfo', () => ({ default: {
  configure: vi.fn(), refresh: vi.fn(async () => ({})), addEventListener: vi.fn(() => () => {}), fetch: vi.fn(async () => ({ isConnected: true })),
} }));
vi.mock('react-native-reanimated', () => ({ runOnJS: (fn: unknown) => fn, useSharedValue: (value: unknown) => ({ value }), useAnimatedReaction: vi.fn() }));
vi.mock('@/components/trip/TripSheetViewport', () => ({ TripSheetViewport: () => null }));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({ demoteBgLocationToOnline: vi.fn(async () => {}), stopBgLocationTracking: vi.fn(async () => {}) }));
vi.mock('@/hooks/useRiderLocation', () => ({ useRiderLocation: () => null }));

import { DriverTripView } from '@/components/DriverTripView';
import { useDriverRideStore } from '@/stores/ride.store';
import { MIN_SHEET_CONTENT_H, SHEET_HANDLE_H, tripSheetMapTopInset, tripSheetSnapPoints, tripSheetTopInset } from '@/utils/tripSheet';

const D = { ns: 'driver' };
const STATUS_BAR = 24;

/**
 * Pinned heights by width: the money line on the way, at the destination, with a promo code, and its
 * main figure alone; the step's button, with the "needs a connection" reason, and with the wait of
 * TG-160 above it.
 */
const HEIGHTS = {
  360: { way: 44, destination: 76, promo: 96, main: 36, step: 60, stepOffline: 88, stepAndWait: 186 },
  320: { way: 44, destination: 76, promo: 96, main: 36, step: 60, stepOffline: 88, stepAndWait: 210 },
} as const;

function trip(over: Partial<Ride> = {}): Ride {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    customer_id: '44444444-4444-4444-8444-444444444444',
    driver_id: '22222222-2222-4222-8222-222222222222',
    status: 'driver_en_route',
    service_type: 'triciclo_basico',
    payment_method: 'cash',
    ride_mode: 'passenger',
    pickup_location: { latitude: 23.1352, longitude: -82.3597 },
    dropoff_location: { latitude: 23.1436, longitude: -82.3815 },
    pickup_address: 'El Capitolio',
    dropoff_address: 'Hotel Nacional',
    estimated_fare_cup: 2600,
    estimated_fare_trc: 2600,
    discount_amount_cup: 0,
    promo_code_id: null,
    driver_arrived_at: null,
    version: 1,
    ...over,
  } as unknown as Ride;
}

const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const footer = () => byId('sheet-footer');
const line = () => byId('driver-payment-line');
const action = () => document.querySelector<HTMLElement>('[data-testid^="trip-step-action"]');
const pinned = () => !!line()?.closest('[data-testid="sheet-footer"]');
const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

let layout = { money: 0, main: 0, step: 0, bottom: 0 };
/** The height a browser would give each of the pinned boxes (border box). */
function heightOf(el: HTMLElement): number {
  switch (el.dataset.testid) {
    // Only the main figure is one of the three cells; the whole line has them all.
    case 'trip-money-pinned': return el.querySelectorAll('[data-testid^="driver-payment-"]').length > 2 ? layout.money : layout.main;
    case 'trip-step-pinned': return layout.step;
    case 'sheet-footer':
      return 16 + layout.bottom + [...el.children].flatMap((c) => [c, ...c.children])
        .filter((c): c is HTMLElement => c instanceof HTMLElement && /^trip-(money|step)-pinned$/.test(c.dataset.testid ?? ''))
        .reduce((sum, c) => sum + heightOf(c), 0);
    default: return 0;
  }
}

// react-native-web reports onLayout through a ResizeObserver it creates once. This one reports an
// element when it is first observed and then only when its height changed, like a phone: React
// Native sends no onLayout for a box that kept its frame.
const reported = new Map<Element, number>();
let report: (entries: { target: Element }[]) => void = () => undefined;
function reportChanged() {
  const changed = [...reported.keys()].filter((el) => el.isConnected && reported.get(el) !== heightOf(el as HTMLElement));
  for (const el of changed) reported.set(el, heightOf(el as HTMLElement));
  if (changed.length > 0) report(changed.map((target) => ({ target })));
}
vi.stubGlobal('ResizeObserver', class {
  constructor(callback: typeof report) { report = callback; }
  observe(target: Element) { if (!reported.has(target)) reported.set(target, -1); queueMicrotask(reportChanged); }
  unobserve() {}
  disconnect() {}
});
const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;

interface Phone { w: 360 | 320; h: number; bottom: number }

const PHONES: [string, Phone][] = ([[360, 800], [320, 480]] as const).flatMap(([w, h]) =>
  [0, 24, 48].map((bottom): [string, Phone] => [`${w} x ${h}, ${bottom} px below`, { w, h, bottom }]));

let backend: FakeSupabase;

async function show(phone: Phone, over: Partial<Ride>, heights: { money: number; step?: number }) {
  layout = { money: heights.money, main: HEIGHTS[phone.w].main, step: heights.step ?? HEIGHTS[phone.w].step, bottom: phone.bottom };
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: phone.w, height: phone.h, scale: 2, fontScale: 1 } as never);
  setSafeAreaInsets({ top: STATUS_BAR, bottom: phone.bottom });
  useDriverRideStore.setState({ activeTrip: trip(over) });
  await renderScreen(DriverTripView);
  await waitFor(() => { expect(line()).toBeTruthy(); expect(action()).toBeTruthy(); });
}

/** The panel's three heights in px, as gorhom resolves them. */
function snaps(phone: Phone): number[] {
  const below = phone.h - tripSheetMapTopInset({ windowH: phone.h, topInset: tripSheetTopInset(STATUS_BAR) });
  const points = JSON.parse(byId('bottom-sheet')?.dataset.snapPoints ?? '[]') as (number | string)[];
  return points.map((p) => (typeof p === 'number' ? p : below * parseFloat(p) / 100));
}

/** What scrolls stays this tall between the handle and the footer, at each height. */
const contentRoom = (phone: Phone) => snaps(phone).map((h) => h - SHEET_HANDLE_H - heightOf(footer()!));

beforeEach(() => {
  reported.clear();
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) { return heightOf(this); } });
  useDriverRideStore.setState({ arrivalWait: null });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});
afterEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight);
  vi.restoreAllMocks();
});

describe('the money line on the trip panel (TG-109)', { timeout: 30_000 }, () => {
  describe.each(PHONES)('%s', (_name, phone) => {
    async function expectInView() {
      expect(pinned()).toBe(true);
      expect(before(line()!, action()!)).toBe(true);
      expect(action()!.closest('[data-testid="sheet-footer"]')).toBe(footer());
      // The footer ends above the system bar, so nothing in it is under the bar.
      expect(parseFloat(getComputedStyle(footer()!).paddingBottom)).toBe(8 + phone.bottom);
      // Every height of the panel holds the handle and the whole footer, the line included.
      await waitFor(() => {
        for (const room of contentRoom(phone)) expect(room).toBeGreaterThanOrEqual(0);
      });
    }

    it('on the way to the rider: the three figures, above the step action and the system bar', async () => {
      await show(phone, { status: 'driver_en_route' }, { money: HEIGHTS[phone.w].way });
      await expectInView();
      expect(footer()!.textContent).toContain(`~${formatCUP(390)}`);
    });

    it('at the destination: how much to collect, without opening the panel', async () => {
      await show(phone, { status: 'arrived_at_destination' }, { money: HEIGHTS[phone.w].destination });
      await expectInView();
      expect(footer()!.textContent).toContain(`${tr('trip_payment.cash', D).toUpperCase()}~${formatCUP(2600)}`);
      // Where the money goes is said in the panel's content, once: it is not needed at a glance.
      expect(footer()!.textContent).not.toContain(tr('trip_payment.note_cash', D));
      expect(screenText().split(tr('trip_payment.note_cash', D))).toHaveLength(2);
      expect(screenText()).toContain(tr('trip_payment.note_estimate', D));
    });

    it("with a promo code: what TriciGo adds goes with the figures, or they would not add up", async () => {
      await show(
        phone,
        { status: 'arrived_at_destination', discount_amount_cup: 650, promo_code_id: 'p1000000-0000-4000-8000-000000000001' },
        { money: HEIGHTS[phone.w].promo },
      );
      await expectInView();
      expect(footer()!.textContent).toContain(tr('trip_payment.note_promo_short', { ...D, amount: `~${formatTRC(553)}` }));
    });

    it('the content keeps the room it had: the panel grows by the line, up to the space there is', async () => {
      await show(phone, { status: 'driver_en_route' }, { money: HEIGHTS[phone.w].way });
      const without = tripSheetSnapPoints({
        windowH: phone.h, topInset: tripSheetTopInset(STATUS_BAR), bottomInset: phone.bottom, footerH: 16 + phone.bottom + layout.step,
      });
      const below = phone.h - tripSheetMapTopInset({ windowH: phone.h, topInset: tripSheetTopInset(STATUS_BAR) });
      const px = without.map((p) => (typeof p === 'number' ? p : below * parseFloat(p) / 100));
      await waitFor(() => {
        const now = snaps(phone);
        expect(now[1]).toBeCloseTo(Math.min(below, Math.max(px[1]! + layout.money, now[0]!)), 0);
        expect(now[2]).toBeCloseTo(Math.min(below, px[2]! + layout.money), 0);
      });
      // Pulled all the way up, a row of what scrolls (call, chat, SOS) is always reachable.
      expect(contentRoom(phone)[2]).toBeGreaterThanOrEqual(MIN_SHEET_CONTENT_H);
    });
  });

  it('320 x 480 with three buttons, a promo code and no connection: the cash to collect alone stays pinned', async () => {
    const phone: Phone = { w: 320, h: 480, bottom: 48 };
    await show(
      phone,
      { status: 'arrived_at_destination', discount_amount_cup: 650, promo_code_id: 'p1000000-0000-4000-8000-000000000001' },
      { money: HEIGHTS[320].promo, step: HEIGHTS[320].stepOffline },
    );
    const money = () => byId('trip-money-pinned')?.textContent;
    await waitFor(() => expect(money()).toBe(`${tr('trip_payment.cash', D).toUpperCase()}~${formatCUP(1950)}`));
    expect(footer()!.contains(action())).toBe(true);
    // The rest, whole, is in the content.
    const inContent = [...document.querySelectorAll('[data-testid="driver-payment-line"]')].find((el) => !el.closest('[data-testid="sheet-footer"]'));
    expect(inContent?.textContent).toContain(`~${formatCUP(2210)}`);
    expect(inContent?.textContent).toContain(tr('trip_payment.note_promo', { ...D, amount: `~${formatTRC(553)}` }));
    await waitFor(() => { for (const room of contentRoom(phone)) expect(room).toBeGreaterThanOrEqual(0); });
    expect(contentRoom(phone)[2]).toBeGreaterThanOrEqual(MIN_SHEET_CONTENT_H);
  });

  /** The next state of the same trip, on the view that is already mounted, until the layout settles. */
  async function step(over: Partial<Ride>, heights: { money: number; step?: number }) {
    layout = { ...layout, ...heights };
    for (let pass = 0; pass < 4; pass += 1) {
      await act(async () => {
        if (pass === 0) useDriverRideStore.setState({ activeTrip: trip(over) });
        reportChanged();
        await new Promise((done) => setTimeout(done, 5));
      });
    }
  }

  // Every other test mounts the view on its step. On a phone one view lives the whole trip, and the
  // line keeps its size from one step to the next.
  it.each(PHONES)('%s: walking the trip, each step has the heights of a fresh view', async (_name, phone) => {
    const size = HEIGHTS[phone.w];
    const steps: [Partial<Ride>, { money: number; step: number }][] = [
      [{ status: 'accepted' }, { money: size.way, step: size.step }],
      [{ status: 'driver_en_route' }, { money: size.way, step: size.step }],
      [{ status: 'arrived_at_pickup' }, { money: size.way, step: size.step }],
      [{ status: 'in_progress' }, { money: size.way, step: size.step }],
      // A stop added on the way changes the fare, not the size of the line.
      [{ status: 'in_progress', estimated_fare_cup: 3100, estimated_fare_trc: 3100 }, { money: size.way, step: size.step }],
      [{ status: 'arrived_at_destination', estimated_fare_cup: 3100, estimated_fare_trc: 3100 }, { money: size.destination, step: size.step }],
      [{ status: 'arrived_at_destination', estimated_fare_cup: 3100, estimated_fare_trc: 3100 }, { money: size.destination, step: size.stepOffline }],
    ];
    const below = phone.h - tripSheetMapTopInset({ windowH: phone.h, topInset: tripSheetTopInset(STATUS_BAR) });
    await show(phone, steps[0]![0], steps[0]![1]);
    for (const [over, heights] of steps) {
      await step(over, heights);
      const footerH = 16 + phone.bottom + heights.step + heights.money;
      const fresh = tripSheetSnapPoints({
        windowH: phone.h, topInset: tripSheetTopInset(STATUS_BAR), bottomInset: phone.bottom, footerH, moneyH: heights.money,
      }).map((p) => (typeof p === 'number' ? p : below * parseFloat(p) / 100));
      expect(pinned(), over.status).toBe(true);
      expect(snaps(phone), over.status).toEqual(fresh);
    }
  });

  // TG-160: the wait for the passenger is pinned in the same footer, and it goes first.
  describe('while the passenger has not confirmed the arrival (TG-160)', () => {
    const Q = '5a2f6c1e-9b0d-4f7e-8a1c-2d3e4f5a6b7c';
    const waiting = { status: 'in_progress', gps_override_requested_at: '2026-12-18T05:43:00Z', gps_override_confirmed_at: null,
      gps_override_request_id: Q, gps_override_target: 'destination', gps_override_rejection_id: null, version: 10 } as unknown as Partial<Ride>;
    const inFooter = (id: string) => !!footer()?.querySelector(`[data-testid="${id}"]`);

    beforeEach(() => {
      backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => json({ manual_enabled: true, eligible: true, reason: 'eligible',
        remaining_s: 0, request_id: Q, target: 'destination', answer: 'pending', rejection_id: null, ride_version: 10, ride_status: 'in_progress' }));
    });

    it('360 x 800: the wait, the money and the action, all pinned', async () => {
      const phone: Phone = { w: 360, h: 800, bottom: 48 };
      await show(phone, waiting, { money: HEIGHTS[360].way, step: HEIGHTS[360].stepAndWait });
      await waitFor(() => expect(inFooter('manual-arrival-action')).toBe(true));
      expect(inFooter('arrival-wait')).toBe(true);
      expect(pinned()).toBe(true);
      await waitFor(() => { for (const room of contentRoom(phone)) expect(room).toBeGreaterThanOrEqual(0); });
    });

    it('320 x 480: the wait arrives and leaves on the same view, and the money gives way and comes back', async () => {
      const phone: Phone = { w: 320, h: 480, bottom: 0 };
      const size = HEIGHTS[320];
      await show(phone, { status: 'driver_en_route' }, { money: size.way });
      await step({ status: 'in_progress' }, { money: size.way, step: size.step });
      expect(pinned()).toBe(true);

      await step(waiting, { money: size.way, step: size.stepAndWait });
      await waitFor(() => expect(inFooter('arrival-wait')).toBe(true));
      await step(waiting, { money: size.way, step: size.stepAndWait });
      expect(pinned()).toBe(false);
      // The panel is the one of TG-160, as if the line did not exist.
      const below = phone.h - tripSheetMapTopInset({ windowH: phone.h, topInset: tripSheetTopInset(STATUS_BAR) });
      expect(snaps(phone)).toEqual(tripSheetSnapPoints({
        windowH: phone.h, topInset: tripSheetTopInset(STATUS_BAR), bottomInset: 0, footerH: 16 + size.stepAndWait,
      }).map((p) => (typeof p === 'number' ? p : below * parseFloat(p) / 100)));

      await step({ status: 'arrived_at_destination' }, { money: size.destination, step: size.step });
      expect(pinned()).toBe(true);
      expect(footer()!.textContent).toContain(`${tr('trip_payment.cash', D).toUpperCase()}~${formatCUP(2600)}`);
      expect(contentRoom(phone)[2]).toBeGreaterThanOrEqual(MIN_SHEET_CONTENT_H);
    });

    it('320 x 480: there is no room for all, so the money goes back to the content and the action stays in view', async () => {
      const phone: Phone = { w: 320, h: 480, bottom: 48 };
      await show(phone, waiting, { money: HEIGHTS[320].way, step: HEIGHTS[320].stepAndWait });
      await waitFor(() => expect(inFooter('manual-arrival-action')).toBe(true));
      await waitFor(() => expect(pinned()).toBe(false));
      expect(action()!.closest('[data-testid="sheet-footer"]')).toBe(footer());
      expect(line()!.textContent).toContain(`~${formatCUP(2600)}`);
    });
  });
});

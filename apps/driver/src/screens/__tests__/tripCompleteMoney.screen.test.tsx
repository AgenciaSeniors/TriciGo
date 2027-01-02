// ============================================================
// TG-109: the trip summary opens with the money in view. It opened at half the
// height below the header: on a 360 x 640 phone only the check mark showed, so
// the driver did not see how much to collect without swiping the sheet up, and
// at 360 x 800 the commission and what stays were cut.
//
// The real TripCompleteView and layout callbacks. jsdom has no layout, so where
// the money card ends comes from here, as measured in Chromium.
// ============================================================

import type { Ride } from '@tricigo/types';
import { Dimensions } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryAllByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';

vi.mock('@/hooks/useDriverRide', () => ({ useDriverRideActions: () => ({ clearCompletedTrip: vi.fn() }) }));
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('@/components/ExcessDistanceSheet', () => ({ ExcessDistanceSheet: () => null }));

import { TripCompleteView } from '@/components/trip/TripCompleteView';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { SHEET_HANDLE_H } from '@/utils/tripSheet';

const CARD = { top: 193, height: 136 };
/** «Fuera de línea» with its margin, above the block the card is in. */
const OFF_SHIFT_H = 38;
const isCard = (el: Element) => (el as HTMLElement).dataset?.testid === 'trip-complete-money';
const isBody = (el: Element) => (el as HTMLElement).dataset?.testid === 'trip-complete-body';
// jsdom has no offsetParent, so every top is from the page and react-native-web takes the parent's off.
const bodyTop = () => (useDriverStore.getState().isOnline ? 0 : OFF_SHIFT_H);
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

type Report = (entries: { target: Element }[]) => void;
let report: Report = () => undefined;
vi.stubGlobal('ResizeObserver', class {
  constructor(callback: Report) { report = callback; }
  observe(target: Element) { queueMicrotask(() => report([{ target }])); }
  unobserve() {}
  disconnect() {}
});
const saved = (['offsetHeight', 'offsetTop'] as const).map((key) => [key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)!] as const);

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) { return isCard(this) ? CARD.height : 0; } });
  Object.defineProperty(HTMLElement.prototype, 'offsetTop', { configurable: true, get(this: HTMLElement) { return isCard(this) ? bodyTop() + CARD.top : isBody(this) ? bodyTop() : 0; } });
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  useDriverRideStore.setState({
    activeTrip: {
      id: '00000000-0000-4000-8000-00000000a109',
      status: 'completed',
      service_type: 'moto_standard',
      estimated_fare_cup: 2600,
      final_fare_cup: 2600,
      commission_amount: 390,
      payment_method: 'cash',
      actual_distance_m: 3500,
      actual_duration_s: 840,
      tip_amount: 0,
      wait_time_minutes: 0,
      wait_time_charge_cup: 0,
      excess_distance_uncharged_m: 0,
    } as unknown as Ride,
  });
});
afterEach(() => {
  for (const [key, descriptor] of saved) Object.defineProperty(HTMLElement.prototype, key, descriptor);
  vi.restoreAllMocks();
});

describe('the trip summary opens with the money in view (TG-109)', () => {
  it.each([[640, 48, true], [800, 24, true], [640, 48, false], [800, 24, false]])('a 360 x %i phone, %i px below, on shift %s', async (height, bottom, isOnline) => {
    useDriverStore.setState({ isOnline });
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height, scale: 2, fontScale: 1 } as never);
    setSafeAreaInsets({ top: 24, bottom });
    await renderScreen(() => <TripCompleteView />);
    await waitFor(() => expect(byId('trip-complete-payment')).not.toBeNull());
    expect(byId('trip-complete-money')!.contains(byId('trip-complete-payment'))).toBe(true);
    await waitFor(() => {
      const [opening] = JSON.parse(byId('bottom-sheet')!.dataset.snapPoints!) as (number | string)[];
      expect(opening).toBe(SHEET_HANDLE_H + bodyTop() + CARD.top + CARD.height + bottom);
    });
  });
});

// At 200 % "2,600 CUP" broke after the number: the name and the amount shrank together.
it.each([[1, 'nowrap', '1'], [2, 'wrap', '0']])('with text at %s the amounts of the summary wrap as %s', async (fontScale, wrap, shrink) => {
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale } as never);
  await renderScreen(() => <TripCompleteView />);
  const row = await waitFor(() => {
    const found = queryAllByText(tr('trip.total_fare', { ns: 'driver' }))[0]?.parentElement;
    expect(found).toBeTruthy();
    return found!;
  });
  expect(row.lastElementChild!.textContent).toBe('2,600 CUP');
  expect(getComputedStyle(row).flexWrap || 'nowrap').toBe(wrap);
  expect(getComputedStyle(row.lastElementChild!).flexShrink).toBe(shrink);
});

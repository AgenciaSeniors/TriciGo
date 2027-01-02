// ============================================================
// Writing a comment at the end of a ride, on an Android phone (TG-479).
//
// Seen on the emulator at 360 dp: with the keyboard open, "Enviar calificación" stayed under it. The
// buttons are not in the list, so no scroll could bring them up. Now the whole view ends over the
// keyboard: the buttons stay right under the list, and the list shows the field being typed in. The
// view ends on the tab bar, which the keyboard covers too: counting it twice left an empty band.
// ============================================================

import { resolve } from 'node:path';
import { act } from 'react';
import { Dimensions } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { fakeKeyboard, KEYBOARD_HEIGHT, layOutField, layoutChanged, listOf, NAVIGATION_BAR, pagesWithTheirOwnList, roomAtTheEnd, type FakeKeyboard } from '@tricigo/screen-test/android-keyboard';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { installFakeLayout, layoutView } from '@tricigo/screen-test/layout';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RIDE_PANEL_END_MARGIN } from '@/lib/rideFlowLayout';
import { tabBarHeight } from '@/lib/tabBar';
import { RideCompleteView } from '@/components/RideCompleteView';

installFakeLayout();

const t = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'rider', ...options });

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true };
const RIDE = {
  id: '44444444-4444-4444-8444-444444444444',
  customer_id: RIDER.id,
  driver_id: '55555555-5555-4555-8555-555555555555',
  service_type: 'moto_standard',
  status: 'completed',
  payment_method: 'cash',
  ride_mode: 'passenger',
  pickup_location: { latitude: 23.1357, longitude: -82.3597 },
  pickup_address: 'El Capitolio, Prado',
  dropoff_location: { latitude: 23.1434, longitude: -82.3808 },
  dropoff_address: 'Hotel Nacional, Calle O',
  estimated_fare_cup: 1544,
  estimated_distance_m: 4700,
  estimated_duration_s: 780,
  final_fare_cup: 1544,
  actual_distance_m: 4700,
  actual_duration_s: 780,
  tip_amount: 0,
  cancellation_fee_cup: 0,
  cancellation_fee_trc: 0,
  completed_at: new Date().toISOString(),
  created_at: new Date().toISOString(),
};
const DRIVER = { driver_user_id: '66666666-6666-4666-8666-666666666666', driver_name: 'Ana Pérez', driver_rating: 4.9, driver_total_rides: 120, vehicle_type: 'moto', vehicle_plate: 'QA-0141' };

const END = RIDE_PANEL_END_MARGIN + NAVIGATION_BAR;
/** What Gboard may grow without telling, from numbers to letters. */
const GROWS = 44;
/** The keyboard starts 275 + 48 points up the screen, and the view ends on a bar of 60 + 48. */
const END_WITH_KEYBOARD = 275 - 60 + GROWS;
/** With the keyboard open: what is left of the screen for the list, over the buttons. */
const LIST = { listTop: 24, listHeight: 293 };
/** What the list holds starts under its paddingTop. */
const START = 32;
/** Under the comment, or under the amount of a tip: its preview and "Dar propina". */
const UNDER_THE_FIELD = 124;

let backend: FakeSupabase;
let keyboard: FakeKeyboard;

/** A ride paid in TriciCoin, which offers a tip, with the field of another amount open. */
async function typeATip() {
  const byWallet = { ...RIDE, payment_method: 'tricicoin' };
  useRideStore.getState().setActiveRide(byWallet as never);
  useRideStore.getState().setRideWithDriver({ ...byWallet, ...DRIVER } as never);
  await renderScreen(RideCompleteView);
  await press(getButton(t('ride.tip_custom')));
  return getField(t('ride.tip_custom_placeholder'));
}
/** Where "Dar propina" ends on the screen, once there is an amount. */
function layOutTheButton(amount: string, bottom: number) {
  const button = getButton(`${t('ride.tip_confirm')} · ${amount} TriciCoin`).parentElement as HTMLElement & { measureInWindow: unknown };
  button.measureInWindow = (cb: (...n: number[]) => void) => cb(16, bottom - 60, 328, 60);
}

const endOfTheView = () => parseFloat(document.querySelector<HTMLElement>('[data-testid="ride-complete-content"]')!.style.paddingBottom);

/** The summary with three stars, which open the comment. */
async function rate() {
  await renderScreen(RideCompleteView);
  await press(document.querySelector<HTMLElement>(`[role="radio"][aria-label="${t('ride.rate_stars_other', { count: 3 })}"]`)!);
  return getField(t('ride.your_comment'));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  useRideStore.getState().setActiveRide(RIDE as never);
  useRideStore.getState().setRideWithDriver({ ...RIDE, ...DRIVER } as never);
  useRideStore.getState().setFlowStep('completed');
});
afterEach(() => { keyboard.restore(); });

it('reveals a split total with extra glyph clearance above Listo at 200 percent', async () => {
  keyboard = fakeKeyboard();
  const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
  try {
    const split = { ...RIDE, is_split: true, payment_method: 'tricicoin', estimated_fare_cup: 1300, final_fare_cup: 1300 };
    useRideStore.getState().setActiveRide(split as never);
    useRideStore.getState().setRideWithDriver({ ...split, ...DRIVER } as never);
    await renderScreen(RideCompleteView);
    const list = document.querySelector<HTMLElement>('[data-testid="ride-complete-scroll"]')!;
    const fare = document.querySelector<HTMLElement>('[data-testid="ride-complete-fare"]')!;
    const scrollTo = vi.fn();
    (list as unknown as { scrollTo: unknown }).scrollTo = scrollTo;
    await act(async () => {
      await layoutView(list, { y: 24, height: 300, width: 280 });
      await layoutView(fare, { y: 350, height: 120, width: 280 });
    });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 226, animated: false }));
    expect(fare.textContent).toContain('1,300 CUP');
    expect(32 + 350 + 120 - 226).toBeLessThanOrEqual(300 - 24);
  } finally { dimensions.mockRestore(); }
});

it.each(['viewport-first', 'fare-first'])('shows the whole total above Listo with three-button navigation and large text (%s)', async (order) => {
  keyboard = fakeKeyboard();
  const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
  try {
    await renderScreen(RideCompleteView);
    const list = document.querySelector<HTMLElement>('[data-testid="ride-complete-scroll"]')!;
    const fare = document.querySelector<HTMLElement>('[data-testid="ride-complete-fare"]')!;
    const scrollTo = vi.fn();
    (list as unknown as { scrollTo: unknown }).scrollTo = scrollTo;
    const viewport = () => layoutView(list, { y: 24, height: 300, width: 280 });
    const total = () => layoutView(fare, { y: 350, height: 120, width: 280 });
    const layouts = order === 'viewport-first' ? [viewport, total] : [total, viewport];
    await act(async () => { await layouts[0]!(); });
    expect(scrollTo).not.toHaveBeenCalled();
    await act(async () => { await layouts[1]!(); });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 218, animated: false }));
    // The total ends 16 points before the list ends, which is above the actions.
    expect(32 + 350 + 120 - 218).toBe(284);
    expect(fare.textContent).toBe('1,544 CUP');
    expect(endOfTheView()).toBe(END);
    expect(list.contains(getButton('Listo'))).toBe(false);
    // On a first ride the greeting arrives a second later, over the total, and pushed it behind the actions (Android).
    await act(async () => { await layoutView(fare, { y: 400, height: 120, width: 280 }); });
    await waitFor(() => expect(scrollTo.mock.calls.slice(1)).toEqual([[{ y: 268, animated: false }]]));
    // Nothing that arrives moves a list that the rider touched.
    await act(async () => { list.dispatchEvent(new Event('touchstart', { bubbles: true })); });
    await act(async () => { await layoutView(fare, { y: 450, height: 120, width: 280 }); });
    expect(scrollTo).toHaveBeenCalledTimes(2);
  } finally { dimensions.mockRestore(); }
});

it('the line that names the stars does not cover the total that large text brought up', async () => {
  keyboard = fakeKeyboard();
  const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
  try {
    await renderScreen(RideCompleteView);
    const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
    const list = find('ride-complete-scroll');
    const scrollTo = vi.fn();
    (list as unknown as { scrollTo: unknown }).scrollTo = scrollTo;
    await act(async () => {
      await layoutView(list, { y: 24, height: 300, width: 280 });
      await layoutView(find('ride-complete-fare'), { y: 350, height: 120, width: 280 });
      await layoutView(document.querySelector('[role="radiogroup"]')!, { y: 900, height: 44, width: 280 });
    });
    await waitFor(() => expect(scrollTo.mock.calls).toEqual([[{ y: 218, animated: false }]]));
    await act(async () => { await layoutView(find('ride-complete-stars-below'), { y: 232, height: 68, width: 280 }); });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(2));
    // The total ends 16 points over the line.
    expect(32 + 350 + 120 - scrollTo.mock.calls[1]![0].y).toBe(300 - 68 - 16);
  } finally { dimensions.mockRestore(); }
});

it('it is the only page of the app that does this in a list of its own', () => {
  keyboard = fakeKeyboard();
  // Another one needs its own test, with its own list.
  expect(pagesWithTheirOwnList(resolve(__dirname, '../../..'))).toEqual(['src/components/RideCompleteView.tsx']);
});

describe('Android', { timeout: 30_000 }, () => {
  beforeEach(() => { keyboard = fakeKeyboard(); });

  it('"Enviar calificación" is over the keyboard while the comment is typed', async () => {
    const field = await rate();
    expect(endOfTheView()).toBe(END);
    await keyboard.open(field);
    expect(endOfTheView()).toBe(END_WITH_KEYBOARD);
    // The buttons are the last thing of the view, and not in the list, which gets no room of its own.
    const view = document.querySelector('[data-testid="ride-complete-content"]')!;
    expect(view.lastElementChild!.contains(getButton(t('ride.submit_review')))).toBe(true);
    expect(roomAtTheEnd(listOf(field))).toBe(16);

    await keyboard.close();
    expect(endOfTheView()).toBe(END);
  });

  it('"Omitir", the last one, stays whole when the keyboard grows without telling', async () => {
    const field = await rate();
    await keyboard.open(field);
    const view = document.querySelector('[data-testid="ride-complete-content"]')!;
    const buttons = Array.from(view.lastElementChild!.querySelectorAll('[role="button"]'));
    expect(buttons.at(-1)).toBe(getButton(t('ride.skip_rating')));
    // Android said 275. It covered 20 of its 44 points once Gboard was 319.
    const bar = tabBarHeight(useRideStore.getState().flowStep, 'index', NAVIGATION_BAR);
    expect(bar + endOfTheView()).toBeGreaterThanOrEqual(KEYBOARD_HEIGHT + GROWS + NAVIGATION_BAR);
  });

  it('and the comment shows whole in the shorter list', async () => {
    const field = await rate();
    const scrollTo = layOutField(field, { ...LIST, top: 740, height: 80 });
    await keyboard.open(field);
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
    expect(scrollTo.mock.calls).toEqual([[{ y: START + 740 + 80 + UNDER_THE_FIELD - LIST.listHeight, animated: true }]]);

    scrollTo.mockClear();
    await act(async () => { field.focus(); });
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
  });

  it('the amount of a tip shows with its "Dar propina", so "Listo" is not the next button', async () => {
    // A ride paid in cash has no tip.
    const byWallet = { ...RIDE, payment_method: 'tricicoin' };
    useRideStore.getState().setActiveRide(byWallet as never);
    useRideStore.getState().setRideWithDriver({ ...byWallet, ...DRIVER } as never);
    await renderScreen(RideCompleteView);
    await press(getButton(t('ride.tip_custom')));
    const field = getField(t('ride.tip_custom_placeholder'));
    const scrollTo = layOutField(field, { ...LIST, top: 500, height: 24 });
    await keyboard.open(field);
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);

    // With the first digit, the preview and the button come right under it: 13 + 16 + 22 + 12 + 48
    // points. Before it the list may end higher, and Android stops there.
    await typeInto(field, '500');
    expect(listOf(field).contains(getButton(`${t('ride.tip_confirm')} · 500 TriciCoin`))).toBe(true);
    scrollTo.mockClear();
    await layoutChanged(field);
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
    const endOfTheList = scrollTo.mock.calls[0]![0].y + LIST.listHeight;
    expect(endOfTheList).toBeGreaterThanOrEqual(START + 500 + 24 + 111);
    // The amount itself stays in view.
    expect(scrollTo.mock.calls[0]![0].y).toBeLessThanOrEqual(START + 500);
  });

  it('on a 640-point screen, with the stars chosen, "Dar propina" fits over the actions', async () => {
    // A ride paid in TriciCoin offers a tip, and the stars add "Omitir" to the actions.
    const byWallet = { ...RIDE, payment_method: 'tricicoin' };
    useRideStore.getState().setActiveRide(byWallet as never);
    useRideStore.getState().setRideWithDriver({ ...byWallet, ...DRIVER } as never);
    await renderScreen(RideCompleteView);
    await press(document.querySelector<HTMLElement>(`[role="radio"][aria-label="${t('ride.rate_stars_other', { count: 3 })}"]`)!);
    await press(getButton(t('ride.tip_custom')));
    const field = getField(t('ride.tip_custom_placeholder'));
    await keyboard.open(field);

    // jsdom has no layout: the actions are 12 points over a 56-point button, and "Omitir" adds a line
    // of 44 when it goes under it instead of beside it.
    const actions = document.querySelector<HTMLElement>('[data-testid="ride-complete-actions"]')!;
    const skip = getButton(t('ride.skip_rating'));
    expect(actions.contains(skip)).toBe(true);
    const oneLine = actions.style.flexDirection === 'row';
    const actionsHeight = 12 + 56 + (oneLine ? 0 : 44);
    // Codex measured it: 32 of status bar, the tab bar, the end of the view and the actions.
    const bar = tabBarHeight(useRideStore.getState().flowStep, 'index', NAVIGATION_BAR);
    const list = 640 - 32 - bar - endOfTheView() - actionsHeight;
    // The amount (24) and under it its preview and "Dar propina" (111): the test above.
    expect(list).toBeGreaterThanOrEqual(24 + 111);

    // Closed, the actions go back to one under the other.
    await keyboard.close();
    expect(actions.style.flexDirection).not.toBe('row');
  });

  // At 200 % "Dar propina · 500 TriciCoin" takes two lines, and the second one stayed under "Listo".
  it('with large text the whole button is brought up, not the height it has with the usual letter', async () => {
    const field = await typeATip();
    const scrollTo = layOutField(field, { ...LIST, top: 500, height: 48 });
    await keyboard.open(field);
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
    await typeInto(field, '500');
    scrollTo.mockClear();
    const end = LIST.listTop + START + 500 + 48 + 190;
    layOutTheButton('500', end);
    await layoutChanged(field);
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
    expect(scrollTo.mock.calls).toEqual([[{ y: end + 12 - LIST.listTop - LIST.listHeight, animated: true }]]);
  });

  it('the keyboard of a window over the summary moves nothing', async () => {
    await rate();
    await keyboard.open(document.body.appendChild(document.createElement('input')));
    expect(endOfTheView()).toBe(END);
  });
});

// Seen on an iPhone 17 on 2027-01-01: the amount was over the keyboard, and "Dar propina", which
// appears under it with the first digit, was cut until the list was scrolled by hand.
describe('iPhone', { timeout: 30_000 }, () => {
  /** The list goes on behind the keyboard, which starts at 477 (fakeKeyboard). */
  const IPHONE = { listTop: 24, listHeight: 640 };
  const FIELD = { top: 360, height: 44 };
  const FIELD_END = IPHONE.listTop + START + FIELD.top + FIELD.height;

  it('"Dar propina" comes up whole when it appears under the amount', async () => {
    keyboard = fakeKeyboard('ios');
    const field = await typeATip();
    const scrollTo = layOutField(field, { ...IPHONE, ...FIELD });
    await keyboard.open(field);
    // The amount, 12 points over the keyboard, is already in view.
    expect(FIELD_END + 12).toBeLessThanOrEqual(477);
    expect(scrollTo).not.toHaveBeenCalled();

    await typeInto(field, '500');
    layOutTheButton('500', FIELD_END + 111);
    await layoutChanged(field);
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
    expect(scrollTo.mock.calls).toEqual([[{ y: FIELD_END + 111 + 12 - 477, animated: true }]]);
  });

  it('once the keyboard closes, what changes there moves nothing', async () => {
    keyboard = fakeKeyboard('ios');
    const field = await typeATip();
    const scrollTo = layOutField(field, { ...IPHONE, ...FIELD });
    await typeInto(field, '500');
    layOutTheButton('500', FIELD_END + 111);
    await layoutChanged(field);
    await keyboard.open(field);
    await keyboard.close();
    scrollTo.mockClear();
    await layoutChanged(field);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

it('iOS stays as it was', { timeout: 30_000 }, async () => {
  keyboard = fakeKeyboard('ios');
  const field = await rate();
  // The one of the list, from before (TG-150).
  expect(keyboard.heard()).toEqual({ keyboardDidShow: 1, keyboardDidHide: 1, keyboardWillHide: 1 });
  await keyboard.open(field);
  expect(endOfTheView()).toBe(END);
  expect(roomAtTheEnd(listOf(field))).toBe(16);
});

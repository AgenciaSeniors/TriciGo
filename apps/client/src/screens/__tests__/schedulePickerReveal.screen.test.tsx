// ============================================================
// On an iPhone, the day or the hour of "Programar viaje" opens whole (TG-90).
//
// Seen on an iPhone 17 on 2026-12-24: the wheel opens inside the booking sheet's list, under what the
// list shows. "Listo" was behind the fixed button, and once it ended right under "Programar …", where a
// tap books the ride instead of closing the wheel.
//
// jsdom has no layout: the test says where each view is, in the order the phone gives it. The wheel
// comes up with no height and says its own a moment later (datetimepicker 8.6.0,
// RNDateTimePickerComponentView.mm updateMeasurements), so what moves then is "Listo", under it.
// ============================================================

import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { getButton, press, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { openPicker, pickDate } from '@tricigo/screen-test/datetimepicker';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer',
  level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;

/** The booking sheet's list on that phone, and the fade over its end. */
const LIST_TOP = 461;
const LIST_BOTTOM = 768;
const FADE = 20;
/** The wheel of iOS. */
const WHEEL = 216;
const DONE_HEIGHT = 36;
/** Where the fields of the day and the hour end, in the list's content. */
const FIELDS_END = 474;
/** The list with those fields in view, as the rider has it when tapping one. */
const SCROLLED = 250;

const platform = Platform as { OS: string };
const originalOS = platform.OS;
const DONE = tr('done');
const field = (key: 'day' | 'hour') => getButton(new RegExp(`^${tr(`schedule.${key}`)}:`));

type Observed = (entries: { target: Element }[]) => void;
/** react-native-web makes one observer for every onLayout of the file. */
const observers: Observed[] = [];
let wheel: number;
let scrolled: number;
let scrollTo: ReturnType<typeof vi.fn>;

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: Observed) { observers.push(callback); }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

function sheetList(): HTMLElement {
  const sheet = document.querySelector('[data-testid="booking-sheet"]');
  const list = Array.from(sheet?.querySelectorAll<HTMLElement>('*') ?? []).find((el) => 'getScrollResponder' in el);
  if (!list) throw new Error('The booking sheet has no list');
  return list;
}

/** Only the list, its content and what holds "Listo" have a place. */
function boxOf(el: HTMLElement): { top: number; height: number } {
  if (!el.closest('[data-testid="booking-sheet"]')) return { top: 0, height: 0 };
  const list = sheetList();
  if (el === list) return { top: LIST_TOP, height: LIST_BOTTOM - LIST_TOP };
  if (el === list.firstElementChild) return { top: LIST_TOP - scrolled, height: 1200 };
  if (el.textContent === DONE) return { top: LIST_TOP - scrolled + FIELDS_END + wheel, height: DONE_HEIGHT };
  return { top: 0, height: 0 };
}

/** react-native-web answers each measure in a timer of its own, one inside the other. */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });

/** What the phone does when "Listo" gets its place, and each time that place is another. */
async function laidOut() {
  const targets = Array.from(document.querySelectorAll('*')).filter((el) => el.textContent === DONE && '__reactLayoutHandler' in el);
  await act(async () => { for (const target of targets) for (const observed of observers) observed([{ target }]); });
  await settle();
}

async function openBookingSheet(os: 'ios' | 'android') {
  platform.OS = os;
  await renderScreen(HomeScreen);
  await waitFor(() => expect(document.querySelector(`[role="switch"][aria-label="${tr('schedule.toggle')}"]`)).not.toBeNull());
  await press(document.querySelector<HTMLElement>(`[role="switch"][aria-label="${tr('schedule.toggle')}"]`)!);
  (sheetList() as unknown as { scrollTo: unknown }).scrollTo = scrollTo;
}

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/feature_flags', (req) =>
    restRowsResponse(req, req.path.includes('key=eq.scheduled_rides_enabled') ? [{ value: true }] : []));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  useRideStore.getState().setPickup('El Capitolio', { latitude: 23.1357, longitude: -82.3666 });
  useRideStore.getState().setDropoff('23 y 12', { latitude: 23.1296, longitude: -82.4001 });
  useRideStore.getState().setFlowStep('selecting');

  wheel = 0;
  scrolled = SCROLLED;
  scrollTo = vi.fn();
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { return boxOf(this).top; });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return boxOf(this).height; });
});

afterEach(() => {
  platform.OS = originalOS;
  vi.restoreAllMocks();
});

describe('the day and the hour of "Programar viaje" on an iPhone', { timeout: 30_000 }, () => {
  /** The scroll that leaves "Listo" over the end of the list and its fade. */
  const shown = { y: FIELDS_END + WHEEL + DONE_HEIGHT + FADE - (LIST_BOTTOM - LIST_TOP), animated: true };

  it('come up with "Listo" over the fixed button, and turning the wheel does not move the list', async () => {
    await openBookingSheet('ios');
    await press(field('day'));
    expect(openPicker().mode).toBe('date');
    await laidOut();
    // Without the wheel's height there is nothing to bring up yet.
    expect(scrollTo).not.toHaveBeenCalled();

    wheel = WHEEL;
    await laidOut();
    expect(scrollTo.mock.calls).toEqual([[shown]]);

    const { value } = openPicker();
    await pickDate(new Date(value.getTime() + 86_400_000));
    await pickDate(new Date(value.getTime() + 2 * 86_400_000));
    await settle();
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  // The wheel is up and does not change its place: only the tap says that the hour was asked for.
  it('the hour is brought up too when the wheel of the day was open', async () => {
    await openBookingSheet('ios');
    await press(field('day'));
    wheel = WHEEL;
    await laidOut();
    expect(scrollTo).toHaveBeenCalledTimes(1);

    // Back up to the two fields.
    scrolled = SCROLLED;
    await press(field('hour'));
    await settle();
    expect(openPicker().mode).toBe('time');
    expect(scrollTo.mock.calls).toEqual([[shown], [shown]]);

    await press(getButton(DONE));
    await settle();
    expect(queryAllButtons(DONE)).toHaveLength(0);
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it('do not move a list that already shows them whole', async () => {
    scrolled = SCROLLED + 200;
    await openBookingSheet('ios');
    await press(field('hour'));
    wheel = WHEEL;
    await laidOut();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('on Android the system draws its own dialog, and the list stays where it is', async () => {
    scrolled = 0;
    await openBookingSheet('android');
    await press(field('day'));
    expect(openPicker().mode).toBe('date');
    await laidOut();
    expect(queryAllButtons(DONE)).toHaveLength(0);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

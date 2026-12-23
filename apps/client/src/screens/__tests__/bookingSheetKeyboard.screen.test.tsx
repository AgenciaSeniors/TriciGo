// ============================================================
// The booking sheet and the keyboard on Android (TG-84).
//
// Seen on the Android 14 emulator (360 x 800) on 2026-12-18: the keyboard covered the bottom of the sheet.
// "Código promocional", "Aplicar" and the request button were under it, and the rider typed blind. The
// sheet rose with the keyboard only on an iPhone (TG-150).
//
// Android reports the keyboard from the top of the navigation bar, and this screen ends under that bar:
// the sheet has to rise both. A delivery's sheet also gets shorter on the keyboard, so the field that was
// tapped can end below what its list shows.
//
// jsdom has no layout. The test says how tall each part is and works out where everything lands from the
// styles the screen really sets and the scrolls it really asks for. What a phone shows was checked on the
// emulator.
// ============================================================

import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keyboard, Platform, TextInput, type View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, getByText, getField, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { MAP_ORNAMENT_STRIP } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const text = (key: string) => tr(key, { ns: 'rider' });
const WAIT_MS = 5000;

/** The phone: 800 points tall, with 24 for the status bar and 24 for the navigation bar. */
const PHONE = 800;
const STATUS_BAR = 24;
const NAV_BAR = 24;
/** The keyboard, navigation bar included, and what Android reports: without it. */
const KEYBOARD_HEIGHT = 300;
const keyboardEvent = () => ({
  endCoordinates: { screenX: 0, screenY: phone - KEYBOARD_HEIGHT, width: 360, height: KEYBOARD_HEIGHT - NAV_BAR },
});

/** A delivery's sheet is taller than half the screen while the keyboard is closed. */
const DELIVERY = 520;
/** Over the list (padding and handle) and under it (the request button). */
const HEADER = 32;
let FOOTER = 64;
/** The fade over the end of the list. */
const FADE = 20;

interface Box { top: number; bottom: number }

/** Where each field starts in the list's content, and how tall it is. */
let fields: Map<Element, { top: number; height: number }>;
let scrolled: number;
let phone: number;
let closedHeight: number;
/** Where the address card ends (its height grows with the text size). */
let topBarBottom: number;
let scrollTo: ReturnType<typeof vi.fn>;
let listeners: Map<string, Set<(event: unknown) => void>>;
const realState = (TextInput as unknown as { State: unknown }).State;
const realOS = Platform.OS;

const sheet = () => document.querySelector('[data-testid="booking-sheet"]') as HTMLElement;
const points = (value: string) => Number.parseFloat(value) || 0;

function sheetList(): HTMLElement {
  const list = Array.from(sheet().querySelectorAll<HTMLElement>('*')).find((el) => 'getScrollResponder' in el);
  if (!list) throw new Error('The booking sheet has no list');
  return list;
}

/** Where the sheet and its list are on the screen, from the sheet's own style. */
function sheetBox(): Box {
  const style = getComputedStyle(sheet());
  const bottom = phone - points(style.bottom);
  const max = style.maxHeight.endsWith('px') ? points(style.maxHeight) : phone / 2;
  return { top: bottom - (bottom < phone ? max : closedHeight), bottom };
}
function listBox(): Box {
  const { top, bottom } = sheetBox();
  return { top: top + HEADER, bottom: bottom - points(getComputedStyle(sheet()).paddingBottom) - FOOTER };
}
function fieldBox(field: Element): Box {
  const { top, height } = fields.get(field)!;
  const start = listBox().top - scrolled + top;
  return { top: start, bottom: start + height };
}

function boxOf(el: HTMLElement): Box {
  const nowhere = { top: 0, bottom: 0 };
  if (el === sheet()?.parentElement) return { top: 0, bottom: phone };
  if (el.getAttribute('data-testid') === 'booking-top-bar') return { top: STATUS_BAR + 8, bottom: topBarBottom };
  if (!sheet()?.contains(el)) return nowhere;
  if (el === sheet()) return sheetBox();
  if (fields.has(el)) return fieldBox(el);
  const list = sheetList();
  if (el === list) return listBox();
  if (el === list.firstElementChild) return { top: listBox().top - scrolled, bottom: listBox().top - scrolled + 1400 };
  return nowhere;
}

function assertInView(field: Element) {
  const box = fieldBox(field);
  const list = listBox();
  expect(box.top).toBeGreaterThanOrEqual(list.top);
  expect(box.bottom).toBeLessThanOrEqual(list.bottom - FADE);
}

const expectInView = (field: Element) => waitFor(() => assertInView(field), WAIT_MS);

/**
 * Every measure has answered. react-native-web answers each one in a timer of its
 * own, and one asks for the next: the same number of turns here ends after them,
 * however slow the machine. A fixed wait could end before.
 */
const measured = () => act(async () => {
  for (let turn = 0; turn < 8; turn++) await new Promise((r) => setTimeout(r, 0));
});

async function keyboard(name: 'keyboardDidShow' | 'keyboardDidHide') {
  await act(async () => { listeners.get(name)?.forEach((l) => l(keyboardEvent())); });
  await measured();
}

async function focus(field: HTMLElement) {
  await act(async () => { field.focus(); });
  await measured();
}

/** The list scrolled so the field is the last thing it shows above the fade, as when the rider taps it. */
function scrollToTheEndOfTheList(field: Element) {
  const { top, height } = fields.get(field)!;
  scrolled = top + height + FADE - (listBox().bottom - listBox().top);
  assertInView(field);
}

/** The phone tells a view its size (onLayout); react-native-web learns it from this. */
let tellSize: (el: Element) => void;

async function openSheet() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText(text('ride.promo_code')), WAIT_MS);
  await act(async () => { tellSize(sheet().parentElement!); });
  await measured();
  // TG-8 cycle 3: the screen measures the sheet's fixed content (sheet minus its list).
  await act(async () => { tellSize(sheet()); tellSize(sheetList()); });
  await measured();
  (sheetList() as unknown as { scrollTo: unknown }).scrollTo = scrollTo;
}

async function openPromoField(): Promise<HTMLElement> {
  await openSheet();
  await press(getByText(text('ride.promo_code')));
  const field = getField(text('ride.enter_code'));
  fields.set(field, { top: 760, height: 44 });
  return field;
}

/** The delivery form, every field with its place in the list. */
async function openDelivery() {
  closedHeight = DELIVERY;
  await openSheet();
  await press(getButton(/^Mensajería/));
  await waitFor(() => getField(text('delivery.description_placeholder')), WAIT_MS);
  DELIVERY_FIELDS.forEach((label, i) => fields.set(getField(label), { top: 560 + i * 60, height: 38 }));
}

const DELIVERY_FIELDS = [
  text('delivery.recipient_name_placeholder'),
  text('delivery.recipient_phone_a11y'),
  text('delivery.description_placeholder'),
  text('delivery.weight'),
  `${text('delivery.length')} (cm)`,
  `${text('delivery.width')} (cm)`,
  `${text('delivery.height')} (cm)`,
  text('delivery.instructions'),
];

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: (entries: Array<{ target: Element }>) => void) { tellSize = (target) => callback([{ target }]); }
    observe() { /* The test says when. */ }
    unobserve() { /* Nothing to stop. */ }
    disconnect() { /* Nothing to stop. */ }
  });
});
afterAll(() => { vi.unstubAllGlobals(); });

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  useRideStore.getState().setPickup('El Capitolio', { latitude: 23.1357, longitude: -82.3666 });
  useRideStore.getState().setDropoff('23 y 12', { latitude: 23.1296, longitude: -82.4001 });
  useRideStore.getState().setFlowStep('selecting');
  setSafeAreaInsets({ top: STATUS_BAR, bottom: NAV_BAR });

  fields = new Map();
  scrolled = 0;
  phone = PHONE;
  closedHeight = PHONE / 2;
  topBarBottom = STATUS_BAR + 8 + 56;
  FOOTER = 64;
  scrollTo = vi.fn(({ y }: { y: number }) => { scrolled = y; });
  listeners = new Map();
  vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: (event: unknown) => void) => {
    const set = listeners.get(name) ?? new Set();
    set.add(listener);
    listeners.set(name, set);
    return { remove: () => set.delete(listener) };
  }) as never);
  // What React Native has and react-native-web does not.
  (TextInput as unknown as { State: unknown }).State = {
    currentlyFocusedInput: () => (document.activeElement instanceof HTMLInputElement ? document.activeElement : null),
  };
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { return boxOf(this).top; });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    const box = boxOf(this);
    return box.bottom - box.top;
  });
});

afterEach(() => {
  (Platform as { OS: string }).OS = realOS;
  (TextInput as unknown as { State: unknown }).State = realState;
  vi.restoreAllMocks();
});

describe('the booking sheet on Android while the keyboard is open', { timeout: 30_000 }, () => {
  it('sits on the keyboard with the promo code in view, and goes back when it closes', async () => {
    const field = await openPromoField();
    scrollToTheEndOfTheList(field);
    const closed = { bottom: getComputedStyle(sheet()).bottom, paddingBottom: getComputedStyle(sheet()).paddingBottom };
    expect(closed).toEqual({ bottom: '0px', paddingBottom: `${NAV_BAR + 8}px` });

    await focus(field);
    await keyboard('keyboardDidShow');
    // The navigation bar too: the screen ends under it.
    expect(sheetBox().bottom).toBe(phone - KEYBOARD_HEIGHT);
    await expectInView(field);
    // "Aplicar" is in the field's own row, and the request button closes the sheet.
    expect(field.parentElement!.parentElement!.contains(getButton(text('ride.apply')))).toBe(true);
    // Over the address card and the map's buttons (30 at most), not under them.
    expect(Number(getComputedStyle(sheet()).zIndex)).toBeGreaterThan(30);

    // The number pad ends up lower than Android said: under the sheet there is its colour, not the map.
    const underlay = () => document.querySelector<HTMLElement>('[data-testid="booking-sheet-underlay"]');
    expect(points(getComputedStyle(underlay()!).height)).toBe(KEYBOARD_HEIGHT);
    expect(getComputedStyle(underlay()!).backgroundColor).toBe(getComputedStyle(sheet()).backgroundColor);

    await keyboard('keyboardDidHide');
    expect({ bottom: getComputedStyle(sheet()).bottom, paddingBottom: getComputedStyle(sheet()).paddingBottom }).toEqual(closed);
    expect(underlay()).toBeNull();
  });

  it.each(DELIVERY_FIELDS)('keeps "%s" of the delivery form in view when the sheet gets shorter', async (label) => {
    await openDelivery();
    const field = getField(label);
    scrollToTheEndOfTheList(field);
    await focus(field);
    // Nothing covers it yet.
    expect(scrollTo).not.toHaveBeenCalled();

    await keyboard('keyboardDidShow');
    expect(sheetBox().bottom).toBe(phone - KEYBOARD_HEIGHT);
    await expectInView(field);
  });

  it('stays under the status bar on a short phone', async () => {
    phone = 569;
    closedHeight = phone / 2;
    const field = await openPromoField();
    scrollToTheEndOfTheList(field);
    await focus(field);
    await keyboard('keyboardDidShow');
    // TG8-03: the Mapbox logo's strip stays between the status bar and the sheet.
    expect(sheetBox()).toEqual({ top: STATUS_BAR + MAP_ORNAMENT_STRIP, bottom: phone - KEYBOARD_HEIGHT });
    await expectInView(field);
  });

  // TG8-03: the Mapbox logo's strip stays between the address card and the sheet; when
  // that leaves too short a sheet, the card steps aside until the keyboard closes.
  // TG-8 cycle 3: "too short" is the measured fixed content (32 + 64 + 8) plus the fade
  // and one row: 180 pt. A card to 100 leaves 196 on a 640 pt phone, one to 120 only 176.
  it.each([[PHONE, 88, true], [640, 100, true], [640, 120, false], [640, 168, false]] as const)(
    'on a %i point phone with the card to %i pt the logo keeps its strip (card kept: %s)', async (height, cardBottom, kept) => {
      phone = height;
      closedHeight = phone / 2;
      topBarBottom = cardBottom;
      const field = await openPromoField();
      const topBar = () => document.querySelector<HTMLElement>('[data-testid="booking-top-bar"]');
      await act(async () => { tellSize(topBar()!); });
      await measured();
      scrollToTheEndOfTheList(field);
      await focus(field);
      await keyboard('keyboardDidShow');
      expect(!!topBar()).toBe(kept);
      expect(sheetBox().top).toBeGreaterThanOrEqual((kept ? cardBottom : STATUS_BAR) + MAP_ORNAMENT_STRIP);
      expect(sheetBox().bottom).toBe(phone - KEYBOARD_HEIGHT);
      await expectInView(field);
      await keyboard('keyboardDidHide');
      expect(topBar()).not.toBeNull();
    });

  // TG8-C3-02 (cross-review tg8-map-attribution-c3): 720 pt, a 300 pt keyboard, the card to
  // 200 and the wallet notice (102 pt more under the list). Keeping the card left the list
  // -22 pt; now the card steps aside and the promo field shows whole with "Aplicar".
  it('keeps the promo field in view with the wallet notice under the list', async () => {
    phone = 720;
    closedHeight = phone / 2;
    topBarBottom = 200;
    FOOTER = 64 + 102;
    const field = await openPromoField();
    const topBar = () => document.querySelector<HTMLElement>('[data-testid="booking-top-bar"]');
    await act(async () => { tellSize(topBar()!); });
    await measured();
    scrollToTheEndOfTheList(field);
    await focus(field);
    await keyboard('keyboardDidShow');
    expect(topBar()).toBeNull();
    expect(sheetBox().top).toBeGreaterThanOrEqual(STATUS_BAR + MAP_ORNAMENT_STRIP);
    expect(listBox().bottom - listBox().top).toBeGreaterThanOrEqual(44 + FADE);
    await expectInView(field);
  });

  it('shows the next field whole when the rider taps it behind the fade', async () => {
    await openDelivery();
    const [first, next] = [getField(DELIVERY_FIELDS[2]!), getField(DELIVERY_FIELDS[3]!)];
    scrollToTheEndOfTheList(first);
    await focus(first);
    await keyboard('keyboardDidShow');
    // The end of the next one is under the fade: in reach of a finger, not whole.
    scrolled = fields.get(next)!.top + fields.get(next)!.height + 4 - (listBox().bottom - listBox().top);

    await focus(next);
    await expectInView(next);
  });

  // 620: the shortest phone where both fields still fit the sheet with the logo's strip kept (TG8-03).
  it.each([PHONE, 620])('reveals just the hidden top when switching back on a %i point phone', async height => {
    phone = height;
    await openDelivery();
    const first = getField(DELIVERY_FIELDS[0]!);
    const next = getField(DELIVERY_FIELDS[1]!);
    await focus(next);
    await keyboard('keyboardDidShow');
    const { top } = fields.get(first)!;
    scrolled = top + 12;
    scrollTo.mockClear();

    await focus(first);
    assertInView(first);
    expect(scrolled).toBe(top);
    expect(scrollTo).toHaveBeenCalledTimes(1);

    // Neither edge should cause another movement when it fits exactly.
    await focus(next);
    await focus(first);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    await focus(next);
    scrollToTheEndOfTheList(first);
    await focus(first);
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('keeps the start of a field taller than the visible list', async () => {
    await openDelivery();
    const first = getField(DELIVERY_FIELDS[0]!);
    await focus(getField(DELIVERY_FIELDS[1]!));
    await keyboard('keyboardDidShow');
    const { top } = fields.get(first)!;
    fields.set(first, { top, height: listBox().bottom - listBox().top + 50 });
    scrolled = top + 12;
    await focus(first);
    expect(fieldBox(first).top).toBe(listBox().top);
  });

  it.each(['hide', 'refocus'])('ignores a late list measurement after %s', async action => {
    await openDelivery();
    const first = getField(DELIVERY_FIELDS[0]!);
    const next = getField(DELIVERY_FIELDS[1]!);
    await focus(next);
    await keyboard('keyboardDidShow');
    const { top } = fields.get(first)!;
    scrolled = top + 12;
    const bounds = listBox();
    let finish!: () => void;
    vi.spyOn(sheetList() as unknown as View, 'measure').mockImplementationOnce(callback => {
      finish = () => callback(0, 0, 360, bounds.bottom - bounds.top, 0, bounds.top);
    });
    await focus(first);
    if (action === 'hide') {
      await keyboard('keyboardDidHide');
    } else {
      // A fresh focus on the same input must invalidate the original measurement.
      scrolled = top - 4;
      await focus(next);
      await focus(first);
      assertInView(first);
    }
    scrollTo.mockClear();
    finish();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('does not move a list that already shows the field', async () => {
    const field = await openPromoField();
    await measured();
    scrollTo.mockClear();
    scrolled = 600;
    await focus(field);
    await keyboard('keyboardDidShow');
    await expectInView(field);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('stays where it is for a field that is not in it', async () => {
    await openDelivery();
    // The details of an address are typed in a Modal over this screen, and every screen hears the keyboard.
    const other = document.body.appendChild(document.createElement('input'));
    await focus(other);
    await keyboard('keyboardDidShow');
    expect(sheetBox().bottom).toBe(phone);
    expect(scrollTo).not.toHaveBeenCalled();
    other.remove();

    await keyboard('keyboardDidHide');
    await focus(getField(DELIVERY_FIELDS[0]!));
    await keyboard('keyboardDidShow');
    expect(sheetBox().bottom).toBe(phone - KEYBOARD_HEIGHT);
  });
});

describe('the booking sheet on an iPhone while the keyboard is open', { timeout: 30_000 }, () => {
  it('rises as before, and the list is left to the system', async () => {
    (Platform as { OS: string }).OS = 'ios';
    await openDelivery();
    const field = getField(DELIVERY_FIELDS[7]!);
    (sheet().parentElement as unknown as { measureInWindow: unknown }).measureInWindow =
      (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 0, 360, phone);
    await focus(field);
    await act(async () => { listeners.get('keyboardWillShow')?.forEach((l) => l({ duration: 250, ...keyboardEvent() })); });
    await measured();
    expect(sheetBox().bottom).toBe(phone - KEYBOARD_HEIGHT);
    // Half the screen, which on this phone also leaves the logo's strip (TG8-03).
    expect(getComputedStyle(sheet()).maxHeight).toBe(`${phone / 2}px`);
    expect(document.querySelector('[data-testid="booking-sheet-underlay"]')).toBeNull();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

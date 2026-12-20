// ============================================================
// Saved place editor with the keyboard open (TG-327).
//
// Plan: docs/superpowers/plans/2026-12-19-tg327-saved-sheet.md. On Android the editor's
// Modal is not resized for the keyboard, and nothing in the sheet could scroll, so the
// driver notes and Save stayed under it. jsdom has no layout: these tests check what the
// screen can prove (the padding the sheet takes from the window's IME inset, the room
// left to scroll, that an old keyboard frame is dropped, that the whole form shares one
// scroll view, the writes). That the caret and Save are visible is a device check.
// ============================================================

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dimensions, Keyboard, Platform } from 'react-native';
import {
  getButton, getByText, getField, press, queryAllButtons, renderScreen, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { SavedLocation, User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import SavedLocationsScreen from '../../../app/profile/saved-locations';

const rider: User = {
  id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Pasajera Prueba',
  phone: null, is_active: true, level: 'bronce', email: null, avatar_url: null,
  preferred_language: 'es', total_rides: 0, total_spent: 0, cancellation_count: 0,
  last_cancellation_at: null, sms_notifications_enabled: false,
  created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z',
};
const path = '/rest/v1/customer_profiles';
const profileId = '44444444-4444-4444-8444-444444444444';
const home: SavedLocation = {
  kind: 'home', label: 'Casa', address: 'Calle de Prueba', latitude: 23.12, longitude: -82.41, details: 'Portal',
};
const work: SavedLocation = {
  kind: 'work', label: 'Trabajo', address: 'Avenida de Prueba', latitude: 23.13, longitude: -82.39, details: 'Entrada lateral',
};

type Listener = (event: unknown) => void;
const listeners = new Map<string, Set<Listener>>();
const dimensionListeners = new Set<(dims: unknown) => void>();
/** The synthetic screen and window Dimensions report (portrait 360 x 800 until a change). */
let screen = { width: 360, height: 800, scale: 2, fontScale: 1 };
/**
 * Synthetic 360 x 800 Android phone. `height` is what React Native 0.83 reports
 * on Android: the IME inset of the window minus the navigation bar
 * (ReactRootView.checkForKeyboardEvents), i.e. how much of the window the
 * keyboard covers. `screenY` is where it starts on the screen.
 */
const KEYBOARD = { endCoordinates: { screenX: 0, screenY: 500, width: 360, height: 300 } };
const BASE_PADDING = 28; // max(insets.bottom 0, 16) + 12
/** What the handle takes when it is drawn: h-1 (4) + mb-4 (16), from the NativeWind config. */
const HANDLE = 20;
/** pt-4 when the panel's top padding comes from its class (jsdom does not compile NativeWind). */
const CLASS_TOP_PADDING = 16;

// jsdom has no layout: a fake ResizeObserver lets the test lay the sheet's root
// out at a given height (react-native-web measures it with offsetHeight).
type ROCallback = (entries: { target: Element }[]) => void;
const observers: ROCallback[] = [];
class FakeResizeObserver {
  constructor(cb: ROCallback) { observers.push(cb); }
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', FakeResizeObserver);

/** Lets react-native-web's measure timers (onLayout, measureInWindow) run. */
async function settle() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  }
}

async function layoutRoot(height: number) {
  // The sheet's root is the panel's parent (the full-height keyboard container).
  const root = editor().parentElement!;
  Object.defineProperty(root, 'offsetHeight', { configurable: true, value: height });
  await act(async () => observers.forEach((cb) => cb([{ target: root }])));
  await settle();
}

/** A window or screen change (rotation, split-screen resize): Dimensions reports it, no keyboard event follows. */
async function changeScreen(next: { width: number; height: number }) {
  screen = { ...screen, ...next };
  await act(async () => dimensionListeners.forEach((l) => l({ screen, window: screen })));
  await settle();
}

let backend: FakeSupabase;
const realOS = Platform.OS;

/** Fires a keyboard event and lets the sheet react to it. */
async function keyboard(name: string, event: unknown = KEYBOARD) {
  await act(async () => listeners.get(name)?.forEach((l) => l(event)));
  await settle();
}

beforeEach(() => {
  listeners.clear();
  vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: Listener) => {
    const set = listeners.get(name) ?? new Set<Listener>();
    set.add(listener);
    listeners.set(name, set);
    return { remove: () => set.delete(listener) };
  }) as never);
  dimensionListeners.clear();
  screen = { width: 360, height: 800, scale: 2, fontScale: 1 };
  vi.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  vi.spyOn(Dimensions, 'get').mockImplementation((() => screen) as never);
  vi.spyOn(Dimensions, 'addEventListener').mockImplementation(((_name: string, listener: (dims: unknown) => void) => {
    dimensionListeners.add(listener);
    return { remove: () => dimensionListeners.delete(listener) };
  }) as never);
  (Platform as { OS: string }).OS = 'android';
  backend = installFakeSupabase();
  useAuthStore.getState().setUser(rider);
  backend.onPath(path, req => {
    const profile = { id: profileId, user_id: rider.id, saved_locations: [home, work] };
    if (req.method === 'GET') return restRowsResponse(req, [profile]);
    if (req.method !== 'PATCH') return json({ message: 'offline' }, { status: 503 });
    return restRowsResponse(req, [Object.assign({}, profile, req.body)]);
  });
});

afterEach(() => {
  (Platform as { OS: string }).OS = realOS;
  vi.restoreAllMocks();
});

const details = () => getField(tr('profile.location_details'));
const label = () => getField(tr('profile.location_label'));
const save = () => getButton(tr('save'));
const editor = () => {
  const panels = document.querySelectorAll<HTMLElement>('[data-testid="bottom-sheet-panel"]');
  return panels[panels.length - 1]!;
};
const padding = () => parseFloat(getComputedStyle(editor()).paddingBottom || '0');
const panelCap = () => parseFloat(editor().style.maxHeight);
const topPadding = () => parseFloat(editor().style.paddingTop) || CLASS_TOP_PADDING;
/** The handle is the panel's first child when it is drawn (a bar with no children). */
const hasHandle = () => {
  const first = editor().firstElementChild;
  return !!first && first.childElementCount === 0 && first.getAttribute('data-testid') !== 'saved-location-editor-scroll';
};
/** What the panel leaves for the form's scroll view after every padding and the handle. */
const viewport = () => panelCap() - padding() - topPadding() - (hasHandle() ? HANDLE : 0);
const scroller = () => document.querySelector<HTMLElement>('[data-testid="saved-location-editor-scroll"]');

function writes() {
  return backend.requests.filter(req => req.path.startsWith(path) && req.method !== 'GET').map(req => req.body);
}

async function openEdit() {
  await renderScreen(SavedLocationsScreen);
  await waitFor(() => getByText(work.address));
  await press(queryAllButtons(tr('profile.edit_location'))[1]!);
}

describe('saved place editor with the keyboard open (TG-327)', () => {
  it('lifts the sheet by the keyboard on Android and drops it when the keyboard hides', async () => {
    await openEdit();
    expect(padding()).toBe(BASE_PADDING);
    await act(async () => details().focus());
    await keyboard('keyboardDidShow');
    expect(padding()).toBeGreaterThanOrEqual(300);
    expect(800 - padding()).toBeLessThanOrEqual(500); // the form ends above the keyboard
    await keyboard('keyboardDidHide');
    expect(padding()).toBe(BASE_PADDING);
  });

  it('puts label, kind, address, map, note and actions in one scroll view that keeps taps', async () => {
    await openEdit();
    const scroll = scroller();
    expect(scroll).not.toBeNull();
    for (const node of [
      label(), details(), save(), getButton(tr('cancel')),
      getByText(tr('profile.pick_from_map')), getByText(tr('profile.location_kind_other')),
    ]) {
      expect(scroll!.contains(node)).toBe(true);
    }
  });

  it('saves only the second row note with the keyboard open, keeping the draft through a keyboard hide', async () => {
    await openEdit();
    await act(async () => details().focus());
    await keyboard('keyboardDidShow');
    await typeInto(details(), 'Puerta azul');
    await keyboard('keyboardDidHide');
    expect(details().value).toBe('Puerta azul');
    await keyboard('keyboardDidShow');
    await press(save());
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()).toEqual([{ saved_locations: [home, { ...work, details: 'Puerta azul' }] }]);
  });

  it('does not write on cancel and does not carry a late keyboard event into the next opening', async () => {
    await openEdit();
    await typeInto(details(), 'Borrador');
    await press(getButton(tr('cancel')));
    // The sheet is closing: a late event is dropped without a measurement.
    await keyboard('keyboardDidShow', KEYBOARD);
    await press(getButton(tr('profile.add_location')));
    expect(padding()).toBe(BASE_PADDING);
    expect(writes()).toEqual([]);
  });

  // Cross-review round 5, R1-01: on a 360 dp window with a 300 dp keyboard the
  // paddings and the handle ate the whole panel (-6.7 dp for the scroll view).
  it('a short window keeps a positive scroll area above the keyboard', async () => {
    await openEdit();
    await layoutRoot(360);
    await act(async () => details().focus());
    await keyboard('keyboardDidShow', { endCoordinates: { screenY: 60, height: 300 } });
    expect(viewport()).toBeGreaterThan(0);
    expect(360 - padding()).toBeLessThanOrEqual(60); // the form ends above the keyboard
  });

  it('an old keyboard frame never shrinks a window that changed: 800, keyboard, then 360', async () => {
    await openEdit();
    await layoutRoot(800);
    await act(async () => details().focus());
    await keyboard('keyboardDidShow');
    await changeScreen({ width: 360, height: 360 });
    await layoutRoot(360);
    expect(Keyboard.dismiss).toHaveBeenCalled();
    expect(padding()).toBe(BASE_PADDING);
    expect(viewport()).toBeGreaterThan(0);
  });

  // Cross-review round 5, R1-02: the root's window coordinates were compared
  // with the keyboard's screen coordinates. A bottom split window at y=400,
  // 400 dp tall, with the keyboard from y=500 on the screen reserved nothing.
  it.each([
    ['bottom split window, keyboard over 300 dp of it', 400, 400, { screenY: 500, height: 300 }],
    ['full window, no resize', 0, 800, { screenY: 500, height: 300 }],
    ['window the system resized in part (200 dp still covered)', 0, 700, { screenY: 500, height: 200 }],
  ])('reserves what the keyboard covers of the window: %s', async (_name, origin, rootHeight, frame) => {
    await openEdit();
    await layoutRoot(rootHeight);
    await act(async () => details().focus());
    await keyboard('keyboardDidShow', { endCoordinates: frame });
    const contentEndOnScreen = origin + rootHeight - padding();
    expect(contentEndOnScreen).toBeLessThanOrEqual(origin + rootHeight - frame.height);
    expect(viewport()).toBeGreaterThan(0);
  });

  it('a window the system resized for the whole keyboard reserves nothing more', async () => {
    await openEdit();
    await layoutRoot(500);
    await keyboard('keyboardDidShow', { endCoordinates: { screenY: 500, height: 0 } });
    expect(padding()).toBe(BASE_PADDING);
  });

  // Cross-review round 5, R1-03: React Native 0.83 sends keyboardDidShow only
  // when the IME's visibility changes, so a rotation keeps the old frame. Both
  // directions: the old frame is dropped and the keyboard is closed, so the
  // next tap on a field brings the real frame.
  it.each([
    ['landscape to portrait', { width: 800, height: 360 }, { screenY: 180, height: 180 }, { width: 360, height: 800 }],
    ['portrait to landscape', { width: 360, height: 800 }, { screenY: 500, height: 300 }, { width: 800, height: 360 }],
  ])('a rotation with the keyboard open drops the old frame: %s', async (_name, from, frame, to) => {
    screen = { ...screen, ...from };
    await openEdit();
    await layoutRoot(from.height);
    await act(async () => details().focus());
    await keyboard('keyboardDidShow', { endCoordinates: frame });
    expect(padding()).toBeGreaterThan(BASE_PADDING);
    await changeScreen(to);
    await layoutRoot(to.height);
    expect(Keyboard.dismiss).toHaveBeenCalled();
    expect(padding()).toBe(BASE_PADDING);
    // The keyboard comes back with its real frame.
    await keyboard('keyboardDidShow', { endCoordinates: { screenY: to.height - 300, height: 300 } });
    expect(to.height - padding()).toBeLessThanOrEqual(to.height - 300);
  });

  // Cross-review round 6, R1-01: the listeners read the frame from a ref that
  // was updated only on render, so a Dimensions change in the same batch as
  // keyboardDidShow still saw no keyboard and kept the landscape frame.
  it('show and resize in the same event batch discard the old frame', async () => {
    screen = { ...screen, width: 800, height: 360 };
    await openEdit();
    await layoutRoot(360);
    await act(async () => details().focus());
    await act(async () => {
      listeners.get('keyboardDidShow')?.forEach((l) => l({ endCoordinates: { screenY: 180, width: 800, height: 180 } }));
      screen = { ...screen, width: 360, height: 800 };
      dimensionListeners.forEach((l) => l({ screen, window: screen }));
    });
    await settle();
    await layoutRoot(800);
    expect(Keyboard.dismiss).toHaveBeenCalled();
    expect(padding()).toBe(BASE_PADDING);
  });

  it('a Dimensions event with the same window and screen keeps the keyboard', async () => {
    await openEdit();
    await layoutRoot(800);
    await keyboard('keyboardDidShow');
    const lifted = padding();
    await changeScreen({ width: 360, height: 800 });
    expect(Keyboard.dismiss).not.toHaveBeenCalled();
    expect(padding()).toBe(lifted);
  });

  it('keeps the iOS behavior: no extra Android inset', async () => {
    (Platform as { OS: string }).OS = 'ios';
    await openEdit();
    await keyboard('keyboardDidShow');
    expect(padding()).toBe(BASE_PADDING);
  });
});

// Why the sheet pads itself instead of letting the system resize the window:
// read from the React Native this app ships, so an upgrade that changes it
// fails here instead of silently double-counting the keyboard.
describe('React Native 0.83 keyboard on Android (the platform path the sheet relies on)', () => {
  const rn = dirname(createRequire(import.meta.url).resolve('react-native/package.json'));
  const src = (file: string) => readFileSync(join(rn, 'ReactAndroid/src/main/java/com/facebook/react', file), 'utf8');

  it('the Modal window asks for adjustResize but is edge-to-edge, so the system never resizes it', () => {
    const modal = src('views/modal/ReactModalHostView.kt');
    expect(modal).toContain('window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)');
    expect(modal).toMatch(/navigationBarTranslucent: Boolean = false\s+get\(\) = field \|\| isEdgeToEdgeFeatureFlagOn/);
    expect(modal).toMatch(/if \(navigationBarTranslucent\) \{\s+dialogWindow\.enableEdgeToEdge\(\)/);
  });

  it('keyboardDidShow height is the window IME inset minus the navigation bar, sent only on visibility changes', () => {
    const root = src('ReactRootView.java');
    expect(root).toContain('int height = imeInsets.bottom - barInsets.bottom;');
    expect(root).toMatch(/if \(keyboardIsVisible != mKeyboardIsVisible\)/);
  });
});

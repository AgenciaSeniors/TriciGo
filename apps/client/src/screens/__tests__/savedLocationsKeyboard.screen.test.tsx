// ============================================================
// Saved place editor with the keyboard open (TG-327).
//
// Plan: docs/superpowers/plans/2026-12-19-tg327-saved-sheet.md. On Android the editor's
// Modal is not resized for the keyboard, and nothing in the sheet could scroll, so the
// driver notes and Save stayed under it. jsdom has no layout: these tests check what the
// screen can prove (the inset the sheet asks for, that the whole form shares one scroll
// view, the writes). That the caret and Save are visible is a device check.
// ============================================================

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
const dimensionListeners = new Set<() => void>();
/** Synthetic 360 x 800 Android phone: the keyboard covers 300 dp above the navigation bar. */
const KEYBOARD = { endCoordinates: { screenX: 0, screenY: 500, width: 360, height: 300 } };
const BASE_PADDING = 28; // max(insets.bottom 0, 16) + 12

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

async function layoutRoot(height: number) {
  // The sheet's root is the panel's parent (the full-height keyboard container).
  const root = editor().parentElement!;
  Object.defineProperty(root, 'offsetHeight', { configurable: true, value: height });
  // The sheet measures where its root ends in the window (measureInWindow,
  // getBoundingClientRect on web) through a full-size frame inside it.
  const frame = document.querySelector<HTMLElement>('[data-testid="bottom-sheet-frame"]');
  if (frame) {
    frame.getBoundingClientRect = () => ({
      top: 0, left: 0, width: 360, height, bottom: height, right: 360, x: 0, y: 0, toJSON: () => ({}),
    }) as DOMRect;
  }
  await act(async () => {
    observers.forEach((cb) => cb([{ target: root }]));
    await new Promise((r) => setTimeout(r, 5));
  });
}

let backend: FakeSupabase;
const realOS = Platform.OS;

async function keyboard(name: string, event: unknown = KEYBOARD) {
  await act(async () => {
    listeners.get(name)?.forEach((l) => l(event));
    await new Promise((r) => setTimeout(r, 5));
  });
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
  vi.spyOn(Dimensions, 'addEventListener').mockImplementation(((_name: string, listener: () => void) => {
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
/** Room the panel leaves for the handle, the form and its scroll view. */
const formSpace = () => panelCap() - padding();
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
    expect(padding()).toBe(BASE_PADDING + 300);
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
    await keyboard('keyboardDidShow');
    await press(getButton(tr('profile.add_location')));
    expect(padding()).toBe(BASE_PADDING);
    expect(writes()).toEqual([]);
  });

  // R1-01: the inset is only what the keyboard still covers after the system
  // shrank the window, and the form always keeps room to scroll.
  it('keeps room for the form when the system already took the keyboard off the root', async () => {
    await openEdit();
    await layoutRoot(360);
    await act(async () => details().focus());
    await keyboard('keyboardDidShow', { endCoordinates: { screenY: 180, height: 180 } });
    await layoutRoot(180);
    expect(padding()).toBe(BASE_PADDING);
    expect(panelCap()).toBeCloseTo(158.4);
    expect(formSpace()).toBeGreaterThan(100);
  });

  it('reserves only the overlap left after a partial resize', async () => {
    await openEdit();
    await layoutRoot(800);
    await keyboard('keyboardDidShow');
    await layoutRoot(700);
    expect(padding()).toBe(BASE_PADDING + 200);
    expect(formSpace()).toBeCloseTo(0.88 * 500 - BASE_PADDING);
  });

  it('reserves the whole keyboard when the window was not resized, and the cap follows', async () => {
    await openEdit();
    await layoutRoot(800);
    await keyboard('keyboardDidShow');
    expect(padding()).toBe(BASE_PADDING + 300);
    expect(formSpace()).toBeCloseTo(0.88 * 500 - BASE_PADDING);
    await keyboard('keyboardDidHide');
    expect(padding()).toBe(BASE_PADDING);
    expect(panelCap()).toBeCloseTo(0.88 * 800);
  });

  it('a rotation with the keyboard up measures the new frames, not a remembered height', async () => {
    await openEdit();
    await layoutRoot(800);
    await keyboard('keyboardDidShow', { endCoordinates: { screenY: 620, height: 180 } });
    expect(padding()).toBe(BASE_PADDING + 180);
    await act(async () => dimensionListeners.forEach((l) => l()));
    // Landscape: the root is 360 dp and Android sends the new keyboard frame.
    await layoutRoot(360);
    await keyboard('keyboardDidShow', { endCoordinates: { screenY: 180, height: 180 } });
    expect(padding()).toBe(BASE_PADDING + 180);
    expect(360 - padding()).toBeLessThanOrEqual(180);
  });

  // R1-01 (cross-review round 2): a 200 dp floor kept the last 52 dp of the form
  // under the keyboard on a 360 dp window with a 240 dp keyboard.
  it('on a short window the end of the form stays above the keyboard', async () => {
    await openEdit();
    await layoutRoot(360);
    await act(async () => details().focus());
    await keyboard('keyboardDidShow', { endCoordinates: { screenY: 120, height: 240 } });
    await layoutRoot(360);
    const contentEnd = 360 - padding(); // panel anchored at the root's bottom
    expect(contentEnd).toBeLessThanOrEqual(120);
    expect(360 - panelCap()).toBeGreaterThanOrEqual(0);
    expect(formSpace()).toBeGreaterThan(0);
  });

  // R1-02: the resize can be laid out before keyboardDidShow is processed.
  it.each([
    ['layout before the keyboard event', async () => {
      await layoutRoot(800); await layoutRoot(500); await keyboard('keyboardDidShow');
    }],
    ['keyboard event before the layout', async () => {
      await layoutRoot(800); await keyboard('keyboardDidShow'); await layoutRoot(500);
    }],
  ])('a full resize reserves nothing more: %s', async (_name, run) => {
    await openEdit();
    await run();
    expect(padding()).toBe(BASE_PADDING);
    expect(formSpace()).toBeCloseTo(0.88 * 500 - BASE_PADDING);
  });

  // R1-03: a Dimensions change that is not a rotation (the window resized for
  // the keyboard) must not discard what the system already removed.
  it('a Dimensions change without rotation keeps the extra inset at zero after a full resize', async () => {
    await openEdit();
    await layoutRoot(800);
    await keyboard('keyboardDidShow');
    await act(async () => dimensionListeners.forEach((l) => l()));
    await layoutRoot(500);
    expect(padding()).toBe(BASE_PADDING);
    expect(formSpace()).toBeCloseTo(0.88 * 500 - BASE_PADDING);
  });

  it('keeps the iOS behavior: no extra Android inset', async () => {
    (Platform as { OS: string }).OS = 'ios';
    await openEdit();
    await keyboard('keyboardDidShow');
    expect(padding()).toBe(BASE_PADDING);
  });
});

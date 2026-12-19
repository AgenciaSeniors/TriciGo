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
import { Keyboard, Platform } from 'react-native';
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
/** Synthetic 360 x 800 Android phone: the keyboard covers 300 dp above the navigation bar. */
const KEYBOARD = { endCoordinates: { screenX: 0, screenY: 500, width: 360, height: 300 } };
const BASE_PADDING = 28; // max(insets.bottom 0, 16) + 12

let backend: FakeSupabase;
const realOS = Platform.OS;

async function keyboard(name: string, event: unknown = KEYBOARD) {
  await act(async () => {
    listeners.get(name)?.forEach((l) => l(event));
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

  it('keeps the iOS behavior: no extra Android inset', async () => {
    (Platform as { OS: string }).OS = 'ios';
    await openEdit();
    await keyboard('keyboardDidShow');
    expect(padding()).toBe(BASE_PADDING);
  });
});

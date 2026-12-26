// ============================================================
// The address search with the keyboard open: «Buscar cerca» and the places
// below it are behind the keyboard, so sliding the list has to close it
// (keyboardDismissMode="on-drag"), and the first tap on a place has to pick it
// instead of only closing the keyboard (keyboardShouldPersistTaps="handled").
//
// The slide is a real scroll event here: react-native-web closes the keyboard
// by blurring the field, as the phones do. jsdom has no taps that the list can
// keep for itself, so for the tap this reads what every list around a place
// asks React Native for. The rest is checked on a device.
// ============================================================

import { act, createElement, forwardRef, type ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Keyboard, TextInput } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { clearPoiCaches } from '@tricigo/utils';
import { getByText, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { AddressSearchInput } from '@/components/AddressSearchInput';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

const { setFakeLocation } = Location as unknown as { setFakeLocation(latitude: number, longitude: number): void };

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
vi.mock('react-native', async (original) => {
  const rn = await original<typeof import('react-native')>();
  // react-native-web writes dataSet as data-* attributes of the element that scrolls.
  const ScrollView = forwardRef<unknown, Record<string, unknown>>((props, ref) =>
    createElement(rn.ScrollView as unknown as ComponentType<Record<string, unknown>>, {
      ...props, ref, dataSet: { list: props.horizontal ? 'row' : 'column', taps: String(props.keyboardShouldPersistTaps ?? 'never') },
    }));
  return { ...rn, ScrollView };
});

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', is_active: true };
const PARTNER = {
  id: '44444444-4444-4444-8444-444444444444', name: 'Café del Prado', address: 'Prado #257', municipality: 'Centro Habana',
  latitude: 23.1362, longitude: -82.3588, discount_pct: 10, image_url: null, distance_m: 150,
};

let backend: FakeSupabase;
beforeEach(async () => {
  setFakeLocation(23.1352, -82.3597);
  clearPoiCaches();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onFunction('search-places-google', () => json({ source: 'cache', data: [
    { source: 'google', place_name: 'Patio Colonial', address: 'Calle 17 #1159', latitude: 23.126, longitude: -82.404, matchedCategory: 'restaurant' },
  ] }));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

/** Every list the element is in, from the nearest one out. */
function listsAround(element: Element): HTMLElement[] {
  const lists: HTMLElement[] = [];
  for (let list = element.closest<HTMLElement>('[data-list]'); list; list = list.parentElement?.closest<HTMLElement>('[data-list]') ?? null) lists.push(list);
  return lists;
}

/** Puts the cursor in the field (the keyboard is open) and slides the list. */
async function slideWithTheKeyboardOpen(field: HTMLElement, list: HTMLElement) {
  await act(async () => field.focus());
  expect(document.activeElement).toBe(field);
  await act(async () => { list.dispatchEvent(new Event('scroll', { bubbles: true })); });
}

describe('the address search with the keyboard open', { timeout: 30_000 }, () => {
  it('sliding the list of «Buscar cerca» closes the keyboard', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
    await waitFor(() => getByText('Buscar cerca'));

    const field = getField('¿A dónde vas?');
    // The search takes the keyboard by itself 150 ms after it opens (scheduleAutoFocus). On a busy
    // machine that came after the slide, and the field had the cursor again.
    await waitFor(() => expect(document.activeElement).toBe(field));
    const [list] = listsAround(getByText('Buscar cerca'));
    await slideWithTheKeyboardOpen(field, list!);
    expect(document.activeElement).not.toBe(field);
    // What the keyboard was over is still there: closing it leaves the search as it was.
    getByText('Buscar cerca');
  });

  it('sliding the results closes it too: on an iPhone they are a list of their own', async () => {
    await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true, recentAddresses: [] });
    const field = getField('Buscar dirección...');
    await typeInto(field, 'patio');
    await waitFor(() => getByText('Patio Colonial'), 8000);

    const [list] = listsAround(getByText('Patio Colonial'));
    await slideWithTheKeyboardOpen(field, list!);
    expect(document.activeElement).not.toBe(field);
    getByText('Patio Colonial');
  });

  // Seen on Android with five results: the list ended behind the keyboard, but it was shorter than
  // the screen, so it did not slide and the keyboard stayed.
  it('on Android the list gets the height of the keyboard at its end, only while it is open', async () => {
    const heard = new Map<string, Set<(event: unknown) => void>>();
    const listen = vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: (event: unknown) => void) => {
      const all = heard.get(name) ?? new Set();
      heard.set(name, all.add(listener));
      return { remove: () => all.delete(listener) };
    }) as never);
    // What React Native has and react-native-web does not.
    const input = TextInput as unknown as { State: unknown };
    const state = input.State;
    input.State = { currentlyFocusedInput: () => (document.activeElement instanceof HTMLInputElement ? document.activeElement : null) };
    const keyboard = (name: string) => act(async () => {
      heard.get(name)?.forEach((tell) => tell({ endCoordinates: { screenX: 0, screenY: 501, width: 360, height: 275 } }));
    });
    try {
      await renderScreen(HomeScreen);
      await waitFor(() => getByText('¿A dónde vamos hoy?'));
      await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
      await waitFor(() => getByText('Buscar cerca'));
      await act(async () => getField('¿A dónde vas?').focus());
      const room = () => {
        const content = listsAround(getByText('Buscar cerca'))[0]!.firstElementChild as HTMLElement;
        return parseFloat(getComputedStyle(content).paddingBottom) || 0;
      };

      expect(room()).toBe(0);
      await keyboard('keyboardDidShow');
      expect(room()).toBeGreaterThanOrEqual(275);
      await keyboard('keyboardDidHide');
      expect(room()).toBe(0);
    } finally {
      listen.mockRestore();
      input.State = state;
    }
  });

  it('the first tap reaches a result, a popular place and a place with a discount', async () => {
    backend.onPath('/rest/v1/rpc/get_nearby_partner_places', () => json([PARTNER]));
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
    await waitFor(() => { getByText('Hotel Nacional'); getByText('Café del Prado'); });

    for (const place of ['Hotel Nacional', 'Café del Prado']) {
      const lists = listsAround(getByText(place));
      expect(lists.map((list) => list.dataset.list), place).toEqual(['row', 'column']);
      // Any list with "never" takes the tap to close the keyboard, wherever it is.
      expect(lists.map((list) => list.dataset.taps), place).toEqual(['handled', 'handled']);
    }

    await typeInto(getField('¿A dónde vas?'), 'patio');
    await waitFor(() => getByText('Patio Colonial'), 8000);
    const lists = listsAround(getByText('Patio Colonial'));
    expect(lists).toHaveLength(2);
    expect(lists.map((list) => list.dataset.taps)).toEqual(['handled', 'handled']);
  });
});

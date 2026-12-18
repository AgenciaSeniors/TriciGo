// ============================================================
// TG-175 / TG-176: Perfil → Lugares guardados and the Casa / Trabajo
// shortcuts of the address search.
//
// TG-175: a place saved before `kind` existed holds Casa or Trabajo by its
// label. Editing only its details used to save it as `kind: 'other'`, and the
// ride search lost the shortcut ("Agregar Casa" again).
// TG-176: the address search inside the saved-places editor offered
// "Agregar Trabajo", which opened another editor from inside this one.
//
// The real screen, the real AddressSearchInput, customerService and
// @tricigo/utils run against a fake backend over HTTP.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton, getByText, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { router, setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import Toast from 'react-native-toast-message';
import type { SavedLocation } from '@tricigo/types';
import { resolveFixedPlaces } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { AddressSearchInput } from '@/components/AddressSearchInput';
import SavedLocationsScreen from '../../../app/profile/saved-locations';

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

const PROFILE_ID = '44444444-4444-4444-8444-444444444444';

const HOME: SavedLocation = { label: 'Casa', kind: 'home', address: 'Calle 23 #1004, Vedado, La Habana', latitude: 23.1399, longitude: -82.383 };
const WORK: SavedLocation = { label: 'Trabajo', kind: 'work', address: 'Obispo #55, La Habana Vieja, La Habana', latitude: 23.1386, longitude: -82.3524 };

let backend: FakeSupabase;

function serve(places: SavedLocation[]) {
  backend.onPath('/rest/v1/customer_profiles', (req) => restRowsResponse(req, [{
    id: PROFILE_ID,
    user_id: RIDER.id,
    saved_locations: places,
  }]));
}

function addLabel(kind: 'home' | 'work'): string {
  return tr(kind === 'home' ? 'ride.add_home' : 'ride.add_work', { ns: 'rider' });
}

async function rideSearch(savedLocations: SavedLocation[]) {
  return renderScreen(AddressSearchInput, { autoExpand: true, savedLocations, onSelect: vi.fn() });
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe('TG-175: editing only the details keeps the Casa / Trabajo shortcut', () => {
  const cases = [
    { name: 'legacy Casa', place: { ...HOME, kind: undefined }, slot: 'home' as const, keeps: true },
    { name: 'legacy Trabajo', place: { ...WORK, kind: undefined }, slot: 'work' as const, keeps: true },
    { name: 'explicit Casa', place: HOME, slot: 'home' as const, keeps: true },
    { name: 'Otros labelled Casa', place: { ...HOME, kind: 'other' as const }, slot: 'home' as const, keeps: false },
  ];

  it.each(cases)('$name', async ({ place, slot, keeps }) => {
    const saved = { ...place };
    if (saved.kind === undefined) delete saved.kind;

    // Before the edit, the ride search offers (or not) the shortcut as expected.
    const before = await rideSearch([saved]);
    expect(queryAllButtons(addLabel(slot)).length === 0).toBe(keeps);
    await before.unmount();

    serve([saved]);
    const editor = await renderScreen(SavedLocationsScreen);
    await waitFor(() => getByText(saved.address), 8000);
    await press(getButton(tr('profile.edit_location')));
    await typeInto(getField(tr('profile.location_details_placeholder')), 'Portón azul');
    await press(getButton(tr('save')));
    await waitFor(() => {
      expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text1: tr('profile.location_saved') }));
    }, 8000);
    await editor.unmount();

    const patch = backend.requests.find((req) => req.method === 'PATCH');
    const body = patch!.body as { saved_locations: SavedLocation[] };
    expect(body.saved_locations).toHaveLength(1);
    expect(body.saved_locations[0]).toMatchObject({ address: saved.address, details: 'Portón azul' });

    await rideSearch(body.saved_locations);
    expect(screenText()).toContain(saved.address);
    expect(queryAllButtons(addLabel(slot)).length === 0).toBe(keeps);
  }, 30000);

  it('does not hand the slot to a legacy duplicate that did not hold it', async () => {
    const first = { ...HOME };
    delete first.kind;
    const dup: SavedLocation = { label: 'Casa', address: 'Calle L #200, Vedado, La Habana', latitude: 23.141, longitude: -82.381 };
    serve([first, dup]);
    await renderScreen(SavedLocationsScreen);
    await waitFor(() => getByText(dup.address), 8000);
    await press(queryAllButtons(tr('profile.edit_location'))[1]!);
    await typeInto(getField(tr('profile.location_details_placeholder')), 'Segundo piso');
    await press(getButton(tr('save')));
    await waitFor(() => expect(backend.requests.some((req) => req.method === 'PATCH')).toBe(true), 8000);

    const body = backend.requests.find((req) => req.method === 'PATCH')!.body as { saved_locations: SavedLocation[] };
    expect(body.saved_locations[0]).toEqual(first);
    expect(body.saved_locations[1]?.kind).not.toBe('home');
    expect(body.saved_locations[1]?.details).toBe('Segundo piso');
  }, 30000);
});

describe('TG-175 (Codex TG175-01): renaming a legacy duplicate does not move a shortcut', () => {
  it('a duplicate Casa renamed to Oficina leaves Trabajo on its own address', async () => {
    const first = { ...HOME };
    delete first.kind;
    const dup: SavedLocation = { label: 'Casa', address: 'Calle L #200, Vedado, La Habana', latitude: 23.141, longitude: -82.381 };
    serve([first, dup, WORK]);
    const editor = await renderScreen(SavedLocationsScreen);
    await waitFor(() => getByText(dup.address), 8000);
    await press(queryAllButtons(tr('profile.edit_location'))[1]!);
    await typeInto(getField(tr('profile.location_label_placeholder')), 'Oficina');
    await press(getButton(tr('save')));
    await waitFor(() => expect(backend.requests.some((req) => req.method === 'PATCH')).toBe(true), 8000);
    await editor.unmount();

    const body = backend.requests.find((req) => req.method === 'PATCH')!.body as { saved_locations: SavedLocation[] };
    expect(body.saved_locations).toHaveLength(3);
    expect(body.saved_locations[0]).toEqual(first);
    expect(body.saved_locations[1]).toMatchObject({ label: 'Oficina', address: dup.address, kind: 'other' });
    expect(body.saved_locations[2]).toEqual(WORK);
    const slots = resolveFixedPlaces(body.saved_locations);
    expect(slots.work?.address).toBe(WORK.address);
    expect(slots.home?.address).toBe(first.address);
  }, 30000);
});

describe('TG-176: the editor\'s address search offers no Casa / Trabajo shortcut', () => {
  it('does not offer "Agregar Trabajo" inside the Casa editor', async () => {
    serve([WORK]);
    setSearchParams({ kind: 'home' });
    await renderScreen(SavedLocationsScreen);
    await waitFor(() => getByText(WORK.address), 8000);
    await typeInto(getField(tr('profile.location_details_placeholder')), 'Portón azul');
    await act(async () => getField(tr('profile.location_address_placeholder')).focus());

    expect(queryAllButtons(addLabel('work'))).toHaveLength(0);
    expect(queryAllButtons(addLabel('home'))).toHaveLength(0);
    expect(router.push).not.toHaveBeenCalled();
  }, 30000);

  it('the ride search still offers the shortcuts', async () => {
    await rideSearch([]);
    expect(queryAllButtons(addLabel('home'))).toHaveLength(1);
    expect(queryAllButtons(addLabel('work'))).toHaveLength(1);
  }, 30000);
});

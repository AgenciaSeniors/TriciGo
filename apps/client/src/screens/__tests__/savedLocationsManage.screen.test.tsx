import { act } from 'react';
import { Alert } from 'react-native';
import Toast from 'react-native-toast-message';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton, getByText, getField, isDisabled, press, queryAllButtons,
  renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { SavedLocation, User } from '@tricigo/types';
import { recentAddressService } from '@/services/recentAddresses';
import { useAuthStore } from '@/stores/auth.store';
import SavedLocationsScreen from '../../../app/profile/saved-locations';

/** What the screen gives the map picker. The picker itself is tested in confirmLocation. */
const picker = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
vi.mock('@/components/ConfirmLocationScreen', () => ({
  ConfirmLocationScreen: (props: Record<string, unknown>) => { picker.props = props; return null; },
}));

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
const failed = () => json({ message: 'offline' }, { status: 503 });
let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  useAuthStore.getState().setUser(rider);
});

function serve(saved: SavedLocation[], rejectWrite = false) {
  backend.onPath(path, req => {
    const profile = { id: profileId, user_id: rider.id, saved_locations: saved };
    if (req.method === 'GET') return restRowsResponse(req, [profile]);
    if (rejectWrite || req.method !== 'PATCH') return failed();
    return restRowsResponse(req, [Object.assign({}, profile, req.body)]);
  });
}

function writes() {
  return backend.requests.filter(req => req.path.startsWith(path) && req.method !== 'GET')
    .map(req => [req.method, new URL(req.path, 'https://example.invalid').searchParams.get('id'), req.body]);
}

const patch = (...saved: SavedLocation[]) => ['PATCH', 'eq.' + profileId, { saved_locations: saved }];
const label = () => getField(tr('profile.location_label'));
const details = () => getField(tr('profile.location_details'));
const save = () => getButton(tr('save'));

async function openList() {
  await renderScreen(SavedLocationsScreen);
  await waitFor(() => getByText(work.address));
}

async function expectSuccess(key: string) {
  await waitFor(() => expect(Toast.show).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'success', text1: tr(key) })));
}

async function expectFailure() {
  await waitFor(() => expect(Toast.show).toHaveBeenLastCalledWith(expect.objectContaining({
    type: 'error', text1: expect.stringMatching(/\S/),
  })));
}

async function deleteWork(action: 'cancel' | 'destructive') {
  await press(queryAllButtons(tr('delete'))[1]!);
  const actions = vi.mocked(Alert.alert).mock.calls.at(-1)![2]!;
  const choice = actions.find(button => button.style === action);
  expect(choice).toBeDefined();
  await act(async () => { await choice!.onPress?.(); });
}

describe('managing saved places (TG-13)', () => {
  // TG-8: the screen pads the home bar, so the picker must not take it off a second time.
  it('tells the map picker that its map stops above the home bar', async () => {
    serve([work]);
    setSearchParams({ kind: 'home' });
    await renderScreen(SavedLocationsScreen);
    await press(await waitFor(() => getByText(tr('profile.pick_from_map'))));
    expect(picker.props).toMatchObject({ reachesBottom: false });
  });

  it.each([home, work])('adds $kind through its shortcut with the selected point and notes', async place => {
    const existing = place === home ? work : home;
    serve([existing]);
    await recentAddressService.add(place.address, place.latitude, place.longitude);
    setSearchParams({ kind: place.kind });
    const { container } = await renderScreen(SavedLocationsScreen);
    await waitFor(() => getByText(existing.address));
    expect(label().value).toBe(place.label);
    expect(isDisabled(save())).toBe(true);
    expect(writes()).toEqual([]);
    await act(async () => getField(tr('profile.location_address_placeholder')).focus());
    await press(await waitFor(() => getByText(place.address)));
    await typeInto(details(), '  Entrada   azul  ');
    expect(isDisabled(save())).toBe(false);
    await press(save());
    await expectSuccess('profile.location_saved');
    expect(writes()).toEqual([patch(existing, { ...place, details: 'Entrada azul' })]);
    // jsdom never finishes the sheet's native-web CSS exit animation. Check
    // the list inside the screen, excluding the sheet rendered in a portal.
    expect(container.textContent).toContain(place.address);
    expect(container.textContent).toContain(existing.address);
    expect(queryAllButtons(tr('delete'))).toHaveLength(2);
  });

  it('discards cancelled edits and updates only Work, retaining its point and clearing blank notes', async () => {
    serve([home, work]);
    await openList();
    await press(queryAllButtons(tr('profile.edit_location'))[1]!);
    await typeInto(label(), 'Borrador');
    await press(getButton(tr('cancel')));
    expect(writes()).toEqual([]);
    await press(queryAllButtons(tr('profile.edit_location'))[1]!);
    expect(label().value).toBe(work.label);
    expect(details().value).toBe(work.details);
    await typeInto(label(), '  Taller  ');
    await typeInto(details(), '  ');
    await press(save());
    await expectSuccess('profile.location_saved');
    expect(writes()).toEqual([patch(home, { ...work, label: 'Taller', details: null })]);
    await waitFor(() => getByText('Taller'));
    expect(screenText()).toContain(home.address);
  });

  it('keeps the draft on a failed edit and retries the same change', async () => {
    serve([home, work], true);
    await openList();
    await press(queryAllButtons(tr('profile.edit_location'))[0]!);
    await typeInto(label(), 'Mi casa');
    await typeInto(details(), 'Portón verde');
    await press(save());
    await expectFailure();
    const edit = patch({ ...home, label: 'Mi casa', details: 'Portón verde' }, work);
    expect(writes()).toEqual([edit]);
    expect(label().value).toBe('Mi casa');
    expect(details().value).toBe('Portón verde');
    expect(isDisabled(save())).toBe(false);
    serve([home, work]);
    await press(save());
    await expectSuccess('profile.location_saved');
    expect(writes()).toEqual([edit, edit]);
    await waitFor(() => getByText('Mi casa'));
  });

  it('cancels deletion without writing, then removes only Work on confirmation', async () => {
    serve([home, work]);
    await openList();
    await deleteWork('cancel');
    expect(writes()).toEqual([]);
    expect(screenText()).toContain(work.address);
    await deleteWork('destructive');
    await expectSuccess('profile.saved_location_deleted');
    expect(writes()).toEqual([patch(home)]);
    expect(screenText()).not.toContain(work.address);
    expect(screenText()).toContain(home.address);
    expect(queryAllButtons(tr('delete'))).toHaveLength(1);
  });

  it('keeps both places visible when deletion fails', async () => {
    serve([home, work], true);
    await openList();
    await deleteWork('destructive');
    await expectFailure();
    expect(writes()).toEqual([patch(home)]);
    expect(screenText()).toContain(home.address);
    expect(screenText()).toContain(work.address);
    expect(queryAllButtons(tr('delete'))).toHaveLength(2);
  });

  it('retries a failed profile read without creating an empty profile', async () => {
    backend.onPath(path, failed);
    await renderScreen(SavedLocationsScreen);
    const retry = await waitFor(() => getButton(tr('retry')));
    expect(screenText()).not.toContain(tr('profile.no_saved_locations'));
    serve([home]);
    await press(retry);
    await waitFor(() => getByText(home.address));
    expect(queryAllButtons(tr('retry'))).toHaveLength(0);
    expect(writes()).toEqual([]);
  });
});

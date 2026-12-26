// Open a dispute (app/ride/dispute/[rideId].tsx): adding a photo as evidence when the picker fails.
//
// The button runs the picker without awaiting it. Before TG-53 a picker that rejected (on iPhone, a
// photo in iCloud the phone cannot download) closed and the screen said nothing.
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { flush, getButton, press, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { i18n } from '@tricigo/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import { contrast } from './colour';
import DisputeFormScreen from '../../../app/ride/dispute/[rideId]';

// Shorter than a test's own limit, so a case that fails does not run into the next one.
const SOON = 2000;
const ADD = tr('dispute.add_photo', { ns: 'rider' });
const REMOVE = new RegExp('^' + tr('delete') + ': ');
const alerts = () => vi.mocked(Alert.alert).mock.calls.map(([title, body]) => [title, body]);
const pickerRejects = (message: string, code: string) =>
  vi.mocked(ImagePicker.launchImageLibraryAsync).mockImplementationOnce(() =>
    Promise.reject(Object.assign(new Error(message), { code })),
  );

const initialMode = themeStore.getState().mode;
afterEach(() => setThemeMode(initialMode));

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
  useAuthStore.getState().setUser({ id: 'user-1', full_name: 'Ana Pérez' } as never);
  setSearchParams({ rideId: 'ride-1' });
  await renderScreen(DisputeFormScreen);
  await waitFor(() => getButton(ADD), SOON);
});

it('says how to get a photo that is in iCloud, and the next one can be added', async () => {
  pickerRejects('Failed to read picked image', 'ERR_FAILED_TO_READ_IMAGE');
  await press(getButton(ADD));
  await waitFor(() => expect(alerts()).toEqual([[tr('errors.generic_title'), tr('errors.photo_unreadable')]]), SOON);
  expect(queryAllButtons(REMOVE)).toHaveLength(0);

  vi.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri: 'file:///cache/receipt.jpg', width: 100, height: 100 }],
  } as never);
  await press(getButton(ADD));
  await waitFor(() => expect(queryAllButtons(REMOVE)).toHaveLength(1), SOON);
  expect(alerts()).toHaveLength(1);
});

it('says the picker failed for any other error', async () => {
  pickerRejects('No activity', 'ERR_MISSING_CURRENT_VIEW_CONTROLLER');
  await press(getButton(ADD));
  await waitFor(() => expect(alerts()).toEqual([[tr('errors.generic_title'), tr('errors.photo_picker_failed')]]), SOON);
});

it('says nothing when the person cancels', async () => {
  await press(getButton(ADD));
  await waitFor(() => expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledTimes(1), SOON);
  await flush();
  expect(alerts()).toEqual([]);
  expect(queryAllButtons(REMOVE)).toHaveLength(0);
});

// Seen on the emulator (P5): the button was hung outside of the photo, where the list cut it, and
// only 21 x 14 points of it could be touched.
it.each(['light', 'dark'] as const)('gives the button of each photo 44 dp inside its own tile, in the %s theme', async (mode) => {
  await act(async () => setThemeMode(mode));
  vi.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({
    canceled: false,
    assets: ['receipt', 'street'].map((name) => ({ uri: `file:///cache/${name}.jpg`, width: 100, height: 100 })),
  } as never);
  await press(getButton(ADD));
  const buttons = await waitFor(() => {
    const found = queryAllButtons(REMOVE);
    expect(found).toHaveLength(2);
    return found;
  }, SOON);
  expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(
    [1, 2].map((n) => `${tr('delete')}: ${String(i18n.t('dispute.evidence_photo', { ns: 'rider', n, defaultValue: 'Foto de evidencia {{n}}' }))}`),
  );
  for (const button of buttons) {
    const drawn = getComputedStyle(button);
    expect(parseFloat(drawn.width)).toBeGreaterThanOrEqual(44);
    expect(parseFloat(drawn.height)).toBeGreaterThanOrEqual(44);
    // Nothing of it hangs out of the tile, and the tile has the room for it.
    expect([drawn.top, drawn.right].map(parseFloat)).toEqual([0, 0]);
    const tile = getComputedStyle(button.closest('[data-testid="evidence-tile"]')!);
    expect(parseFloat(tile.width)).toBeGreaterThanOrEqual(80 + 12);
    const circle = getComputedStyle(button.firstElementChild!);
    expect(parseFloat(circle.width)).toBeGreaterThanOrEqual(24);
    expect(contrast(circle.backgroundColor, circle.borderTopColor)).toBeGreaterThanOrEqual(4.5);
  }

  await press(buttons[0]!);
  await waitFor(() => expect(queryAllButtons(REMOVE)).toHaveLength(1), SOON);
  expect(document.querySelectorAll('[data-testid="evidence-tile"]')).toHaveLength(1);
});

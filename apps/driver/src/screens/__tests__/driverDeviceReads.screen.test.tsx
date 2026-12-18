import { setItemAsync } from 'expo-secure-store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { KnownDevice } from '@tricigo/api';
import {
  cleanupScreens, getByText, queryAllButtons, renderScreen, screenText, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import DevicesScreen from '../../../app/profile/devices';

const driverId = '11111111-1111-4111-8111-111111111111';
const path = '/rest/v1/user_known_devices';
const phone: KnownDevice = {
  id: 'phone-row', device_id: 'phone-install', model: 'Teléfono de prueba', platform: 'android',
  os_version: '14', app_version: null,
  first_seen_at: '2026-12-01T12:00:00Z', last_seen_at: '2026-12-16T12:00:00Z',
};
const phoneTitle = 'Teléfono de prueba · Android';
const failed = () => json({ message: 'Lectura interrumpida' }, { status: 503 });
let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  await setItemAsync('tricigo_device_id', phone.device_id);
  // Use a fictional identity without starting a session.
  vi.spyOn(backend.client.auth, 'getUser').mockResolvedValue({
    data: { user: { id: driverId, aud: 'test', app_metadata: {}, user_metadata: {}, created_at: phone.first_seen_at } },
    error: null,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  expect(backend.requests.length).toBeGreaterThan(0);
  for (const request of backend.requests) {
    const [endpoint, query] = request.path.split('?');
    expect([request.method, endpoint]).toEqual(['GET', path]);
    const params = new URLSearchParams(query);
    expect(params.get('user_id')).toBe(`eq.${driverId}`);
    expect(params.get('order')).toBe('last_seen_at.desc');
  }
});

it('keeps server order and labels an install with missing metadata', async () => {
  const older = {
    ...phone, id: 'older-row', device_id: 'older-install', model: null, platform: null,
    os_version: null, last_seen_at: '2026-12-09T12:00:00Z',
  };
  backend.onPath(path, () => json([phone, older]));
  await renderScreen(DevicesScreen);
  await waitFor(() => getByText(phoneTitle));
  const text = screenText();
  expect(text).toContain(tr('devices.unknown'));
  expect(text.indexOf(phoneTitle)).toBeLessThan(text.indexOf(tr('devices.unknown')));
  expect(text).toContain(tr('devices.this_device_active'));
  expect(text).not.toContain('{{when}}');
  expect(queryAllButtons(tr('devices.revoke'))).toHaveLength(1);
});

it('shows an empty list only after a successful read', async () => {
  backend.onPath(path, () => json([]));
  await renderScreen(DevicesScreen);
  await waitFor(() => getByText(tr('devices.empty_title')));
  expect(screenText()).not.toContain(tr('devices.error_title'));
  expect(queryAllButtons(tr('devices.revoke'))).toHaveLength(0);
});

it('distinguishes a failed read from no devices and recovers when reopened', async () => {
  backend.onPath(path, failed);
  await renderScreen(DevicesScreen);
  await waitFor(() => getByText(tr('devices.error_title')));
  expect(screenText()).not.toContain(tr('devices.empty_title'));
  expect(queryAllButtons(tr('devices.revoke'))).toHaveLength(0);

  await cleanupScreens();
  backend.onPath(path, () => json([phone]));
  await renderScreen(DevicesScreen);
  await waitFor(() => getByText(phoneTitle));
  expect(screenText()).not.toContain(tr('devices.error_title'));
  expect(backend.requests).toHaveLength(2);
});

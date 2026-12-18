import { act } from 'react';
import { AppState } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { KnownDevice } from '@tricigo/api';
import {
  flush, getButton, getByText, press, queryAllButtons, renderScreen, screenText, waitFor,
} from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import DevicesScreen from '../../../app/profile/devices';

const riderId = '11111111-1111-4111-8111-111111111111';
const path = '/rest/v1/user_known_devices';
const phone: KnownDevice = {
  id: 'phone-row', device_id: 'phone-install', model: 'Teléfono de prueba', platform: 'android',
  os_version: '14', app_version: null,
  first_seen_at: '2026-12-01T12:00:00Z', last_seen_at: '2026-12-16T12:00:00Z',
};
const tablet: KnownDevice = {
  ...phone, id: 'tablet-row', device_id: 'tablet-install',
  model: 'Tableta de prueba', platform: 'ios', os_version: null,
  last_seen_at: '2026-12-17T12:00:00Z',
};
const phoneTitle = 'Teléfono de prueba · Android';
const tabletTitle = 'Tableta de prueba · iOS';
const failed = () => json({ message: 'Lectura interrumpida' }, { status: 503 });
let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  // Supply a fictional identity without starting a session. The list service and HTTP query run normally.
  vi.spyOn(backend.client.auth, 'getUser').mockResolvedValue({
    data: { user: { id: riderId, aud: 'test', app_metadata: {}, user_metadata: {}, created_at: phone.first_seen_at } },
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
    expect(params.get('user_id')).toBe(`eq.${riderId}`);
    expect(params.get('order')).toBe('last_seen_at.desc');
  }
});

async function focus() {
  await act(async () => { refocusScreens(); });
  await flush();
}

it('displays the newest devices first, including a row without a model or platform', async () => {
  const unknown = { ...phone, id: 'other-row', device_id: 'other-install', model: null, platform: null, os_version: null };
  backend.onPath(path, () => json([tablet, phone, unknown]));
  await renderScreen(DevicesScreen);
  await waitFor(() => getByText(tabletTitle));
  const text = screenText();
  expect(text).toContain(phoneTitle);
  expect(text).toContain(tr('devices.unknown'));
  expect(text.indexOf(tabletTitle)).toBeLessThan(text.indexOf(phoneTitle));
  expect(text).toContain(`${tr('devices.os')}: 14`);
  expect(text).not.toContain(tr('devices.empty'));
});

it('replaces the visible list on focus and distinguishes an empty response', async () => {
  backend.onPath(path, () => json([phone]));
  await renderScreen(DevicesScreen);
  await waitFor(() => getByText(phoneTitle));

  backend.onPath(path, () => json([]));
  await focus();
  expect(screenText()).toContain(tr('devices.empty'));
  expect(screenText()).not.toContain(phoneTitle);
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);

  backend.onPath(path, () => json([tablet]));
  await focus();
  expect(screenText()).toContain(tabletTitle);
  expect(screenText()).not.toContain(tr('devices.empty'));
});

it('refreshes the list when the app returns to the foreground', async () => {
  const events = vi.spyOn(AppState, 'addEventListener');
  backend.onPath(path, () => json([phone]));
  await renderScreen(DevicesScreen);
  await waitFor(() => getByText(phoneTitle));

  backend.onPath(path, () => json([tablet]));
  await act(async () => {
    for (const [event, listener] of events.mock.calls) {
      if (event === 'change') listener('active');
    }
  });
  await flush();
  expect(screenText()).toContain(tabletTitle);
  expect(screenText()).not.toContain(phoneTitle);
});

it.each(['retry', 'focus'])('recovers a failed list read on %s without claiming there are no devices', async mode => {
  backend.onPath(path, failed);
  await renderScreen(DevicesScreen);
  const retry = await waitFor(() => getButton(tr('retry')));
  expect(screenText()).not.toContain(tr('devices.empty'));
  backend.onPath(path, () => json([phone]));
  if (mode === 'retry') await press(retry);
  else await focus();
  await waitFor(() => getByText(phoneTitle));
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
});

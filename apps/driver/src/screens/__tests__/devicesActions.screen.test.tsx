import * as SecureStore from 'expo-secure-store';
import { Alert } from 'react-native';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { colors } from '@tricigo/theme';
import {
  flush, getButton, getByText, press, queryAllButtons, renderScreen, screenText, waitFor,
} from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, restRowsResponse, type FakeRequest } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import DevicesScreen from '../../../app/profile/devices';

describe('driver devices (TG-103)', () => {
  it('offers a gray text action for the other device and confirms removal', async () => {
    const backend = installFakeSupabase();
    await backend.signIn({ id: '11111111-1111-4111-8111-111111111111' });
    await SecureStore.setItemAsync('tricigo_device_id', 'current-install');
    const device = {
      platform: 'android',
      os_version: null,
      app_version: null,
      first_seen_at: '2026-12-10T12:00:00Z',
      last_seen_at: '2026-12-10T12:00:00Z',
    };
    backend.onPath('/rest/v1/user_known_devices', (request) => restRowsResponse(request, [
      { ...device, id: 'current-row', device_id: 'current-install', model: 'Current phone' },
      { ...device, id: 'other-row', device_id: 'other-install', model: 'Other phone' },
    ]));

    await renderScreen(DevicesScreen);
    const current = await waitFor(() => getByText(tr('devices.this_device_active')));
    const remove = getButton(tr('devices.revoke'));
    expect(current.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(remove.querySelector('[data-icon]')).toBeNull();
    expect(window.getComputedStyle(remove).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    const label = getByText(tr('devices.revoke'));
    const sample = document.createElement('span');
    sample.style.color = colors.neutral[600];
    expect(window.getComputedStyle(label).color).toBe(sample.style.color);

    await press(remove);
    expect(Alert.alert).toHaveBeenCalledWith(tr('devices.revoke_confirm_title'), expect.stringContaining('Other phone'), expect.any(Array));
    expect(backend.requests.some((request) => request.method === 'DELETE')).toBe(false);
  });

  // TG-241 R1: the list stays on screen when a read fails, so a removed device
  // has to leave it on its own, not wait for a reload that may fail.
  const devicePath = '/rest/v1/user_known_devices';
  const base = {
    platform: 'android', os_version: null, app_version: null,
    first_seen_at: '2026-12-10T12:00:00Z', last_seen_at: '2026-12-10T12:00:00Z',
  };
  const current = { ...base, id: 'current-row', device_id: 'current-install', model: 'Current phone' };
  const other = { ...base, id: 'other-row', device_id: 'other-install', model: 'Other test phone' };

  async function showBoth() {
    const backend = installFakeSupabase();
    await backend.signIn({ id: '11111111-1111-4111-8111-111111111111' });
    await SecureStore.setItemAsync('tricigo_device_id', 'current-install');
    backend.onPath(devicePath, (request) => restRowsResponse(request, [current, other]));
    await renderScreen(DevicesScreen);
    await waitFor(() => getByText('Other test phone · Android'));
    return backend;
  }

  async function confirmRemoval() {
    await press(getButton(tr('devices.revoke')));
    const buttons = vi.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? [];
    const confirm = buttons.find((b) => b.style === 'destructive');
    await act(async () => { await confirm?.onPress?.(); });
    await flush();
  }

  it('drops the removed device even when the reload after removing fails', async () => {
    const backend = await showBoth();
    backend.onPath(devicePath, (request: FakeRequest) => (request.method === 'DELETE'
      ? new Response(null, { status: 204 })
      : json({ message: 'Lectura interrumpida' }, { status: 503 })));

    await confirmRemoval();
    await waitFor(() => getByText(tr('devices.error_title')));
    const text = screenText();
    expect(backend.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1);
    expect(text).not.toContain('Other test phone');
    expect(queryAllButtons(tr('devices.revoke'))).toHaveLength(0);
    expect(text).toContain('Current phone · Android');
    expect(text).toContain(tr('devices.error_title'));
  });

  it('never lets a read that started before the removal bring the device back', async () => {
    const backend = await showBoth();
    let release: () => void = () => {};
    const slow = new Promise<void>((resolve) => { release = resolve; });
    let reads = 0;
    backend.onPath(devicePath, async (request: FakeRequest) => {
      if (request.method === 'DELETE') return new Response(null, { status: 204 });
      reads += 1;
      if (reads === 1) { await slow; return restRowsResponse(request, [current, other]); }
      return json({ message: 'Lectura interrumpida' }, { status: 503 });
    });

    // A focus read starts and hangs; then the removal and its reload (which fails).
    await act(async () => { refocusScreens(); });
    await confirmRemoval();
    await waitFor(() => getByText(tr('devices.error_title')));
    await act(async () => { release(); });
    await flush();

    expect(reads).toBe(2);
    expect(screenText()).not.toContain('Other test phone');
    expect(queryAllButtons(tr('devices.revoke'))).toHaveLength(0);
    expect(screenText()).toContain('Current phone · Android');
  });
});

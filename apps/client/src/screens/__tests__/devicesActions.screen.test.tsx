import * as SecureStore from 'expo-secure-store';
import { Alert } from 'react-native';
import { describe, expect, it } from 'vitest';
import { colors } from '@tricigo/theme';
import { getByText, press, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import DevicesScreen from '../../../app/profile/devices';

describe('rider devices (TG-103)', () => {
  it('offers a gray text action for each device and confirms which one to remove', async () => {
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
    const current = await waitFor(() => getByText(tr('devices.this_device')));
    const removeButtons = queryAllButtons(tr('devices.revoke'));
    expect(removeButtons).toHaveLength(2);
    expect(current.compareDocumentPosition(removeButtons[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const sample = document.createElement('span');
    sample.style.color = colors.neutral[600];

    for (const [index, model] of ['Current phone', 'Other phone'].entries()) {
      const remove = removeButtons[index]!;
      expect(remove.querySelector('[data-icon]')).toBeNull();
      expect(window.getComputedStyle(remove).backgroundColor).toBe('rgba(0, 0, 0, 0)');
      const label = remove.querySelector<HTMLElement>('[dir="auto"]')!;
      expect(label.textContent).toBe(tr('devices.revoke'));
      expect(window.getComputedStyle(label).color).toBe(sample.style.color);

      await press(remove);
      expect(Alert.alert).toHaveBeenLastCalledWith(tr('devices.revoke_confirm_title'), expect.stringContaining(model), expect.any(Array));
    }
    expect(backend.requests.some((request) => request.method === 'DELETE')).toBe(false);
  });
});

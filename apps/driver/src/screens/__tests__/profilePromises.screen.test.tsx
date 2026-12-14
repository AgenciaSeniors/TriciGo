import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { Linking } from 'react-native';
import { setItemAsync } from 'expo-secure-store';
import { getButton, getByText, press, queryAllButtons, renderScreen, screenText, waitFor, cleanupScreens } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import SafetyScreen from '../../../app/profile/safety';
import DevicesScreen from '../../../app/profile/devices';
import AboutScreen from '../../../app/profile/about';
import SupportScreen from '../../../app/profile/help';

const USER = '11111111-1111-4111-8111-111111111111';
let backend: ReturnType<typeof installFakeSupabase>;
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/customer_profiles', (req) => restRowsResponse(req, [{ id: 'cp1', user_id: USER }]));
  await backend.signIn({ id: USER });
  useAuthStore.setState({ user: { id: USER } as never });
});
afterEach(() => vi.restoreAllMocks());

describe('TG-116 profile promises', () => {
  it('offers the three named emergency services and dials each number', async () => {
    const dial = vi.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
    await renderScreen(SafetyScreen);
    for (const [label, number] of [['Policía · 106', '106'], ['Ambulancia · 104', '104'], ['Bomberos · 105', '105']]) {
      const button = await waitFor(() => getButton(label!), 2000);
      await press(button);
      expect(dial).toHaveBeenLastCalledWith(`tel:${number}`);
    }
  });

  it('shows the build version in both About and Support', async () => {
    await renderScreen(AboutScreen);
    expect(screenText()).toContain('Versión 0.0.0');
    await cleanupScreens();
    await renderScreen(SupportScreen);
    expect(screenText()).toContain('Versión 0.0.0');
  });

  it('marks this install active now, hides its remove action and keeps others secondary', async () => {
    await setItemAsync('tricigo_device_id', 'this-install');
    backend.onPath('/rest/v1/user_known_devices', (req) => {
      expect(new URL(req.path, 'https://screen.test').searchParams.get('user_id')).toBe(`eq.${USER}`);
      return restRowsResponse(req, [
        { id: 'd1', device_id: 'this-install', model: 'Current phone', platform: 'android', last_seen_at: '2026-12-06T14:36:00Z' },
        { id: 'd2', device_id: 'other-install', model: 'Other phone', platform: 'ios', last_seen_at: '2026-12-05T14:36:00Z' },
      ]);
    });
    await renderScreen(DevicesScreen);
    await waitFor(() => expect(screenText()).toContain('Este dispositivo · Activo ahora'), 2000);
    expect(queryAllButtons('Quitar')).toHaveLength(1);
    expect(screenText().match(/Visto por última vez/g)).toHaveLength(1);
    const removeText = getButton('Quitar').textContent;
    expect(removeText).toContain('Quitar');
    const text = getByText('Quitar');
    expect(getComputedStyle(text).color).not.toBe('rgb(239, 68, 68)');
  });
});

it('removes the inert per-km route and its copy exceptions', () => {
  expect(existsSync(join(__dirname, '../../../app/profile/pricing.tsx'))).toBe(false);
  expect(readFileSync(join(__dirname, '../../__tests__/untranslatedText.test.ts'), 'utf8')).not.toContain('app/profile/pricing.tsx');
});

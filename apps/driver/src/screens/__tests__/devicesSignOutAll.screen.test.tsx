import * as SecureStore from 'expo-secure-store';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { getButton, getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

// TG-360: on the Android emulator the "sign out everywhere" button lost its box
// (icon above the text, no border, no margin): its layout came from a style
// FUNCTION, which the native Pressable dropped there (CLAUDE.md, "Una
// función-estilo de Pressable"). react-native-web applies a style function, so
// this Pressable does what the device did: a function style is thrown away.
vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-native')>();
  const Pressable = (props: Record<string, unknown>) =>
    createElement(actual.Pressable, {
      ...props,
      style: typeof props.style === 'function' ? undefined : props.style,
    } as never);
  return { ...actual, Pressable };
});

const { default: DevicesScreen } = await import('../../../app/profile/devices');

describe('driver devices: sign out everywhere (TG-360)', () => {
  it('keeps the button box (row, border, radius) in a plain style', async () => {
    const backend = installFakeSupabase();
    await backend.signIn({ id: '11111111-1111-4111-8111-111111111111' });
    await SecureStore.setItemAsync('tricigo_device_id', 'current-install');
    backend.onPath('/rest/v1/user_known_devices', (request) => restRowsResponse(request, [{
      id: 'current-row', device_id: 'current-install', model: 'Current phone', platform: 'android',
      os_version: null, app_version: null,
      first_seen_at: '2026-12-10T12:00:00Z', last_seen_at: '2026-12-10T12:00:00Z',
    }]));

    await renderScreen(DevicesScreen);
    await waitFor(() => getByText(tr('devices.this_device_active')));
    const button = getButton(tr('devices.sign_out_all_button'));
    expect(button.getAttribute('role')).toBe('button');
    const style = window.getComputedStyle(button);
    expect(style.flexDirection).toBe('row');
    expect(style.borderTopWidth).toBe('1px');
    expect(style.borderTopStyle).toBe('solid');
    expect(parseFloat(style.borderTopLeftRadius)).toBeGreaterThan(0);
    expect(button.textContent).toContain(tr('devices.sign_out_all_button'));
    // Icon and text sit side by side inside the row.
    const row = button.firstElementChild as HTMLElement;
    expect(window.getComputedStyle(row).flexDirection).toBe('row');
  });
});

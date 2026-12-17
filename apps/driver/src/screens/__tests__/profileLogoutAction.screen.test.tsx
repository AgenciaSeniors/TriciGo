import { createElement, type ReactNode } from 'react';
import { Alert } from 'react-native';
import { describe, expect, it, vi } from 'vitest';
import { colors, cubanLight } from '@tricigo/theme';
import { getButton, getByText, press, renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import DriverProfile from '../../../app/(tabs)/profile';
import { hex, parseColor } from './support/nativewindColors';

vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: ReactNode }) =>
    createElement('div', { 'data-gradient': '' }, children),
}));

describe('driver profile logout (TG-103)', () => {
  it('shows logout as a text action below the profile menu and confirms before signing out', async () => {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/rpc/', () => json(null));
    useAuthStore.getState().setUser(null);

    await renderScreen(DriverProfile);
    const logout = getButton(tr('auth.logout'));
    const buttons = Array.from(document.body.querySelectorAll('[role="button"], button'));
    expect(buttons.length).toBeGreaterThan(1);
    expect(buttons.at(-1)).toBe(logout);
    expect(logout.querySelector('[data-gradient]')).toBeNull();
    expect(window.getComputedStyle(logout).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(window.getComputedStyle(logout.parentElement!).boxShadow).not.toMatch(/rgb\(/);
    const sample = document.createElement('span');
    sample.style.color = colors.error.dark;
    expect(window.getComputedStyle(getByText(tr('auth.logout'))).color).toBe(sample.style.color);

    await press(logout);
    expect(Alert.alert).toHaveBeenCalledWith(
      tr('profile.logout_confirm_title', { ns: 'driver' }),
      expect.any(String),
      expect.arrayContaining([expect.objectContaining({ style: 'destructive' })]),
    );
    expect(backend.requests.some((request) => request.path.startsWith('/auth/v1/logout'))).toBe(false);
  });
});

it('paints the driver profile header with one solid surface', async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/', () => json(null));
  useAuthStore.getState().setUser(null);

  await renderScreen(DriverProfile);
  const name = getByText(tr('common.driver_label', { ns: 'driver' }));
  const card = name.parentElement!.parentElement!.parentElement!;
  expect(card.querySelector('[data-gradient]')).toBeNull();
  expect(hex(parseColor(getComputedStyle(card).backgroundColor)!)).toBe(cubanLight.bg.elev1);
});

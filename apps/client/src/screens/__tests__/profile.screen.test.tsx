// ============================================================
// Rider profile header (TG-88).
//
// - The phone read "12025550146": GoTrue keeps auth.users.phone as E.164
//   digits without "+", and the header printed the stored value as is. It now
//   reads "+1 202 555 0146" / "+53 5515 9376"; the stored value does not change.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { themeStore } from '@/stores/theme.store';
import ProfileScreen from '../../../app/(tabs)/profile';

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

let backend: FakeSupabase;

async function showProfile(overrides: Partial<Record<keyof typeof RIDER, unknown>> = {}) {
  const user = { ...RIDER, ...overrides };
  useAuthStore.getState().setUser(user as never);
  await backend.signIn(user as never);
  await renderScreen(ProfileScreen);
  await waitFor(() => expect(screenText()).toContain('Pasajera Prueba'));
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  themeStore.getState().setMode('light');
});

describe('rider profile header', () => {
  it('shows a foreign phone saved without "+" in international form', async () => {
    await showProfile({ phone: '12025550146' });
    expect(screenText()).toContain('+1 202 555 0146');
    expect(screenText()).not.toContain('12025550146');
  });

  it('shows a Cuban phone grouped, with +53', async () => {
    await showProfile({ phone: '5355159376' });
    expect(screenText()).toContain('+53 5515 9376');
  });

  it('keeps the stored phone as it was', async () => {
    await showProfile({ phone: '12025550146' });
    expect(useAuthStore.getState().user?.phone).toBe('12025550146');
  });
});

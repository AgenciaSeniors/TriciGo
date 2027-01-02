// ============================================================
// TG-74: signing out of the rider app asks first, like the driver app.
// ============================================================

import { Alert } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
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
  marketing_opt_in: null,
} as const;

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe('sign out asks first', () => {
  it('the button opens a confirmation and only its destructive option signs out', async () => {
    await renderScreen(ProfileScreen);
    const signOuts = () => backend.requests.filter((r) => r.path.startsWith('/auth/v1/logout'));

    await press(getButton(tr('auth.logout')));
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = vi.mocked(Alert.alert).mock.calls[0]!;
    expect(title).toBe(tr('profile.logout_confirm_title'));
    expect(message).toBe(tr('profile.logout_confirm_msg'));
    expect(signOuts()).toHaveLength(0);
    expect(useAuthStore.getState().user?.id).toBe(RIDER.id);

    const confirm = buttons!.find((b) => b.style === 'destructive')!;
    confirm.onPress!();
    await waitFor(() => expect(useAuthStore.getState().user).toBeNull());
  }, 15000);
});

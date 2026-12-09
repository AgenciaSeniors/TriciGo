// ============================================================
// TG-74: signing in never opens the OS notification dialog by itself; our sheet
// is shown first and the OS dialog only appears after "Activar notificaciones".
// Before, useNotificationSetup spent the one-shot prompt on sign-in.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import * as Notifications from 'expo-notifications';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationSetup } from '@/hooks/useNotifications';
import { NotificationPermissionSheet } from '@/components/NotificationPermissionSheet';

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

function SignedInApp({ userId }: { userId: string }) {
  useNotificationSetup(userId);
  return <NotificationPermissionSheet />;
}

describe('notification permission: our sheet first, the OS dialog only on "Activar"', () => {
  it('signing in shows the sheet and does not open the OS dialog until the tap', async () => {
    await renderScreen(SignedInApp, { userId: RIDER.id });
    await sleep(300);
    // The registration ran and read the permission (it reports never_asked)...
    expect(Notifications.getPermissionsAsync).toHaveBeenCalled();
    // ...but did not spend the OS prompt.
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();

    await waitFor(() => getByText(tr('notifications.permission_title')), 5000);
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();

    await press(getButton(tr('notifications.enable_button')));
    await waitFor(() => expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1));
  }, 20000);

  it('"Ahora no" never opens the OS dialog', async () => {
    await renderScreen(SignedInApp, { userId: RIDER.id });
    await waitFor(() => getByText(tr('notifications.permission_title')), 5000);
    await press(getButton(tr('notifications.skip_button')));
    await sleep(300);
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  }, 20000);
});

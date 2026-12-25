// ============================================================
// TG-496: somebody opened a dispute over the person's ride (_ride_dispute_opened, 00856).
//
// The app has no screen where a passenger answers a dispute, so he sees the ride.
// The push and the saved notice open the same place. The push reaches both apps of a phone, so the
// wrong app opens its home instead of a ride or a form that is not the person's there.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { flush, getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useNotificationSetup } from '@/hooks/useNotifications';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import NotificationsScreen from '../../../app/notifications/index';

const USER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null } as const;
const DISPUTE = 'd8560000-0000-4000-8000-000000000001';
const RIDE = 'e8560000-0000-4000-8000-000000000002';
const HERE = '/ride/e8560000-0000-4000-8000-000000000002';

/** What the server sends to each side, and to the team. */
const notice = (respondent: string) => ({ type: 'dispute_update', event: 'dispute_opened', dispute_id: DISPUTE, ride_id: RIDE, respondent });
const CASES = [
  ['rider', notice('rider'), HERE],
  ['driver', notice('driver'), '/(tabs)'],
] as const;

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  useNotificationStore.getState().reset();
  useAuthStore.getState().setUser(USER as never);
  await backend.signIn(USER);
});

function Setup() {
  useNotificationSetup(USER.id);
  return null;
}
const response = (identifier: string, data: object) => ({ notification: { request: { identifier, content: { data } } } }) as never;

describe('the notice of a dispute over the person\'s ride', { timeout: 30_000 }, () => {
  it.each(CASES)('a tap on the push for the %s', async (side, data, route) => {
    await renderScreen(Setup);
    const tap = vi.mocked(Notifications.addNotificationResponseReceivedListener).mock.lastCall![0];
    await act(async () => { tap(response(`dispute-tap-${side}`, data)); });
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith(route);
  });

  it('the push that started the app opens it too', async () => {
    vi.mocked(Notifications.getLastNotificationResponseAsync).mockResolvedValueOnce(response('dispute-cold', CASES[0][1]));
    await renderScreen(Setup);
    await flush();
    expect(router.push).toHaveBeenCalledWith(HERE);
  });

  it.each(CASES)('the saved notice for the %s', async (_side, data, route) => {
    backend.onPath('/rest/v1/notifications', (req) => restRowsResponse(req, [{
      id: 'n-dispute', user_id: USER.id, type: 'dispute_update', title: 'Abrieron una disputa', body: 'Motivo: Cobro incorrecto', data, read: true, created_at: new Date().toISOString(),
    }]));
    await renderScreen(NotificationsScreen);
    await press(await waitFor(() => getButton(/Abrieron una disputa/)));
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith(route);
  });
});

// ============================================================
// TG-469: the «Viaje completado» push names the wallet's unit TriciCoin (00815).
//
// The inbox keeps every push already sent, so old rows still say «TRC». The
// screen must show each row as it was saved and open its ride, whatever the
// text says: nothing in the app reads the unit out of it.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { router } from 'expo-router';
import { getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import NotificationsScreen from '../../../app/notifications/index';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  is_active: true,
} as const;

// As notify_ride_status_change and send-push store them in notifications.
const PUSHES = [
  ['sent before 00815', '33333333-3333-4333-8333-333333333331', 'Pago: 2,974 TRC. ¡Gracias por viajar con TriciGo!'],
  ['sent after 00815', '33333333-3333-4333-8333-333333333332', 'Pago: 2,974 TriciCoin. ¡Gracias por viajar con TriciGo!'],
] as const;

const INBOX = PUSHES.map(([, rideId, body], i) => ({
  id: `n-${i}`,
  user_id: RIDER.id,
  type: 'ride',
  title: 'Viaje completado',
  body,
  data: { type: 'ride', ride_id: rideId, status: 'completed', final_fare_cup: 2974, payment_method: 'tricicoin' },
  read: true,
  created_at: new Date().toISOString(),
}));

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/notifications', (req) => restRowsResponse(req, INBOX));
  useNotificationStore.getState().reset();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe('the «Viaje completado» pushes in the rider inbox (TG-469)', () => {
  it.each(PUSHES)('one %s shows its own text and opens its ride', async (_, rideId, body) => {
    await renderScreen(NotificationsScreen);
    const row = await waitFor(() => getButton(`Viaje completado: ${body}`));
    expect(row.textContent).toContain(body);

    await press(row);
    expect(router.push).toHaveBeenCalledWith(`/ride/${rideId}`);
  });
});

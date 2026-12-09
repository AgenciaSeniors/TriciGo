// ============================================================
// TG-84: a ride notification does not show a car.
//
// The inbox drew every ride notification with a car icon, also for a
// triciclo or a moto. What the server writes for them carries no vehicle type
// (notify_ride_status_change: type, ride_id and status), and the inbox must not
// read each ride to learn it, so a ride notification gets a neutral ride icon.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { getButton, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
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

const RIDE_ID = '33333333-3333-4333-8333-333333333333';

// As notify_ride_status_change and send-push store them in notifications.
const INBOX = [
  {
    id: 'n-accepted',
    user_id: RIDER.id,
    type: 'ride',
    title: 'Conductor asignado',
    body: 'Un conductor aceptó tu viaje',
    data: { type: 'ride', ride_id: RIDE_ID, status: 'accepted' },
    read: false,
    created_at: new Date().toISOString(),
  },
  {
    id: 'n-chat',
    user_id: RIDER.id,
    type: 'chat',
    title: 'Mensaje nuevo',
    body: 'Ya llegué',
    data: { type: 'chat', ride_id: RIDE_ID },
    read: true,
    created_at: new Date().toISOString(),
  },
];

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/notifications', (req) => restRowsResponse(req, INBOX));
  useNotificationStore.getState().reset();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

function iconOf(row: HTMLElement): string | null {
  return row.querySelector('[data-icon]')?.getAttribute('data-icon') ?? null;
}

describe('notifications inbox icons (TG-84)', () => {
  it('a ride notification gets a neutral ride icon, not a car', async () => {
    await renderScreen(NotificationsScreen);
    const row = await waitFor(() => getButton('Conductor asignado: Un conductor aceptó tu viaje'));

    expect(iconOf(row)).not.toBe('Ionicons:car');
    expect(iconOf(row)).toBe('Ionicons:map');
  });

  it('other categories keep their own icon', async () => {
    await renderScreen(NotificationsScreen);
    const row = await waitFor(() => getButton('Mensaje nuevo: Ya llegué'));

    expect(iconOf(row)).toBe('Ionicons:chatbubble');
  });

  it('reads the inbox once, without a request per row', async () => {
    await renderScreen(NotificationsScreen);
    await waitFor(() => getButton('Conductor asignado: Un conductor aceptó tu viaje'));

    expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/rides'))).toHaveLength(0);
  });
});

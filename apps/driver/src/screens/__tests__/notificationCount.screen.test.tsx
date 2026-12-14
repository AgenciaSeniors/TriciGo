import { beforeEach, describe, expect, it } from 'vitest';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import { NotificationBell } from '@/components/NotificationBell';
import { isUnreadCount, unreadCountResponse } from './unreadCountFake';
import NotificationsScreen from '../../../app/notifications';

const USER = '11111111-1111-4111-8111-111111111111';
let total: number;
let backend: ReturnType<typeof installFakeSupabase>;
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  await backend.signIn({ id: USER });
  useAuthStore.setState({ user: { id: USER } as never });
  useNotificationStore.getState().reset();
  total = 57;
  // The home screen has already loaded the account total when the inbox opens.
  useNotificationStore.getState().setUnreadCount(57);
  backend.onPath('/rest/v1/notifications', (req) => {
    const query = new URL(req.path, 'https://screen.test').searchParams;
    expect(query.get('user_id')).toBe(`eq.${USER}`);
    if (isUnreadCount(req)) {
      expect(query.get('read')).toBe('eq.false');
      return unreadCountResponse(total);
    }
    if (req.method === 'PATCH') { total = 0; return json(null); }
    const offset = Number(query.get('offset') ?? 0);
    return json(Array.from({ length: Math.min(20, total - offset) }, (_, i) => ({
      id: `n${offset + i}`, user_id: USER, title: `Notice ${offset + i}`, body: 'Test notice',
      type: 'system', read: false, created_at: '2026-12-12T12:00:00Z',
    })));
  });
});

function InboxAndBell() {
  return <><NotificationBell /><NotificationsScreen /></>;
}

describe('driver unread count', () => {
  it('uses the account total for both badges and explains unread rows beyond the page', async () => {
    await renderScreen(InboxAndBell);
    await waitFor(() => expect(getButton('Notificaciones, 57').textContent).toBe('57'), 2000);
    expect(getByText('No leídas').parentElement?.textContent).toBe('No leídas57');
    expect(screenText()).toContain('Hay 37 notificaciones sin leer más. Desliza para cargarlas.');
    expect(useNotificationStore.getState().notifications).toHaveLength(20);
    expect(backend.requests.some((req) => isUnreadCount(req) && req.path.startsWith('/rest/v1/notifications'))).toBe(true);
    expect(screenText()).not.toContain('Notice 20');

    await press(getByText('No leídas'));
    await waitFor(() => expect(getButton('Notificaciones, 57').textContent).toBe('57'), 2000);
    expect(getByText('No leídas').parentElement?.textContent).toBe('No leídas57');
    await press(getByText('Marcar todo leído'));
    await waitFor(() => expect(getButton('Notificaciones').textContent).toBe(''), 2000);
    expect(screenText()).not.toContain('Hay 37 notificaciones');
  });
});

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationService } from '@tricigo/api';
import { flush, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { startUnreadCountRequest, useNotificationStore } from '@/stores/notification.store';
import { useNotificationUnreadCount } from '@/hooks/useNotificationUnreadCount';
import { NotificationBell } from '@/components/NotificationBell';
import NotificationsScreen from '../../../app/notifications';

const USER = '11111111-1111-4111-8111-111111111111';
const NOTICE = {
  id: 'n1', user_id: USER, title: 'Support answer', body: 'Test answer',
  type: 'system' as const, read: false, created_at: '2026-12-12T12:00:00Z',
};
let backend: ReturnType<typeof installFakeSupabase>;
let pending: ((response: Response) => void)[];
let onNewNotice: (() => void) | undefined;

function HomeBell() {
  useNotificationUnreadCount(USER, true);
  return <NotificationBell />;
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  await backend.signIn({ id: USER });
  useAuthStore.setState({ user: { id: USER } as never });
  useNotificationStore.getState().reset();
  useNotificationStore.getState().setUnreadCount(1);
  pending = [];
  backend.onPath('/rest/v1/notifications', (req) => {
    if (req.method === 'HEAD') {
      return new Promise<Response>((resolve) => pending.push(resolve));
    }
    if (req.method === 'PATCH') return json(null);
    return json([NOTICE]);
  });
  onNewNotice = undefined;
  vi.spyOn(notificationService, 'subscribeToNotifications')
    .mockImplementation(((_user: string, onInsert: () => void) => {
      onNewNotice = onInsert;
      return { unsubscribe: vi.fn() };
    }) as never);
});
afterEach(() => vi.restoreAllMocks());

function countResponse(count: number) {
  return new Response(null, { headers: { 'content-range': `0-0/${count}` } });
}

async function resolveCounts(count: number) {
  await act(async () => {
    for (const resolve of pending) {
      resolve(new Response(null, { headers: { 'content-range': `0-0/${count}` } }));
    }
  });
  await flush();
}

describe('unread counts after store writes (TG-116 R3)', { timeout: 30_000 }, () => {
  it('keeps the inbox read and the count at zero after marking all read during HEAD', async () => {
    await renderScreen(NotificationsScreen);
    await waitFor(() => expect(pending.length).toBeGreaterThan(0), 2000);
    await waitFor(() => expect(getByText('Support answer')).toBeTruthy(), 2000);
    await press(getByText('Marcar todo leído'));
    await waitFor(() => expect(useNotificationStore.getState().unreadCount).toBe(0), 2000);
    expect(useNotificationStore.getState().notifications[0]?.read).toBe(true);

    await resolveCounts(1);
    expect(useNotificationStore.getState().unreadCount).toBe(0);
    expect(useNotificationStore.getState().notifications[0]?.read).toBe(true);
  });

  describe.each([
    ['inbox', NotificationsScreen],
    ['home', HomeBell],
  ] as const)('%s', (_name, Screen) => {
    it.each([
      ['markAllRead', 0],
      ['decrementUnread', 0],
      ['incrementUnread', 2],
      ['reset', 0],
      ['setUnreadCount', 3],
      ['markRead', 1],
    ] as const)('discards a pending count after %s', async (writer, expected) => {
      await renderScreen(Screen);
      await waitFor(() => expect(pending.length).toBeGreaterThan(0), 2000);
      await act(async () => {
        const store = useNotificationStore.getState();
        if (writer === 'setUnreadCount') store.setUnreadCount(3);
        else if (writer === 'markRead') store.markRead('n1');
        else store[writer]();
      });
      await resolveCounts(9);
      expect(useNotificationStore.getState().unreadCount).toBe(expected);
    });

    it('applies a count when no store write intervenes', async () => {
      await renderScreen(Screen);
      await waitFor(() => expect(pending.length).toBeGreaterThan(0), 2000);
      await resolveCounts(4);
      expect(useNotificationStore.getState().unreadCount).toBe(4);
    });
  });
});

describe('unread counts running at the same time (TG-116 R1)', { timeout: 30_000 }, () => {
  // Two notices arrive close together: the bell asks twice and the server answers 1, then 2.
  it.each([
    ['in the order they started', [0, 1]],
    ['in the reverse order', [1, 0]],
  ] as const)('keeps the newest count when the answers arrive %s', async (_name, order) => {
    await renderScreen(HomeBell);
    await waitFor(() => expect(pending.length).toBe(1), 2000);
    await act(async () => onNewNotice?.());
    await waitFor(() => expect(pending.length).toBe(2), 2000);

    const answers = [1, 2];
    for (const index of order) {
      await act(async () => pending[index]!(countResponse(answers[index]!)));
      await flush();
    }
    expect(useNotificationStore.getState().unreadCount).toBe(2);
  });

  it('orders the inbox and the home bell counts together', () => {
    const store = useNotificationStore.getState();
    const inbox = startUnreadCountRequest();
    const bell = startUnreadCountRequest();
    store.setUnreadCount(2, bell);
    store.setUnreadCount(1, inbox);
    expect(useNotificationStore.getState().unreadCount).toBe(2);
  });
});

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationService } from '@tricigo/api';
import { flush, getButton, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { NotificationBell } from '@/components/NotificationBell';
import { useNotificationUnreadCount } from '@/hooks/useNotificationUnreadCount';
import { useNotificationStore } from '@/stores/notification.store';

const USER = '11111111-1111-4111-8111-111111111111';
function HomeBell() {
  // The same effect and bell used by the actual home screen.
  useNotificationUnreadCount(USER, true);
  return <NotificationBell />;
}
function countResponse(count: number): Response {
  return new Response(null, { headers: { 'content-range': `0-0/${count}` } });
}

beforeEach(() => useNotificationStore.getState().reset());
afterEach(() => vi.restoreAllMocks());

describe('out-of-order home unread counts (TG-116 R2)', () => {
  it('keeps 2 when the older INSERT count returns 1 after the newer response', async () => {
    const backend = installFakeSupabase();
    await backend.signIn({ id: USER });
    const pending: ((response: Response) => void)[] = [];
    let initialCountReceived = false;
    backend.onPath('/rest/v1/notifications', (req) => {
      expect(req.method).toBe('HEAD');
      if (!initialCountReceived) {
        initialCountReceived = true;
        return countResponse(0);
      }
      return new Promise<Response>((resolve) => pending.push(resolve));
    });
    let insert!: () => void;
    // Only Realtime delivery is controlled; counts use the real service and transport.
    vi.spyOn(notificationService, 'subscribeToNotifications').mockImplementation((_userId, onNotification) => {
      insert = () => onNotification({ read: false } as never);
      return { unsubscribe: vi.fn() } as never;
    });

    await renderScreen(HomeBell);
    await waitFor(() => expect(initialCountReceived).toBe(true), 2000);
    await flush();
    expect(getButton('Notificaciones').textContent).toBe('');
    await act(async () => { insert(); });
    // The real client resolves auth before fetch; concurrent calls can reach the
    // transport in a different order. Identify the older request before issuing
    // the second INSERT so pending[0] actually belongs to the older count.
    await waitFor(() => expect(pending).toHaveLength(1), 2000);
    await act(async () => { insert(); });
    await waitFor(() => expect(pending).toHaveLength(2), 2000);
    await act(async () => { pending[1]!(countResponse(2)); });
    await waitFor(() => expect(getButton('Notificaciones, 2').textContent).toBe('2'), 2000);
    await act(async () => { pending[0]!(countResponse(1)); });
    await flush();
    expect(useNotificationStore.getState().unreadCount).toBe(2);
    expect(getButton('Notificaciones, 2').textContent).toBe('2');
  });
});

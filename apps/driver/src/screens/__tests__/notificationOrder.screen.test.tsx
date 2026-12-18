import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationService } from '@tricigo/api';
import { flush, getButton, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { NotificationBell } from '@/components/NotificationBell';
import { useNotificationUnreadCount } from '@/hooks/useNotificationUnreadCount';
import { useNotificationStore } from '@/stores/notification.store';
import { isUnreadCount, sampledAt, unreadCountResponse as countResponse } from './unreadCountFake';

const USER = '11111111-1111-4111-8111-111111111111';
function HomeBell() {
  // The same effect and bell used by the actual home screen.
  useNotificationUnreadCount(USER, true);
  return <NotificationBell />;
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
      expect(isUnreadCount(req)).toBe(true);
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

describe('a notification that arrives while the count fails (TG-116 review v4, R2)', { timeout: 30_000 }, () => {
  const NOTICE = { id: 'n1', read: false } as never;

  async function homeWithCounts(answer: (index: number) => Response | Promise<Response>) {
    const backend = installFakeSupabase();
    await backend.signIn({ id: USER });
    let heads = 0;
    backend.onPath('/rest/v1/notifications', (req) => {
      expect(isUnreadCount(req)).toBe(true);
      return answer(heads++);
    });
    let deliver!: (notice: unknown) => void;
    vi.spyOn(notificationService, 'subscribeToNotifications').mockImplementation((_userId, onNotification) => {
      deliver = (notice) => onNotification(notice as never);
      return { unsubscribe: vi.fn() } as never;
    });
    await renderScreen(HomeBell);
    await waitFor(() => expect(heads).toBe(1), 2000);
    await flush();
    return { deliver: (notice: unknown) => act(async () => { deliver(notice); }), heads: () => heads };
  }

  it('shows the notification when its count fails, and a later count sets the total', async () => {
    const home = await homeWithCounts((index) => (index === 0
      ? countResponse(0)
      : index === 1
        ? new Response(JSON.stringify({ message: 'Count unavailable' }), { status: 503 })
        : countResponse(2)));
    expect(getButton('Notificaciones').textContent).toBe('');

    await home.deliver(NOTICE);
    await waitFor(() => expect(home.heads()).toBe(2), 2000);
    await flush();
    expect(useNotificationStore.getState().unreadCount).toBe(1);
    expect(getButton('Notificaciones, 1').textContent).toBe('1');

    // The failed count asks again by itself; the server's total replaces the local one.
    await waitFor(() => expect(home.heads()).toBe(3), 5000);
    await waitFor(() => expect(getButton('Notificaciones, 2').textContent).toBe('2'), 2000);
    expect(useNotificationStore.getState().unreadCount).toBe(2);
  });

  it('counts a notification delivered twice once', async () => {
    const pending: ((response: Response) => void)[] = [];
    const home = await homeWithCounts((index) => (index === 0
      ? countResponse(0)
      : new Promise<Response>((resolve) => pending.push(resolve))));

    await home.deliver(NOTICE);
    await home.deliver(NOTICE);
    await waitFor(() => expect(pending).toHaveLength(1), 2000);
    await flush();
    expect(useNotificationStore.getState().unreadCount).toBe(1);
    expect(home.heads()).toBe(2);

    await act(async () => { pending[0]!(countResponse(1)); });
    await flush();
    expect(useNotificationStore.getState().unreadCount).toBe(1);
    expect(getButton('Notificaciones, 1').textContent).toBe('1');
  });

  it('a late delivery of a notification the count already has adds nothing while counts fail (review v5, R1)', async () => {
    const home = await homeWithCounts((index) => (index === 0
      ? countResponse(1, ['n1'])
      : new Response(JSON.stringify({ message: 'Count unavailable' }), { status: 503 })));
    await waitFor(() => expect(getButton('Notificaciones, 1').textContent).toBe('1'), 2000);

    // n1 was in the count; its delivery comes after it.
    await home.deliver(NOTICE);
    await flush();
    expect(useNotificationStore.getState().unreadCount).toBe(1);
    expect(getButton('Notificaciones, 1').textContent).toBe('1');

    // A new one still shows at once, with its count failing.
    await home.deliver({ id: 'n2', read: false });
    await waitFor(() => expect(home.heads()).toBe(2), 2000);
    await flush();
    expect(useNotificationStore.getState().unreadCount).toBe(2);
    expect(getButton('Notificaciones, 2').textContent).toBe('2');
  });

  it('with more unread than the count brings ids, a late delivery of one left out adds nothing (review v6, R1)', async () => {
    // 51 unread; the count brings the newest 50, so n51 is in the total but not among the ids.
    const sample = Array.from({ length: 50 }, (_, index) => `n${index + 1}`);
    const home = await homeWithCounts((index) => (index === 0
      ? countResponse(51, sample)
      : new Response(JSON.stringify({ message: 'Count unavailable' }), { status: 503 })));
    await waitFor(() => expect(getButton('Notificaciones, 51').textContent).toBe('51'), 2000);

    // n51 is a minute older than the oldest id brought; its delivery comes after the count.
    await home.deliver({ id: 'n51', read: false, created_at: sampledAt(50) });
    await flush();
    expect(useNotificationStore.getState().unreadCount).toBe(51);
    expect(getButton('Notificaciones, 51').textContent).toBe('51');

    // One created after the count still shows at once, with its count failing.
    await home.deliver({ id: 'n52', read: false, created_at: new Date(Date.parse(sampledAt(0)) + 60_000).toISOString() });
    await waitFor(() => expect(home.heads()).toBe(2), 2000);
    await flush();
    expect(useNotificationStore.getState().unreadCount).toBe(52);
    expect(getButton('Notificaciones, 52').textContent).toBe('52');
  });

  it('keeps an unsampled notice covered after marking all read and applying an empty count (TG-164)', async () => {
    const sample = Array.from({ length: 50 }, (_, index) => `n${index + 1}`);
    const home = await homeWithCounts((index) => index === 0
      ? countResponse(51, sample)
      : new Promise<Response>(() => {}));
    await waitFor(() => expect(getButton('Notificaciones, 51').textContent).toBe('51'), 2000);
    await act(async () => {
      useNotificationStore.getState().markAllRead();
      useNotificationStore.getState().setUnreadCount(0, undefined, { rows: [], countedBefore: null });
    });

    await home.deliver({ id: 'n51', read: false, created_at: sampledAt(50) });
    expect(useNotificationStore.getState().unreadCount).toBe(0);
    expect(getButton('Notificaciones').textContent).toBe('');
    await home.deliver({ id: 'new', read: false, created_at: sampledAt(-1) });
    expect(getButton('Notificaciones, 1').textContent).toBe('1');
  });

  it('remembers the first of 201 IDs across complete samples and still counts a new notice (TG-164)', async () => {
    const home = await homeWithCounts((index) => {
      if (index === 0) return countResponse(1, ['first'], 200);
      if (index > 4) return new Promise<Response>(() => {});
      return countResponse(50, Array.from({ length: 50 }, (_, i) => `batch-${index}-${i}`), 200 - index * 50);
    });
    await waitFor(() => expect(getButton('Notificaciones, 1').textContent).toBe('1'), 2000);
    // Each read INSERT triggers a refresh without adding to the bell. No sample is truncated.
    for (let batch = 1; batch <= 4; batch++) {
      const previous = useNotificationStore.getState().unreadAppliedTicket;
      await home.deliver({ id: `read-${batch}`, read: true });
      await waitFor(() => expect(useNotificationStore.getState().unreadAppliedTicket).toBeGreaterThan(previous), 2000);
    }

    await home.deliver({ id: 'first', read: false, created_at: sampledAt(200) });
    expect(useNotificationStore.getState().unreadCount).toBe(50);
    const { unreadCountedIds } = useNotificationStore.getState();
    expect(unreadCountedIds.size).toBe(200);
    expect(unreadCountedIds.has('first')).toBe(false);
    expect(getButton('Notificaciones, 50').textContent).toBe('50');
    await home.deliver({ id: 'new', read: false, created_at: sampledAt(-1) });
    expect(getButton('Notificaciones, 51').textContent).toBe('51');
  });

  it('covers a live eviction without hiding a notice one microsecond newer (TG-164)', async () => {
    const home = await homeWithCounts((index) => index === 0
      ? countResponse(1, ['first'])
      : new Promise<Response>(() => {}));
    await waitFor(() => expect(getButton('Notificaciones, 1').textContent).toBe('1'), 2000);
    await act(async () => {
      const { incrementUnread } = useNotificationStore.getState();
      for (let i = 1; i <= 200; i++) {
        incrementUnread({ id: `live-${i}`, created_at: sampledAt(-i) });
      }
    });
    await home.deliver({ id: 'first', read: false, created_at: sampledAt(0) });
    expect(useNotificationStore.getState().unreadCount).toBe(201);
    await home.deliver({ id: 'new', read: false, created_at: sampledAt(0).replace('.000Z', '.000001Z') });
    expect(useNotificationStore.getState().unreadCount).toBe(202);
  });

  // TG-164 review round 1, B1: a dropped id says nothing about the ids never received.
  const at = (ms: number) => new Date(Date.parse('2026-12-13T12:00:00.000Z') + ms).toISOString();

  it('an unseen notice delivered after 201 newer ones still counts, and an evicted one does not (review round 1, B1)', async () => {
    const pending: ((response: Response) => void)[] = [];
    const home = await homeWithCounts((index) => (index === 0
      ? countResponse(0)
      : new Promise<Response>((resolve) => pending.push(resolve))));
    for (let i = 2; i <= 202; i++) {
      await home.deliver({ id: `d${i}`, read: false, created_at: at(i) });
    }
    expect(useNotificationStore.getState().unreadCount).toBe(201);

    // Older than every delivery so far, and never seen.
    await home.deliver({ id: 'unseen', read: false, created_at: at(1) });
    expect(useNotificationStore.getState().unreadCount).toBe(202);
    expect(getButton('Notificaciones, 202').textContent).toBe('99+');

    // d2 left the recent ids; delivered again it still adds nothing.
    await home.deliver({ id: 'd2', read: false, created_at: at(2) });
    await home.deliver({ id: 'unseen', read: false, created_at: at(1) });
    expect(useNotificationStore.getState().unreadCount).toBe(202);
  });

  it('with 202 notices of the same time, every one counts once (review round 1, B1)', async () => {
    const home = await homeWithCounts((index) => (index === 0
      ? countResponse(0)
      : new Promise<Response>(() => {})));
    for (let i = 1; i <= 202; i++) {
      await home.deliver({ id: `t${i}`, read: false, created_at: at(5) });
    }
    expect(useNotificationStore.getState().unreadCount).toBe(202);
    for (let i = 1; i <= 202; i++) {
      await home.deliver({ id: `t${i}`, read: false, created_at: at(5) });
    }
    expect(useNotificationStore.getState().unreadCount).toBe(202);
  });

  it('a repeat of the first of 1,201 deliveries read since adds nothing, and a new one counts (review cycle 2, R2)', async () => {
    const home = await homeWithCounts((index) => (index === 0
      ? countResponse(0)
      : new Promise<Response>(() => {})));
    for (let i = 1; i <= 1201; i++) {
      await home.deliver({ id: `r${i}`, read: false, created_at: at(i) });
    }
    expect(useNotificationStore.getState().unreadCount).toBe(1201);
    // Everything read on the inbox; its count says none unread. The home recounts stay pending.
    await act(async () => {
      useNotificationStore.getState().markAllRead();
      useNotificationStore.getState().setUnreadCount(0, undefined, { rows: [], countedBefore: null });
    });
    await home.deliver({ id: 'r1', read: false, created_at: at(1) });
    expect(useNotificationStore.getState().unreadCount).toBe(0);
    await home.deliver({ id: 'fresh', read: false, created_at: at(5000) });
    expect(useNotificationStore.getState().unreadCount).toBe(1);
  }, 60_000);

  it('forgets both sampled and delivered notices on reset (TG-164)', async () => {
    const sample = Array.from({ length: 50 }, (_, index) => `n${index + 1}`);
    const home = await homeWithCounts((index) => index === 0
      ? countResponse(51, sample)
      : new Promise<Response>(() => {}));
    await waitFor(() => expect(getButton('Notificaciones, 51').textContent).toBe('51'), 2000);
    const delivered = { id: 'delivered', read: false, created_at: sampledAt(-1) };
    await home.deliver(delivered);
    expect(getButton('Notificaciones, 52').textContent).toBe('52');
    await act(async () => useNotificationStore.getState().reset());
    expect(getButton('Notificaciones').textContent).toBe('');
    await home.deliver({ id: 'n50', read: false, created_at: sampledAt(49) });
    await home.deliver(delivered);
    expect(useNotificationStore.getState().unreadCount).toBe(2);
  });

  it('a late delivery of one read since, after a count without it, adds nothing (review v7, R1)', async () => {
    const home = await homeWithCounts((index) => (index === 0
      ? countResponse(1, ['n1'])
      : new Response(JSON.stringify({ message: 'Count unavailable' }), { status: 503 })));
    await waitFor(() => expect(getButton('Notificaciones, 1').textContent).toBe('1'), 2000);

    // Read on the inbox, which then counts again: none unread, so the count brings no ids.
    await act(async () => {
      useNotificationStore.getState().markAllRead();
      useNotificationStore.getState().setUnreadCount(0, undefined, { rows: [], countedBefore: null });
    });
    await flush();
    expect(getButton('Notificaciones').textContent).toBe('');

    // n1's delivery comes after all that: it is read, so the bell stays empty.
    await home.deliver(NOTICE);
    await flush();
    expect(useNotificationStore.getState().unreadCount).toBe(0);
    expect(getButton('Notificaciones').textContent).toBe('');
    expect(home.heads()).toBe(1);

    // A new one still shows at once, with its count failing.
    await home.deliver({ id: 'n2', read: false });
    await waitFor(() => expect(home.heads()).toBe(2), 2000);
    await flush();
    expect(useNotificationStore.getState().unreadCount).toBe(1);
    expect(getButton('Notificaciones, 1').textContent).toBe('1');
  });
});

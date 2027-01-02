// Review of #2058: the answer was checked and then handed back, and what was read here between the two
// steps came back unread.
import { beforeEach, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({ count: 3 }));
vi.mock('@/lib/notificationBadge', () => ({ countsTowardHomeBadge: () => true, getHomeBadgeCount: async () => server.count }));
vi.mock('@/stores/auth.store', () => ({ useAuthStore: { getState: () => ({ user: { id: 'rider' } }) } }));

import { askAfterReads, refreshHomeBadge } from '../notificationReads';
import { useNotificationStore } from '@/stores/notification.store';

const store = () => useNotificationStore.getState();
const unread = [{ id: 'n-1', read: false }] as never;
/** Wanted, and right after the answer is checked the person marks everything read. */
const wantedThenAllRead = () => { queueMicrotask(() => store().markAllRead()); return true; };

beforeEach(() => { store().reset(); store().setNotifications(unread); store().setUnreadCount(1); });

it('the number of Home stays at zero when everything is read right after its answer is checked', async () => {
  await refreshHomeBadge('rider', wantedThenAllRead);
  expect(store().unreadCount).toBe(0);
});

it('and so do the rows of the inbox', async () => {
  await askAfterReads(async () => unread, wantedThenAllRead, (rows) => store().setNotifications(rows));
  expect(store().notifications).toEqual([{ id: 'n-1', read: true }]);
});

it('asks again when something was read while the answer was on its way', async () => {
  const ask = vi.fn(async () => { if (ask.mock.calls.length === 1) store().markAllRead(); return ask.mock.calls.length; });
  const use = vi.fn();
  await askAfterReads(ask, () => true, use);
  expect(use.mock.calls).toEqual([[2]]);
});

// ============================================================
// The bell's unread state belongs to one account (TG-164, review round 1, B2).
//
// Two drivers can use the same phone. What one account's count proved (its total, the ids it
// brought, the time it covers) must not decide anything for the next one: after the app's own
// auth listener sees a sign-out, or the signed-in account changes, the bell starts from nothing,
// and an answer that was on its way for the previous account is dropped.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationService } from '@tricigo/api';
import { flush, getButton, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, restRowsResponse, type FakeRequest, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { NotificationBell } from '@/components/NotificationBell';
import { useAuthInit } from '@/hooks/useAuth';
import { useNotificationUnreadCount } from '@/hooks/useNotificationUnreadCount';
import { useAuthStore } from '@/stores/auth.store';
import { startUnreadCountRequest, useNotificationStore } from '@/stores/notification.store';
import { isUnreadCount, sampledAt, unreadCountResponse as countResponse } from './unreadCountFake';

vi.mock('@react-native-community/netinfo', () => ({
  default: { addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })) },
}));
// useAuth points the session storage at SecureStore with a CommonJS require the stubs do not reach.
vi.mock('@/lib/authStorage', () => ({}));

const A = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Conductor A', role: 'driver' };
const B = { id: '44444444-4444-4444-8444-444444444444', phone: '+5350000002', full_name: 'Conductor B', role: 'driver' };
const SAMPLE_OF_A = Array.from({ length: 50 }, (_, index) => `a${index + 1}`);

/** The account a request was sent as, from its bearer token. */
function accountOf(req: FakeRequest): string | null {
  const payload = req.headers.authorization?.replace(/^Bearer /, '').split('.')[1];
  if (!payload) return null;
  try {
    return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).sub ?? null;
  } catch {
    return null;
  }
}

/** The home screen: the app's auth listener, and the bell fed by the signed-in account. */
function Home() {
  useAuthInit();
  const userId = useAuthStore((s) => s.user?.id);
  useNotificationUnreadCount(userId, true);
  return <NotificationBell />;
}

let backend: FakeSupabase;
/** Counts asked as each account, answered by the test. */
let counts: Record<string, ((response: Response) => void)[]>;
let deliver: (userId: string, notice: unknown) => Promise<void>;

/** Answers every count asked so far as this account, and forgets them. */
async function answerAll(account: string, response: () => Response) {
  const asked = counts[account]!.splice(0);
  await act(async () => { for (const answer of asked) answer(response()); });
}

function expectEmptyState() {
  const s = useNotificationStore.getState();
  expect(s.unreadCount).toBe(0);
  expect(s.notifications).toEqual([]);
  expect(s.unreadCountedIds.size).toBe(0);
  expect(s.unreadCountedBefore).toBeNull();
}

beforeEach(async () => {
  useNotificationStore.getState().reset();
  counts = { [A.id]: [], [B.id]: [] };
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/auth/v1/logout', () => new Response(null, { status: 204 }));
  backend.onPath('/rest/v1/users', (req) => {
    const account = [A, B].find((a) => a.id === accountOf(req));
    return restRowsResponse(req, account ? [account] : []);
  });
  backend.onPath('/rest/v1/notifications', (req) => {
    expect(isUnreadCount(req)).toBe(true);
    const account = accountOf(req)!;
    return new Promise<Response>((resolve) => counts[account]!.push(resolve));
  });
  // Realtime is not part of this test; the stub also survives the mocks being restored before unmount.
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: async () => 'ok' };
  vi.spyOn(backend.client, 'channel').mockReturnValue(channel as never);
  vi.spyOn(backend.client, 'removeChannel').mockResolvedValue('ok');
  const listeners = new Map<string, (notice: never) => void>();
  vi.spyOn(notificationService, 'subscribeToNotifications').mockImplementation((userId, onNotification) => {
    listeners.set(userId, onNotification as never);
    return { unsubscribe: vi.fn(() => listeners.delete(userId)) } as never;
  });
  deliver = (userId, notice) => act(async () => { listeners.get(userId)?.(notice as never); });

  await backend.signIn(A);
  await renderScreen(Home);
  await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(A.id), 2000);
  await waitFor(() => expect(counts[A.id]!.length).toBeGreaterThan(0), 2000);
  await flush();
  // A has 51 unread: the count brings the newest 50, so it covers everything up to the 50th.
  await answerAll(A.id, () => countResponse(51, SAMPLE_OF_A));
  await waitFor(() => expect(getButton('Notificaciones, 51').textContent).toBe('51'), 2000);
  expect(useNotificationStore.getState().unreadCountedBefore).not.toBeNull();
});

afterEach(() => vi.restoreAllMocks());

describe('the bell after the account changes (TG-164 review round 1, B2)', { timeout: 30_000 }, () => {
  it('a sign-out through the auth listener empties the bell, and B counts a notice older than A\'s edge', async () => {
    // A's count still on its way when A signs out.
    await deliver(A.id, { id: 'a-late', read: false, created_at: sampledAt(-1) });
    await waitFor(() => expect(counts[A.id]).toHaveLength(1), 2000);

    await act(async () => { await backend.client.auth.signOut(); });
    await waitFor(() => expect(useAuthStore.getState().user).toBeNull(), 2000);
    expectEmptyState();
    expect(getButton('Notificaciones').textContent).toBe('');

    await backend.signIn(B);
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(B.id), 2000);
    await waitFor(() => expect(counts[B.id]!.length).toBeGreaterThan(0), 2000);

    // A's answer arrives after B signed in: it must not land on B's bell.
    await answerAll(A.id, () => countResponse(52, ['a-late', ...SAMPLE_OF_A.slice(0, 49)]));
    await flush();
    expectEmptyState();

    await answerAll(B.id, () => countResponse(0));
    await flush();
    expectEmptyState();

    // Created before A's covered time, but it is B's and new.
    await deliver(B.id, { id: 'b1', read: false, created_at: sampledAt(60) });
    expect(useNotificationStore.getState().unreadCount).toBe(1);
    expect(getButton('Notificaciones, 1').textContent).toBe('1');
  });

  it('a direct switch from A to B empties the bell and drops A\'s pending answers', async () => {
    // A's inbox started a count, and so did the bell after a notice.
    const inboxRequestOfA = startUnreadCountRequest();
    await deliver(A.id, { id: 'a-late', read: false, created_at: sampledAt(-1) });
    await waitFor(() => expect(counts[A.id]).toHaveLength(1), 2000);

    await backend.signIn(B);
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(B.id), 2000);
    expectEmptyState();

    // A's answers arrive after the switch.
    await act(async () => {
      useNotificationStore.getState().setUnreadCount(51, inboxRequestOfA, { rows: [], countedBefore: sampledAt(49) });
    });
    await answerAll(A.id, () => countResponse(52, ['a-late', ...SAMPLE_OF_A.slice(0, 49)]));
    await flush();
    expectEmptyState();

    // B's count brings its whole sample, so it covers no time of its own.
    await waitFor(() => expect(counts[B.id]!.length).toBeGreaterThan(0), 2000);
    await answerAll(B.id, () => countResponse(1, ['b0']));
    await waitFor(() => expect(getButton('Notificaciones, 1').textContent).toBe('1'), 2000);
    expect(useNotificationStore.getState().unreadCountedBefore).toBeNull();

    await deliver(B.id, { id: 'b1', read: false, created_at: sampledAt(60) });
    expect(useNotificationStore.getState().unreadCount).toBe(2);
    expect(getButton('Notificaciones, 2').textContent).toBe('2');
  });

  it('a new subscription for the same account keeps what it already counted', async () => {
    await deliver(A.id, { id: 'a-new', read: false, created_at: sampledAt(-1) });
    expect(useNotificationStore.getState().unreadCount).toBe(52);
    // The same account signs in again (a token refresh, a resubscription): nothing is forgotten.
    await backend.signIn(A);
    await flush();
    await deliver(A.id, { id: 'a-new', read: false, created_at: sampledAt(-1) });
    await deliver(A.id, { id: 'a51', read: false, created_at: sampledAt(50) });
    expect(useNotificationStore.getState().unreadCount).toBe(52);
  });
});

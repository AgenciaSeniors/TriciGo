// ============================================================
// The inbox while the auth session changes and the profile still loads (TG-164, review cycle 2).
//
// B2: the Supabase session is already B while B's `users` row is pending or fails: A's late
//     answers must not reach the inbox, and a failure of B must not keep A's inbox.
// B3: a held `users` load of an earlier sign-in of A, released after B loaded, must not take the
//     inbox back from B.
// R1: a read confirmation of A that lands after the switch must not open A's trip.
// With the real inbox screen and the app's own auth listener (no manual reset).
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationService } from '@tricigo/api';
import { flush, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { router } from 'expo-router';
import { useAuthInit } from '@/hooks/useAuth';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import NotificationsScreen from '../../../app/notifications';
import { isUnreadCount, unreadCountResponse as countResponse } from './unreadCountFake';

vi.mock('@react-native-community/netinfo', () => ({
  default: { addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })) },
}));
vi.mock('@/lib/authStorage', () => ({}));

const A = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Conductor A', role: 'driver' };
const B = { id: '44444444-4444-4444-8444-444444444444', phone: '+5350000002', full_name: 'Conductor B', role: 'driver' };

function notice(id: string, user: string, title: string, data: Record<string, string> | null = null) {
  return { id, user_id: user, title, body: `${title} body`, type: 'ride', read: false, data, created_at: '2026-12-13T12:00:00Z' };
}
const PAGE_A = [notice('a1', A.id, 'NOTICE_A', { ride_id: 'trip-of-A' })];
const PAGE_B = [notice('b1', B.id, 'NOTICE_B')];

function accountOf(req: FakeRequest): string | null {
  const payload = req.headers.authorization?.replace(/^Bearer /, '').split('.')[1];
  if (!payload) return null;
  try {
    return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).sub ?? null;
  } catch {
    return null;
  }
}

function Inbox() {
  useAuthInit();
  return <NotificationsScreen />;
}

type Hold = 'answer' | 'hold' | 'fail';
let backend: FakeSupabase;
/** Held users loads: each answers with the given row (shaped as the request asks). */
let users: Record<string, ((row: typeof A) => void)[]>;
let pages: Record<string, ((r: Response) => void)[]>;
let reads: Record<string, ((r: Response) => void)[]>;
let usersMode: Record<string, Hold>;
let holdPages: Record<string, boolean>;

function userRow(req: FakeRequest, account: typeof A) {
  return restRowsResponse(req, [account]);
}

beforeEach(async () => {
  useNotificationStore.getState().reset();
  users = { [A.id]: [], [B.id]: [] };
  pages = { [A.id]: [], [B.id]: [] };
  reads = { [A.id]: [], [B.id]: [] };
  usersMode = { [A.id]: 'answer', [B.id]: 'answer' };
  holdPages = { [A.id]: false, [B.id]: false };
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/auth/v1/logout', () => new Response(null, { status: 204 }));
  backend.onPath('/rest/v1/users', (req) => {
    const account = [A, B].find((a) => a.id === accountOf(req));
    if (!account) return restRowsResponse(req, []);
    const mode = usersMode[account.id];
    if (mode === 'fail') return json({ message: 'Service unavailable' }, { status: 503 });
    if (mode === 'hold') {
      return new Promise<Response>((resolve) => users[account.id]!.push((row) => resolve(userRow(req, row))));
    }
    return userRow(req, account);
  });
  backend.onPath('/rest/v1/notifications', (req) => {
    const account = accountOf(req)!;
    if (isUnreadCount(req)) return account === A.id ? countResponse(1, ['a1']) : countResponse(1, ['b1']);
    if (req.method === 'PATCH') return new Promise<Response>((resolve) => reads[account]!.push(resolve));
    if (!holdPages[account]) return json(account === A.id ? PAGE_A : PAGE_B);
    return new Promise<Response>((resolve) => pages[account]!.push(resolve));
  });
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: async () => 'ok' };
  vi.spyOn(backend.client, 'channel').mockReturnValue(channel as never);
  vi.spyOn(backend.client, 'removeChannel').mockResolvedValue('ok');
  vi.spyOn(notificationService, 'subscribeToNotifications').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.mocked(router.push).mockClear();

  await backend.signIn(A);
  await renderScreen(Inbox);
  await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(A.id), 2000);
  await waitFor(() => expect(getByText('NOTICE_A')).toBeTruthy(), 2000);
  await waitFor(() => expect(useNotificationStore.getState().unreadCount).toBe(1), 2000);
});

afterEach(() => vi.restoreAllMocks());

async function sessionUser(): Promise<string | undefined> {
  const { data } = await backend.client.auth.getSession();
  return data.session?.user.id;
}

async function release(list: ((r: Response) => void)[], response: () => Response) {
  await act(async () => { for (const resolve of list.splice(0)) resolve(response()); });
  await flush();
}

async function answerUsers(list: ((row: typeof A) => void)[], row: typeof A) {
  await act(async () => { for (const answer of list.splice(0)) answer(row); });
  await flush();
}

function expectNothingOfA() {
  const s = useNotificationStore.getState();
  expect(screenText()).not.toContain('NOTICE_A');
  expect(s.notifications).toEqual([]);
  expect(s.unreadCount).toBe(0);
  expect(s.unreadCountedIds.size).toBe(0);
  expect(s.unreadEvictedIds.size).toBe(0);
  expect(s.unreadOwner).not.toBe(A.id);
}

describe('the inbox while B\'s profile loads (review cycle 2, B2)', { timeout: 30_000 }, () => {
  it('drops A\'s page while B\'s users row is pending, then shows B', async () => {
    holdPages[A.id] = true;
    await press(getByText('No leídas'));
    await waitFor(() => expect(pages[A.id]!.length).toBeGreaterThan(0), 2000);

    usersMode[B.id] = 'hold';
    await backend.signIn(B);
    expect(await sessionUser()).toBe(B.id);
    await waitFor(() => expect(users[B.id]!.length).toBeGreaterThan(0), 2000);

    await release(pages[A.id]!, () => json(PAGE_A));
    expectNothingOfA();

    await answerUsers(users[B.id]!, B);
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(B.id), 2000);
    await waitFor(() => expect(getByText('NOTICE_B')).toBeTruthy(), 2000);
    expect(screenText()).not.toContain('NOTICE_A');
  });

  it('a 503 for B\'s users row neither keeps nor restores A\'s inbox', async () => {
    holdPages[A.id] = true;
    await press(getByText('No leídas'));
    await waitFor(() => expect(pages[A.id]!.length).toBeGreaterThan(0), 2000);

    usersMode[B.id] = 'fail';
    await backend.signIn(B);
    expect(await sessionUser()).toBe(B.id);
    await waitFor(() => expect(useAuthStore.getState().user?.id).not.toBe(A.id), 5000);

    await release(pages[A.id]!, () => json(PAGE_A));
    await flush();
    expectNothingOfA();
  });
});

describe('an old load of A after B loaded (review cycle 2, B3)', { timeout: 30_000 }, () => {
  describe.each(['direct', 'signOut'] as const)('%s switch', (via) => {
    it('keeps B\'s session, user, inbox and generation', async () => {
      // A signs in again; its users load stays on the way.
      usersMode[A.id] = 'hold';
      await backend.signIn(A);
      await waitFor(() => expect(users[A.id]!.length).toBeGreaterThan(0), 2000);

      if (via === 'signOut') {
        await act(async () => { await backend.client.auth.signOut(); });
        await waitFor(() => expect(useAuthStore.getState().user).toBeNull(), 2000);
      }
      await backend.signIn(B);
      await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(B.id), 2000);
      await waitFor(() => expect(getByText('NOTICE_B')).toBeTruthy(), 2000);
      await waitFor(() => expect(useNotificationStore.getState().unreadCount).toBe(1), 2000);
      const before = useNotificationStore.getState();
      const session = before.ownerSession;
      const generation = before.unreadGeneration;

      await answerUsers(users[A.id]!, A);
      await flush();

      const s = useNotificationStore.getState();
      expect(await sessionUser()).toBe(B.id);
      expect(useAuthStore.getState().user?.id).toBe(B.id);
      expect(s.unreadOwner).toBe(B.id);
      expect(s.notifications.map((n) => n.id)).toEqual(['b1']);
      expect(s.unreadCount).toBe(1);
      expect(s.ownerSession).toBe(session);
      expect(s.unreadGeneration).toBe(generation);
      expect(screenText()).not.toContain('NOTICE_A');
    });
  });

  it('a held load of a new sign-in of the same account still applies and keeps its inbox', async () => {
    const session = useNotificationStore.getState().ownerSession;
    usersMode[A.id] = 'hold';
    await backend.signIn(A);
    await waitFor(() => expect(users[A.id]!.length).toBeGreaterThan(0), 2000);
    const renamed = { ...A, full_name: 'Conductor A2' };
    await answerUsers(users[A.id]!, renamed);
    await waitFor(() => expect(useAuthStore.getState().user?.full_name).toBe('Conductor A2'), 2000);
    const s = useNotificationStore.getState();
    expect(s.unreadOwner).toBe(A.id);
    expect(s.ownerSession).toBe(session);
    expect(s.notifications.map((n) => n.id)).toEqual(['a1']);
  });
});

describe('a late read confirmation of A (review cycle 2, R1)', { timeout: 30_000 }, () => {
  it.each([
    ['succeeds', () => new Response(null, { status: 204 })],
    ['fails', () => json({ message: 'boom' }, { status: 500 })],
  ] as const)('opens nothing after the switch when it %s', async (_label, answer) => {
    await press(getByText('NOTICE_A'));
    await waitFor(() => expect(reads[A.id]!.length).toBe(1), 2000);

    await backend.signIn(B);
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(B.id), 2000);
    await waitFor(() => expect(getByText('NOTICE_B')).toBeTruthy(), 2000);

    await release(reads[A.id]!, answer);
    expect(router.push).not.toHaveBeenCalled();
    expect(useNotificationStore.getState().notifications.map((n) => n.id)).toEqual(['b1']);
  });

  it('opens the trip for the same account', async () => {
    await press(getByText('NOTICE_A'));
    await waitFor(() => expect(reads[A.id]!.length).toBe(1), 2000);
    await release(reads[A.id]!, () => new Response(null, { status: 204 }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/trip/trip-of-A'), 2000);
  });
});

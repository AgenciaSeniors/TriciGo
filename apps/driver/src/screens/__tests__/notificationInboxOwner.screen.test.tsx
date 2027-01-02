// ============================================================
// The inbox list belongs to one account (TG-164, review round 2, B2).
//
// The page and the read confirmations of the previous account can still be on their way when
// another account signs in on the same phone (directly, or after a sign-out). With the real
// inbox screen and the app's own auth listener, whatever they bring must not replace or extend
// the next account's list, change its loading state, mark its notifications read or lower its
// count, whether it arrives before or after the next account's own data.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationService } from '@tricigo/api';
import { flush, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { useAuthInit } from '@/hooks/useAuth';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import NotificationsScreen from '../../../app/notifications';
import { isUnreadCount, unreadCountResponse as countResponse } from './unreadCountFake';

vi.mock('@react-native-community/netinfo', () => ({
  default: { addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })) },
}));
// useAuth points the session storage at SecureStore with a CommonJS require the stubs do not reach.
vi.mock('@/lib/authStorage', () => ({}));

const A = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Conductor A', role: 'driver' };
const B = { id: '44444444-4444-4444-8444-444444444444', phone: '+5350000002', full_name: 'Conductor B', role: 'driver' };

function notice(id: string, user: string, title: string, read = false) {
  return { id, user_id: user, title, body: `${title} body`, type: 'system', read, created_at: '2026-12-13T12:00:00Z' };
}
const PAGE_A = [notice('a1', A.id, 'NOTICE_A')];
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

let backend: FakeSupabase;
/** Page requests, count requests and read confirmations still unanswered, per account. */
let pages: Record<string, ((r: Response) => void)[]>;
let unread: Record<string, ((r: Response) => void)[]>;
let reads: Record<string, ((r: Response) => void)[]>;
/** When false, the next page of an account is held; when true, answered at once. */
let holdPages: Record<string, boolean>;

beforeEach(async () => {
  useNotificationStore.getState().reset();
  pages = { [A.id]: [], [B.id]: [] };
  unread = { [A.id]: [], [B.id]: [] };
  reads = { [A.id]: [], [B.id]: [] };
  holdPages = { [A.id]: false, [B.id]: true };
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/auth/v1/logout', () => new Response(null, { status: 204 }));
  backend.onPath('/rest/v1/users', (req) => {
    const account = [A, B].find((a) => a.id === accountOf(req));
    return restRowsResponse(req, account ? [account] : []);
  });
  backend.onPath('/rest/v1/notifications', (req) => {
    const account = accountOf(req)!;
    if (isUnreadCount(req)) {
      if (account === A.id) return countResponse(1, ['a1']);
      return new Promise<Response>((resolve) => unread[account]!.push(resolve));
    }
    if (req.method === 'PATCH') return new Promise<Response>((resolve) => reads[account]!.push(resolve));
    if (!holdPages[account]) return json(account === A.id ? PAGE_A : PAGE_B);
    return new Promise<Response>((resolve) => pages[account]!.push(resolve));
  });
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: async () => 'ok' };
  vi.spyOn(backend.client, 'channel').mockReturnValue(channel as never);
  vi.spyOn(backend.client, 'removeChannel').mockResolvedValue('ok');
  vi.spyOn(notificationService, 'subscribeToNotifications').mockReturnValue({ unsubscribe: vi.fn() } as never);

  await backend.signIn(A);
  await renderScreen(Inbox);
  await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(A.id), 2000);
  await waitFor(() => expect(getByText('NOTICE_A')).toBeTruthy(), 2000);
  await waitFor(() => expect(useNotificationStore.getState().unreadCount).toBe(1), 2000);
});

afterEach(() => vi.restoreAllMocks());

async function switchToB(via: 'direct' | 'signOut') {
  if (via === 'signOut') {
    await act(async () => { await backend.client.auth.signOut(); });
    await waitFor(() => expect(useAuthStore.getState().user).toBeNull(), 2000);
  }
  await backend.signIn(B);
  await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(B.id), 2000);
  await waitFor(() => expect(pages[B.id]!.length).toBeGreaterThan(0), 2000);
  await waitFor(() => expect(unread[B.id]!.length).toBeGreaterThan(0), 2000);
}

async function answerB() {
  await act(async () => {
    for (const resolve of unread[B.id]!.splice(0)) resolve(countResponse(1, ['b1']));
    for (const resolve of pages[B.id]!.splice(0)) resolve(json(PAGE_B));
  });
  await flush();
}

async function release(list: ((r: Response) => void)[], response: () => Response) {
  await act(async () => { for (const resolve of list.splice(0)) resolve(response()); });
  await flush();
}

function expectOnlyB(state: 'empty' | 'loaded') {
  const s = useNotificationStore.getState();
  expect(screenText()).not.toContain('NOTICE_A');
  expect(s.notifications.map((n) => n.id)).toEqual(state === 'loaded' ? ['b1'] : []);
  if (state === 'loaded') {
    expect(s.notifications[0]!.read).toBe(false);
    expect(s.unreadCount).toBe(1);
    expect(s.isLoading).toBe(false);
  } else {
    expect(s.unreadCount).toBe(0);
  }
}

describe('the inbox after the account changes (TG-164 review round 2, B2)', { timeout: 30_000 }, () => {
  describe.each(['direct', 'signOut'] as const)('%s switch', (via) => {
    it('drops A\'s page when it arrives before B\'s data, and after it', async () => {
      holdPages[A.id] = true;
      // A switches the filter tab: the refetch of its inbox stays on its way.
      await press(getByText('No leídas'));
      await waitFor(() => expect(pages[A.id]!.length).toBeGreaterThan(0), 2000);
      const heldA = pages[A.id]!.splice(0);

      await switchToB(via);
      // Before B's data.
      await release([heldA[0]!], () => json(PAGE_A));
      expect(useNotificationStore.getState().isLoading).toBe(true);
      expectOnlyB('empty');
      await answerB();
      await waitFor(() => expect(getByText('NOTICE_B')).toBeTruthy(), 2000);
      expectOnlyB('loaded');
      // After B's data.
      for (const resolve of heldA.slice(1)) resolve(json(PAGE_A));
      await flush();
      expectOnlyB('loaded');
    });

    it('drops A\'s page when it arrives after B\'s data', async () => {
      holdPages[A.id] = true;
      await press(getByText('No leídas'));
      await waitFor(() => expect(pages[A.id]!.length).toBeGreaterThan(0), 2000);

      await switchToB(via);
      await answerB();
      await waitFor(() => expect(getByText('NOTICE_B')).toBeTruthy(), 2000);
      await release(pages[A.id]!, () => json(PAGE_A));
      expectOnlyB('loaded');
    });

    it('drops A\'s read confirmations, before and after B\'s data', async () => {
      await press(getByText('NOTICE_A'));
      await press(getByText('Marcar todo leído'));
      await waitFor(() => expect(reads[A.id]!.length).toBe(2), 2000);
      const heldReads = reads[A.id]!.splice(0);

      await switchToB(via);
      await release([heldReads[0]!], () => new Response(null, { status: 204 }));
      expectOnlyB('empty');
      await answerB();
      await waitFor(() => expect(getByText('NOTICE_B')).toBeTruthy(), 2000);
      await release([heldReads[1]!], () => new Response(null, { status: 204 }));
      expectOnlyB('loaded');
    });

    it('drops A\'s mark-all-read confirmation after B\'s data', async () => {
      await press(getByText('Marcar todo leído'));
      await waitFor(() => expect(reads[A.id]!.length).toBe(1), 2000);

      await switchToB(via);
      await answerB();
      await waitFor(() => expect(getByText('NOTICE_B')).toBeTruthy(), 2000);
      await release(reads[A.id]!, () => new Response(null, { status: 204 }));
      expectOnlyB('loaded');
    });
  });

  it('keeps the same account\'s read confirmation after a new sign-in of that account', async () => {
    await press(getByText('NOTICE_A'));
    await waitFor(() => expect(reads[A.id]!.length).toBe(1), 2000);
    await backend.signIn(A);
    await flush();
    await release(reads[A.id]!, () => new Response(null, { status: 204 }));
    const s = useNotificationStore.getState();
    expect(s.notifications.find((n) => n.id === 'a1')?.read).toBe(true);
    expect(s.unreadCount).toBe(0);
  });
});

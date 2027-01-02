// ============================================================
// Init and recovery work started for an earlier session never changes the account after B loaded
// (TG-164, review cycle 2 verify, B3).
//
// Every async path of useAuthInit captures the auth generation (and the account) before it starts:
// the cache clear of a null INITIAL_SESSION, the web fast path, the web fallback after a broken
// getSession, and the 10 s safety fallback. Released after B loaded, each one keeps B's session,
// user, inbox, count and generation.
// Real hooks: useAuthInit, useNotificationUnreadCount and the inbox screen. Only the transport,
// AsyncStorage, localStorage and Realtime delivery are fakes.
// ============================================================

import { act } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authService, notificationService } from '@tricigo/api';
import { flush, getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { useAuthInit } from '@/hooks/useAuth';
import { useNotificationUnreadCount } from '@/hooks/useNotificationUnreadCount';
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
const WEB_SESSION_KEY = 'sb-tricigo-auth';

function notice(id: string, user: string, title: string) {
  return { id, user_id: user, title, body: `${title} body`, type: 'ride', read: false, data: null, created_at: '2026-12-13T12:00:00Z' };
}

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
  const userId = useAuthStore((s) => s.user?.id);
  useNotificationUnreadCount(userId, true);
  return <NotificationsScreen />;
}

let backend: FakeSupabase;
let holdUsersOf: string | null;
let heldUsers: (() => void)[];

beforeEach(() => {
  useNotificationStore.getState().reset();
  // A fresh start of the app: no session known yet (the generation only grows).
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true, isInitialized: false, sessionUserId: undefined });
  holdUsersOf = null;
  heldUsers = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/auth/v1/logout', () => new Response(null, { status: 204 }));
  backend.onPath('/rest/v1/users', (req) => {
    const account = [A, B].find((a) => a.id === accountOf(req));
    if (!account) return restRowsResponse(req, []);
    if (account.id === holdUsersOf) {
      return new Promise<Response>((resolve) => heldUsers.push(() => resolve(restRowsResponse(req, [account]))));
    }
    return restRowsResponse(req, [account]);
  });
  backend.onPath('/rest/v1/notifications', (req) => {
    const account = accountOf(req)!;
    if (isUnreadCount(req)) return account === A.id ? countResponse(1, ['a1']) : countResponse(1, ['b1']);
    return json(account === A.id ? [notice('a1', A.id, 'NOTICE_A')] : [notice('b1', B.id, 'NOTICE_B')]);
  });
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: async () => 'ok' };
  vi.spyOn(backend.client, 'channel').mockReturnValue(channel as never);
  vi.spyOn(backend.client, 'removeChannel').mockResolvedValue('ok');
  vi.spyOn(notificationService, 'subscribeToNotifications').mockReturnValue({ unsubscribe: vi.fn() } as never);
});

afterEach(() => {
  (Platform as { OS: string }).OS = 'android';
  localStorage.removeItem(WEB_SESSION_KEY);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function sessionUser(): Promise<string | undefined> {
  const { data } = await backend.client.auth.getSession();
  return data.session?.user.id;
}

/** B signs in and loads: its user, its inbox and its count. Returns the inbox generation then. */
async function bLoads(): Promise<{ session: number; generation: number }> {
  await backend.signIn(B);
  await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(B.id), 3000);
  await waitFor(() => expect(getByText('NOTICE_B')).toBeTruthy(), 3000);
  await waitFor(() => expect(useNotificationStore.getState().unreadCount).toBe(1), 3000);
  const s = useNotificationStore.getState();
  return { session: s.ownerSession, generation: s.unreadGeneration };
}

async function expectBKept(before: { session: number; generation: number }) {
  await flush();
  const s = useNotificationStore.getState();
  expect(await sessionUser()).toBe(B.id);
  expect(useAuthStore.getState().user?.id).toBe(B.id);
  expect(s.unreadOwner).toBe(B.id);
  expect(s.notifications.map((n) => n.id)).toEqual(['b1']);
  expect(s.unreadCount).toBe(1);
  expect(s.ownerSession).toBe(before.session);
  expect(s.unreadGeneration).toBe(before.generation);
  expect(screenText()).toContain('NOTICE_B');
  expect(screenText()).not.toContain('NOTICE_A');
}

/** A's session as the web stores it, with a token the fake backend reads as A. */
async function storeWebSessionOfA(expiresInS: number, keepClientSession = false) {
  await backend.signIn(A);
  const { data } = await backend.client.auth.getSession();
  if (!keepClientSession) await act(async () => { await backend.client.auth.signOut({ scope: 'local' }); });
  localStorage.setItem(WEB_SESSION_KEY, JSON.stringify({
    access_token: data.session!.access_token,
    expires_at: Math.floor(Date.now() / 1000) + expiresInS,
    user: { id: A.id },
  }));
}

describe('a null INITIAL_SESSION cache clear released after B loaded (native)', { timeout: 30_000 }, () => {
  it('keeps B', async () => {
    const releases: (() => void)[] = [];
    const multiRemove = AsyncStorage.multiRemove.bind(AsyncStorage);
    vi.spyOn(AsyncStorage, 'multiRemove').mockImplementation((keys) =>
      new Promise<void>((resolve) => releases.push(() => { void multiRemove(keys).then(resolve); })));

    await renderScreen(Inbox);
    await waitFor(() => expect(releases.length).toBeGreaterThan(0), 2000);

    const before = await bLoads();
    await act(async () => { for (const release of releases.splice(0)) release(); });
    await expectBKept(before);
  });
});

describe('web: a direct REST load of A released after B loaded', { timeout: 30_000 }, () => {
  it('the fast path keeps B', async () => {
    await storeWebSessionOfA(3600);
    (Platform as { OS: string }).OS = 'web';
    holdUsersOf = A.id;
    await renderScreen(Inbox);
    await waitFor(() => expect(heldUsers.length).toBeGreaterThan(0), 2000);

    holdUsersOf = null;
    const before = await bLoads();
    await act(async () => { for (const answer of heldUsers.splice(0)) answer(); });
    await expectBKept(before);
  });

  it('the fast path still restores A when nothing else signs in', async () => {
    // The SDK holds the same session, as on the web (its INITIAL_SESSION is A's too).
    await storeWebSessionOfA(3600, true);
    (Platform as { OS: string }).OS = 'web';
    vi.spyOn(authService, 'getSession').mockImplementation(() => new Promise(() => {}));
    await renderScreen(Inbox);
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(A.id), 3000);
    await waitFor(() => expect(getByText('NOTICE_A')).toBeTruthy(), 3000);
    expect(useNotificationStore.getState().unreadOwner).toBe(A.id);
  });

  it('the fallback after a broken getSession keeps B', async () => {
    // Expired in storage: the fast path skips it, the fallback after a broken lock does not.
    await storeWebSessionOfA(-60);
    (Platform as { OS: string }).OS = 'web';
    vi.spyOn(authService, 'getSession').mockRejectedValueOnce(new Error('Lock broken'));
    holdUsersOf = A.id;
    await renderScreen(Inbox);
    await waitFor(() => expect(heldUsers.length).toBeGreaterThan(0), 2000);

    holdUsersOf = null;
    const before = await bLoads();
    await act(async () => { for (const answer of heldUsers.splice(0)) answer(); });
    await expectBKept(before);
  });

  it('the 10 s safety fallback keeps B', async () => {
    await storeWebSessionOfA(3600);
    (Platform as { OS: string }).OS = 'web';
    // Nothing settles the start: the fast path and getSession never answer.
    const getSession = authService.getSession.bind(authService);
    let hang = true;
    vi.spyOn(authService, 'getSession').mockImplementation(() => (hang ? new Promise(() => {}) : getSession()));
    // Nor the null INITIAL_SESSION of the listener: its cache clear never ends.
    vi.spyOn(AsyncStorage, 'multiRemove').mockImplementation(() => new Promise<void>(() => {}));
    holdUsersOf = A.id;
    await renderScreen(Inbox);
    // The fast path's own request and, after 10 s, the safety one.
    await waitFor(() => expect(heldUsers.length).toBe(2), 15_000);
    expect(useAuthStore.getState().isLoading).toBe(true);

    hang = false;
    holdUsersOf = null;
    const before = await bLoads();
    await act(async () => { for (const answer of heldUsers.splice(0)) answer(); });
    await expectBKept(before);
  });
});

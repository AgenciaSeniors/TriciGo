// ============================================================
// The bell and the inbox follow the account of the session, not a user left in the auth store
// (TG-164, review cycle 2 verify, B2).
//
// While B's `users` row is still on its way, the auth store keeps A. The home bell must not bind A
// back when the feature flag arrives, and A's deliveries must not reach the bell. When the session
// goes A → B (pending) → A, the inbox and the count come back without leaving the screen.
// Real hooks: useAuthInit, useFeatureFlag, useNotificationUnreadCount and the inbox screen.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationService, useFeatureFlag } from '@tricigo/api';
import { flush, getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { NotificationBell } from '@/components/NotificationBell';
import { useAuthInit } from '@/hooks/useAuth';
import { useNotificationUnreadCount } from '@/hooks/useNotificationUnreadCount';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import NotificationsScreen from '../../../app/notifications';
import { isUnreadCount, sampledAt, unreadCountResponse as countResponse } from './unreadCountFake';

vi.mock('@react-native-community/netinfo', () => ({
  default: { addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })) },
}));
vi.mock('@/lib/authStorage', () => ({}));

const A = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Conductor A', role: 'driver' };
const B = { id: '44444444-4444-4444-8444-444444444444', phone: '+5350000002', full_name: 'Conductor B', role: 'driver' };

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

/** The home screen as (tabs)/index wires it: the bell is on only when the flag says so. */
function Home() {
  useAuthInit();
  const userId = useAuthStore((s) => s.user?.id);
  const enabled = useFeatureFlag('notification_center_enabled');
  useNotificationUnreadCount(userId, enabled);
  return <NotificationBell />;
}

/** The inbox with the home bell running, as when the driver opened it from home. */
function InboxWithBell() {
  useAuthInit();
  const userId = useAuthStore((s) => s.user?.id);
  useNotificationUnreadCount(userId, true);
  return <NotificationsScreen />;
}

let backend: FakeSupabase;
let usersMode: Record<string, 'answer' | 'hold'>;
let heldUsers: Record<string, ((row: typeof A) => void)[]>;
let heldFlag: ((r: Response) => void)[];
let listeners: Map<string, (notice: never) => void>;
let subscribedAs: string[];

async function deliver(userId: string, payload: unknown) {
  await act(async () => { listeners.get(userId)?.(payload as never); });
  await flush();
}

async function sessionUser(): Promise<string | undefined> {
  const { data } = await backend.client.auth.getSession();
  return data.session?.user.id;
}

beforeEach(() => {
  useNotificationStore.getState().reset();
  usersMode = { [A.id]: 'answer', [B.id]: 'answer' };
  heldUsers = { [A.id]: [], [B.id]: [] };
  heldFlag = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/auth/v1/logout', () => new Response(null, { status: 204 }));
  backend.onPath('/rest/v1/users', (req) => {
    const account = [A, B].find((a) => a.id === accountOf(req));
    if (!account) return restRowsResponse(req, []);
    if (usersMode[account.id] === 'hold') {
      return new Promise<Response>((resolve) => heldUsers[account.id]!.push((row) => resolve(restRowsResponse(req, [row]))));
    }
    return restRowsResponse(req, [account]);
  });
  backend.onPath('/rest/v1/feature_flags', (req) =>
    new Promise<Response>((resolve) => heldFlag.push(() => resolve(restRowsResponse(req, [{ value: true }])))));
  backend.onPath('/rest/v1/notifications', (req) => {
    const account = accountOf(req)!;
    if (isUnreadCount(req)) return account === A.id ? countResponse(1, ['a1']) : countResponse(0);
    return json(account === A.id ? [notice('a1', A.id, 'NOTICE_A')] : [notice('b1', B.id, 'NOTICE_B')]);
  });
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: async () => 'ok' };
  vi.spyOn(backend.client, 'channel').mockReturnValue(channel as never);
  vi.spyOn(backend.client, 'removeChannel').mockResolvedValue('ok');
  listeners = new Map();
  subscribedAs = [];
  vi.spyOn(notificationService, 'subscribeToNotifications').mockImplementation((userId, onNotification) => {
    subscribedAs.push(userId);
    listeners.set(userId, onNotification as never);
    return { unsubscribe: vi.fn(() => listeners.delete(userId)) } as never;
  });
});

afterEach(() => vi.restoreAllMocks());

describe('the home bell while B\'s profile loads (B2)', { timeout: 30_000 }, () => {
  // First in the file: the flag is cached by the module after its first answer.
  it('a flag that arrives after the switch does not bind A back, and A\'s deliveries do not count', async () => {
    await backend.signIn(A);
    await renderScreen(Home);
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(A.id), 2000);
    await waitFor(() => expect(heldFlag.length).toBeGreaterThan(0), 2000);

    usersMode[B.id] = 'hold';
    await backend.signIn(B);
    expect(await sessionUser()).toBe(B.id);
    await waitFor(() => expect(heldUsers[B.id]!.length).toBeGreaterThan(0), 2000);
    expect(useAuthStore.getState().user?.id).toBe(A.id);

    await act(async () => { for (const answer of heldFlag.splice(0)) answer(new Response()); });
    await flush();

    expect(subscribedAs).not.toContain(A.id);
    expect(useNotificationStore.getState().unreadOwner).not.toBe(A.id);
    await deliver(A.id, { id: 'late-A', read: false, created_at: sampledAt(-1) });
    const s = useNotificationStore.getState();
    expect(s.unreadCount).toBe(0);
    expect(s.unreadCountedIds.has('late-A')).toBe(false);

    // B's row arrives: the bell is B's.
    await act(async () => { for (const answer of heldUsers[B.id]!.splice(0)) answer(B); });
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(B.id), 2000);
    await waitFor(() => expect(listeners.has(B.id)).toBe(true), 2000);
    expect(useNotificationStore.getState().unreadOwner).toBe(B.id);
    expect(useNotificationStore.getState().unreadCount).toBe(0);
  });
});

describe('A → B (pending) → A on the inbox (B2)', { timeout: 30_000 }, () => {
  it('brings a1 and the count back without leaving the screen', async () => {
    await backend.signIn(A);
    await renderScreen(InboxWithBell);
    await waitFor(() => expect(getByText('NOTICE_A')).toBeTruthy(), 2000);
    await waitFor(() => expect(useNotificationStore.getState().unreadCount).toBe(1), 2000);

    usersMode[B.id] = 'hold';
    await backend.signIn(B);
    await waitFor(() => expect(heldUsers[B.id]!.length).toBeGreaterThan(0), 2000);
    await waitFor(() => expect(useNotificationStore.getState().notifications).toEqual([]), 2000);

    await backend.signIn(A);
    expect(await sessionUser()).toBe(A.id);
    await waitFor(() => expect(getByText('NOTICE_A')).toBeTruthy(), 3000);
    await waitFor(() => expect(useNotificationStore.getState().unreadCount).toBe(1), 3000);
    const s = useNotificationStore.getState();
    expect(s.unreadOwner).toBe(A.id);
    expect(s.notifications.map((n) => n.id)).toEqual(['a1']);
    expect(listeners.has(A.id)).toBe(true);

    // B's row, late, changes nothing.
    await act(async () => { for (const answer of heldUsers[B.id]!.splice(0)) answer(B); });
    await flush();
    expect(useAuthStore.getState().user?.id).toBe(A.id);
    expect(useNotificationStore.getState().notifications.map((n) => n.id)).toEqual(['a1']);
  });
});

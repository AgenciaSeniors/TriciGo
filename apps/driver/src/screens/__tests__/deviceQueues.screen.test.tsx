// ============================================================
// Two queues on the same phone: chat messages (TG-471) and tickets and ratings
// (TG-334). Both listen to the connection, the account and its deletion.
// ============================================================
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { authService, initOfflineQueue, setOnlineStatus } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { AppProviders } from '@/providers/app-providers';

const net = vi.hoisted(() => ({ listeners: new Set<(state: object) => void>() }));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    configure: vi.fn(),
    refresh: vi.fn(async () => ({})),
    addEventListener: (tell: (state: object) => void) => { net.listeners.add(tell); return () => net.listeners.delete(tell); },
  },
}));
vi.mock('posthog-react-native', () => ({ PostHogProvider: () => null, usePostHog: () => null }));
vi.mock('@/hooks/useAuth', () => ({ useAuthInit: vi.fn() }));
vi.mock('@/hooks/useNotifications', () => ({ useNotificationSetup: vi.fn() }));

const ME = '11111111-1111-4111-8111-111111111473';
const RIDE = '33333333-3333-4333-8333-333333333473';
const user = { id: ME, phone: '+5350000473', full_name: 'Persona Prueba', role: 'driver', level: 'bronce', is_active: true };
let sent: string[];
let backend: FakeSupabase;

beforeEach(async () => {
  sent = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn(user);
  useAuthStore.setState({ user: user as never });
});

describe('Driver app: chat messages next to tickets and ratings', () => {
  const OTHER = '22222222-2222-4222-8222-222222222472';
  const message = (senderId: string, body: string) => [
    `@tricigo/chat_outgoing_queue:${senderId}:${RIDE}:local-${body}`,
    JSON.stringify({ localId: `local-${body}`, rideId: RIDE, senderId, body, queuedAt: 1 }),
  ] as [string, string];
  const ticket = (user_id: string, subject: string, n: number) => ({
    id: `kept-${n}`, action: 'support.createTicket', timestamp: Date.now(), retries: 0,
    params: [{ id: `c7320000-0000-4000-8000-00000000000${n}`, user_id, category: 'other', subject }],
  });
  const tickets = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/support_tickets')).map((r) => (r.body as { subject: string }).subject);
  const kept = async () => (await AsyncStorage.multiGet(await AsyncStorage.getAllKeys())).flat().join('\n');
  const network = (up: boolean) => act(async () => { net.listeners.forEach((tell) => tell({ type: 'wifi', isConnected: true, isInternetReachable: up })); });
  const enter = async (id: string | null) => {
    if (id) await backend.signIn({ ...user, id });
    else await authService.signOut();
    await act(async () => { useAuthStore.setState({ user: (id ? { ...user, id } : null) as never }); });
  };
  const settle = () => act(async () => { await new Promise((done) => { setTimeout(done, 300); }); });

  beforeEach(async () => {
    backend.onPath('/auth/v1/logout', () => new Response(null, { status: 204 }));
    backend.onFunction('delete-account', () => json({ success: true }));
    backend.onPath('/rest/v1/support_tickets', (req) => json({ ...(req.body as object), status: 'open' }, { status: 201 }));
    // Everything was written offline, by two accounts on this phone.
    setOnlineStatus(false);
    await AsyncStorage.multiSet([message(ME, 'mio'), message(OTHER, 'ajeno')]);
    await AsyncStorage.setItem('@tricigo/offline-queue', JSON.stringify([ticket(ME, 'mi-ticket', 1), ticket(OTHER, 'otro-ticket', 2)]));
    await act(async () => { await initOfflineQueue(AsyncStorage); });
  });
  async function openOffline() {
    // The message is tried once on opening, whatever the phone says.
    backend.onPath('/rest/v1/ride_messages', () => { throw new TypeError('Network request failed'); });
    await renderScreen(() => <AppProviders>{null}</AppProviders>);
    await network(false);
    await settle();
    backend.onPath('/rest/v1/ride_messages', (req) => {
      sent.push((req.body as { body: string }).body);
      return json({ ...(req.body as object), id: `row-${sent.length}`, created_at: '2026-12-23T12:00:00Z', read_at: null }, { status: 201 });
    });
    expect(sent).toEqual([]);
    expect(tickets()).toEqual([]);
  }

  it('the connection comes back: each one sends its own, once', async () => {
    await openOffline();
    await network(true);
    await vi.waitFor(() => expect([sent, tickets()]).toEqual([['mio'], ['mi-ticket']]), 4000);
    await network(false);
    await network(true);
    await settle();
    expect([sent, tickets()]).toEqual([['mio'], ['mi-ticket']]);
    expect(await kept()).toMatch(/ajeno[\s\S]*otro-ticket|otro-ticket[\s\S]*ajeno/);
  });

  it('signing out sends nothing and loses nothing; each account sends its own when it is back', async () => {
    await openOffline();
    await enter(null);
    await network(true);
    await settle();
    expect([sent, tickets()]).toEqual([[], []]);
    await enter(OTHER);
    await vi.waitFor(() => expect([sent, tickets()]).toEqual([['ajeno'], ['otro-ticket']]), 4000);
    await enter(ME);
    await vi.waitFor(() => expect([sent, tickets()]).toEqual([['ajeno', 'mio'], ['otro-ticket', 'mi-ticket']]), 4000);
  });

  it('deleting the account takes both off the phone, and leaves those of another account', async () => {
    await openOffline();
    await authService.deleteAccount();
    await enter(null);
    await settle();
    const left = await kept();
    expect(left).not.toMatch(/mio|mi-ticket/);
    expect(left).toContain('ajeno');
    expect(left).toContain('otro-ticket');
    await network(true);
    await enter(OTHER);
    await vi.waitFor(() => expect([sent, tickets()]).toEqual([['ajeno'], ['otro-ticket']]), 4000);
  });
});

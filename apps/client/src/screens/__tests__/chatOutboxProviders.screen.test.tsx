// The queue of chat messages is sent from the app's providers, whatever the
// screen (TG-471): opening the app is enough for a waiting message to go out.
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { authService, initOfflineQueue, setOnlineStatus } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { AppProviders } from '@/providers/app-providers';

// Requires react-native from Node, outside the alias.
vi.mock('posthog-react-native', () => ({ PostHogProvider: ({ children }: { children: unknown }) => children, usePostHog: () => null }));
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'es' }] }));
// It requires expo-secure-store; the test signs in through the store.
vi.mock('@/hooks/useAuth', () => ({ useAuthInit: () => {} }));
// It requires expo-linking.
vi.mock('@/hooks/useDeepLinkHandler', () => ({ useDeepLinkHandler: () => {} }));

const ME = '11111111-1111-4111-8111-111111111472';
const RIDE = '33333333-3333-4333-8333-333333333472';
const KEY = `@tricigo/chat_outgoing_queue:${ME}:${RIDE}:local-1`;
const user = { id: ME, phone: '+5350000472', full_name: 'Persona Prueba', role: 'customer', level: 'bronce', is_active: true };
let sent: string[];
let backend: FakeSupabase;

beforeEach(async () => {
  sent = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [user]));
  backend.onPath('/rest/v1/ride_messages', (req) => {
    sent.push((req.body as { body: string }).body);
    return json({ ...(req.body as object), id: 'row-1', created_at: '2026-12-23T12:00:00Z', read_at: null }, { status: 201 });
  });
  await backend.signIn(user);
  useAuthStore.getState().setUser(user as never);
});

it('opening the app sends the message that was waiting', async () => {
  await AsyncStorage.setItem(KEY, JSON.stringify({ localId: 'local-1', rideId: RIDE, senderId: ME, body: 'Ya llego', queuedAt: 1 }));
  await renderScreen(() => <AppProviders>{null}</AppProviders>);
  await vi.waitFor(() => expect(sent).toEqual(['Ya llego']), 8000);
  await vi.waitFor(async () => expect(await AsyncStorage.getItem(KEY)).toBeNull());
});

// The tickets and ratings written offline have a queue of their own (TG-334). Both listen to the
// connection, the account and its deletion, over the same storage.
describe('next to the queue of tickets and ratings', () => {
  const OTHER = '22222222-2222-4222-8222-222222222472';
  const listeners = new Set<(state: object) => void>();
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
  const network = (up: boolean) => act(async () => { listeners.forEach((tell) => tell({ type: 'wifi', isConnected: true, isInternetReachable: up })); });
  const enter = async (id: string | null) => {
    if (id) await backend.signIn({ ...user, id });
    else await authService.signOut();
    await act(async () => { useAuthStore.setState({ user: (id ? { ...user, id } : null) as never }); });
  };
  const settle = () => act(async () => { await new Promise((done) => { setTimeout(done, 300); }); });

  beforeEach(async () => {
    listeners.clear();
    vi.mocked(NetInfo.addEventListener).mockImplementation(((tell: (state: object) => void) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    }) as never);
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
    // Nor whom they talked to in La Parada (TG-38), though nobody opened it.
    const character = (id: string) => `@tricigo/rider_assistant_character:${id}`;
    await AsyncStorage.multiSet([[character(ME), 'nena'], [character(OTHER), 'yoel']]);
    await openOffline();
    await authService.deleteAccount();
    await enter(null);
    await settle();
    const left = await kept();
    expect(left).not.toMatch(/mio|mi-ticket/);
    expect(left).toContain('ajeno');
    expect(left).toContain('otro-ticket');
    expect([await AsyncStorage.getItem(character(ME)), await AsyncStorage.getItem(character(OTHER))]).toEqual([null, 'yoel']);
    await network(true);
    await enter(OTHER);
    await vi.waitFor(() => expect([sent, tickets()]).toEqual([['ajeno'], ['otro-ticket']]), 4000);
  });
});

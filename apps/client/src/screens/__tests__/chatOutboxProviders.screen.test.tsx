// The queue of chat messages is sent from the app's providers, whatever the
// screen (TG-471): opening the app is enough for a waiting message to go out.
import { beforeEach, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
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

beforeEach(async () => {
  sent = [];
  const backend = installFakeSupabase();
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

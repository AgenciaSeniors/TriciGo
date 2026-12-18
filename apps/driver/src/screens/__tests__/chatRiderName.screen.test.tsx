// ============================================================
// Driver chat: the passenger's name without a connection (TG-96 point 14).
//
// The chat asked again for the rider the trip screen already had. With no
// connection the header said "Pasajero" with a "?" for a picture.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chatService, rideService } from '@tricigo/api';
import { flush, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthInit } from '@/hooks/useAuth';
import { useAuthStore } from '@/stores/auth.store';
import ChatScreen from '../../../app/chat/[rideId]';

vi.mock('@react-native-community/netinfo', () => ({
  default: { configure: vi.fn(), refresh: vi.fn(async () => ({ isConnected: true })), addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: false })) },
}));
// useAuth imports it to point the session storage at SecureStore with a CommonJS require, which
// the stubs do not reach. The fake backend already holds the session in memory.
vi.mock('@/lib/authStorage', () => ({}));

const DRIVER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Conductor Prueba', role: 'driver' };
const RIDER_ID = '22222222-2222-4222-8222-222222222222';
const D = { ns: 'driver' };

let backend: FakeSupabase;
let offline: boolean;
let profilesDown: boolean;
// The service remembers riders for as long as the app lives: each test has its own ride.
let rideId: string;
let n = 0;

const noNetwork = () => { throw new TypeError('Network request failed'); };

beforeEach(async () => {
  offline = false;
  profilesDown = false;
  rideId = `33333333-3333-4333-8333-${String(++n).padStart(12, '0')}`;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => (offline ? noNetwork() : emptyRestResponse(req)));
  backend.onPath('/rest/v1/rides', (req) => (offline ? noNetwork() : restRowsResponse(req, [{ id: rideId, customer_id: RIDER_ID, status: 'accepted' }])));
  backend.onPath('/rest/v1/rpc/get_ride_party_profiles', (req) => {
    if (offline) return noNetwork();
    if (profilesDown) return json({ message: 'upstream unavailable' }, { status: 503 });
    return restRowsResponse(req, [{ rider_name: 'Yanet Pérez', rider_avatar_url: null, rider_rating: 4.8 }]);
  });
  vi.spyOn(chatService, 'subscribeToMessages').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'subscribeToTyping').mockReturnValue({ unsubscribe: vi.fn() } as never);
  useAuthStore.getState().setUser(DRIVER as never);
  await backend.signIn(DRIVER);
  setSearchParams({ rideId });
});

describe('driver chat: who the passenger is', () => {
  it('without a connection, it keeps the name the trip screen loaded', async () => {
    await rideService.getRideWithRider(rideId); // what the trip screen did when the ride opened
    offline = true;

    await renderScreen(ChatScreen);
    await flush();

    expect(screenText()).toContain('Yanet Pérez');
    expect(screenText()).not.toContain('?');
    // Block and report know who the passenger is, so they are still there.
    expect(queryAllButtons(tr('chat.safety_menu_title', D))).toHaveLength(1);
  });

  it('a later answer without the profile does not turn the name into "Pasajero"', async () => {
    await rideService.getRideWithRider(rideId);
    profilesDown = true;

    await renderScreen(ChatScreen);
    const asked = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/get_ride_contact_info')).length;
    await waitFor(() => expect(asked()).toBe(2));
    await flush();

    expect(screenText()).toContain('Yanet Pérez');
  });

  it('with a connection, it loads the name by itself as before', async () => {
    await renderScreen(ChatScreen);
    await waitFor(() => expect(screenText()).toContain('Yanet Pérez'));
  });

  it('never seen and no connection: "Pasajero" with a person, not a "?"', async () => {
    offline = true;
    await renderScreen(ChatScreen);
    await flush();
    expect(screenText()).toContain(tr('chat.rider', D));
    expect(screenText()).not.toContain('?');
  });
});

// Two drivers can use the same phone. The riders the service remembers are the account's that
// loaded them: after A signs out and B signs in, B's chat for one of A's rides shows nothing of
// A's passenger. The sign-out goes through the app's own auth listener (useAuthInit).
describe('driver chat: another account on the same phone', () => {
  const ACCOUNT_B = { id: '44444444-4444-4444-8444-444444444444', phone: '+5350000002', full_name: 'Otro Conductor', role: 'driver' };
  const RIDER_OF_A = { rider_name: 'Synthetic private rider A', rider_avatar_url: 'https://x.test/rider-a.jpg', rider_rating: 4.9 };
  let holdProfileOfA: Promise<void> | null;
  let rideVisibleToA: boolean;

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

  function AuthListener() {
    useAuthInit();
    return null;
  }

  async function signOutAndSignInAsB() {
    await backend.client.auth.signOut();
    await backend.signIn(ACCOUNT_B);
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(ACCOUNT_B.id));
  }

  beforeEach(async () => {
    holdProfileOfA = null;
    rideVisibleToA = true;
    const channel = { on: () => channel, subscribe: () => channel };
    vi.spyOn(backend.client, 'channel').mockReturnValue(channel as never);
    vi.spyOn(backend.client, 'removeChannel').mockResolvedValue('ok');
    backend.onPath('/auth/v1/logout', () => new Response(null, { status: 204 }));
    backend.onPath('/rest/v1/users', (req) => {
      const account = [DRIVER, ACCOUNT_B].find((a) => a.id === accountOf(req));
      return restRowsResponse(req, account ? [account] : []);
    });
    // Row-level security: the ride and its passenger are A's, B reads nothing.
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(
      req,
      accountOf(req) === DRIVER.id && rideVisibleToA ? [{ id: rideId, customer_id: RIDER_ID, status: 'accepted' }] : [],
    ));
    backend.onPath('/rest/v1/rpc/get_ride_party_profiles', async (req) => {
      if (accountOf(req) !== DRIVER.id) return restRowsResponse(req, []);
      if (holdProfileOfA) await holdProfileOfA;
      return restRowsResponse(req, [RIDER_OF_A]);
    });
    await renderScreen(AuthListener);
    await flush();
  });

  it("after A signs out and B signs in, B's chat for A's ride shows nothing of A's passenger", async () => {
    await rideService.getRideWithRider(rideId); // A's trip screen

    await signOutAndSignInAsB();
    await renderScreen(ChatScreen);
    const askedAsB = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/rides') && accountOf(r) === ACCOUNT_B.id).length;
    await waitFor(() => expect(askedAsB()).toBeGreaterThan(0));
    await flush();

    expect(screenText()).not.toContain(RIDER_OF_A.rider_name);
    expect(screenText()).toContain(tr('chat.rider', D));
    expect(document.querySelector(`img[src="${RIDER_OF_A.rider_avatar_url}"]`)).toBeNull();
    expect(queryAllButtons(tr('chat.safety_menu_title', D))).toHaveLength(0);
    // The sign-out emptied them: A's rider is not kept in memory for anyone.
    expect(rideService.getKnownRider(rideId, DRIVER.id)).toBeNull();
  });

  it("A's answer that arrives after B signed in does not reach B's chat", async () => {
    let release!: () => void;
    holdProfileOfA = new Promise<void>((resolve) => { release = resolve; });
    const pending = rideService.getRideWithRider(rideId); // A's trip screen, its answer still on the way
    await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/rpc/get_ride_party_profiles'))).toBe(true));

    await signOutAndSignInAsB();
    release();
    expect((await pending)?.rider_name).toBe(RIDER_OF_A.rider_name); // A's answer did arrive

    await renderScreen(ChatScreen);
    await flush();

    expect(screenText()).not.toContain(RIDER_OF_A.rider_name);
    expect(rideService.getKnownRider(rideId, ACCOUNT_B.id)).toBeNull();
    expect(rideService.getKnownRider(rideId, DRIVER.id)).toBeNull();
  });

  it('when the server answers that this account no longer sees the ride, the name goes', async () => {
    await rideService.getRideWithRider(rideId);
    rideVisibleToA = false;

    await renderScreen(ChatScreen);
    const asked = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/rides')).length;
    await waitFor(() => expect(asked()).toBe(2));
    await flush();

    expect(screenText()).not.toContain(RIDER_OF_A.rider_name);
    expect(screenText()).toContain(tr('chat.rider', D));
  });
});

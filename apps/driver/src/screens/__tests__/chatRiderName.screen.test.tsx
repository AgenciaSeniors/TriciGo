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
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import ChatScreen from '../../../app/chat/[rideId]';

vi.mock('@react-native-community/netinfo', () => ({
  default: { addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: false })) },
}));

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

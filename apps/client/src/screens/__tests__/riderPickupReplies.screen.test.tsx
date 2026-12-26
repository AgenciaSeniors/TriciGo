import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatService } from '@tricigo/api';
import { i18n } from '@tricigo/i18n';
import { queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import type { Ride, RideStatus, User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import ChatScreen from '../../../app/chat/[rideId]';

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: () => () => undefined,
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
  },
}));

const rider = { id: '11111111-1111-4111-8111-111111111043', role: 'customer' };
const chatId = '33333333-3333-4333-8333-333333333043';

let backend: FakeSupabase;
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', req => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(0));
  vi.spyOn(chatService, 'subscribeToMessages').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'subscribeToTyping').mockReturnValue({ unsubscribe: vi.fn() } as never);
  await backend.signIn(rider);
  useAuthStore.getState().setUser(rider as User);
  setSearchParams({ rideId: chatId });
});

afterEach(() => { vi.restoreAllMocks(); });

function activeTrip(status: RideStatus, id = chatId) {
  useRideStore.setState({ activeRide: { id, status } as Ride, rideWithDriver: null });
}

function checkReplies(stage: 'pickup' | 'underway' | 'closed') {
  const count = (key: string) => {
    const label = String(i18n.t('chat.quick_' + key, { ns: 'rider' }));
    return queryAllButtons(label).length;
  };
  expect(count('thank_you')).toBe(stage === 'closed' ? 0 : 1);
  for (const key of ['five_more_min', 'on_my_way', 'wait_please']) {
    expect(count(key), key).toBe(stage === 'pickup' ? 1 : 0);
  }
}

describe.each(['es', 'en', 'pt'])('R8-08 rider chat in %s', language => {
  it('drops pickup replies as the active trip starts without reopening the chat', async () => {
    await i18n.changeLanguage(language);
    activeTrip('arrived_at_pickup');
    await renderScreen(ChatScreen);
    checkReplies('pickup');
    for (const status of ['in_progress', 'arrived_at_destination', 'completed'] as const) {
      await act(async () => activeTrip(status));
      checkReplies(status === 'completed' ? 'closed' : 'underway');
    }
  });

  it('uses the notified trip after lookup even if a different trip is waiting for pickup', async () => {
    await i18n.changeLanguage(language);
    activeTrip('accepted', '22222222-2222-4222-8222-222222222043');
    backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [{ id: chatId, status: 'in_progress' }]));
    await renderScreen(ChatScreen);
    await waitFor(() => checkReplies('underway'));
    const lookup = backend.requests.find(req => req.path.startsWith('/rest/v1/rides?'));
    expect(lookup?.path).toContain('id=eq.' + chatId);
  });
});

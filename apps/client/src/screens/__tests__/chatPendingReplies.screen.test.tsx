import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { chatService } from '@tricigo/api';
import { flush, getButton, press, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import ChatScreen from '../../../app/chat/[rideId]';

// Observe the callback while retaining the real bar and its translated buttons.
const bar = vi.hoisted(() => ({ press: (_label: string, _key: string) => {} }));
vi.mock('@tricigo/ui/QuickReplyBar', async original => {
  const ui = await original<typeof import('@tricigo/ui/QuickReplyBar')>();
  return {
    QuickReplyBar: (props: React.ComponentProps<typeof ui.QuickReplyBar>) => {
      bar.press = props.onPress;
      return <ui.QuickReplyBar {...props} />;
    },
  };
});

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: (listener: (state: { isConnected: boolean }) => void) => {
      listener({ isConnected: true });
      return () => undefined;
    },
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
  },
}));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111158',
  phone: '+5350000158',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;
const RIDE_ID = '33333333-3333-4333-8333-333333333158';

const OTHER = '33333333-3333-4333-8333-333333333449';
let backend: FakeSupabase;
let sentBodies: string[];

beforeEach(async () => {
  sentBodies = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(0));
  backend.onPath('/rest/v1/ride_messages', (req) => {
    if (req.method !== 'POST') return restRowsResponse(req, []);
    const body = (req.body as { body: string }).body;
    sentBodies.push(body);
    return json(
      { id: '77777777-7777-4777-8777-000000000158', ride_id: RIDE_ID, sender_id: RIDER.id, body, created_at: new Date().toISOString(), read_at: null },
      { status: 201 },
    );
  });
  vi.spyOn(chatService, 'subscribeToMessages').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'subscribeToTyping').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'broadcastTyping').mockImplementation(() => undefined as never);
  useAuthStore.getState().setUser(RIDER as never);
  useRideStore.setState({ rideWithDriver: null, activeRide: { id: RIDE_ID, status: 'accepted' } as never });
  await backend.signIn(RIDER);
  setSearchParams({ rideId: OTHER });
});

afterEach(async () => {
  await i18n.changeLanguage('es');
});

const pickup = ['five_more_min', 'on_my_way', 'wait_please'];
const thanks = 'thank_you';
const label = (key: string) => String(i18n.t('chat.quick_' + key, { ns: 'rider' }));
const visible = () => [...pickup, thanks].filter(key => queryAllButtons(label(key)).length > 0);

async function openPending() {
  let resolve!: (response: Response) => void;
  const held = new Promise<Response>(finish => { resolve = finish; });
  backend.onPath('/rest/v1/rides', () => held);
  await renderScreen(ChatScreen);
  await waitFor(() => expect(backend.requests.some(req =>
    req.path.startsWith('/rest/v1/rides?') && new URLSearchParams(req.path.split('?')[1]).get('id') === 'eq.' + OTHER,
  )).toBe(true));
  return async (response: Response) => {
    await act(async () => { resolve(response); });
    await flush();
  };
}

describe.each(['es', 'en', 'pt'])('notification chat in %s', lng => {
  it.each(['accepted', 'in_progress', 'completed'])('waits for the correct ride before showing pickup chips (%s)', async status => {
    await i18n.changeLanguage(lng);
    const finish = await openPending();
    expect.soft(visible()).toEqual([thanks]);
    expect(document.querySelector('input, textarea')).not.toBeNull();
    await finish(json({ id: OTHER, status }));
    const expected = status === 'accepted' ? [...pickup, thanks] : status === 'completed' ? [] : [thanks];
    await waitFor(() => expect(visible()).toEqual(expected));
    expect(document.querySelector('input, textarea') === null).toBe(status === 'completed');
    expect(sentBodies).toEqual([]);
  });
});

it.each([404, 503])('keeps only the neutral reply on a missing or failed first read (%s)', async status => {
  const finish = await openPending();
  await finish(status === 404 ? json(null) : json({ message: 'Offline' }, { status }));
  expect(visible()).toEqual([thanks]);
  await press(getButton(label(thanks)));
  await waitFor(() => expect(sentBodies).toEqual(['¡Gracias!']));
});

it('ignores unknown keys and a pickup tap retained after the ride starts', async () => {
  const finish = await openPending();
  await finish(json({ id: OTHER, status: 'arrived_at_pickup' }));
  await waitFor(() => expect(visible()).toEqual([...pickup, thanks]));
  const oldTap = bar.press;
  await act(async () => {
    useRideStore.setState({ activeRide: { id: OTHER, status: 'arrived_at_destination' } as never });
  });
  expect(visible()).toEqual([thanks]);
  await act(async () => {
    await oldTap('Ya salgo', 'on_my_way');
    await bar.press('Removed', 'no_such_key');
  });
  await flush();
  expect(sentBodies).toEqual([]);
});

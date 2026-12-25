// ============================================================
// Driver app messages written without a connection (TG-471).
//
// The queue lived in the chat: a message written without signal went out only
// when the person opened the chat again, was not seen on reopening it, and was
// stored only after the first request failed. The app now sends it from any
// screen, stores it first, and says it when the server will never take it.
//
// The outbox hook, the chat screen, the queue and chatService are the real ones,
// over the fake backend. NetInfo and AppState are the test's.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import Toast from 'react-native-toast-message';
import { router } from 'expo-router';
import { chatService } from '@tricigo/api';
import { flush, getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useChatOutbox } from '@/hooks/useChatOutbox';
import ChatScreen from '../../../app/chat/[rideId]';

type Net = { isConnected: boolean; isInternetReachable: boolean | null };
const net = vi.hoisted(() => ({ listeners: new Set<(state: Net) => void>() }));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: (listener: (state: Net) => void) => {
      net.listeners.add(listener);
      return () => net.listeners.delete(listener);
    },
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
    configure: () => {},
    refresh: async () => ({}),
  },
}));

const QUEUE_KEY = '@tricigo/chat_outgoing_queue';
const RIDE_ID = '33333333-3333-4333-8333-333333333471';
const person = (n: number) => ({
  id: `${n}${n}${n}${n}${n}${n}${n}${n}-1111-4111-8111-111111111471`, phone: `+535000047${n}`, full_name: 'Persona Prueba',
  role: 'driver', level: 'bronce', is_active: true, email: null, avatar_url: null,
});
const ME = person(1);
const OTHER = person(2);
const NS = { ns: 'driver' };

const waiting = (localId: string, body: string, queuedAt = 1, senderId = ME.id, rideId = RIDE_ID) =>
  ({ localId, rideId, senderId, body, queuedAt });
const keyOf = (m: ReturnType<typeof waiting>) => `${QUEUE_KEY}:${m.senderId}:${m.rideId}:${m.localId}`;
const store = (...items: ReturnType<typeof waiting>[]) =>
  AsyncStorage.multiSet(items.map((m) => [keyOf(m), JSON.stringify(m)]));
const stored = async () => (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(`${QUEUE_KEY}:`));

let backend: FakeSupabase;
let sent: string[];
let answer: (req: FakeRequest) => Response | Promise<Response>;
/** What the server says of the ride: its status, or null when it is not this person's. */
let rideStatus: string | null;
let foreground: ((state: string) => void)[];

const saved = (req: FakeRequest) => json({
  ...(req.body as object), id: `77777777-7777-4777-8777-${String(sent.length).padStart(12, '0')}`, created_at: new Date().toISOString(), read_at: null,
}, { status: 201 });
const unavailable = () => json({ message: 'upstream unavailable' }, { status: 503 });
const chatClosed = () => json({ code: 'P0001', message: 'El chat de este viaje ya se cerró.', details: 'chat_closed' }, { status: 400 });

function network(isConnected: boolean, isInternetReachable: boolean | null = isConnected) {
  for (const listener of [...net.listeners]) listener({ isConnected, isInternetReachable });
}

/** What AppProviders mounts next to every screen; the chat is not open. */
function App() {
  useChatOutbox();
  return null;
}

beforeEach(async () => {
  sent = [];
  answer = saved;
  rideStatus = 'completed';
  foreground = [];
  network(true);
  vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (state: string) => void) => {
    foreground.push(fn);
    return { remove: () => { foreground = foreground.filter((f) => f !== fn); } };
  }) as never);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(0));
  backend.onPath('/rest/v1/rpc/_ride_context_for_caller', () => json(rideStatus ? [{ caller_role: 'driver', ride_status: rideStatus, other_user_id: OTHER.id }] : []));
  backend.onPath('/rest/v1/ride_messages', (req) => {
    if (req.method !== 'POST') return restRowsResponse(req, []);
    sent.push((req.body as { body: string }).body);
    return answer(req);
  });
  vi.spyOn(chatService, 'subscribeToMessages').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'subscribeToTyping').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'broadcastTyping').mockImplementation(() => undefined as never);
  useAuthStore.getState().setUser(ME as never);
  await backend.signIn(ME);
  setSearchParams({ rideId: RIDE_ID });
});

describe('Driver app: a message goes out with the chat closed', () => {
  it('when the app starts with a session', async () => {
    await store(waiting('a', 'Ya llego'), waiting('b', 'Espérame', 2));
    await renderScreen(App);
    await vi.waitFor(async () => expect(await stored()).toEqual([]));
    expect(sent).toEqual(['Ya llego', 'Espérame']);
  });

  it('when the connection returns, and not on each check while it is away', async () => {
    await renderScreen(App);
    network(false);
    await store(waiting('a', 'Ya llego'));
    for (let i = 0; i < 3; i++) {
      network(true, null); // NetInfo asks again whether there is internet
      network(true, false);
    }
    await flush();
    expect(sent).toEqual([]);

    network(true);
    await vi.waitFor(async () => expect(await stored()).toEqual([]));
    expect(sent).toEqual(['Ya llego']);
  });

  it('when the app comes back to the front', async () => {
    await renderScreen(App);
    await store(waiting('a', 'Ya llego'));
    for (const listener of foreground) listener('active');
    await vi.waitFor(async () => expect(await stored()).toEqual([]));
    expect(sent).toEqual(['Ya llego']);
  });

  it('only for the account that is signed in: the other one keeps its message', async () => {
    const theirs = waiting('theirs', 'De la otra cuenta', 1, OTHER.id);
    await store(theirs, waiting('a', 'Mío', 2));
    await renderScreen(App);
    await vi.waitFor(async () => expect(await stored()).toEqual([keyOf(theirs)]));
    expect(sent).toEqual(['Mío']);

    // The other person signs in on this phone: nothing else is needed.
    await backend.signIn(OTHER);
    await act(async () => useAuthStore.getState().setUser(OTHER as never));
    await vi.waitFor(async () => expect(await stored()).toEqual([]));
    expect(sent).toEqual(['Mío', 'De la otra cuenta']);
  });
});

describe('Driver app: the chat shows what waits', () => {
  it('on opening it, with its mark, until the message goes out', async () => {
    answer = unavailable;
    await store(waiting('a', 'Ya llego'), waiting('other-ride', 'De otro viaje', 2, ME.id, '44444444-4444-4444-8444-444444444471'),
      waiting('theirs', 'De la otra cuenta', 3, OTHER.id));
    await renderScreen(App);
    await renderScreen(ChatScreen);
    await waitFor(() => expect(screenText()).toContain('Ya llego'));
    await flush();
    expect(document.body.innerHTML).toContain(tr('chat.message_queued', NS));
    expect(screenText()).not.toContain('De otro viaje');
    expect(screenText()).not.toContain('De la otra cuenta');

    answer = saved;
    network(false);
    network(true);
    await waitFor(() => expect(document.body.innerHTML).not.toContain(tr('chat.message_queued', NS)));
    expect(screenText().split('Ya llego')).toHaveLength(2); // one bubble
  });

  it('a message is on the phone before its first request', async () => {
    let onPhone: string[] | undefined;
    answer = async (req) => { onPhone = await stored(); return saved(req); };
    await renderScreen(App);
    await renderScreen(ChatScreen);
    await typeInto(getField(tr('chat.input_placeholder', NS)), 'Ya llego');
    await press(getButton('Enviar mensaje'));
    await vi.waitFor(() => expect(sent).toEqual(['Ya llego']));
    expect(onPhone).toHaveLength(1);
    await vi.waitFor(async () => expect(await stored()).toEqual([]));
  });
});

describe('Driver app: a message the server will never take', () => {
  it('with the chat closed, says it and leads to the chat', async () => {
    answer = chatClosed;
    await store(waiting('a', 'Ya llego'));
    await renderScreen(App);
    await vi.waitFor(() => expect(Toast.show).toHaveBeenCalledTimes(1));
    expect(await stored()).toEqual([]);
    const notice = vi.mocked(Toast.show).mock.calls[0]![0];
    expect(notice).toMatchObject({
      type: 'error',
      text1: tr('chat.not_sent', { ...NS, message: 'Ya llego' }),
      text2: tr('chat.not_sent_closed', NS),
      autoHide: false,
    });
    notice.onPress!();
    expect(Toast.hide).toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith(`/chat/${RIDE_ID}`);
    notice.onHide!();
  });

  it('several of them are one notice, which goes away with the account', async () => {
    answer = chatClosed;
    await store(waiting('a', 'Ya llego'), waiting('b', 'Espérame', 2, ME.id, '44444444-4444-4444-8444-444444444471'));
    await renderScreen(App);
    await vi.waitFor(() => expect(Toast.show).toHaveBeenCalledTimes(2));
    expect(vi.mocked(Toast.show).mock.calls[1]![0].text1).toBe('Puede que no se hayan enviado 2 mensajes');

    vi.mocked(Toast.hide).mockClear();
    await act(async () => useAuthStore.getState().setUser(null));
    expect(Toast.hide).toHaveBeenCalled();
  });

  it('with the chat open, the chat says it and takes the bubble away', async () => {
    answer = unavailable;
    await store(waiting('a', 'Ya llego'));
    await renderScreen(App);
    await renderScreen(ChatScreen);
    await waitFor(() => expect(screenText()).toContain('Ya llego'));
    await flush();
    answer = chatClosed;
    network(false);
    network(true);
    await waitFor(() => expect(screenText()).not.toContain('Ya llego'));
    expect(vi.mocked(Toast.show).mock.calls.map(([t]) => t.text1)).toEqual(['El chat de este viaje ya se cerró.']);
  });

  describe('released by silence: the ride comes back with a heartbeat (00686)', () => {
    // As on opening the app: nobody has loaded the profile or the trip yet.
    let beats: unknown[];
    let beat: () => Response;
    let profile: (req: FakeRequest) => Response;
    const giveBack = () => { rideStatus = 'accepted'; answer = saved; return json(null); };

    beforeEach(async () => {
      expect(useDriverStore.getState().profile).toBeNull();
      expect(useDriverRideStore.getState().activeTrip).toBeNull();
      beats = [];
      beat = giveBack;
      profile = (req) => restRowsResponse(req, [{ id: 'driver-1', user_id: ME.id }]);
      backend.onPath('/rest/v1/driver_profiles', (req) => profile(req));
      backend.onPath('/rest/v1/rpc/driver_heartbeat', (req) => { beats.push(req.body); return beat(); });
      answer = chatClosed;
      rideStatus = null;
      await store(waiting('a', 'Ya llego'));
    });
    const keys = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/ride_messages') && r.method === 'POST')
      .map((r) => (r.body as { client_key: string }).client_key);
    const again = () => { network(false); network(true); };

    it('and the message goes out', async () => {
      await renderScreen(App);
      await vi.waitFor(async () => expect(await stored()).toEqual([]));
      expect(beats).toEqual([{ p_driver_id: 'driver-1' }]);
      expect(sent).toEqual(['Ya llego', 'Ya llego']);
      expect(Toast.show).not.toHaveBeenCalled();
    });

    it.each([
      ['the heartbeat', () => { beat = unavailable; }, () => { beat = giveBack; }],
      ['a read of the driver that comes back empty', () => { profile = emptyRestResponse; }, () => { profile = (req) => restRowsResponse(req, [{ id: 'driver-1' }]); }],
      ['the reading of the driver', () => { profile = unavailable; }, () => { profile = (req) => restRowsResponse(req, [{ id: 'driver-1' }]); }],
    ])('with %s failing the message stays, and goes out once later under the same key', async (_, fail, recover) => {
      fail();
      await renderScreen(App);
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      await flush();
      again();
      await vi.waitFor(() => expect(sent).toHaveLength(2));
      await flush();
      expect(await stored()).toHaveLength(1);
      expect(Toast.show).not.toHaveBeenCalled();

      recover();
      again();
      await vi.waitFor(async () => expect(await stored()).toEqual([]));
      expect(answer).toBe(saved);
      expect(new Set(keys())).toEqual(new Set(['a']));
      const total = sent.length;
      again();
      await flush();
      expect(sent).toHaveLength(total);
      expect(Toast.show).not.toHaveBeenCalled();
    });

    it('when somebody else has it now, the message is not sent and the app says it', async () => {
      beat = () => json(null);
      let became = 'waiting';
      backend.onPath('/rest/v1/rpc/get_left_ride_state', () => json(became));
      await renderScreen(App);
      // The heartbeat says yes also when the ride did not come back with it: a later one can.
      for (let n = 1; n <= 4; n++) {
        await vi.waitFor(() => expect(beats).toHaveLength(n));
        await flush();
        expect(await stored()).toHaveLength(1);
        if (n < 4) again();
      }
      expect(Toast.show).not.toHaveBeenCalled();
      became = 'taken';
      again();
      await vi.waitFor(() => expect(Toast.show).toHaveBeenCalledTimes(1));
      expect(await stored()).toEqual([]);
      expect(answer).toBe(chatClosed);
    });
  });
});

// ============================================================
// Rider chat (app/chat/[rideId].tsx): the mark next to my own message says
// where it is (TG-113).
//
// useChat adds an optimistic copy with `_pending: true` and keeps the flag
// while the message waits in the offline queue, but the screen read only
// read_at: a message that never left the phone showed the "sent" check. Now it
// shows a clock and says "En cola", and the check comes when the server row
// replaces the copy, after the queue drains.
//
// The screen, useChat and chatService are the real ones, over the fake
// backend. Only the realtime channels (they need a socket) and NetInfo (so the
// test can bring the network back) are replaced.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chatService, setOnlineStatus } from '@tricigo/api';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { OfflineBanner } from '@/components/OfflineBanner';
import { useChatOutbox } from '@/hooks/useChatOutbox';
import ChatScreen from '../../../app/chat/[rideId]';

// NetInfo: the outbox sends the queue when the connection returns.
const net = vi.hoisted(() => ({ listeners: new Set<(state: { isConnected: boolean; isInternetReachable: boolean }) => void>() }));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: (listener: (state: { isConnected: boolean; isInternetReachable: boolean }) => void) => {
      net.listeners.add(listener);
      listener({ isConnected: true, isInternetReachable: true });
      return () => net.listeners.delete(listener);
    },
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
    configure: () => {},
    refresh: async () => ({}),
  },
}));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const R = { ns: 'rider' };

let backend: FakeSupabase;
/** What GET /ride_messages answers (the poll and the first load). */
let serverMessages: Record<string, unknown>[];
/** How POST /ride_messages answers: `null` = the network is down. */
let insertAnswer: ((req: FakeRequest) => Response) | null;

function serverRow(body: string, extra: Record<string, unknown> = {}) {
  return {
    id: '77777777-7777-4777-8777-000000000001',
    ride_id: RIDE_ID,
    sender_id: RIDER.id,
    body,
    created_at: new Date().toISOString(),
    read_at: null,
    ...extra,
  };
}

/** What AppProviders mounts next to every screen. */
function Outbox() {
  useChatOutbox();
  return null;
}

beforeEach(async () => {
  serverMessages = [];
  insertAnswer = null;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(0));
  backend.onPath('/rest/v1/ride_messages', (req) => {
    if (req.method !== 'POST') return restRowsResponse(req, serverMessages);
    // A 503 is not one of the final answers (chat closed, too long): the hook queues it.
    if (!insertAnswer) return json({ message: 'upstream unavailable' }, { status: 503 });
    return insertAnswer(req);
  });
  vi.spyOn(chatService, 'subscribeToMessages').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'subscribeToTyping').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'broadcastTyping').mockImplementation(() => undefined as never);
  useAuthStore.getState().setUser(RIDER as never);
  useRideStore.setState({ activeRide: { id: RIDE_ID, status: 'accepted' } as never });
  await backend.signIn(RIDER);
  setSearchParams({ rideId: RIDE_ID });
});

/** The rows of my message: one accessible element each, whose label is what a screen reader says. */
function myMessageRows(body: string): HTMLElement[] {
  const prefix = tr('a11y.message_from_you', { message: body });
  return Array.from(document.querySelectorAll<HTMLElement>('[aria-label]')).filter((el) =>
    (el.getAttribute('aria-label') ?? '').startsWith(prefix),
  );
}

function myMessageRow(body: string): HTMLElement {
  const [row] = myMessageRows(body);
  if (!row) throw new Error(`no row for "${body}"`);
  return row;
}

function markOf(row: HTMLElement): string | null {
  return row.querySelector('[data-icon]')?.getAttribute('data-icon') ?? null;
}

async function sendFromTheComposer(body: string) {
  await renderScreen(Outbox);
  await renderScreen(ChatScreen);
  await typeInto(getField(tr('chat.placeholder', R)), body);
  await press(getButton(tr('chat.send', R)));
}

describe('rider chat: the state of my message', () => {
  it('a message that could not leave the phone shows a clock and says "En cola", not "Enviado"', async () => {
    await sendFromTheComposer('Estoy en la esquina');

    const row = await waitFor(() => myMessageRow('Estoy en la esquina'));
    expect(markOf(row)).toBe('Ionicons:time-outline');
    expect(row.getAttribute('aria-label')).toBe(
      `${tr('a11y.message_from_you', { message: 'Estoy en la esquina' })}. ${tr('chat.message_queued', R)}`,
    );
    expect(row.getAttribute('aria-label')).not.toContain(tr('chat.message_sent', R));
  });

  it('when the network comes back and the queue drains, the clock turns into the "sent" check', async () => {
    await sendFromTheComposer('Estoy en la esquina');
    await waitFor(() => expect(markOf(myMessageRow('Estoy en la esquina'))).toBe('Ionicons:time-outline'));

    insertAnswer = (req) => json(serverRow((req.body as { body: string }).body), { status: 201 });
    for (const up of [false, true]) {
      for (const listener of [...net.listeners]) listener({ isConnected: up, isInternetReachable: up });
    }

    await waitFor(() => expect(markOf(myMessageRow('Estoy en la esquina'))).toBe('Ionicons:checkmark'));
    const row = myMessageRow('Estoy en la esquina');
    expect(row.getAttribute('aria-label')).toContain(tr('chat.message_sent', R));
    expect(row.getAttribute('aria-label')).not.toContain(tr('chat.message_queued', R));
    // One bubble: the server row replaced the local copy.
    expect(myMessageRows('Estoy en la esquina')).toHaveLength(1);
  });

  it('a message the server took at once shows the "sent" check', async () => {
    insertAnswer = (req) => json(serverRow((req.body as { body: string }).body), { status: 201 });
    await sendFromTheComposer('Ya salgo');

    await waitFor(() => expect(markOf(myMessageRow('Ya salgo'))).toBe('Ionicons:checkmark'));
    expect(myMessageRow('Ya salgo').getAttribute('aria-label')).toContain(tr('chat.message_sent', R));
  });

  it('a message the driver read shows the double check and says "Leído"', async () => {
    serverMessages = [serverRow('Ya salgo', { read_at: new Date().toISOString() })];
    await renderScreen(ChatScreen);

    const row = await waitFor(() => myMessageRow('Ya salgo'));
    expect(markOf(row)).toBe('Ionicons:checkmark-done');
    expect(row.getAttribute('aria-label')).toContain(tr('chat.message_read', R));
  });

  // TG-471 (P25): the chat added a red strip under the app's own notice.
  it('without a connection there is one notice, the one above every screen', async () => {
    setOnlineStatus(false);
    try {
      await renderScreen(OfflineBanner);
      await sendFromTheComposer('Estoy en la esquina');
      await waitFor(() => expect(markOf(myMessageRow('Estoy en la esquina'))).toBe('Ionicons:time-outline'));
      for (const listener of [...net.listeners]) await act(async () => listener({ isConnected: false, isInternetReachable: false }));

      expect(screenText().match(/Sin conexión/g)).toHaveLength(1);
      expect(screenText()).toContain(tr('offline_banner.reconnecting'));
    } finally {
      setOnlineStatus(true);
    }
  });
});

// ============================================================
// Driver chat (app/chat/[rideId].tsx): the state of my message (TG-113).
//
// useChat keeps `_pending: true` on a message that has not left the phone
// (sending, or waiting in the offline queue), but ChatBubble only knew
// `isRead`: such a message showed the "sent" check. It now shows a clock and
// says "En cola" until the server row replaces it.
//
// The screen, useChat and chatService are the real ones, over the fake
// backend. Only the realtime channels (they need a socket) and NetInfo (so the
// test can bring the network back) are replaced.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chatService } from '@tricigo/api';
import { getButton, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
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
import ChatScreen from '../../../app/chat/[rideId]';

// NetInfo: the hook drains its queue when a listener hears "connected".
const net = vi.hoisted(() => ({ listeners: new Set<(state: { isConnected: boolean }) => void>() }));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: (listener: (state: { isConnected: boolean }) => void) => {
      net.listeners.add(listener);
      listener({ isConnected: true });
      return () => net.listeners.delete(listener);
    },
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
  },
}));

const DRIVER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Conductor Prueba',
  role: 'driver',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const D = { ns: 'driver' };

let backend: FakeSupabase;
/** What GET /ride_messages answers (the poll and the first load). */
let serverMessages: Record<string, unknown>[];
/** How POST /ride_messages answers: `null` = the network is down. */
let insertAnswer: ((req: FakeRequest) => Response) | null;

let nextId = 1;
function serverRow(body: string, extra: Record<string, unknown> = {}) {
  return {
    id: `77777777-7777-4777-8777-${String(nextId++).padStart(12, '0')}`,
    ride_id: RIDE_ID,
    sender_id: DRIVER.id,
    body,
    created_at: new Date().toISOString(),
    read_at: null,
    ...extra,
  };
}

beforeEach(async () => {
  net.listeners.clear();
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
  useAuthStore.getState().setUser(DRIVER as never);
  await backend.signIn(DRIVER);
  setSearchParams({ rideId: RIDE_ID });
});

/** The delivery mark of my message: the element a screen reader reads, and the icon in it. */
function deliveryMark(label: string): string | null {
  const marks = document.querySelectorAll(`[aria-label="${label}"]`);
  if (marks.length !== 1) throw new Error(`expected one "${label}" mark, found ${marks.length}`);
  return marks[0]!.querySelector('[data-icon]')?.getAttribute('data-icon') ?? null;
}

async function sendFromTheComposer(body: string) {
  await renderScreen(ChatScreen);
  await typeInto(getField(tr('chat.input_placeholder', D)), body);
  await press(getButton('Enviar mensaje'));
}

describe('driver chat: the state of my message', () => {
  it('a message that could not leave the phone shows a clock and says "En cola", not "Enviado"', async () => {
    await sendFromTheComposer('Estoy llegando');

    await waitFor(() => expect(deliveryMark(tr('chat.message_queued', D))).toBe('Ionicons:time-outline'));
    expect(document.querySelectorAll(`[aria-label="${tr('chat.message_sent', D)}"]`)).toHaveLength(0);
  });

  it('when the network comes back and the queue drains, the clock turns into the "sent" check', async () => {
    await sendFromTheComposer('Estoy llegando');
    await waitFor(() => expect(deliveryMark(tr('chat.message_queued', D))).toBe('Ionicons:time-outline'));

    insertAnswer = (req) => json(serverRow((req.body as { body: string }).body), { status: 201 });
    for (const listener of [...net.listeners]) listener({ isConnected: true });

    await waitFor(() => expect(deliveryMark(tr('chat.message_sent', D))).toBe('Ionicons:checkmark'));
    // One own bubble: the server row replaced the local copy.
    expect(document.querySelectorAll(`[aria-label="${tr('chat.message_queued', D)}"]`)).toHaveLength(0);
  });

  it('a message the server took at once shows the "sent" check', async () => {
    insertAnswer = (req) => json(serverRow((req.body as { body: string }).body), { status: 201 });
    await sendFromTheComposer('Estoy en la puerta');

    await waitFor(() => expect(deliveryMark(tr('chat.message_sent', D))).toBe('Ionicons:checkmark'));
  });

  it('a message the rider read shows the double check and says "Leído"', async () => {
    serverMessages = [serverRow('Estoy en la puerta', { read_at: new Date().toISOString() })];
    await renderScreen(ChatScreen);

    await waitFor(() => expect(deliveryMark(tr('chat.message_read', D))).toBe('Ionicons:checkmark-done'));
  });
});

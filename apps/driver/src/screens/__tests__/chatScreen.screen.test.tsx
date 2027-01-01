// ============================================================
// Driver chat (app/chat/[rideId].tsx): the state of my message and the day
// separators (TG-113).
//
// 1. useChat keeps `_pending: true` on a message that has not left the phone
//    (sending, or waiting in the offline queue), but ChatBubble only knew
//    `isRead`: such a message showed the "sent" check. It now shows a clock
//    and says "En cola" until the server row replaces it.
// 2. The bubble times are Cuba time, but the separators used the phone's time
//    zone and a hardcoded "Hoy"/"Ayer". On a phone outside Cuba, a message sent
//    before midnight in Cuba landed under "Hoy". The separators now follow
//    Cuba's calendar day, in the app's language.
//
// The screen, useChat and chatService are the real ones, over the fake
// backend. Only the realtime channels (they need a socket) and NetInfo (so the
// test can bring the network back) are replaced.
// ============================================================

import { act } from 'react';
import { phoneSchemeStore } from '@/stores/theme.store';
import { useChatStore } from '@/stores/chat.store';
import { cubanDark, midnightEmberScreen } from '@tricigo/theme';
import { contrast, parseColor } from './support/nativewindColors';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { chatService } from '@tricigo/api';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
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
const RIDER_ID = '22222222-2222-4222-8222-222222222222';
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
  await renderScreen(Outbox);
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
    for (const up of [false, true]) {
      for (const listener of [...net.listeners]) listener({ isConnected: up, isInternetReachable: up });
    }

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

describe('driver chat: day separators follow Cuba\'s calendar', () => {
  // 2026-12-10 00:30 in Cuba (UTC−4 until 2027-11-07), 13:30 the same day on a phone in Tokyo.
  const NOW = new Date('2026-12-10T04:30:00Z');
  const LATE_LAST_NIGHT = '2026-12-10T03:50:00Z'; // Cuba: 9 Dec, 11:50 p. m. Tokyo: 10 Dec.
  const JUST_NOW = '2026-12-10T04:20:00Z'; // Cuba: 10 Dec, 12:20 a. m.
  const TWO_DAYS_AGO = '2026-12-08T03:30:00Z'; // Cuba: 7 Dec, 11:30 p. m. Tokyo: 8 Dec.

  let phoneZone: string | undefined;
  beforeAll(() => {
    phoneZone = process.env.TZ;
    process.env.TZ = 'Asia/Tokyo';
  });
  afterAll(() => {
    if (phoneZone === undefined) delete process.env.TZ;
    else process.env.TZ = phoneZone;
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true, now: NOW });
    serverMessages = [
      serverRow('Llegando al Capitolio', { sender_id: RIDER_ID, created_at: TWO_DAYS_AGO }),
      serverRow('¿Ya viene?', { sender_id: RIDER_ID, created_at: LATE_LAST_NIGHT }),
      serverRow('Estoy en la puerta', { sender_id: RIDER_ID, created_at: JUST_NOW }),
    ];
  });

  /** The text of the separators and messages, in screen order, from the first message on. */
  async function thread(): Promise<string> {
    await renderScreen(ChatScreen);
    const text = await waitFor(() => {
      const all = screenText();
      expect(all).toContain('Estoy en la puerta');
      return all;
    });
    return text;
  }

  it('a message sent before midnight in Cuba is under "Ayer", the next one under "Hoy"', async () => {
    // The case of the bug: the phone (Tokyo, 12:50 p. m.) puts 11:50 p. m. in Cuba on the same day as now.
    expect(new Date(LATE_LAST_NIGHT).getHours()).toBe(12);
    expect(new Date(LATE_LAST_NIGHT).getDate()).toBe(new Date().getDate());
    const text = await thread();
    const yesterday = tr('notifications.yesterday', D);
    const today = tr('notifications.today', D);
    const cubaShortDate = new Date(TWO_DAYS_AGO).toLocaleDateString('es', {
      day: 'numeric',
      month: 'short',
      timeZone: 'America/Santo_Domingo',
    });

    const order = [cubaShortDate, 'Llegando al Capitolio', yesterday, '¿Ya viene?', today, 'Estoy en la puerta'].map(
      (part) => text.indexOf(part),
    );
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text.split(today).length - 1).toBe(1);
    expect(text.split(yesterday).length - 1).toBe(1);
  });

  it('the separators are in the app\'s language', async () => {
    await i18n.changeLanguage('en');
    const text = await thread();

    expect(text).toContain('Yesterday');
    expect(text).toContain('Today');
    expect(text).not.toContain('Ayer');
    expect(text).not.toContain('Hoy');
  });

  it('keeps yesterday in Cuba when the phone falls back an hour', async () => {
    process.env.TZ = 'Europe/Berlin';
    try {
      // Cuba: Sunday at 00:30. Going back one day on the phone's clock lands
      // on Friday at 23:30 in Cuba because Berlin changed its offset overnight.
      vi.setSystemTime(new Date('2026-10-25T04:30:00Z'));
      serverMessages = [
        serverRow('¿Ya viene?', { sender_id: RIDER_ID, created_at: '2026-10-25T03:50:00Z' }),
        serverRow('Estoy en la puerta', { sender_id: RIDER_ID, created_at: '2026-10-25T04:20:00Z' }),
      ];
      const text = await thread();
      expect(text).toMatch(/Ayer.*¿Ya viene\?.*Hoy.*Estoy en la puerta/);
    } finally {
      process.env.TZ = 'Asia/Tokyo';
    }
  });
});

describe('TG-7 chat follows the phone without resetting the conversation', () => {
  it('changes the field, incoming message and date without sending or losing a draft', async () => {
    const original = phoneSchemeStore.getState().scheme;
    phoneSchemeStore.setState({ scheme: 'light' });
    try {
      serverMessages = [serverRow('Ya llegué', { sender_id: RIDER_ID })];
      await renderScreen(ChatScreen);
      await waitFor(() => getByText('Ya llegué'));
      const field = getField(tr('chat.input_placeholder', D));
      await typeInto(field, 'Te espero');
      const paint = (el: Element) => parseColor(getComputedStyle(el).backgroundColor);
      for (const scheme of ['dark', 'light'] as const) {
        await act(async () => phoneSchemeStore.setState({ scheme }));
        const dark = scheme === 'dark';
        expect(paint(field)).toEqual(parseColor(dark ? cubanDark.bg.elev1 : '#F1F5F9'));
        expect(paint(getByText('Ya llegué').parentElement!)).toEqual(parseColor(dark ? cubanDark.bg.elev1 : '#E5E7EB'));
        const day = getByText(tr('notifications.today', D));
        expect(paint(day)).toEqual(parseColor(dark ? cubanDark.bg.elev2 : midnightEmberScreen.bg.sunken));
        expect(contrast(parseColor(getComputedStyle(day).color)!, paint(day)!)).toBeGreaterThanOrEqual(4.5);
        expect(getField(tr('chat.input_placeholder', D)).value).toBe('Te espero');
      }
      expect(backend.requests.filter(r => r.path.startsWith('/rest/v1/ride_messages') && r.method === 'POST')).toHaveLength(0);
    } finally {
      await act(async () => phoneSchemeStore.setState({ scheme: original }));
    }
  });

  it('uses legible empty text and presence in both themes', async () => {
    const original = phoneSchemeStore.getState().scheme;
    try {
      await renderScreen(ChatScreen);
      await act(async () => useChatStore.setState({ remotePresent: true }));
      for (const scheme of ['light', 'dark'] as const) {
        await act(async () => phoneSchemeStore.setState({ scheme }));
        const dark = scheme === 'dark';
        const presence = getByText(tr('chat.in_chat', D));
        const header = parseColor(getComputedStyle(presence.parentElement!.parentElement!).backgroundColor)!;
        expect(header).toEqual(parseColor(dark ? cubanDark.bg.elev1 : midnightEmberScreen.bg.surface));
        expect(contrast(parseColor(getComputedStyle(presence).color)!, header)).toBeGreaterThanOrEqual(4.5);
        const hint = getByText(tr('chat.no_messages_hint', D));
        const bg = parseColor(dark ? cubanDark.bg.paper : midnightEmberScreen.bg.canvas)!;
        expect(contrast(parseColor(getComputedStyle(hint).color)!, bg)).toBeGreaterThanOrEqual(4.5);
      }
    } finally {
      await act(async () => phoneSchemeStore.setState({ scheme: original }));
    }
  });
});

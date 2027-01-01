// ============================================================
// Driver chat (app/chat/[rideId].tsx): "Start the conversation" only when the
// server said that the chat is empty.
//
// It said so from the first moment, while the messages were on their way, and for good
// when the read failed. What the channel brought after that failure was not shown either.
//
// The screen, useChat and chatService are the real ones, over the fake backend.
// Only the realtime channels are replaced, because they need a socket.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatService } from '@tricigo/api';
import type { ChatMessage } from '@tricigo/types';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { installFakeLayout, layoutView, scrollViewHolding } from '@tricigo/screen-test/layout';
import { useAuthStore } from '@/stores/auth.store';
import ChatScreen from '../../../app/chat/[rideId]';

const ME = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Conductor Prueba', role: 'driver',
  level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const OTHER = '22222222-2222-4222-8222-222222222222';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const NS = { ns: 'driver' };
const EMPTY = tr('chat.no_messages_title', NS);
const FAILED = tr('chat.error_title', NS);

const row = (id: number, body: string): ChatMessage => ({
  id: `77777777-7777-4777-8777-${String(id).padStart(12, '0')}`, ride_id: RIDE_ID, sender_id: OTHER, body,
  created_at: new Date(Date.UTC(2027, 0, 1, 15, id)).toISOString(), read_at: null,
} as ChatMessage);

installFakeLayout();

let backend: FakeSupabase;
/** What each GET /ride_messages answers. */
let answer: () => Response | Promise<Response>;
/** What the realtime channel delivers. */
let deliver: (message: ChatMessage) => void;
const rows = (...messages: ChatMessage[]) => json(messages);
const down = () => json({ message: 'upstream unavailable' }, { status: 503 });
const loading = () => document.querySelector('[data-testid="chat-loading"]') !== null;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(0));
  backend.onPath('/rest/v1/ride_messages', (req) => (req.method === 'GET' ? answer() : restRowsResponse(req, [])));
  vi.spyOn(chatService, 'subscribeToMessages').mockImplementation(((_ride: string, onMessage: typeof deliver) => {
    deliver = onMessage;
    return { unsubscribe: vi.fn() };
  }) as never);
  vi.spyOn(chatService, 'subscribeToTyping').mockReturnValue({ unsubscribe: vi.fn() } as never);
  useAuthStore.getState().setUser(ME as never);
  await backend.signIn(ME);
  setSearchParams({ rideId: RIDE_ID });
});
afterEach(() => { vi.useRealTimers(); });

describe('driver chat: what was already in it', () => {
  it('a slow read shows that it is loading, never that the chat is empty', async () => {
    let arrive: (response: Response) => void = () => {};
    answer = () => new Promise((resolve) => { arrive = resolve; });
    await renderScreen(ChatScreen);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1_700)); });
    expect(loading()).toBe(true);
    expect(screenText()).not.toContain(EMPTY);

    await act(async () => { arrive(rows(row(1, 'Estoy en la esquina'))); });
    await waitFor(() => expect(screenText()).toContain('Estoy en la esquina'));
    expect(loading()).toBe(false);
  });

  it('a chat without messages says so once the server answered', async () => {
    answer = () => rows();
    await renderScreen(ChatScreen);
    await waitFor(() => expect(screenText()).toContain(EMPTY));
    expect(loading()).toBe(false);
  });

  it('a read that failed says so, and "Reintentar" reads it again', async () => {
    answer = down;
    await renderScreen(ChatScreen);
    await waitFor(() => expect(screenText()).toContain(FAILED));
    expect(screenText()).not.toContain(EMPTY);
    expect(screenText()).not.toContain('upstream');

    answer = () => rows(row(1, 'Ya llegué'));
    await press(getButton(tr('retry')));
    await waitFor(() => expect(screenText()).toContain('Ya llegué'));
    expect(screenText()).not.toContain(FAILED);
  });

  it('without a tap, the next read brings the chat back', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    answer = down;
    await renderScreen(ChatScreen);
    await waitFor(() => expect(screenText()).toContain(FAILED));
    answer = () => rows(row(1, 'Ya llegué'));
    await act(async () => { vi.advanceTimersByTime(8_000); });
    await waitFor(() => expect(screenText()).toContain('Ya llegué'));
  });

  it('what the channel brings is shown although the chat could not be read', async () => {
    answer = down;
    await renderScreen(ChatScreen);
    await waitFor(() => expect(screenText()).toContain(FAILED));
    await act(async () => { deliver(row(2, 'Voy bajando')); });
    await waitFor(() => expect(screenText()).toContain('Voy bajando'));
    expect(screenText()).not.toContain(FAILED);
  });

  it('the first read keeps what the channel had already brought', async () => {
    let arrive: (response: Response) => void = () => {};
    answer = () => new Promise((resolve) => { arrive = resolve; });
    await renderScreen(ChatScreen);
    await act(async () => { deliver(row(2, 'Voy bajando')); });
    await act(async () => { arrive(rows(row(1, 'Hola'))); });
    await waitFor(() => expect(screenText()).toContain('Hola'));
    expect(screenText()).toContain('Voy bajando');
  });

  it('the error scrolls, so "Reintentar" can be reached with large text and the keyboard open', async () => {
    answer = down;
    await renderScreen(ChatScreen);
    await waitFor(() => expect(screenText()).toContain(FAILED));
    const area = scrollViewHolding(FAILED);
    expect(area.contains(getButton('Reintentar'))).toBe(true);
    // The error fills the room there is, and can be taller than it: nothing below is pushed or covered.
    expect(getComputedStyle(area.firstElementChild!).flexGrow).toBe('1');
    const field = document.querySelector('input, textarea')!;
    expect(area.contains(field)).toBe(false);
  });

  it('when the keyboard takes part of the list, the last message stays in view', async () => {
    answer = () => rows(row(1, 'Ya voy'), row(2, 'Estoy en la esquina'));
    await renderScreen(ChatScreen);
    await waitFor(() => expect(screenText()).toContain('Estoy en la esquina'));
    const list = scrollViewHolding('Estoy en la esquina');
    Object.defineProperty(list, 'scrollHeight', { value: 900, configurable: true });
    const scroll = vi.fn();
    list.scroll = scroll as never;
    await act(async () => { await layoutView(list, { y: 0, height: 250 }); });
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ top: 900 }));
  });
});

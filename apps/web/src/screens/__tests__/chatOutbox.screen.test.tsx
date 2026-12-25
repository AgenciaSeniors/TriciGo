// ============================================================
// Web: chat messages written without a connection (TG-471).
//
// The queue lived in the chat page: a message written without a connection went
// out only when that page was open, was not seen on opening it again, and was
// stored only after the first request failed. The layout now sends it from any
// page (components/ChatOutbox), stores it first, and says it when the server
// will never take it.
//
// ChatOutbox, the chat page, the queue and chatService are the real ones, over
// the fake backend.
// ============================================================

import { act, isValidElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chatService } from '@tricigo/api';
import { flush, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const RIDE_ID = '33333333-3333-4333-8333-333333333471';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ rideId: '33333333-3333-4333-8333-333333333471' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, onClick }: { href: string; children?: ReactNode; onClick?: () => void }) => (
    <a href={href} onClick={(e) => { e.preventDefault(); onClick?.(); }}>{children}</a>
  ),
}));
vi.mock('next/font/local', () => ({ default: () => ({ variable: '', className: '' }) }));
vi.mock('@/components/DriverSafetyActions', () => ({ DriverSafetyActions: () => null }));
const auth = vi.hoisted(() => ({ user: null as { id: string } | null, changed: new Set<() => void>() }));
vi.mock('@/app/providers', async () => {
  const React = await import('react');
  return {
    useAuth: () => {
      const user = React.useSyncExternalStore((f) => { auth.changed.add(f); return () => auth.changed.delete(f); }, () => auth.user);
      return { user, isAuthenticated: !!user, isLoading: false };
    },
    I18nProvider: ({ children }: { children?: ReactNode }) => children,
  };
});

import RootLayout from '@/app/layout';
import ChatPage from '@/app/chat/[rideId]/page';
import { ChatOutbox } from '@/components/ChatOutbox';

const QUEUE_KEY = 'tricigo_chat_outgoing_queue';
const ME = { id: '11111111-1111-4111-8111-111111111471', phone: '+5350000471' };
const OTHER = { id: '22222222-2222-4222-8222-222222222471', phone: '+5350000472' };
const NS = { ns: 'web' };

const waiting = (localId: string, body: string, queuedAt = 1, senderId = ME.id, rideId = RIDE_ID) =>
  ({ localId, rideId, senderId, body, queuedAt });
const keyOf = (m: ReturnType<typeof waiting>) => `${QUEUE_KEY}:${m.senderId}:${m.rideId}:${m.localId}`;
const store = (...items: ReturnType<typeof waiting>[]) => items.forEach((m) => localStorage.setItem(keyOf(m), JSON.stringify(m)));
const stored = () => Object.keys(localStorage).filter((k) => k.startsWith(`${QUEUE_KEY}:`));
const notice = () => document.querySelector('[data-testid="chat-not-sent"]');

let backend: FakeSupabase;
let sent: string[];
let answer: (req: FakeRequest) => Response | Promise<Response>;
/** What the server says of the ride: its status, or null when it is not this person's. */
let rideStatus: string | null;
let online: boolean;

const saved = (req: FakeRequest) => json({
  ...(req.body as object), id: `77777777-7777-4777-8777-${String(sent.length).padStart(12, '0')}`, created_at: new Date().toISOString(), read_at: null,
}, { status: 201 });
const unavailable = () => json({ message: 'upstream unavailable' }, { status: 503 });
const chatClosed = () => json({ code: 'P0001', message: 'El chat de este viaje ya se cerró.', details: 'chat_closed' }, { status: 400 });
const signedIn = async (user: typeof ME | null) => {
  if (user) await backend.signIn(user);
  await act(async () => { auth.user = user; auth.changed.forEach((f) => f()); });
};
const connect = () => { online = true; window.dispatchEvent(new Event('online')); };

beforeEach(async () => {
  localStorage.clear();
  sent = [];
  answer = saved;
  rideStatus = 'completed';
  online = true;
  Element.prototype.scrollIntoView ??= () => undefined;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) =>
    restRowsResponse(req, [{ id: RIDE_ID, customer_id: ME.id, driver_id: null, status: 'accepted', service_type: 'triciclo_basico' }]));
  backend.onPath('/rest/v1/rpc/_ride_context_for_caller', () => json(rideStatus ? [{ caller_role: 'customer', ride_status: rideStatus, other_user_id: OTHER.id }] : []));
  backend.onPath('/rest/v1/ride_messages', (req) => {
    if (req.method !== 'POST') return restRowsResponse(req, []);
    sent.push((req.body as { body: string }).body);
    return answer(req);
  });
  vi.spyOn(chatService, 'subscribeToMessages').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'subscribeToTyping').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'broadcastTyping').mockImplementation(() => undefined as never);
  await signedIn(ME);
});

const contains = (node: ReactNode, type: unknown): boolean => {
  if (Array.isArray(node)) return node.some((n) => contains(n as ReactNode, type));
  if (!isValidElement<{ children?: ReactNode }>(node)) return false;
  return node.type === type || contains(node.props.children, type);
};

describe('web: a message goes out with the chat closed', () => {
  it('the layout mounts what sends it, on every page', () => {
    expect(contains(RootLayout({ children: <main /> }), ChatOutbox)).toBe(true);
  });

  it('when the site opens with a session', async () => {
    store(waiting('a', 'Ya llego'), waiting('b', 'Espérame', 2));
    await renderScreen(ChatOutbox);
    await vi.waitFor(() => expect(stored()).toEqual([]));
    expect(sent).toEqual(['Ya llego', 'Espérame']);
  });

  it('when the connection returns, and not on coming back to the tab without one', async () => {
    await renderScreen(ChatOutbox);
    online = false;
    store(waiting('a', 'Ya llego'));
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(sent).toEqual([]);
    connect();
    await vi.waitFor(() => expect(stored()).toEqual([]));
    expect(sent).toEqual(['Ya llego']);
  });

  it('when the tab comes back to the front', async () => {
    await renderScreen(ChatOutbox);
    store(waiting('a', 'Ya llego'));
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(sent).toEqual([]);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(stored()).toEqual([]));
    expect(sent).toEqual(['Ya llego']);
  });

  it('only for the account that is signed in: the other one keeps its message', async () => {
    const theirs = waiting('theirs', 'De la otra cuenta', 1, OTHER.id);
    store(theirs, waiting('a', 'Mío', 2));
    await renderScreen(ChatOutbox);
    await vi.waitFor(() => expect(stored()).toEqual([keyOf(theirs)]));
    expect(sent).toEqual(['Mío']);
    await signedIn(OTHER);
    await vi.waitFor(() => expect(stored()).toEqual([]));
    expect(sent).toEqual(['Mío', 'De la otra cuenta']);
  });
});

describe('web: the chat shows what waits', () => {
  it('on opening it, with its mark, until the message goes out', async () => {
    answer = unavailable;
    store(waiting('a', 'Ya llego'), waiting('other', 'De otro viaje', 2, ME.id, '44444444-4444-4444-8444-444444444471'), waiting('theirs', 'De la otra cuenta', 3, OTHER.id));
    await renderScreen(ChatOutbox);
    await renderScreen(ChatPage);
    await waitFor(() => expect(screenText()).toContain('Ya llego'), 8000);
    await flush();
    const pending = () => [...document.querySelectorAll('*')].filter((el) => el.childElementCount === 0 && el.textContent === 'Ya llego');
    expect(pending()).toHaveLength(1);
    expect(document.body.innerHTML).toContain(tr('web.message_pending'));
    expect(screenText()).not.toContain('De otro viaje');
    expect(screenText()).not.toContain('De la otra cuenta');

    answer = saved;
    connect();
    await waitFor(() => expect(document.body.innerHTML).not.toContain(tr('web.message_pending')));
    expect(pending()).toHaveLength(1);
  });

  it('a message is in the browser before its first request', async () => {
    let inBrowser: string[] = [];
    answer = (req) => { inBrowser = stored(); return saved(req); };
    await renderScreen(ChatOutbox);
    await renderScreen(ChatPage);
    await waitFor(() => expect(screenText()).toContain('Voy en camino'), 8000);
    await press(getButton('Voy en camino'));
    await vi.waitFor(() => expect(sent).toEqual(['Voy en camino']));
    expect(inBrowser).toHaveLength(1);
    await vi.waitFor(() => expect(stored()).toEqual([]));
  });
});

// Codex, chat-queue-everywhere-v3 (R1). What the browser does in this tab when another one removes an entry.
describe('web: another tab sent or dropped the message', () => {
  const takenByTheOtherTab = (m: ReturnType<typeof waiting>) => {
    localStorage.removeItem(keyOf(m));
    window.dispatchEvent(new StorageEvent('storage', { key: keyOf(m), newValue: null }));
  };
  const pendingBubble = () => document.body.innerHTML.includes(tr('web.message_pending'));

  it.each([
    ['dropped', []],
    ['sent', [{ id: '77777777-7777-4777-8777-777777777471', ride_id: RIDE_ID, sender_id: ME.id, body: 'Ya llego', client_key: 'a', created_at: new Date().toISOString(), read_at: null }]],
  ])('%s: its bubble no longer says that it waits', async (what, rows) => {
    answer = unavailable;
    const m = waiting('a', 'Ya llego');
    store(m);
    await renderScreen(ChatOutbox);
    await renderScreen(ChatPage);
    await waitFor(() => expect(pendingBubble()).toBe(true), 8000);
    await flush();
    backend.onPath('/rest/v1/ride_messages', (req) => restRowsResponse(req, rows));
    await act(async () => takenByTheOtherTab(m));
    await waitFor(() => expect(pendingBubble()).toBe(false), 3000);
    expect(screenText().includes('Ya llego')).toBe(what === 'sent');
    expect(screenText().includes(tr('chat.send_failed', NS))).toBe(what === 'dropped');
    expect(notice()).toBeNull();
  });
});

describe('web: a message the server will never take', () => {
  it('a chat closed only while the ride looks for another driver keeps the message until it opens', async () => {
    answer = chatClosed;
    rideStatus = 'searching';
    store(waiting('a', 'Ya llego'));
    await renderScreen(ChatOutbox);
    await vi.waitFor(() => expect(backend.requests.some((r) => r.path.includes('_ride_context_for_caller'))).toBe(true));
    await flush();
    expect(stored()).toHaveLength(1);
    expect(notice()).toBeNull();

    answer = saved;
    connect();
    await vi.waitFor(async () => expect(stored()).toEqual([]));
    expect(sent).toEqual(['Ya llego', 'Ya llego']);
    expect(notice()).toBeNull();
  });

  it('with the chat closed, says it and leads to the chat', async () => {
    answer = chatClosed;
    store(waiting('a', 'Ya llego'));
    await renderScreen(ChatOutbox);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(stored()).toEqual([]);
    expect(notice()!.getAttribute('role')).toBe('alert');
    expect(notice()!.textContent).toContain(tr('chat.not_sent', { ...NS, message: 'Ya llego' }));
    expect(notice()!.textContent).toContain(tr('chat.not_sent_closed', NS));
    const link = notice()!.querySelector('a')!;
    expect(link.textContent).toBe(tr('chat.not_sent_open', NS));
    expect(link.getAttribute('href')).toBe(`/chat/${RIDE_ID}`);
    await press(link);
    expect(notice()).toBeNull();
  });

  it('several of them are one notice, which can be closed and goes away with the account', async () => {
    answer = chatClosed;
    store(waiting('a', 'Ya llego'), waiting('b', 'Espérame', 2));
    await renderScreen(ChatOutbox);
    await waitFor(() => expect(notice()?.textContent).toContain('No se enviaron 2 mensajes'));
    await press(getButton(tr('chat.not_sent_dismiss', NS)));
    expect(notice()).toBeNull();

    store(waiting('c', 'Otro', 3));
    connect();
    await waitFor(() => expect(notice()?.textContent).toContain('Otro'));
    await signedIn(null);
    expect(notice()).toBeNull();
  });

  it('with the chat open, the chat says it', async () => {
    answer = unavailable;
    store(waiting('a', 'Ya llego'));
    await renderScreen(ChatOutbox);
    await renderScreen(ChatPage);
    await waitFor(() => expect(screenText()).toContain('Ya llego'), 8000);
    await flush();
    answer = chatClosed;
    connect();
    await waitFor(() => expect(screenText()).toContain('El chat de este viaje ya se cerró.'));
    expect(screenText()).not.toContain('Ya llego');
    expect(notice()).toBeNull();
  });
});

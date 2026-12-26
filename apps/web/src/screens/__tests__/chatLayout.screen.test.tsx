// The web chat opens with the driver's name in view and every control within the screen (TG-18).
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const RIDER = '11111111-1111-4111-8111-111111111114';
const RIDE_ID = '33333333-3333-4333-8333-333333333334';
const chat = vi.hoisted(() => ({ messages: [] as unknown[], sendError: null as string | null }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ rideId: '33333333-3333-4333-8333-333333333334' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/chat/33333333-3333-4333-8333-333333333334',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('@/hooks/useChat', () => ({
  useChat: () => ({
    messages: chat.messages, loading: false, remoteTyping: false, remotePresent: false,
    notifyTyping: () => undefined, sendError: chat.sendError, sendMessage: async () => undefined,
  }),
}));

import ChatPage from '@/app/chat/[rideId]/page';

let backend: FakeSupabase;
const scrollIntoView = vi.fn();
const height = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');
const online = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');

beforeEach(async () => {
  chat.sendError = null;
  chat.messages = [{ id: 'm1', ride_id: RIDE_ID, sender_id: 'driver', body: 'Ya salgo', created_at: '2026-12-23T12:00:00Z' }];
  scrollIntoView.mockReset();
  Element.prototype.scrollIntoView = scrollIntoView;
  Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true, get: () => 900 });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) =>
    restRowsResponse(req, [{ id: RIDE_ID, customer_id: RIDER, driver_id: null, status: 'accepted', service_type: 'triciclo_basico' }]));
  await backend.signIn({ id: RIDER, phone: '+5350000004' });
});
afterEach(() => {
  if (height) Object.defineProperty(Element.prototype, 'scrollHeight', height);
  if (online) Object.defineProperty(Navigator.prototype, 'onLine', online);
});

describe('web chat layout', () => {
  it('scrolls the list to the last message, never the page: the driver name stays in view', async () => {
    await renderScreen(ChatPage);
    await waitFor(() => expect(screenText()).toContain('Ya salgo'));
    const list = document.querySelector('[role="log"]') as HTMLElement;
    expect(list.scrollTop).toBe(900);
    expect(scrollIntoView).not.toHaveBeenCalled();
    // A long talk can be scrolled with the keyboard, and it has a name.
    expect(list.tabIndex).toBe(0);
    expect(list.getAttribute('aria-label')).toBe(tr('web.chat_ride'));
  });

  it('says without a connection that what one writes goes out later', async () => {
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false });
    await renderScreen(ChatPage);
    await waitFor(() => expect(screenText()).toContain('Sin conexión. Tus mensajes saldrán cuando vuelva la red.'));
    expect(document.querySelector('.chat-status--offline')?.getAttribute('role')).toBe('status');
  });

  it('hides the quick answers while one writes, and says how much room is left near the limit', async () => {
    await renderScreen(ChatPage);
    await waitFor(() => getButton(tr('chat.quick_on_my_way', { ns: 'web' })));
    await typeInto(document.querySelector('form input') as HTMLInputElement, 'a'.repeat(450));
    expect(document.querySelector('.chat-quick')).toBeNull();
    expect(screenText()).toContain('450/500');
    await press(getButton(tr('send')));
    expect((document.querySelector('form input') as HTMLInputElement).value).toBe('');
  });

  it('shows why the last message did not go, next to the field', async () => {
    chat.sendError = 'El chat se cerró al terminar el viaje.';
    await renderScreen(ChatPage);
    await waitFor(() => expect(document.querySelector('.chat-compose [role="alert"]')?.textContent).toBe(chat.sendError));
  });
});

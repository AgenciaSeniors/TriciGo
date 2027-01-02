// ============================================================
// The tickets of the account: the list of /support, its form and the
// conversation of /support/<id> (TG-17).
//
// - A failed read of the list showed «No tienes tickets de soporte», and a
//   ticket that could not be opened looked like an empty one with a field.
// - A ticket that could not be sent said nothing at all.
// - The answer of support only showed up after a reload.
//
// The replies that do not go through are in ticketReply.screen.test.tsx. The
// backend is the fake Supabase over HTTP: supportService is the real one.
// ============================================================

import { act, type AnchorHTMLAttributes } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationService } from '@tricigo/api';
import type { AppNotification } from '@tricigo/types';
import { getButton, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const route = vi.hoisted(() => ({ ticketId: '' }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ ticketId: route.ticketId }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/support',
}));
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));

import SupportTickets from '@/app/support/SupportTickets';
import TicketDetailPage from '@/app/support/[ticketId]/page';

const ANA = { id: '11111111-1111-4111-8111-111111111111', phone: '+5355550101' };
const BETO = { id: '22222222-2222-4222-8222-222222222222', phone: '+5355550102' };
const TICKET = '33333333-3333-4333-8333-333333333333';
const RIDE = '44444444-4444-4444-8444-444444444444';

const web = (key: string, options?: Record<string, unknown>) => tr(key, { ns: 'web', ...options });

function ticket(more: Record<string, unknown> = {}) {
  return {
    id: TICKET, user_id: ANA.id, ride_id: null, category: 'payment_issue', subject: 'No veo mi recarga', description: 'Pagué ayer.',
    status: 'open', priority: 'normal', created_at: '2026-12-06T22:00:00Z', updated_at: null, resolved_at: null, ...more,
  };
}

let backend: FakeSupabase;
let tickets: Record<string, unknown>[];
let messages: Record<string, unknown>[];
let read: (req: FakeRequest, rows: unknown[]) => Response | Promise<Response>;
let create: (req: FakeRequest) => Response | Promise<Response>;
let tell: ((notification: AppNotification) => void) | null;

const failed = () => json({ code: 'XX000', message: 'failed' }, { status: 400 });
const saved = (req: FakeRequest) => {
  const row = ticket({ id: `ticket-${tickets.length + 1}`, description: null, ...(req.body as object) });
  tickets = [row, ...tickets];
  return json(row, { status: 201 });
};

beforeEach(async () => {
  window.history.replaceState(null, '', '/support');
  Element.prototype.scrollIntoView = vi.fn();
  route.ticketId = TICKET;
  tickets = [];
  messages = [];
  read = restRowsResponse;
  create = saved;
  tell = null;
  vi.spyOn(notificationService, 'subscribeToNotifications').mockImplementation(((_id: string, listener: (n: AppNotification) => void) => {
    tell = listener;
    return { unsubscribe: vi.fn() };
  }) as never);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/support_tickets', (req) => (req.method === 'POST' ? create(req) : read(req, tickets)));
  backend.onPath('/rest/v1/ticket_messages', (req) => read(req, messages));
});

const sent = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/support_tickets'));
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const submit = () => document.getElementById('ticket-submit') as HTMLButtonElement;
const formShown = () => input('ticket-subject') !== null && input('ticket-subject').closest('[hidden]') === null;
const alertText = () => document.querySelector('[role="alert"]')?.textContent;

async function openList() {
  await backend.signIn(ANA);
  await renderScreen(SupportTickets);
  await waitFor(() => getButton(web('support.new_ticket')));
}

async function write(subject: string, description: string) {
  await typeInto(input('ticket-subject'), subject);
  await typeInto(input('ticket-description'), description);
}

describe('the tickets of /support', () => {
  it('without a session: one line and the way in, which comes back here with what the link asked for', async () => {
    await renderScreen(SupportTickets);
    await waitFor(() => expect(screenText()).toContain(web('support.login_prompt')));
    expect(document.querySelector('a')?.getAttribute('href')).toBe('/login?return=/support');
  });

  it('keeps the ride of the link through the login', async () => {
    window.history.replaceState(null, '', `/support?category=ride_issue&ride=${RIDE}`);
    await renderScreen(SupportTickets);
    await waitFor(() => expect(document.querySelector('a')).not.toBeNull());
    const back = new URLSearchParams(document.querySelector('a')!.getAttribute('href')!.split('?')[1]).get('return');
    expect(back).toBe(`/support?category=ride_issue&ride=${RIDE}`);
  });

  it('a session that could not be renewed without a connection is not a visitor', async () => {
    await backend.signIn(ANA);
    const getSession = vi.spyOn(backend.client.auth, 'getSession')
      .mockResolvedValue({ data: { session: null }, error: Object.assign(new Error('fetch failed'), { name: 'AuthRetryableFetchError' }) } as never);
    vi.spyOn(backend.client.auth, 'onAuthStateChange').mockReturnValue({ data: { subscription: { id: 's', callback: () => {}, unsubscribe: () => {} } } });
    await renderScreen(SupportTickets);
    await waitFor(() => expect(alertText()).toContain(web('account.tickets_load_error')));
    expect(screenText()).not.toContain(web('support.login_prompt'));
    getSession.mockRestore();
    await press(getButton(tr('retry')));
    await waitFor(() => expect(screenText()).toContain(web('support.empty_title')));
  });

  it('that could not be read say so, never that there are none, and are read again', async () => {
    read = failed;
    await openList();
    await waitFor(() => expect(alertText()).toContain(web('account.tickets_load_error')));
    expect(screenText()).not.toContain(web('support.empty_title'));
    read = restRowsResponse;
    tickets = [ticket({ status: 'waiting_user' })];
    await press(getButton(tr('retry')));
    await waitFor(() => expect(document.querySelector('ul a')?.getAttribute('href')).toBe(`/support/${TICKET}`));
    // The same words as inside the ticket.
    expect(document.querySelector('ul a')?.textContent).toContain(web('support.status_waiting_you'));
  });

  it('says what is missing before it can be sent', async () => {
    await openList();
    await waitFor(() => expect(screenText()).toContain(web('support.empty_title')));
    await press(getButton(web('support.new_ticket')));
    expect(formShown()).toBe(true);
    expect(isDisabled(submit())).toBe(true);
    expect(document.getElementById(submit().getAttribute('aria-describedby')!)?.textContent).toBe(web('account.ticket_missing'));
    await write('Mi recarga', '   ');
    expect(isDisabled(submit())).toBe(true);
    await write('Mi recarga', 'No llegó.');
    expect(isDisabled(submit())).toBe(false);
  });

  it('a ticket that could not be sent says so and keeps the text; the next try sends it once', async () => {
    create = failed;
    await openList();
    await press(getButton(web('support.new_ticket')));
    await write('Mi recarga', 'No llegó.');
    await press(submit());
    await waitFor(() => expect(alertText()).toBe(web('account.ticket_failed')));
    expect(input('ticket-subject').value).toBe('Mi recarga');
    expect(input('ticket-description').value).toBe('No llegó.');

    let answer: () => void = () => undefined;
    create = (req) => new Promise((resolve) => { answer = () => resolve(saved(req)); });
    await press(submit());
    await press(submit());
    expect(sent()).toHaveLength(2);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    await act(async () => { answer(); });

    await waitFor(() => expect(document.querySelector('ul a')?.textContent).toContain('Mi recarga'));
    expect(document.querySelector('[role="status"]')?.textContent).toBe(web('account.ticket_sent'));
    expect(formShown()).toBe(false);
    expect(document.activeElement).toBe(getButton(web('support.new_ticket')));
    expect(input('ticket-subject').value).toBe('');
    expect(sent()).toHaveLength(2);
  });

  it('closing the form by mistake keeps what was written', async () => {
    await openList();
    await press(getButton(web('support.new_ticket')));
    await write('Mi recarga', 'No llegó.');
    await press(getButton(web('support.cancel')));
    expect(formShown()).toBe(false);
    await press(getButton(web('support.new_ticket')));
    expect(input('ticket-description').value).toBe('No llegó.');
  });

  it('a link about a ride opens the form with it, once the ride is known to be theirs', async () => {
    window.history.replaceState(null, '', `/support?category=driver_complaint&ride=${RIDE}`);
    backend.onPath('/rest/v1/rides', (req) => (req.path.includes(`customer_id=eq.${ANA.id}`) ? restRowsResponse(req, [{ id: RIDE }]) : failed()));
    await openListWithForm();
    await waitFor(() => expect(screenText()).toContain(web('support.ride_attached')));
    expect((document.getElementById('ticket-category') as unknown as HTMLSelectElement).value).toBe('driver_complaint');
    await write('El conductor', 'Contó mal la espera.');
    await press(submit());
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]!.body).toMatchObject({ user_id: ANA.id, ride_id: RIDE, category: 'driver_complaint' });
  });

  it('another account in the same tab gets neither the list nor the draft', async () => {
    tickets = [ticket()];
    await openList();
    await waitFor(() => expect(screenText()).toContain('No veo mi recarga'));
    await press(getButton(web('support.new_ticket')));
    await write('Privado', 'De Ana');
    tickets = [];
    await act(async () => { await backend.signIn(BETO); });
    await waitFor(() => expect(screenText()).toContain(web('support.empty_title')));
    expect(screenText()).not.toContain('No veo mi recarga');
    expect(input('ticket-subject')).toBeNull();
  });
});

async function openListWithForm() {
  await backend.signIn(ANA);
  await renderScreen(SupportTickets);
  await waitFor(() => expect(formShown()).toBe(true));
}

describe('a ticket', () => {
  async function open() {
    await backend.signIn(ANA);
    await renderScreen(TicketDetailPage);
  }
  const bubbles = () => [...document.querySelectorAll('main ol li')].map((li) => li.textContent);

  it('that could not be opened says so and is read again, without a field to write in', async () => {
    read = failed;
    await open();
    await waitFor(() => expect(alertText()).toContain(web('account.ticket_load_error')));
    expect(document.querySelectorAll('textarea, input')).toHaveLength(0);
    read = restRowsResponse;
    tickets = [ticket()];
    await press(getButton(tr('retry')));
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe('No veo mi recarga'));
    expect(bubbles()).toHaveLength(1);
  });

  it.each([
    ['of another account', TICKET],
    ['of a broken link', 'abc'],
  ])('%s is one that does not exist', async (_name, id) => {
    route.ticketId = id;
    await open();
    await waitFor(() => expect(screenText()).toContain(web('account.ticket_not_found')));
    expect(document.querySelectorAll('textarea, input')).toHaveLength(0);
    expect([...document.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/support', '/support']);
  });

  it('says who wrote each message, and shows the answer of support when it arrives', async () => {
    tickets = [ticket()];
    messages = [{ id: 'm-1', ticket_id: TICKET, sender_id: ANA.id, is_admin: false, message: 'Hola', created_at: '2026-12-07T01:00:00Z' }];
    await open();
    await waitFor(() => expect(bubbles()).toHaveLength(2));
    expect(bubbles()[0]).toMatch(/^Pagué ayer\.Tú · 6 dic/);

    messages = [...messages, { id: 'm-2', ticket_id: TICKET, sender_id: 'admin', is_admin: true, message: 'Ya está', created_at: '2026-12-07T02:00:00Z' }];
    tickets = [ticket({ status: 'waiting_user' })];
    const about = (id: string) => ({ data: { type: 'support_ticket', ticket_id: id } }) as unknown as AppNotification;
    await act(async () => { tell?.(about('55555555-5555-4555-8555-555555555555')); });
    expect(bubbles()).toHaveLength(2);
    await act(async () => { tell?.(about(TICKET)); });
    await waitFor(() => expect(bubbles()).toHaveLength(3));
    expect(bubbles()[2]).toMatch(/^Ya estáSoporte · 6 dic/);
    expect(screenText()).toContain(web('support.status_waiting_you'));
  });

  it('shows the reply that was saved also when the thread cannot be read again', async () => {
    tickets = [ticket()];
    await open();
    const field = await waitFor(() => {
      const area = document.querySelector('textarea');
      expect(area).not.toBeNull();
      return area!;
    });
    backend.onPath('/rest/v1/ticket_messages', (req) => (req.method === 'POST'
      ? json({ id: 'm-9', created_at: '2026-12-07T03:00:00Z', ...(req.body as object) }, { status: 201 })
      : failed()));
    await typeInto(field, 'Fue ayer a las 7');
    await press(getButton(web('support.send_message_aria')));
    await waitFor(() => expect(bubbles()).toHaveLength(2));
    expect(bubbles()[1]).toMatch(/^Fue ayer a las 7Tú/);
    expect(field.value).toBe('');
    expect(alertText()).toBeUndefined();
  });

  it('is sent with Enter, and Shift with Enter starts another line', async () => {
    tickets = [ticket()];
    await open();
    const field = await waitFor(() => {
      const area = document.querySelector('textarea');
      expect(area).not.toBeNull();
      return area!;
    });
    const enter = (more: KeyboardEventInit = {}) => act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...more }));
    });
    const posts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/ticket_messages'));
    await typeInto(field, 'Hola');
    await enter({ shiftKey: true });
    await enter({ isComposing: true });
    expect(posts()).toHaveLength(0);
    await enter();
    await waitFor(() => expect(posts()).toHaveLength(1));
  });

  it('that is closed has no field, and offers a new one', async () => {
    tickets = [ticket({ status: 'resolved' })];
    await open();
    await waitFor(() => expect(screenText()).toContain('Este ticket está resuelto'));
    expect(document.querySelectorAll('textarea, input')).toHaveLength(0);
    expect(queryAllButtons(/.*/).map((b) => b.textContent)).not.toContain(web('support.send_message_aria'));
    expect([...document.querySelectorAll('main a')].at(-1)?.textContent).toBe(web('support.new_ticket'));
  });
});

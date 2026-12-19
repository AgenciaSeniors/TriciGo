// ============================================================
// Driver app, ticket detail: a reply that does not go through says so and keeps the text (TG-328).
//
// The send failed in silence: the draft stayed, but nothing told the driver the message did not
// arrive. And a reply accepted after the driver kept typing cleared the newer text. Now a failed
// send shows a warning beside the composer, keeps what is in the field, and a success only clears
// the field if it still holds what was sent. The backend is the fake Supabase, over HTTP:
// supportService is the real one.
// ============================================================

import { act, useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { getByText, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import TicketDetailScreen from '../../../app/profile/ticket-detail';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Conductor Prueba',
  role: 'driver',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;
const TICKET_ID = 'c7320000-0000-4000-8000-000000000001';
const PLACEHOLDER = 'Escribe un mensaje...';

type PostAnswer = (req: FakeRequest) => Response | Promise<Response>;

let backend: FakeSupabase;
let ticket: Record<string, unknown>;
let messages: Record<string, unknown>[];
let answerPost: PostAnswer;
let failReads = false;
let holdReads = false;
let heldReads: (() => void)[] = [];

const saved = (req: FakeRequest): Response => {
  const row = { id: `d7320000-0000-4000-8000-00000000000${messages.length + 1}`, created_at: '2026-12-19T10:00:00Z', ...(req.body as object) };
  messages = [...messages, row];
  return json(row, { status: 201 });
};
const refused = (): Response => json({ code: '42501', message: 'new row violates row-level security policy' }, { status: 400 });

/** A POST the test answers later: the request stays open until release() runs. */
function held(): { answer: PostAnswer; release: (outcome: 'saved' | 'refused') => void } {
  let resolve: (r: Response) => void = () => undefined;
  let pending: FakeRequest | null = null;
  return {
    answer: (req) => {
      pending = req;
      return new Promise<Response>((r) => { resolve = r; });
    },
    release: (outcome) => resolve(outcome === 'saved' ? saved(pending!) : refused()),
  };
}

beforeEach(async () => {
  ticket = {
    id: TICKET_ID, user_id: RIDER.id, ride_id: null, category: 'other', subject: 'PRUEBA QA', description: null,
    status: 'open', priority: 'normal', created_at: '2026-12-06T22:00:00Z', updated_at: null, resolved_at: null,
  };
  messages = [];
  answerPost = saved;
  failReads = false;
  holdReads = false;
  heldReads = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/support_tickets', (req) => restRowsResponse(req, [ticket]));
  backend.onPath('/rest/v1/ticket_messages', (req) => {
    if (req.method === 'POST') return answerPost(req);
    if (failReads) return json({ code: 'XX000', message: 'read failed' }, { status: 400 });
    if (holdReads) {
      // The snapshot is taken now, the answer goes out when the test releases it.
      const snapshot = messages;
      return new Promise<Response>((resolve) => { heldReads.push(() => resolve(restRowsResponse(req, snapshot))); });
    }
    return restRowsResponse(req, messages);
  });
  useAuthStore.getState().setUser(RIDER as never);
  useDriverStore.getState().setProfile({ id: '55555555-5555-4555-8555-555555555555', user_id: RIDER.id, status: 'approved' } as never);
  await backend.signIn(RIDER);
});

const posts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/ticket_messages'));
/** The send control: the press target right after the message field (it has no name yet, TG-335). */
const sendButton = () => getField(PLACEHOLDER).nextElementSibling as HTMLElement;
const field = () => getField(PLACEHOLDER);
const warning = () => tr('profile.ticket_send_failed');

async function openTicket() {
  setSearchParams({ ticketId: TICKET_ID });
  await renderScreen(TicketDetailScreen);
  await waitFor(() => getByText('No hay mensajes aún. Escribe el primero.'));
}

const TICKET_B = 'c7320000-0000-4000-8000-000000000002';
let switchTicket: (id: string) => void = () => undefined;
function Switchable() {
  const [id, setId] = useState(TICKET_ID);
  switchTicket = setId;
  setSearchParams({ ticketId: id });
  return <TicketDetailScreen />;
}
async function openSwitchable() {
  await renderScreen(Switchable);
  await waitFor(() => getByText('No hay mensajes aún. Escribe el primero.'));
}
async function switchTo(id: string) {
  await act(async () => { switchTicket(id); });
  await settle();
  await waitFor(() => field());
}
async function settle() {
  for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}

describe('ticket reply that does not go through', { timeout: 30_000 }, () => {
  it('a refused send keeps the text, says so, and a retry sends once and clears it', async () => {
    await openTicket();
    answerPost = refused;
    await typeInto(field(), 'Hola soporte');
    await press(sendButton());
    await waitFor(() => expect(screenText()).toContain(warning()));
    expect(field().value).toBe('Hola soporte');
    expect(posts()).toHaveLength(1);
    expect(isDisabled(sendButton())).toBe(false);

    answerPost = saved;
    await press(sendButton());
    await waitFor(() => getByText('Hola soporte'));
    expect(posts()).toHaveLength(2);
    expect(field().value).toBe('');
    expect(screenText()).not.toContain(warning());
  });

  it('a send without connection says so and keeps the text', async () => {
    await openTicket();
    answerPost = () => { throw new TypeError('Network request failed'); };
    await typeInto(field(), 'Sin red');
    await press(sendButton());
    await waitFor(() => expect(screenText()).toContain(warning()));
    expect(field().value).toBe('Sin red');
  });

  it('the send is locked while it is on its way', async () => {
    await openTicket();
    const post = held();
    answerPost = post.answer;
    await typeInto(field(), 'Una vez');
    await press(sendButton());
    expect(isDisabled(sendButton())).toBe(true);
    await press(sendButton());
    expect(posts()).toHaveLength(1);
    post.release('saved');
    await waitFor(() => getByText('Una vez'));
    expect(posts()).toHaveLength(1);
  });

  it.each(['saved', 'refused'] as const)('text typed while the send is on its way survives when it is %s', async (outcome) => {
    await openTicket();
    const post = held();
    answerPost = post.answer;
    await typeInto(field(), 'uno');
    await press(sendButton());
    await typeInto(field(), 'dos');
    post.release(outcome);
    if (outcome === 'saved') await waitFor(() => getByText('uno'));
    else await waitFor(() => expect(screenText()).toContain(warning()));
    expect(field().value).toBe('dos');
    expect(posts()).toHaveLength(1);
  });

  it('a refused send keeps the outer spaces and sends the text trimmed', async () => {
    await openTicket();
    answerPost = refused;
    await typeInto(field(), '  con espacios  ');
    await press(sendButton());
    await waitFor(() => expect(screenText()).toContain(warning()));
    expect(field().value).toBe('  con espacios  ');
    expect(posts()[0]!.body).toMatchObject({ message: 'con espacios' });
  });

  it('a saved reply whose reload fails is not sent again and is not called a failed send', async () => {
    await openTicket();
    answerPost = (req) => { const r = saved(req); failReads = true; return r; };
    await typeInto(field(), 'Llegó');
    await press(sendButton());
    await waitFor(() => expect(posts()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 100));
    expect(posts()).toHaveLength(1);
    expect(screenText()).not.toContain(warning());
  });

  it('a closed ticket has no composer', async () => {
    ticket = { ...ticket, status: 'closed' };
    setSearchParams({ ticketId: TICKET_ID });
    await renderScreen(TicketDetailScreen);
    await waitFor(() => expect(screenText()).toContain('Este ticket está cerrado'));
    expect(document.querySelectorAll('textarea, input')).toHaveLength(0);
  });
});

describe('ticket reply while the screen changes ticket (TG-328 review)', { timeout: 30_000 }, () => {
  // F1: an old send settling after the switch must not leave the new ticket unable to send.
  it.each(['saved', 'refused'] as const)('switching ticket while a send is pending leaves the new ticket able to send once (%s)', async (outcome) => {
    await openSwitchable();
    const post = held();
    answerPost = post.answer;
    await typeInto(field(), 'Mensaje A');
    await press(sendButton());
    await switchTo(TICKET_B);
    await typeInto(field(), 'Mensaje B');
    post.release(outcome);
    await settle();
    expect(field().value).toBe('Mensaje B');
    expect(isDisabled(sendButton())).toBe(false);
    expect(screenText()).not.toContain(warning());
    answerPost = saved;
    await press(sendButton());
    await waitFor(() => expect(posts()).toHaveLength(2));
    await settle();
    expect(posts()).toHaveLength(2);
    expect(posts()[1]!.body).toMatchObject({ ticket_id: TICKET_B, message: 'Mensaje B' });
  });

  // F2: two reloads answering in reverse order must not drop the newer reply.
  it('two reloads that answer in reverse order keep both saved replies on screen', async () => {
    await openSwitchable();
    holdReads = true;
    await typeInto(field(), 'Primera');
    await press(sendButton());
    await waitFor(() => expect(heldReads).toHaveLength(1));
    await waitFor(() => expect(field().value).toBe(''));
    await typeInto(field(), 'Segunda');
    expect(isDisabled(sendButton())).toBe(false);
    await press(sendButton());
    await waitFor(() => expect(heldReads).toHaveLength(2));
    heldReads[1]!();
    await waitFor(() => getByText('Segunda'));
    heldReads[0]!();
    await settle();
    expect(messages).toHaveLength(2);
    expect(screenText()).toContain('Primera');
    expect(screenText()).toContain('Segunda');
  });

  // F3: coming back to the same ticket does not revive a send started before leaving it.
  it('A -> B -> A: a late answer of the first send does not touch the current draft', async () => {
    await openSwitchable();
    const post = held();
    answerPost = post.answer;
    await typeInto(field(), 'Mensaje A');
    await press(sendButton());
    await switchTo(TICKET_B);
    await switchTo(TICKET_ID);
    await typeInto(field(), 'Mensaje A');
    post.release('saved');
    await settle();
    expect(field().value).toBe('Mensaje A');
    expect(isDisabled(sendButton())).toBe(false);
  });
});

describe('ticket detail reads while the scope changes (TG-328 review, round 2)', { timeout: 30_000 }, () => {
  // F1: a scope change during the first read must start the new scope's own read, and the old
  // answer must not reach the new scope, whichever answers first.
  const OTHER = { ...RIDER, id: '22222222-2222-4222-8222-222222222222', phone: '+5350000002' };
  const A_MESSAGE = {
    id: 'e7320000-0000-4000-8000-000000000001', ticket_id: TICKET_ID, sender_id: RIDER.id,
    message: 'Mensaje de A', is_admin: false, created_at: '2026-12-19T09:00:00Z',
  };
  const EMPTY = 'No hay mensajes aún. Escribe el primero.';

  async function holdFirstRead() {
    messages = [A_MESSAGE];
    holdReads = true;
    await renderScreen(Switchable);
    await waitFor(() => expect(heldReads).toHaveLength(1));
    // What the next scope reads: no messages.
    messages = [];
  }

  const switches = {
    ticket: async () => { await act(async () => { switchTicket(TICKET_B); }); },
    account: async () => { await act(async () => { useAuthStore.getState().setUser(OTHER as never); }); },
  };

  it.each([
    ['ticket', 'old first'], ['ticket', 'new first'], ['account', 'old first'], ['account', 'new first'],
  ] as const)('a %s change during the first read loads the new scope (%s)', async (kind, order) => {
    await holdFirstRead();
    await switches[kind]();
    await waitFor(() => expect(heldReads).toHaveLength(2));
    const [oldRead, newRead] = heldReads;
    if (order === 'old first') { oldRead!(); await settle(); newRead!(); }
    else { newRead!(); await settle(); oldRead!(); }
    await waitFor(() => getByText(EMPTY));
    await settle();
    expect(screenText()).not.toContain('Mensaje de A');
    expect(field()).toBeTruthy();
  });
});

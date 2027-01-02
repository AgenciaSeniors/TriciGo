// ============================================================
// Driver app: Perfil > Ayuda > Mis tickets > a ticket, when the reads fail (TG-245).
//
// The detail read the ticket and its messages once and, if either read failed (or the ticket did
// not come back), showed «Abierto», «No hay mensajes aún. Escribe el primero.» and the reply box:
// an open, empty ticket that nobody had confirmed. The screen now says the detail is not available
// and offers to read it again, and a late answer of an older read never replaces a newer one.
// The backend is the fake Supabase over HTTP; supportService is the real one.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import TicketDetailScreen from '../../../app/profile/ticket-detail';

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

const TICKET_ID = 'c7320000-0000-4000-8000-000000000245';
const NO_MESSAGES = 'No hay mensajes aún. Escribe el primero.';
const UNAVAILABLE = 'No pudimos cargar este ticket';
const REPLY = 'Escribe un mensaje...';
const LOADING = 'Cargando el ticket';

type Reply = (req: FakeRequest) => Response | Promise<Response>;

let backend: FakeSupabase;
let ticket: Record<string, unknown>;
let messages: Record<string, unknown>[];
let ticketReply: Reply;
let messagesReply: Reply;

/** What PostgREST answers when the database is not reachable. */
const unavailable: Reply = () =>
  json({ code: 'PGRST002', details: null, hint: null, message: 'Could not query the database for the schema cache. Retrying.' }, { status: 503 });

const SUPPORT_MESSAGE = {
  id: 'd7320000-0000-4000-8000-000000000245',
  ticket_id: TICKET_ID,
  sender_id: '44444444-4444-4444-8444-444444444444',
  message: 'Ya lo resolvimos, gracias por escribir.',
  is_admin: true,
  created_at: '2026-12-06T22:30:00Z',
};

beforeEach(async () => {
  ticket = {
    id: TICKET_ID, user_id: DRIVER.id, ride_id: null, category: 'other', subject: 'PRUEBA QA',
    description: null, status: 'open', priority: 'normal', created_at: '2026-12-06T22:00:00Z',
    updated_at: null, resolved_at: null,
  };
  messages = [];
  ticketReply = (req) => restRowsResponse(req, [ticket]);
  messagesReply = (req) => restRowsResponse(req, messages);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/support_tickets', (req) => ticketReply(req));
  backend.onPath('/rest/v1/ticket_messages', (req) => messagesReply(req));
  useAuthStore.getState().setUser(DRIVER as never);
  await backend.signIn(DRIVER);
  setSearchParams({ ticketId: TICKET_ID });
});

function expectNotConfirmed() {
  const text = screenText();
  expect(text).toContain(UNAVAILABLE);
  expect(text).not.toContain('Abierto');
  expect(text).not.toContain(NO_MESSAGES);
  expect(document.querySelector(`[placeholder="${REPLY}"]`)).toBeNull();
}

// The header gives a long subject two lines, and it can have 100 characters: it goes on the page too. A short one can
// also need more than two, by its letters and the text size, so nothing limits it (cross review of TG-104).
it.each([
  'Necesito revisar el cobro del viaje del martes porque pagué dos veces en efectivo',
  'REEMBOLSO NO PROCESADO',
])('lets the whole subject be read, with the reply at hand: %s', async (subject) => {
  const whole = () => Array.from(document.querySelectorAll<HTMLElement>('[dir="auto"]'))
    .filter((el) => el.textContent === subject && !el.style.webkitLineClamp && getComputedStyle(el).webkitLineClamp !== '2').length;
  ticket = { ...ticket, subject };
  messagesReply = (req) => restRowsResponse(req, []);
  await renderScreen(TicketDetailScreen);
  await waitFor(() => getByText(NO_MESSAGES));
  expect(whole()).toBe(1);
  expect(document.querySelector(`[placeholder="${REPLY}"]`)).toBeTruthy();
});

it('does not say a short subject twice', async () => {
  await renderScreen(TicketDetailScreen);
  await waitFor(() => getByText(NO_MESSAGES));
  expect(screenText().split('PRUEBA QA')).toHaveLength(2);
});

describe('the ticket detail never claims what it could not read', () => {
  it('ticket read 503, messages OK', async () => {
    ticketReply = unavailable;
    await renderScreen(TicketDetailScreen);
    await waitFor(() => getByText(UNAVAILABLE));
    expectNotConfirmed();
    getButton('Reintentar');
  });

  it('resolved ticket, messages read 503', async () => {
    ticket = { ...ticket, status: 'resolved' };
    messagesReply = unavailable;
    await renderScreen(TicketDetailScreen);
    await waitFor(() => getByText(UNAVAILABLE));
    expectNotConfirmed();
    expect(screenText()).not.toContain('Resuelto');
  });

  it('no ticket and no messages', async () => {
    ticketReply = (req) => restRowsResponse(req, []);
    await renderScreen(TicketDetailScreen);
    await waitFor(() => getByText(UNAVAILABLE));
    expectNotConfirmed();
  });

  it('an open ticket with no messages still invites to write', async () => {
    await renderScreen(TicketDetailScreen);
    await waitFor(() => getByText(NO_MESSAGES));
    expect(screenText()).toContain('Abierto');
    expect(screenText()).not.toContain(UNAVAILABLE);
    expect(document.querySelector(`[placeholder="${REPLY}"]`)).not.toBeNull();
  });

  it('retry after recovery shows the real state', async () => {
    ticket = { ...ticket, status: 'resolved' };
    ticketReply = unavailable;
    messagesReply = unavailable;
    await renderScreen(TicketDetailScreen);
    await waitFor(() => getByText(UNAVAILABLE));

    ticketReply = (req) => restRowsResponse(req, [ticket]);
    messages = [SUPPORT_MESSAGE];
    messagesReply = (req) => restRowsResponse(req, messages);
    await press(getButton('Reintentar'));

    await waitFor(() => getByText('Ya lo resolvimos, gracias por escribir.'));
    expect(screenText()).toContain('Resuelto');
    expect(screenText()).toContain('Este ticket está resuelto');
    expect(screenText()).not.toContain(UNAVAILABLE);
    expect(document.querySelector(`[placeholder="${REPLY}"]`)).toBeNull();
  });

  it.each([
    ['the messages read fails', false, true],
    ['the ticket read fails', true, false],
    ['both reads fail', true, true],
  ])('a refresh where %s stops confirming, and retry shows the real state', async (_label, failTicket, failMessages) => {
    await renderScreen(TicketDetailScreen);
    await waitFor(() => getByText(NO_MESSAGES));
    expect(screenText()).toContain('Abierto');

    // Support resolves the ticket meanwhile, and the next read fails.
    ticket = { ...ticket, status: 'resolved' };
    if (failTicket) ticketReply = unavailable;
    if (failMessages) messagesReply = unavailable;
    await act(async () => {
      refocusScreens();
    });
    await waitFor(() => getByText(UNAVAILABLE));
    expectNotConfirmed();
    getButton('Reintentar');

    ticketReply = (req) => restRowsResponse(req, [ticket]);
    messagesReply = (req) => restRowsResponse(req, messages);
    await press(getButton('Reintentar'));
    await waitFor(() => getByText('Este ticket está resuelto'));
    expect(screenText()).toContain('Resuelto');
    expect(screenText()).not.toContain(UNAVAILABLE);
    expect(screenText()).not.toContain('Abierto');
    expect(document.querySelector(`[placeholder="${REPLY}"]`)).toBeNull();
  });

  it('shows a loading indicator while the reads are pending', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    ticketReply = async (req) => {
      await gate;
      return restRowsResponse(req, [ticket]);
    };
    await renderScreen(TicketDetailScreen);
    await waitFor(() => expect(document.querySelector(`[aria-label="${LOADING}"]`)).not.toBeNull());
    expect(screenText()).not.toContain('Abierto');
    expect(document.querySelector(`[placeholder="${REPLY}"]`)).toBeNull();

    await act(async () => {
      release();
      await gate;
    });
    await waitFor(() => getByText(NO_MESSAGES));
    expect(document.querySelector(`[aria-label="${LOADING}"]`)).toBeNull();
  });

  it('a late answer of an older read does not replace a newer one', async () => {
    // Read 1 (on opening) answers "open". Read 2 (coming back) hangs and will answer "open" late.
    // Read 3 (coming back again) answers "resolved", and has to stay.
    let releaseSecond!: () => void;
    const secondGate = new Promise<void>((resolve) => { releaseSecond = resolve; });
    let ticketReads = 0;
    const openTicket = { ...ticket };
    ticketReply = async (req) => {
      ticketReads += 1;
      if (ticketReads === 1) return restRowsResponse(req, [openTicket]);
      if (ticketReads === 2) {
        await secondGate;
        return restRowsResponse(req, [openTicket]);
      }
      return restRowsResponse(req, [{ ...ticket, status: 'resolved' }]);
    };
    messagesReply = (req) => restRowsResponse(req, [SUPPORT_MESSAGE]);

    await renderScreen(TicketDetailScreen);
    await waitFor(() => getByText('Abierto'));
    await act(async () => {
      refocusScreens();
    });
    await waitFor(() => expect(ticketReads).toBe(2));
    await act(async () => {
      refocusScreens();
    });
    await waitFor(() => getByText('Este ticket está resuelto'));

    await act(async () => {
      releaseSecond();
      await secondGate;
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screenText()).toContain('Resuelto');
    expect(screenText()).not.toContain('Abierto');
    expect(document.querySelector(`[placeholder="${REPLY}"]`)).toBeNull();
  });
});

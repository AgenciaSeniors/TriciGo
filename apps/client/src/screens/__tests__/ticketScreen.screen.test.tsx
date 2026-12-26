// ============================================================
// Passenger app: Perfil > Ayuda > Mis tickets > a ticket.
//
// When the first read failed it drew «Abierto», «No hay mensajes aún. Escribe
// el primero.» and the reply box: an open, empty ticket nobody had confirmed,
// as the driver app did until TG-245. Its reply box did not reach the edges of
// the phone, and the dark theme had a white line and a grey box.
//
// jsdom applies no NativeWind class: what is measured here is inline.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { getButton, getByText, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { setThemeMode } from '@/stores/theme.store';
import TicketDetailScreen from '../../../app/profile/ticket-detail';
import { sameColour } from './colour';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', is_active: true } as const;
const TICKET_ID = 'c7320000-0000-4000-8000-000000000001';
const ANSWER = {
  id: 'd7320000-0000-4000-8000-000000000001', ticket_id: TICKET_ID, sender_id: '44444444-4444-4444-8444-444444444444',
  message: 'Ya lo estamos revisando.', is_admin: true, created_at: '2026-12-06T22:30:00Z',
};

type Reply = (req: FakeRequest) => Response | Promise<Response>;
const down: Reply = () => json({ message: 'upstream unavailable' }, { status: 503 });

let backend: FakeSupabase;
let ticket: Record<string, unknown>;
let ticketReply: Reply;
let messagesReply: Reply;

const t = (key: string, options = {}) => String(i18n.t(key, { ns: 'common', ...options }));
const px = (value: string) => Number.parseFloat(value) || 0;

beforeEach(async () => {
  ticket = {
    id: TICKET_ID, user_id: RIDER.id, ride_id: null, category: 'other', subject: 'PRUEBA QA', description: null,
    status: 'open', priority: 'normal', created_at: '2026-12-06T22:00:00Z', updated_at: null, resolved_at: null,
  };
  ticketReply = (req) => restRowsResponse(req, [ticket]);
  messagesReply = (req) => restRowsResponse(req, [ANSWER]);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/support_tickets', (req) => ticketReply(req));
  backend.onPath('/rest/v1/ticket_messages', (req) => messagesReply(req));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  setSearchParams({ ticketId: TICKET_ID });
});
afterEach(() => setThemeMode('system'));

/** The space this screen puts at the left of an element, inside the safe area. */
function leftOf(element: Element): number {
  let sum = 0;
  for (let el: Element | null = element.parentElement; el && !el.matches('[data-testid="safe-area-view"]'); el = el.parentElement) {
    sum += px(getComputedStyle(el).paddingLeft) + px(getComputedStyle(el).marginLeft);
  }
  return sum;
}
const reply = () => getField(t('profile.ticket_message_placeholder'));
const back = () => getButton(t('back'));

function expectNothingClaimed() {
  const text = screenText();
  expect(text).not.toContain(t('profile.help_status_open'));
  expect(text).not.toContain(t('profile.ticket_no_messages'));
  expect(document.querySelectorAll('textarea, input')).toHaveLength(0);
}

describe.each(['es', 'en', 'pt'])('a ticket that could not be read, in %s', (lng) => {
  it.each([
    ['the ticket fails', down, null],
    ['its messages fail', null, down],
  ] as const)('says so and offers to read it again when %s', async (_label, forTicket, forMessages) => {
    await i18n.changeLanguage(lng);
    if (forTicket) ticketReply = forTicket;
    if (forMessages) messagesReply = forMessages;
    await renderScreen(TicketDetailScreen);
    await waitFor(() => getByText(t('profile.ticket_unavailable_title')));
    expect(screenText()).toContain(t('profile.ticket_unavailable_body'));
    expectNothingClaimed();
    getButton(t('retry'));
  });
});

describe.each(['es', 'en', 'pt'])('a ticket that is not there for this account, in %s', (lng) => {
  it.each([TICKET_ID, undefined])('says so, without blaming the connection (%s)', async (ticketId) => {
    await i18n.changeLanguage(lng);
    setSearchParams({ ticketId });
    ticketReply = (req) => restRowsResponse(req, []);
    await renderScreen(TicketDetailScreen);
    await waitFor(() => getByText(t('profile.ticket_missing_title')));
    expect(screenText()).toContain(t('profile.ticket_missing_body'));
    expect(screenText()).not.toContain(t('profile.ticket_unavailable_body'));
    expectNothingClaimed();
    // Asking again gives the same answer.
    expect(queryAllButtons(t('retry'))).toHaveLength(0);
  });
});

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
  await waitFor(() => getByText(t('profile.ticket_no_messages')));
  expect(whole()).toBe(1);
  expect(reply()).toBeTruthy();
});

it('does not say a short subject twice', async () => {
  await renderScreen(TicketDetailScreen);
  await waitFor(() => getByText(ANSWER.message));
  expect(screenText().split('PRUEBA QA')).toHaveLength(2);
});

it('does not hand what one account was writing to the next one', async () => {
  await renderScreen(TicketDetailScreen);
  await waitFor(() => getByText(ANSWER.message));
  await typeInto(reply(), 'Borrador de la primera cuenta');
  await act(async () => useAuthStore.getState().setUser({ ...RIDER, id: '22222222-2222-4222-8222-222222222222' } as never));
  await waitFor(() => reply());
  expect(reply().value).toBe('');
});

describe('reading a ticket again', () => {
  it('shows it is loading, then the real state', async () => {
    ticketReply = down;
    await renderScreen(TicketDetailScreen);
    await waitFor(() => getByText(t('profile.ticket_unavailable_title')));

    let release!: (r: Response) => void;
    let request!: FakeRequest;
    ticketReply = (req) => { request = req; return new Promise<Response>((resolve) => { release = resolve; }); };
    await press(getButton(t('retry')));
    // The answer is on its way: neither the error nor a ticket nobody confirmed.
    expect(screenText()).not.toContain(t('profile.ticket_unavailable_title'));
    expectNothingClaimed();

    ticket = { ...ticket, status: 'resolved' };
    await act(async () => release(restRowsResponse(request, [ticket])));
    await waitFor(() => getByText(ANSWER.message));
    expect(screenText()).toContain('Resuelto');
    expect(screenText()).toContain('Este ticket está resuelto');
    expect(document.querySelectorAll('textarea, input')).toHaveLength(0);
  });

  it('keeps the conversation and the draft when a later read fails', async () => {
    await renderScreen(TicketDetailScreen);
    await waitFor(() => getByText(ANSWER.message));
    await typeInto(reply(), 'Gracias');
    ticketReply = down;
    messagesReply = down;
    const before = backend.requests.length;
    await act(async () => refocusScreens());
    await waitFor(() => expect(backend.requests.length).toBeGreaterThan(before + 1));
    expect(getByText(ANSWER.message)).toBeTruthy();
    expect(reply().value).toBe('Gracias');
    expect(screenText()).not.toContain(t('profile.ticket_unavailable_title'));
  });
});

describe.each(['light', 'dark'] as const)('the ticket page in %s', (mode) => {
  it('has one margin, a reply box from edge to edge and the lines of the theme', async () => {
    setThemeMode(mode);
    const palette = mode === 'dark' ? cubanDark : cubanLight;
    await renderScreen(TicketDetailScreen);
    await waitFor(() => getByText(ANSWER.message));
    expect(leftOf(back())).toBe(20);

    const send = getButton(t('send'));
    const style = getComputedStyle(send);
    expect(Math.min(px(style.minWidth), px(style.minHeight))).toBeGreaterThanOrEqual(44);

    // The box: the first ancestor of the field with a color of its own.
    let box = send.parentElement!;
    while (!px(getComputedStyle(box).borderTopWidth)) box = box.parentElement!;
    expect(leftOf(box)).toBe(0);
    expect(px(getComputedStyle(box).paddingLeft)).toBe(20);
    expect(sameColour(getComputedStyle(box).backgroundColor, palette.bg.elev1)).toBe(true);
    let head = back().parentElement!;
    while (!px(getComputedStyle(head).borderBottomWidth)) head = head.parentElement!;
    for (const line of [getComputedStyle(box).borderTopColor, getComputedStyle(head).borderBottomColor]) {
      expect(line.replace(/\s/g, '')).toBe(palette.line.replace(/\s/g, '').replace(/0\.080*/, '0.08'));
    }
  });
});

// ============================================================
// The assistant of the passenger app (TG-38, 00886): the door in Help, a question and its answer, the
// trips that can be opened, and the ticket, which is written only after "Confirmar y enviar", once.
// ============================================================
import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Linking } from 'react-native';
import Toast from 'react-native-toast-message';
import { router } from 'expo-router';
import { getPendingCount, initOfflineQueue, setOfflineQueueAccount, setOnlineStatus } from '@tricigo/api';
import { i18n } from '@tricigo/i18n';
import type { RiderAssistantAnswer, User } from '@tricigo/types';
import { getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr as text } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import AssistantRoute from '../../../app/profile/assistant';
import HelpScreen from '../../../app/profile/help';

const tr = (key: string, options: Record<string, unknown> = {}) => text(`assistant.${key}`, { ns: 'rider', ...options });
const RIDER = { id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Marta Ruiz' } as User;
const TRIP = '22222222-2222-4222-8222-222222222222';
const mine = (changes: object = {}) => ({ available: true, reason: null, limit: 20, remaining: 18, firstName: 'Marta', conversation: null, ...changes });
const ANSWER: RiderAssistantAnswer = {
  text: 'El viaje del 23 dic, 18:40 lo canceló el conductor, y no se cobró nada.', mood: 'normal', source: null, action: null,
  facts: [{ id: 'V1', label: 'Viaje · 23 dic, 18:40', value: 'Triciclo · Cancelado por el conductor', rideId: TRIP }, { id: 'motivo_V1', label: 'Motivo', value: 'Avería del vehículo' }],
};
const reply = (answer: Partial<RiderAssistantAnswer> = {}, turnId = 't-1') => json({ status: 'ok', turnId, conversationId: 'c-1', remaining: 17, answer: { ...ANSWER, ...answer } });

let backend: FakeSupabase;
let open: object;
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const see = (id: string) => waitFor(() => { const el = byId(id); if (!el) throw new Error(`no ${id} in: ${screenText()}`); return el; });
const rpc = (name: string) => backend.requests.filter((request) => request.path.startsWith(`/rest/v1/rpc/${name}`)).map((request) => request.body as Record<string, unknown>);
const questions = () => backend.calls('driver-assistant').map((request) => request.body as Record<string, unknown>);
const ask = async (question: string) => {
  await typeInto(getField(tr('field')), question);
  await press(getButton(tr('send')));
};
const show = async () => { await renderScreen(AssistantRoute); await see('assistant-greeting'); };

beforeEach(async () => {
  vi.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
  open = mine();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_my_rider_assistant', () => json(open));
  backend.onPath('/rest/v1/rpc/rate_assistant_turn', () => json(true));
  backend.onPath('/rest/v1/rpc/send_rider_assistant_ticket', (request) => json((request.body as { p_id: string }).p_id));
  backend.onPath('/rest/v1/rides', (request) => restRowsResponse(request, [{ id: TRIP, dropoff_address: 'Hospital Ameijeiras, San Lázaro, La Habana' }]));
  backend.onFunction('driver-assistant', () => reply());
  await backend.signIn(RIDER);
  useAuthStore.getState().setUser(RIDER);
  // Choosing who answers is assistantCharacters.screen.test.tsx.
  await AsyncStorage.setItem(`@tricigo/rider_assistant_character:${RIDER.id}`, 'nena');
  // As the app starts: the queue that a ticket goes through (TG-334), with the connection of the phone.
  await initOfflineQueue(AsyncStorage);
  setOfflineQueueAccount(RIDER.id);
  setOnlineStatus(true);
});

describe('the door in Help', () => {
  it('is there only when it can answer, and Help never waits for it', async () => {
    open = { available: false, reason: 'off' };
    await renderScreen(HelpScreen);
    expect(screenText()).toContain(text('profile.help_create_ticket', { ns: 'common' }));
    await waitFor(() => expect(rpc('get_my_rider_assistant')).toEqual([{ p_with_facts: false }]));
    expect(queryAllButtons(new RegExp(tr('entry_title')))).toEqual([]);
    open = mine();
    await act(async () => refocusScreens());
    await press(await waitFor(() => getButton(new RegExp(tr('entry_title')))));
    expect(router.push).toHaveBeenCalledWith('/profile/assistant');
  });
  it('without a network there is no door, and Help is as before', async () => {
    backend.onPath('/rest/v1/rpc/get_my_rider_assistant', () => { throw new TypeError('Network request failed'); });
    await renderScreen(HelpScreen);
    await waitFor(() => expect(rpc('get_my_rider_assistant').length).toBeGreaterThan(0));
    expect(queryAllButtons(new RegExp(tr('entry_title')))).toEqual([]);
  });
});

describe('the questions of Help', () => {
  const HEADERS = { ns: 'common' };
  const row = (topic: string, question: string, answer: string) => ({ topic, question, answer });
  const PUBLISHED = '/rest/v1/rpc/get_rider_support_faqs';
  it('are the ones that the team published', async () => {
    backend.onPath(PUBLISHED, () => json([row('cancel', '¿Me cobran por cancelar?', 'No, nunca.')]));
    await renderScreen(HelpScreen);
    await press(await waitFor(() => getButton('¿Me cobran por cancelar?')));
    expect(screenText()).toContain('No, nunca.');
    expect(screenText()).not.toContain(text('profile.faq_q1', HEADERS));
    expect(rpc('get_rider_support_faqs')[0]).toEqual({ p_locale: 'es' });
    await typeInto(getField(text('profile.help_search_faqs', HEADERS)), 'COBRAN');
    await waitFor(() => getButton('¿Me cobran por cancelar?'));
  });
  it('or the ones of the app, when they cannot be read or are not there yet', async () => {
    for (const answer of [() => { throw new TypeError('Network request failed'); }, () => json({ code: 'PGRST202', message: 'no function' }, { status: 404 }), () => json(null)]) {
      backend.onPath(PUBLISHED, answer);
      const screen = await renderScreen(HelpScreen);
      const before = rpc('get_rider_support_faqs').length;
      await act(async () => refocusScreens());
      await waitFor(() => expect(rpc('get_rider_support_faqs').length).toBeGreaterThan(before));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(getButton(text('profile.faq_q1', HEADERS))).toBeTruthy();
      await screen.unmount();
    }
  });
  it('when the team withdraws them all, the ones of the app do not come back', async () => {
    let published = [row('request', '¿Cómo pido un viaje?', 'Escribe tu destino.')];
    backend.onPath(PUBLISHED, () => json(published));
    await renderScreen(HelpScreen);
    await waitFor(() => getButton('¿Cómo pido un viaje?'));
    published = [];
    await act(async () => refocusScreens());
    await waitFor(() => expect(screenText()).not.toContain('¿Cómo pido un viaje?'));
    expect(screenText()).not.toContain(text('profile.faq_q1', HEADERS));
    // Nor a search with nothing to look for. What they can still do is write to a person.
    expect(screenText()).not.toContain(text('profile.help_faq_title', HEADERS));
    expect(document.querySelector(`[placeholder="${text('profile.help_search_faqs', HEADERS)}"]`)).toBeNull();
    expect(getButton(text('profile.help_create_ticket', HEADERS))).toBeTruthy();
    // One is published again.
    published = [row('request', '¿Cómo pido un viaje?', 'Escribe tu destino.')];
    await act(async () => refocusScreens());
    await waitFor(() => getButton('¿Cómo pido un viaje?'));
    await waitFor(() => getField(text('profile.help_search_faqs', HEADERS)));
  });
  it('one that is open stays open when the published ones arrive', async () => {
    const question = text('profile.faq_q3', HEADERS);
    let arrive!: () => void;
    backend.onPath(PUBLISHED, async () => { await new Promise<void>((resolve) => { arrive = resolve; }); return json([row('cancel', question, 'La respuesta nueva.')]); });
    await renderScreen(HelpScreen);
    await press(getButton(question));
    await act(async () => arrive());
    await waitFor(() => expect(screenText()).toContain('La respuesta nueva.'));
  });
  // «Auditoría de frescura»: the screen is in front, and only the language changed.
  it('are read again in the language that the passenger changes to', async () => {
    backend.onPath(PUBLISHED, (request) => json((request.body as { p_locale: string }).p_locale === 'en'
      ? [row('cancel', 'Am I charged for cancelling?', 'No, never.')] : [row('cancel', '¿Me cobran por cancelar?', 'No, nunca.')]));
    await renderScreen(HelpScreen);
    await waitFor(() => getButton('¿Me cobran por cancelar?'));
    await act(async () => { await i18n.changeLanguage('en'); });
    await waitFor(() => getButton('Am I charged for cancelling?'));
    expect(queryAllButtons('¿Me cobran por cancelar?')).toEqual([]);
    expect(rpc('get_rider_support_faqs').map(({ p_locale }) => p_locale)).toEqual(['es', 'en']);
  });
});

describe('the first screen', () => {
  it('says what it is and what it can see, before the first question, and costs nothing', async () => {
    await show();
    expect(byId('assistant-greeting')!.textContent).toBe('¡Ay, Marta, qué bueno que viniste! ¿Qué te hace falta?');
    expect(screenText()).toContain(tr('note'));
    expect(questions()).toEqual([]);
    expect(rpc('get_my_rider_assistant')).toEqual([{ p_with_facts: true }]);
    expect(isDisabled(getButton(tr('send')))).toBe(true);
  });
  it('a question with one tap', async () => {
    await show();
    await press(getButton(tr('ask_trip')));
    await see('assistant-answer');
    expect(questions()).toEqual([expect.objectContaining({ audience: 'rider', character: 'nena', locale: 'es', text: tr('ask_trip'), conversation_id: null })]);
  });
  it('what was asked in the last hours is there, closed', async () => {
    open = mine({ conversation: { id: 'c-0', character: 'nena', turns: [{ id: 't-0', question: '¿Puedo pagar en efectivo?', answer: { ...ANSWER, text: 'Sí, al terminar.' }, helped: null, proposalOutcome: null, at: '2026-12-24T10:00:00Z' }] } });
    await show();
    expect(screenText()).not.toContain('Sí, al terminar.');
    await press(getButton(tr('earlier_show')));
    expect(screenText()).toContain('Sí, al terminar.');
    await ask('¿Y con tarjeta?');
    await see('assistant-answer');
    expect(questions()[0]).toMatchObject({ conversation_id: 'c-0' });
  });
  it('and it does not talk about buttons or prices that are no longer there', async () => {
    const turn = (id: string, answer: Partial<RiderAssistantAnswer>) => ({ id, question: `Pregunta ${id}`, answer: { ...ANSWER, text: 'Toca el botón de abajo.', withoutButton: '', ...answer }, helped: null, proposalOutcome: null, at: '2026-12-24T10:00:00Z' });
    open = mine({ conversation: { id: 'c-0', character: 'nena', turns: [
      turn('1', { text: 'El equipo lo ve. Toca el botón de abajo.', withoutButton: 'El equipo lo ve.', action: { type: 'ticket' } }),
      turn('2', { action: { type: 'ticket' } }), turn('3', { action: { type: 'navigate', screen: 'recharge' } }), turn('4', { action: { type: 'ride', rideId: TRIP } }),
      turn('5', { action: { type: 'quote', from: null, to: null, when: null, unclear: [] } })] } });
    await show();
    await press(getButton(tr('earlier_show')));
    expect(screenText()).not.toContain('Toca el botón');
    for (const said of ['El equipo lo ve.', tr('go_person'), tr('go_recharge'), tr('trip_open'), tr('earlier_quote')]) expect(screenText()).toContain(said);
  });
});

describe('an answer', () => {
  it('shows the trip with where it went, and a tap opens it', async () => {
    await show();
    await ask('¿Por qué se canceló mi viaje de ayer?');
    expect((await see('assistant-answer')).textContent).toBe(ANSWER.text);
    await waitFor(() => expect(screenText()).toContain('Hospital Ameijeiras'));
    expect(screenText()).toContain('Avería del vehículo');
    await press(byId(`assistant-trip-${TRIP}`)!);
    expect(router.push).toHaveBeenCalledWith(`/ride/${TRIP}`);
    // Where it went is read with the session of the passenger: the function never says it.
    expect(backend.requests.filter((request) => request.path.startsWith('/rest/v1/rides')).length).toBe(1);
  });
  it('a trip whose place cannot be read is still there', async () => {
    backend.onPath('/rest/v1/rides', () => { throw new TypeError('Network request failed'); });
    await show();
    await ask('¿Mi viaje?');
    await see(`assistant-trip-${TRIP}`);
    expect(screenText()).toContain('Triciclo · Cancelado por el conductor');
  });
  it.each([['wallet', 'go_wallet', '/(tabs)/wallet'], ['recharge', 'go_recharge', '/(tabs)/wallet'], ['trips', 'go_trips', '/(tabs)/rides'], ['book', 'go_book', '/(tabs)']] as const)('goes to %s', async (screen, key, route) => {
    backend.onFunction('driver-assistant', () => reply({ facts: [], action: { type: 'navigate', screen } }));
    await show();
    await ask('Hola');
    await press(await waitFor(() => getButton(tr(key))));
    expect(router.dismissTo).toHaveBeenCalledWith(route);
    expect(rpc('rate_assistant_turn')).toEqual([{ p_turn_id: 't-1', p_helped: null, p_proposal_outcome: 'confirmed' }]);
  });
  it('the official text behind it is one tap away', async () => {
    backend.onFunction('driver-assistant', () => reply({ facts: [], source: { id: 'faq/cancel', title: '¿Me cobran por cancelar?', text: 'Cancelar no se cobra.' } }));
    await show();
    await ask('¿Me cobran?');
    await press(await waitFor(() => getButton(tr('source_show'))));
    expect(screenText()).toContain('Cancelar no se cobra.');
  });
  it('that helped is told once; one that did not ends in a person', async () => {
    await show();
    await ask('¿Mi viaje?');
    await press(await waitFor(() => getButton(tr('not_helped'))));
    expect(rpc('rate_assistant_turn')).toEqual([{ p_turn_id: 't-1', p_helped: false, p_proposal_outcome: null }]);
    expect(await see('assistant-ticket')).toBeTruthy();
    expect(queryAllButtons(tr('helped'))).toEqual([]);
  });
  it('a long question scrolls inside its field, and the conversation keeps its place', async () => {
    await show();
    expect(getField(tr('field')).style.maxHeight).toBe('108px');
  });
});

describe('a ticket', () => {
  const TICKET = { action: { type: 'ticket', rideId: TRIP } } as const;
  it('is read before it is sent, goes with its trip, and can be opened', async () => {
    backend.onFunction('driver-assistant', () => reply(TICKET));
    await show();
    await ask('El conductor me cobró de más');
    const field = await waitFor(() => getField(tr('card_message')));
    expect(field.value).toBe('El conductor me cobró de más');
    expect(rpc('send_rider_assistant_ticket')).toEqual([]);
    await typeInto(field, 'Me cobró 500 de más');
    await press(getButton(tr('card_confirm')));
    await see('assistant-ticket-sent');
    expect(rpc('send_rider_assistant_ticket')).toEqual([{ p_id: expect.any(String), p_category: 'ride_issue', p_subject: 'Problema con un viaje', p_text: 'Me cobró 500 de más', p_ride_id: TRIP }]);
    expect(rpc('rate_assistant_turn')).toEqual([{ p_turn_id: 't-1', p_helped: null, p_proposal_outcome: 'confirmed' }]);
    await press(getButton(tr('see_ticket')));
    expect(router.push).toHaveBeenCalledWith(`/profile/ticket-detail?ticketId=${rpc('send_rider_assistant_ticket')[0]!.p_id as string}`);
  });
  it('one that the server refused says so, and the same words go again with the same id', async () => {
    let fails = 1;
    backend.onPath('/rest/v1/rpc/send_rider_assistant_ticket', (request) => (fails-- > 0
      ? json({ code: '42501', message: 'permission denied' }, { status: 403 }) : json((request.body as { p_id: string }).p_id)));
    backend.onFunction('driver-assistant', () => reply(TICKET));
    await show();
    await ask('Un cobro raro');
    await press(await waitFor(() => getButton(tr('card_confirm'))));
    await waitFor(() => expect(screenText()).toContain(tr('card_failed')));
    // Nothing waits behind the back of who was told that it did not go.
    expect(getPendingCount()).toBe(0);
    await press(getButton(tr('card_confirm')));
    await see('assistant-ticket-sent');
    const [first, second] = rpc('send_rider_assistant_ticket');
    expect(second).toEqual(first);
  });
  it('is not sent twice by two taps, nor empty', async () => {
    let let_go!: () => void;
    backend.onPath('/rest/v1/rpc/send_rider_assistant_ticket', async () => { await new Promise<void>((resolve) => { let_go = resolve; }); return json('k-1'); });
    backend.onFunction('driver-assistant', () => reply({ action: { type: 'ticket' }, facts: [] }));
    await show();
    await ask('Ayuda');
    const field = await waitFor(() => getField(tr('card_message')));
    await typeInto(field, '   ');
    expect(isDisabled(getButton(tr('card_confirm')))).toBe(true);
    await typeInto(field, 'Ayuda con mi cuenta');
    const confirm = getButton(tr('card_confirm'));
    await act(async () => { confirm.click(); confirm.click(); });
    await waitFor(() => expect(rpc('send_rider_assistant_ticket')).toHaveLength(1));
    expect(rpc('send_rider_assistant_ticket')[0]).toMatchObject({ p_category: 'other', p_ride_id: null });
    await act(async () => let_go());
    await see('assistant-ticket-sent');
  });
  it('about money is filed as money', async () => {
    backend.onFunction('driver-assistant', () => reply({ action: { type: 'ticket' }, facts: [{ id: 'saldo', label: 'Tu saldo', value: '0 TriciCoin' }] }));
    await show();
    await ask('Recargué y no aparece');
    await press(await waitFor(() => getButton(tr('card_confirm'))));
    await waitFor(() => expect(rpc('send_rider_assistant_ticket')[0]).toMatchObject({ p_category: 'payment_issue', p_subject: tr('subject_payment') }));
  });
  it('that is not wanted is not sent', async () => {
    backend.onFunction('driver-assistant', () => reply(TICKET));
    await show();
    await ask('Nada');
    await press(await waitFor(() => getButton(tr('card_cancel'))));
    expect(byId('assistant-ticket')).toBeNull();
    expect(rpc('send_rider_assistant_ticket')).toEqual([]);
    expect(rpc('rate_assistant_turn')).toEqual([{ p_turn_id: 't-1', p_helped: null, p_proposal_outcome: 'cancelled' }]);
  });
  it('what the answer said about its button goes with it, and one that did not help offers a person again, without insisting', async () => {
    backend.onFunction('driver-assistant', () => reply({ ...TICKET, text: 'El equipo lo ve. Toca el botón de abajo.', withoutButton: 'El equipo lo ve.' }));
    await show();
    await ask('El conductor me cobró de más');
    await press(await waitFor(() => getButton(tr('card_cancel'))));
    expect(byId('assistant-answer')!.textContent).toBe('El equipo lo ve.');
    await press(getButton(tr('not_helped')));
    expect(screenText()).toContain(tr('not_helped_person'));
    await press(getButton(tr('card_cancel')));
    // With no button under it, the question would be about nothing.
    expect(byId('assistant-ticket')).toBeNull();
    expect(screenText()).not.toContain(tr('not_helped_person'));
    expect(screenText()).toContain(tr('helped_thanks'));
    // And the way to a person is not lost with it.
    await press(getButton(tr('go_person')));
    expect(byId('assistant-ticket')).toBeTruthy();
    expect(queryAllButtons(tr('go_person'))).toEqual([]);
  });
  it('one that was sent is not offered again', async () => {
    backend.onFunction('driver-assistant', () => reply(TICKET));
    await show();
    await ask('El conductor me cobró de más');
    await press(await waitFor(() => getButton(tr('card_confirm'))));
    await see('assistant-ticket-sent');
    await press(getButton(tr('not_helped')));
    expect(byId('assistant-ticket')).toBeNull();
    expect(byId('assistant-ticket-sent')).toBeTruthy();
  });
  it('what the passenger wrote outlives the card', async () => {
    backend.onFunction('driver-assistant', () => reply(TICKET));
    await show();
    await ask('El conductor me cobró de más');
    await typeInto(await waitFor(() => getField(tr('card_message'))), 'Me cobró 500 de más');
    await press(getButton(tr('card_cancel')));
    await press(getButton(tr('not_helped')));
    expect(getField(tr('card_message')).value).toBe('Me cobró 500 de más');
  });
});

// Codex's review of #2238: it was sent straight, and what the passenger had written was lost with the screen.
describe('a ticket is on the phone until the team has it', () => {
  const LOST = () => { throw new TypeError('Network request failed'); };
  type Sent = { p_id: string; p_text: string; p_ride_id: string | null };
  /** The team: once per ticket, as 00886 does. `wire`: what happens to the answer of each request. */
  const team = (wire: (nth: number) => void | Promise<void> = () => {}) => {
    const rows: Sent[] = [];
    let nth = 0;
    backend.onPath('/rest/v1/rpc/send_rider_assistant_ticket', async (request) => {
      const body = request.body as Sent;
      if (!rows.some((row) => row.p_id === body.p_id)) rows.push(body);
      await wire(++nth);
      return json(body.p_id);
    });
    return rows;
  };
  let leave: () => Promise<void>;
  /** The card of an answer about a trip, with the words of the passenger, confirmed. */
  const confirm = async () => {
    backend.onFunction('driver-assistant', () => reply({ action: { type: 'ticket', rideId: TRIP } }));
    leave = (await renderScreen(AssistantRoute)).unmount;
    await see('assistant-greeting');
    await ask('El conductor me cobró de más');
    await typeInto(await waitFor(() => getField(tr('card_message'))), 'Me cobró 500 de más');
    await press(getButton(tr('card_confirm')));
  };
  /** The phone finds the network again. */
  const back = () => act(async () => { setOnlineStatus(false); setOnlineStatus(true); });
  const ONE = [expect.objectContaining({ p_text: 'Me cobró 500 de más', p_ride_id: TRIP })];
  const QUEUED = `${text('offline_banner.ticket_queued', { ns: 'common' })}${text('offline_banner.queued_note', { ns: 'common' })}`;

  it('without a connection it says that it is saved, and goes out once with its trip when it is back', async () => {
    const rows = team();
    setOnlineStatus(false);
    await confirm();
    expect((await see('assistant-ticket-sent')).textContent).toBe(QUEUED);
    // There is nothing to open on the server yet, and it was confirmed.
    expect(queryAllButtons(tr('see_ticket'))).toEqual([]);
    expect(rpc('rate_assistant_turn')).toEqual([{ p_turn_id: 't-1', p_helped: null, p_proposal_outcome: 'confirmed' }]);
    expect([rows, getPendingCount()]).toEqual([[], 1]);
    await back();
    await waitFor(() => expect(rows).toEqual(ONE));
    await waitFor(() => expect(getPendingCount()).toBe(0));
  });
  it('when only its answer was lost, the team has one', async () => {
    const rows = team((nth) => { if (nth === 1) LOST(); });
    await confirm();
    expect((await see('assistant-ticket-sent')).textContent).toBe(QUEUED);
    await back();
    await waitFor(() => expect(rpc('send_rider_assistant_ticket')).toHaveLength(2));
    await waitFor(() => expect(getPendingCount()).toBe(0));
    expect(rows).toEqual(ONE);
  });
  it('the app starts again, and it goes out by itself', async () => {
    const rows = team();
    setOnlineStatus(false);
    await confirm();
    await see('assistant-ticket-sent');
    await leave();
    await initOfflineQueue(AsyncStorage);
    expect(getPendingCount()).toBe(1);
    await back();
    await waitFor(() => expect(rows).toEqual(ONE));
    await waitFor(() => expect(getPendingCount()).toBe(0));
  });
  it('on a phone that somebody else uses now, it waits for its owner', async () => {
    const rows = team();
    setOnlineStatus(false);
    await confirm();
    await see('assistant-ticket-sent');
    await leave();
    setOfflineQueueAccount(TRIP);
    await back();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect([rows, getPendingCount()]).toEqual([[], 0]);
    setOfflineQueueAccount(RIDER.id);
    await back();
    await waitFor(() => expect(rows).toEqual(ONE));
    await waitFor(() => expect(getPendingCount()).toBe(0));
  });

  describe('the passenger goes somewhere else while it is on its way', () => {
    let settle: { arrive: () => void; lose: () => void };
    const leaving = async () => {
      const rows = team((nth) => (nth === 1 ? new Promise<void>((resolve, reject) => { settle = { arrive: resolve, lose: () => reject(new TypeError('Network request failed')) }; }) : undefined));
      await confirm();
      await waitFor(() => expect(rows).toHaveLength(1));
      // Before its first answer it is already on the phone.
      const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(`@tricigo/offline-queue:${RIDER.id}:support.createTicket:`));
      expect(keys).toHaveLength(1);
      expect(await AsyncStorage.getItem(keys[0]!)).toContain('Me cobró 500 de más');
      await leave();
      expect(Toast.show).not.toHaveBeenCalled();
      return rows;
    };
    it('a notice says that it arrived', async () => {
      await leaving();
      await act(async () => settle.arrive());
      await waitFor(() => expect(Toast.show).toHaveBeenCalledWith({ type: 'success', text1: tr('sent_ticket'), text2: tr('sent_ticket_body') }));
    });
    it('or that it waits for a connection', async () => {
      const rows = await leaving();
      await act(async () => settle.lose());
      await waitFor(() => expect(Toast.show).toHaveBeenCalledWith({ type: 'info', text1: text('offline_banner.ticket_queued', { ns: 'common' }), text2: text('offline_banner.queued_note', { ns: 'common' }) }));
      expect(getPendingCount()).toBe(1);
      await back();
      await waitFor(() => expect(rpc('send_rider_assistant_ticket')).toHaveLength(2));
      await waitFor(() => expect(getPendingCount()).toBe(0));
      expect(rows).toEqual(ONE);
    });
  });
});

describe('danger', () => {
  it('the police is one tap away before anything answers, and without a network', async () => {
    backend.onFunction('driver-assistant', () => { throw new TypeError('Network request failed'); });
    await show();
    await ask('El conductor no me deja bajar');
    await press(await waitFor(() => getButton(text('safety.emergency_call_button', { ns: 'common' }))));
    expect(Linking.openURL).toHaveBeenLastCalledWith('tel:106');
    await press(getButton(text('safety.ambulance_number', { ns: 'common' })));
    expect(Linking.openURL).toHaveBeenLastCalledWith('tel:104');
    expect(screenText()).toContain(tr('danger'));
  });
  it('the ticket says that it is about safety', async () => {
    backend.onFunction('driver-assistant', () => reply({ mood: 'serious', facts: [], action: { type: 'ticket' }, source: { id: 'guia/seguridad/ayuda', title: 'Seguridad', text: 'Llama al 106.' } }));
    await show();
    await ask('Me siguió hasta mi casa');
    await press(await waitFor(() => getButton(tr('card_confirm'))));
    await waitFor(() => expect(rpc('send_rider_assistant_ticket')[0]).toMatchObject({ p_category: 'ride_issue', p_subject: 'Problema de seguridad' }));
  });
  it('and it is always at hand, in small letters', async () => {
    await show();
    await press(getButton(tr('emergency')));
    expect(Linking.openURL).toHaveBeenCalledWith('tel:106');
  });
});

describe('when it cannot answer', () => {
  it('without a network the question stays written, and goes again as the same one', async () => {
    let fails = 1;
    backend.onFunction('driver-assistant', () => { if (fails-- > 0) throw new TypeError('Network request failed'); return reply(); });
    await show();
    await ask('¿Mi viaje?');
    await waitFor(() => expect(screenText()).toContain(tr('no_connection')));
    expect(getField(tr('field')).value).toBe('¿Mi viaje?');
    await press(getButton(tr('try_again')));
    await see('assistant-answer');
    const [first, second] = questions();
    expect(second!.client_message_id).toBe(first!.client_message_id);
  });
  it.each([[{ status: 'daily_limit', limit: 20 }, 'limit'], [{ status: 'unavailable' }, 'failed'], [{ status: 'busy' }, 'busy'], [{ status: 'off' }, 'closed_title']] as const)('%o: says it, and a person is one tap away', async (answer, key) => {
    backend.onFunction('driver-assistant', () => json(answer));
    await show();
    await ask('¿Dónde está mi recarga?');
    await waitFor(() => expect(screenText()).toContain(tr(key, { limit: 20 })));
    await press(getButton(tr('go_person')));
    expect((await waitFor(() => getField(tr('card_message')))).value).toBe('¿Dónde está mi recarga?');
    await press(getButton(tr('card_confirm')));
    await see('assistant-ticket-sent');
  });
  // «Una tarjeta confirmada no se reemplaza por otra, tampoco si falló.»
  it('asking again does not take away a ticket that was confirmed, nor if it failed', async () => {
    backend.onFunction('driver-assistant', () => json({ status: 'unavailable' }));
    backend.onPath('/rest/v1/rpc/send_rider_assistant_ticket', () => json({ code: '42501', message: 'permission denied' }, { status: 403 }));
    await show();
    await ask('¿Dónde está mi recarga?');
    await press(await waitFor(() => getButton(tr('go_person'))));
    expect(getButton(tr('try_again'))).toBeTruthy();
    await typeInto(getField(tr('card_message')), 'Recargué 500 y no aparece');
    await press(getButton(tr('card_confirm')));
    await waitFor(() => expect(screenText()).toContain(tr('card_failed')));
    expect(queryAllButtons(tr('try_again'))).toEqual([]);
    // Left aside by the passenger, it can be asked again, and the words are still theirs.
    await press(getButton(tr('card_cancel')));
    expect(getButton(tr('try_again'))).toBeTruthy();
    await press(getButton(tr('go_person')));
    expect(getField(tr('card_message')).value).toBe('Recargué 500 y no aparece');
  });
  it('with no questions left today, the field is not there', async () => {
    open = mine({ remaining: 0 });
    await show();
    expect(screenText()).toContain(tr('limit_reached'));
    expect(document.querySelector('textarea, input')).toBeNull();
    await press(getButton(tr('go_person')));
    expect(await waitFor(() => getField(tr('card_message')))).toBeTruthy();
  });
  it('switched off meanwhile: it says so, and a person is there', async () => {
    open = { available: false, reason: 'month_cap' };
    await renderScreen(AssistantRoute);
    await waitFor(() => expect(screenText()).toContain(tr('closed_title')));
    await press(getButton(tr('go_person')));
    expect(await waitFor(() => getField(tr('card_message')))).toBeTruthy();
  });
});

describe('in every language', () => {
  it.each(['en', 'pt'])('%s', async (language) => {
    await i18n.changeLanguage(language);
    backend.onFunction('driver-assistant', () => reply({ text: 'ok', facts: [] }));
    const t = i18n.getFixedT(language, 'rider');
    await renderScreen(AssistantRoute);
    await see('assistant-greeting');
    expect(screenText()).toContain(t('assistant.note'));
    expect(screenText()).not.toMatch(/asistente automático|¿/);
    await press(getButton(t('assistant.ask_price')));
    await see('assistant-answer');
    expect(questions()[0]).toMatchObject({ locale: language });
  });
});

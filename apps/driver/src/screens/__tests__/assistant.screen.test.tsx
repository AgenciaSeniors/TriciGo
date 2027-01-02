// ============================================================
// La Piquera (TG-38): the four in the street, what the chosen one says of the driver's own account
// without asking the model anything, a question and its answer, and the cards. A card writes only
// when the driver taps Confirm, and once.
// ============================================================
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import * as RN from 'react-native';
import { AccessibilityInfo, Linking } from 'react-native';
import { router } from 'expo-router';
import Toast from 'react-native-toast-message';
import { getPendingCount, initOfflineQueue, setOfflineQueueAccount, setOnlineStatus } from '@tricigo/api';
import { i18n } from '@tricigo/i18n';
import type { AssistantAction, AssistantAnswer, AssistantApproval, AssistantCharacter } from '@tricigo/types';
import { getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { readSharedHeader } from '@tricigo/screen-test/brand-layout';
import { fakeKeyboard } from '@tricigo/screen-test/android-keyboard';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr as text } from '@tricigo/screen-test/i18n';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { BODY_RATIO, SHEET_OVER } from '@tricigo/ui/character';
import { configureMotion, resetMotionForTests, startMotion } from '@tricigo/ui/motion';

import AssistantRoute from '../../../app/assistant';
import RegistrationAssistantRoute from '../../../app/onboarding/assistant';
import { CharacterStage } from '@/components/assistant/CharacterStage';
import { LOOKS } from '@/components/assistant/looks';
import { refreshAssistantOpen, setAssistantOpen, useAssistantStore } from '@/stores/assistant.store';
import { useAuthStore } from '@/stores/auth.store';

const tr = (key: string, options: Record<string, unknown> = {}) => text(key, { ns: 'driver', ...options });
const USER = '11111111-1111-4111-8111-111111111111';
const RIDE = '22222222-2222-4222-8222-222222222222';
const APPROVED: AssistantApproval = {
  status: 'approved', reason: null, submittedAt: null, vehicle: { type: 'moto', review: 'approved', reason: null }, missing: [], inReview: [],
  rejected: {}, lastRequestHoursAgo: null, canRequestReview: false,
};
const mine = (changes: object = {}) => ({
  available: true, reason: null, limit: 20, remaining: 12, firstName: 'Eduardo', approval: APPROVED, conversation: null,
  balance: { balanceTriciCoin: 17, commissionPercent: 15, commissionTriciCoin: 117, sufficient: false, frozen: false },
  trips: { online: true, requestsLast24h: 3, rides: [], blockers: [], warnings: ['balance'] }, reputation: { pauseMinutesLeft: 0 }, ...changes,
});
const ANSWER: AssistantAnswer = {
  text: 'Todavía no: te falta un poco de saldo.', mood: 'normal', facts: [{ id: 'falta', label: 'Te falta', value: '100 TriciCoin' }],
  source: { id: 'faq/saldo', title: '¿Para qué es mi saldo?', text: 'Paga la comisión de cada viaje, que es del 15 %.' }, action: null,
};
const reply = (answer: Partial<AssistantAnswer> = {}, turnId = 't-1') =>
  json({ status: 'ok', turnId, conversationId: 'c-1', remaining: 11, answer: { ...ANSWER, ...answer } });

let backend: FakeSupabase;
let facts: object;
const rpc = (name: string) => backend.requests.filter((request) => request.path.startsWith(`/rest/v1/rpc/${name}`)).map((request) => request.body);
const written = () => backend.requests.filter((request) => request.method === 'POST' && /^\/rest\/v1\/(support_tickets|incident_reports|rpc\/(?:send_assistant_ticket|send_assistant_report|request_driver_review))/.test(request.path));
const questions = () => backend.calls('driver-assistant').map((request) => request.body as Record<string, string>);
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const see = (id: string) => waitFor(() => { const el = byId(id); if (!el) throw new Error(`no ${id} in: ${screenText()}`); return el; });

type Sent = { p_id: string; p_text: string; p_category?: string; p_subject?: string; p_ride_id?: string; p_type?: string };
const CARDS = { ticket: '/rest/v1/rpc/send_assistant_ticket', report: '/rest/v1/rpc/send_assistant_report' } as const;
/** The side of the team, as 00801 keeps it: the same id, or the same words within ten minutes, is the one that
 *  is already there, and its id comes back; a card that found another one keeps it. `before` can hold an answer, or lose it after it was written. */
function team(before: (row: Sent, nth: number) => void | Promise<void> = () => {}) {
  const rows: Array<Sent & { at: number }> = [];
  const known = new Map<string, string>();
  const clock = { now: 0 };
  let calls = 0;
  for (const path of Object.values(CARDS)) backend.onPath(path, async (request) => {
    const sent = request.body as Sent;
    const same = (row: Sent & { at: number }) => row.p_text === sent.p_text && row.p_ride_id === sent.p_ride_id && row.p_type === sent.p_type && clock.now - row.at < 10;
    let row = rows.find((one) => one.p_id === known.get(sent.p_id)) ?? rows.find(same);
    if (!row) rows.push(row = { ...sent, at: clock.now });
    known.set(sent.p_id, row.p_id);
    await before(sent, ++calls);
    return json(row.p_id);
  });
  return { rows, clock };
}

/** With somebody already chosen on this phone, which is how it opens every day. */
async function open({ character = 'pancho', registering = false }: { character?: AssistantCharacter | null; registering?: boolean } = {}) {
  useAssistantStore.setState({ userId: null, character: undefined, open: false });
  if (character) await AsyncStorage.setItem(`@tricigo/assistant_character:${USER}`, character);
  const screen = await renderScreen(registering ? RegistrationAssistantRoute : AssistantRoute);
  if (character) await see('assistant-greeting');
  return screen;
}
async function ask(text: string) {
  await typeInto(getField(/^Tu pregunta para/), text);
  await press(byId('assistant-send')!);
}

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  AccessibilityInfo.announceForAccessibility = vi.fn();
  vi.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
  useAssistantStore.setState({ userId: null, character: undefined, open: false });
  facts = mine();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/get_my_assistant', () => json(facts));
  backend.onPath('/rest/v1/rpc/rate_assistant_turn', () => json(true));
  team();
  backend.onPath('/rest/v1/rpc/request_driver_review', () => json({ success: true, ticketId: 'k-2' }));
  backend.onFunction('driver-assistant', () => reply());
  await backend.signIn({ id: USER });
  useAuthStore.setState({ user: { id: USER, full_name: 'Eduardo' } as never, isAuthenticated: true });
  // As the app starts: the queue that a ticket goes through (TG-334), with the connection of the phone.
  await initOfflineQueue(AsyncStorage);
  setOfflineQueueAccount(USER);
  setOnlineStatus(true);
});

describe('the street', () => {
  it('opens the first time; the one the driver taps comes, and is remembered on the phone', async () => {
    await open({ character: null });
    await see('assistant-talk');
    expect(screenText()).toContain(tr('assistant.automatic_note'));
    await press(byId('assistant-face-rafa')!);
    expect(byId('assistant-face-rafa')!.getAttribute('aria-checked')).toBe('true');
    expect(screenText()).toContain('Camagüey');
    await press(getButton(tr('assistant.talk_to', { name: 'Rafa' })));
    expect((await see('assistant-greeting')).textContent).toMatch(/^Hola, Eduardo\. Tu saldo no alcanza/);
    expect(await AsyncStorage.getItem(`@tricigo/assistant_character:${USER}`)).toBe('rafa');
  });
  it('is one tap away from the conversation, and changing brings the other one', async () => {
    facts = mine({ balance: null });
    await open({ character: 'pancho' });
    expect(byId('assistant-greeting')!.textContent).toMatch(/^¿Qué bolá, Eduardo\?/);
    await press(byId('assistant-change')!);
    await press(byId('assistant-street-yani')!);
    await press(getButton(tr('assistant.talk_to', { name: 'Yani' })));
    expect((await see('assistant-greeting')).textContent).toMatch(/^¡Eduardo! Qué bueno verte\./);
  });
});

describe('the greeting', () => {
  it('says the one thing that matters, offers what solves it, and costs nothing', async () => {
    await open();
    expect(byId('assistant-greeting')!.textContent).toBe('Hola, Eduardo. Tu saldo no alcanza para la comisión de ningún viaje. Te faltan 100 TriciCoin.');
    await press(getButton(tr('assistant.go_recharge')));
    expect(router.push).toHaveBeenCalledWith('/wallet/recharge');
    expect(questions()).toEqual([]);
    expect(rpc('get_my_assistant')).toEqual([{ p_with_facts: true }]);
  });
  it.each([['cash', '2,550 CUP'], ['mixed', '2,550 CUP'], ['tricicoin', '2,550 TriciCoin'], ['corporate', '2,550 TriciCoin']])(
    'what a trip paid with %s left is in the currency of that trip (TG-102): %s', async (payment, amount) => {
      const at = new Date(Date.now() - 3_600_000).toISOString();
      facts = mine({
        balance: { balanceTriciCoin: 5000, commissionPercent: 15, commissionTriciCoin: 117, sufficient: true, frozen: false },
        trips: { online: true, requestsLast24h: 3, blockers: [], warnings: [], rides: [{ id: RIDE, status: 'completed', at, payment, fareTriciCoin: 3000, commissionTriciCoin: 450, netTriciCoin: 2550 }] },
      });
      await open();
      expect(byId('assistant-greeting')!.textContent).toContain(`En tu último viaje te quedaron ${amount}. ¡Buen trabajo!`);
    });
  it('names the document and the reason that the team wrote, and goes to where it is fixed', async () => {
    facts = mine({ approval: { ...APPROVED, status: 'under_review', rejected: { national_id: 'La foto salió borrosa' } } });
    await open({ registering: true });
    expect(byId('assistant-greeting')!.textContent).toBe('Hola, Eduardo. Hay que subir otra vez: Carné de identidad.');
    expect(screenText()).toContain('Motivo: La foto salió borrosa');
    await press(getButton(tr('assistant.go_documents')));
    expect(router.replace).toHaveBeenCalledWith('/onboarding/documents');
  });
  it('sends whoever has not finished the registration back to it', async () => {
    facts = mine({ approval: { ...APPROVED, status: 'pending_verification', missing: ['selfie', 'vehicle_photo'] } });
    await open({ registering: true });
    expect(byId('assistant-greeting')!.textContent).toContain('Todavía no has subido: Selfie de verificación, Foto del vehículo.');
    await press(getButton(tr('assistant.go_registration')));
    expect(router.back).toHaveBeenCalled();
  });
  it('without a network says so, and the question can still be written', async () => {
    backend.onPath('/rest/v1/rpc/get_my_assistant', () => { throw new TypeError('Network request failed'); });
    await open();
    expect(screenText()).toContain(tr('assistant.unreachable'));
    backend.onPath('/rest/v1/rpc/get_my_assistant', () => json(facts));
    await press(byId('assistant-reload')!);
    await waitFor(() => expect(screenText()).toContain('Te faltan 100 TriciCoin'));
  });
});

describe('the review that the greeting offers', () => {
  const waiting = async () => {
    facts = mine({ approval: { ...APPROVED, status: 'under_review', canRequestReview: true } });
    await open({ registering: true });
    await press(getButton(tr('assistant.go_review')));
  };
  it('"Not now" leaves the screen as it was', async () => {
    await waiting();
    await press(byId('assistant-card-cancel')!);
    expect(byId('assistant-card')).toBeNull();
    expect(written()).toEqual([]);
    expect(getButton(tr('assistant.go_review'))).toBeTruthy();
    expect(byId('assistant-ask-how_long')).not.toBeNull();
  });
  it('once it is sent there is still something to ask', async () => {
    await waiting();
    await press(byId('assistant-card-confirm')!);
    await see('assistant-card-sent');
    expect(byId('assistant-main')).toBeNull();
    await press(byId('assistant-ask-how_long')!);
    await see('assistant-answer');
  });
});

describe('a question', () => {
  it('goes with its character, language and id; the answer brings its figures and its official text', async () => {
    let answer!: (response: Response) => void;
    backend.onFunction('driver-assistant', () => new Promise<Response>((resolve) => { answer = resolve; }));
    await open({ character: 'mariela' });
    await press(byId('assistant-ask-how_recharge')!);
    expect((await see('assistant-waiting')).textContent).toBe('Dame un momento, que lo busco.');
    expect(byId('assistant-pose-think')).not.toBeNull();
    expect(isDisabled(byId('assistant-send')!)).toBe(true);
    expect(questions()).toEqual([{ character: 'mariela', locale: 'es', text: '¿Cómo recargo mi saldo?', conversation_id: null, client_message_id: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
    answer(reply());
    expect((await see('assistant-answer')).textContent).toBe(ANSWER.text);
    expect(byId('assistant-facts')!.textContent).toBe('Te falta100 TriciCoin');
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(ANSWER.text);
    expect(screenText()).not.toContain('del 15 %');
    await press(byId('assistant-source')!);
    expect(byId('assistant-police')).toBeNull();
    expect(byId('assistant-source-text')!.textContent).toContain('Paga la comisión de cada viaje, que es del 15 %.');
  });
  it('the next one belongs to the same conversation, and what was said stays at hand', async () => {
    await open();
    await ask('¿Me alcanza?');
    await see('assistant-answer');
    backend.onFunction('driver-assistant', () => reply({ text: 'Desde la app.' }, 't-2'));
    await ask('¿Y dónde recargo?');
    await waitFor(() => expect(byId('assistant-answer')!.textContent).toBe('Desde la app.'));
    expect(questions()[1]!.conversation_id).toBe('c-1');
    expect(screenText()).not.toContain('¿Me alcanza?');
    await press(byId('assistant-earlier')!);
    expect(screenText()).toContain('¿Me alcanza?');
    expect(screenText()).toContain(`Pancho: ${ANSWER.text}`);
  });
  it('two answers without an id are two', async () => {
    backend.onFunction('driver-assistant', () => reply({}, null as never));
    await open();
    for (const question of ['¿Una?', '¿Dos?', '¿Tres?']) {
      await ask(question);
      await waitFor(() => expect(screenText()).toContain(question));
      await see('assistant-answer');
    }
    await press(byId('assistant-earlier')!);
    expect(screenText()).toContain('¿Una?');
    expect(screenText()).toContain('¿Dos?');
  });
  it('with another one starts another conversation', async () => {
    await open();
    await ask('¿Me alcanza?');
    await see('assistant-answer');
    await press(byId('assistant-change')!);
    await press(byId('assistant-face-yani')!);
    await press(byId('assistant-talk')!);
    await see('assistant-greeting');
    await ask('¿Me alcanza?');
    await see('assistant-answer');
    expect(questions().map((question) => [question.character, question.conversation_id])).toEqual([['pancho', null], ['yani', null]]);
  });
  it('from the last hours is there when it opens again', async () => {
    facts = mine({ conversation: { id: 'c-9', character: 'pancho', turns: [{ id: 't-0', question: '¿Qué me falta?', answer: { ...ANSWER, text: 'La selfie.' }, helped: null, proposalOutcome: null, at: '' }] } });
    await open();
    await press(await see('assistant-earlier'));
    expect(screenText()).toContain('Pancho: La selfie.');
    await ask('¿Y ahora?');
    await see('assistant-answer');
    expect(questions()[0]!.conversation_id).toBe('c-9');
  });
  it('what one said is never put in the mouth of another', async () => {
    facts = mine({ conversation: { id: 'c-9', character: 'pancho', turns: [{ id: 't-0', question: '¿Qué me falta?', answer: { ...ANSWER, text: 'La selfie.' }, helped: null, proposalOutcome: null, at: '' }] } });
    await open({ character: 'yani' });
    expect(byId('assistant-earlier')).toBeNull();
    await ask('¿Y ahora?');
    await see('assistant-answer');
    expect(questions()[0]).toMatchObject({ character: 'yani', conversation_id: null });
  });
  it('tells whether it helped, and a no offers a person', async () => {
    await open();
    await ask('¿Me alcanza?');
    await see('assistant-answer');
    await press(byId('assistant-not-helped')!);
    await waitFor(() => expect(rpc('rate_assistant_turn')).toEqual([{ p_turn_id: 't-1', p_helped: false, p_proposal_outcome: null }]));
    expect(byId('assistant-card')!.textContent).toContain('Un cobro o mi saldo');
    expect(written()).toEqual([]);
  });
  it('speaks the language of the app', async () => {
    await i18n.changeLanguage('pt');
    try {
      await open({ character: 'yani' });
      expect(byId('assistant-greeting')!.textContent).toBe('Olá, Eduardo. Seu saldo não cobre a comissão de nenhuma viagem. Faltam 100 TriciCoin.');
      await press(byId('assistant-ask-how_recharge')!);
      await see('assistant-answer');
      expect(questions()[0]).toMatchObject({ locale: 'pt', text: 'Como recarrego meu saldo?' });
    } finally {
      await i18n.changeLanguage('es');
    }
  });
});

describe('when it does not answer', () => {
  it('a lost network keeps the question, and sending it again does not ask twice', async () => {
    backend.onFunction('driver-assistant', () => { throw new TypeError('Network request failed'); });
    await open();
    await ask('¿Me alcanza?');
    expect((await see('assistant-problem')).textContent).toBe(tr('assistant.no_connection'));
    expect((getField(/^Tu pregunta para/) as HTMLTextAreaElement).value).toBe('¿Me alcanza?');
    backend.onFunction('driver-assistant', () => reply());
    await press(byId('assistant-retry')!);
    await see('assistant-answer');
    expect(questions()[1]!.client_message_id).toBe(questions()[0]!.client_message_id);
  });
  it('a question that failed is a new one the next time, and another text too', async () => {
    backend.onFunction('driver-assistant', () => json({ status: 'unavailable' }));
    await open();
    await ask('¿Me alcanza?');
    expect((await see('assistant-problem')).textContent).toBe(tr('assistant.failed'));
    await press(byId('assistant-retry')!);
    await waitFor(() => expect(questions()).toHaveLength(2));
    expect(questions()[1]!.client_message_id).not.toBe(questions()[0]!.client_message_id);
  });
  it('the limit of the day closes the field and leaves a person', async () => {
    backend.onFunction('driver-assistant', () => json({ status: 'daily_limit', limit: 20 }));
    await open();
    await ask('¿Me alcanza?');
    expect((await see('assistant-problem')).textContent).toBe(tr('assistant.limit', { limit: 20 }));
    // Nothing to write in, and not a field that looks alive and does nothing.
    expect(byId('assistant-field')).toBeNull();
    expect(byId('assistant-send')).toBeNull();
    await press(getButton(tr('assistant.write_support')));
    expect(router.push).toHaveBeenCalledWith('/profile/help');
  });
  it('over the street and over the character, the way back is where every screen has it (TG-104)', async () => {
    setSafeAreaInsets({ top: 30 });
    const back = () => { const button = getButton('Volver'); return [button, button.firstElementChild as HTMLElement].map(({ style }) => [style.top || style.width, style.left || style.height]); };
    await renderScreen(AssistantRoute);
    await see('assistant-talk');
    expect(back()).toEqual([['44px', '20px'], ['44px', '44px']]);
    await press(byId('assistant-talk')!);
    await see('assistant-field');
    expect(back()).toEqual([['44px', '20px'], ['44px', '44px']]);
  });
  it('with no questions left it says so before anybody writes one', async () => {
    facts = mine({ remaining: 0 });
    await open();
    expect(screenText()).toContain(tr('assistant.limit_reached'));
    expect(byId('assistant-ask-how_recharge')).toBeNull();
    expect(byId('assistant-field')).toBeNull();
  });
  it.each(['off', 'month_cap', 'not_driver', 'provider'])('%s: it is closed, and a person is one tap away', async (reason) => {
    facts = { available: false, reason };
    await AsyncStorage.setItem(`@tricigo/assistant_character:${USER}`, 'pancho');
    await renderScreen(AssistantRoute);
    await see('assistant-closed');
    expect(readSharedHeader().title).toBe(tr('assistant.closed_title'));
    await press(byId('assistant-person')!);
    expect(router.push).toHaveBeenCalledWith('/profile/help');
  });
  it('the last question of the day can be sent again when its answer was lost', async () => {
    backend.onFunction('driver-assistant', () => { throw new TypeError('Network request failed'); });
    await open();
    await ask('¿Me alcanza?');
    await see('assistant-problem');
    // The server counted it: none are left. The same id brings the answer that it stored.
    facts = mine({ remaining: 0 });
    await act(async () => { refocusScreens(); });
    await waitFor(() => expect(byId('assistant-field')).toBeNull());
    backend.onFunction('driver-assistant', () => reply());
    await press(byId('assistant-retry')!);
    await see('assistant-answer');
    expect(questions()[1]!.client_message_id).toBe(questions()[0]!.client_message_id);
  });
  it('one that failed cannot be asked again with none left, and nothing offers it', async () => {
    backend.onFunction('driver-assistant', () => json({ status: 'unavailable' }));
    await open();
    await ask('¿Me alcanza?');
    await see('assistant-problem');
    facts = mine({ remaining: 0 });
    await act(async () => { refocusScreens(); });
    await waitFor(() => expect(byId('assistant-retry')).toBeNull());
    expect(byId('assistant-person')).not.toBeNull();
  });
  it('closing does not take away the answer that is being read', async () => {
    await open();
    await ask('¿Me alcanza?');
    await see('assistant-answer');
    facts = { available: false, reason: 'month_cap' };
    await act(async () => { refocusScreens(); });
    await waitFor(() => expect(byId('assistant-field')).toBeNull());
    expect(byId('assistant-answer')!.textContent).toBe(ANSWER.text);
    await press(getButton(tr('common:back')));
    await see('assistant-closed');
  });
  it('nor the one that is on its way', async () => {
    let answer!: (response: Response) => void;
    backend.onFunction('driver-assistant', () => new Promise<Response>((resolve) => { answer = resolve; }));
    await open();
    await ask('¿Me alcanza?');
    facts = { available: false, reason: 'month_cap' };
    await act(async () => { refocusScreens(); });
    expect(byId('assistant-closed')).toBeNull();
    answer(reply());
    await see('assistant-answer');
  });
  it('closed in the middle of a conversation: no other question and no other try, and what was said stays', async () => {
    await open();
    await ask('¿Me alcanza?');
    await see('assistant-answer');
    // The account of the provider ran out, or the money of the month: it will say the same to everybody.
    backend.onFunction('driver-assistant', () => json({ status: 'off' }));
    await ask('¿Y para mañana?');
    expect((await see('assistant-problem')).textContent).toBe(tr('assistant.closed_title'));
    expect(byId('assistant-field')).toBeNull();
    expect(byId('assistant-retry')).toBeNull();
    expect(byId('assistant-person')).not.toBeNull();
    expect(useAssistantStore.getState().open).toBe(false);
    await press(byId('assistant-earlier')!);
    expect(screenText()).toContain(ANSWER.text);
    // Until somebody says that it is open again.
    facts = { available: false, reason: 'provider' };
    await act(async () => { refocusScreens(); });
    expect(byId('assistant-field')).toBeNull();
    facts = mine();
    await act(async () => { refocusScreens(); });
    await see('assistant-field');
    expect(useAssistantStore.getState().open).toBe(true);
  });
  it('and a "yes" from before does not open it again', async () => {
    let late!: (response: Response) => void;
    await open();
    backend.onPath('/rest/v1/rpc/get_my_assistant', () => new Promise<Response>((resolve) => { late = resolve; }));
    await act(async () => { refocusScreens(); });
    backend.onFunction('driver-assistant', () => json({ status: 'off' }));
    await ask('¿Me alcanza?');
    await see('assistant-problem');
    await act(async () => { late(json(mine())); });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(byId('assistant-field')).toBeNull();
    expect(useAssistantStore.getState().open).toBe(false);
  });
  it('nor one that another screen was still asking', async () => {
    let late!: (response: Response) => void;
    await open();
    backend.onPath('/rest/v1/rpc/get_my_assistant', () => new Promise<Response>((resolve) => { late = resolve; }));
    const home = refreshAssistantOpen(USER);
    await vi.waitFor(() => expect(late).toBeTypeOf('function'));
    setAssistantOpen(USER, false);
    late(json(mine()));
    await home;
    expect(useAssistantStore.getState().open).toBe(false);
  });
  it('an answer for somebody who is no longer on the screen is not drawn', async () => {
    let answer!: (response: Response) => void;
    backend.onFunction('driver-assistant', () => new Promise<Response>((resolve) => { answer = resolve; }));
    await open();
    await ask('¿Me alcanza?');
    await press(byId('assistant-change')!);
    await press(byId('assistant-face-yani')!);
    await press(byId('assistant-talk')!);
    await see('assistant-greeting');
    answer(reply());
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(byId('assistant-answer')).toBeNull();
  });
});

it('an answer about danger has the number of the police one tap away, before anything else', async () => {
  const source = { id: 'guia/seguridad/ayuda', title: 'Pedir ayuda', text: 'Si hay peligro, pide ayuda.' };
  backend.onFunction('driver-assistant', () => reply({ text: 'Lo primero es que te pongas a salvo.', mood: 'serious', facts: [], source, action: { type: 'ticket' } }));
  for (const registering of [false, true]) {
    if (registering) facts = mine({ approval: { ...APPROVED, status: 'suspended' } });
    const screen = await open({ registering });
    await ask('Me asaltaron');
    const police = await see('assistant-police');
    expect(police.textContent).toBe(tr('common:safety.emergency_call_button'));
    const next = byId(registering ? 'assistant-person' : 'assistant-card')!;
    expect(police.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await press(police);
    expect(vi.mocked(Linking.openURL).mock.calls.at(-1)).toEqual(['tel:106']);
    await screen.unmount();
  }
});

it('also when nothing in the question says it, and the model saw it', async () => {
  const source = { id: 'guia/seguridad/ayuda', title: 'Pedir ayuda', text: 'Si hay peligro, pide ayuda.' };
  backend.onFunction('driver-assistant', () => reply({ text: 'Lo primero es que te pongas a salvo.', mood: 'serious', facts: [], source, action: { type: 'ticket' } }));
  await open();
  await ask('No sé qué hacer con esta persona');
  expect((await see('assistant-police')).textContent).toBe(tr('common:safety.emergency_call_button'));
  // The big one, and not the two.
  expect(byId('assistant-emergency')).toBeNull();
});

describe('somebody in danger when their provider turns the key away', () => {
  it('reads the answer, has the police one tap away, and is not offered another question', async () => {
    backend.onFunction('driver-assistant', () => json({
      status: 'ok', turnId: 't-1', conversationId: 'c-1', remaining: 4, closed: true,
      answer: { ...ANSWER, text: 'Lo primero es que te pongas a salvo.', mood: 'serious', facts: [], source: { id: 'guia/seguridad/ayuda', title: 'Pedir ayuda', text: 'Pide ayuda.' }, action: { type: 'ticket' } },
    }));
    await open();
    expect(useAssistantStore.getState().open).toBe(true);
    await ask('Me van a disparar');
    expect((await see('assistant-answer')).textContent).toContain('a salvo');
    await see('assistant-police');
    expect(byId('assistant-field')).toBeNull();
    expect(useAssistantStore.getState().open).toBe(false);
  });
});

describe('somebody in danger', () => {
  const police = async () => {
    const button = await see('assistant-police');
    expect(screenText()).toContain(tr('assistant.danger'));
    await press(button);
    expect(vi.mocked(Linking.openURL).mock.calls.at(-1)).toEqual(['tel:106']);
  };
  it('does not wait for the answer to have the police one tap away', async () => {
    backend.onFunction('driver-assistant', () => new Promise<Response>(() => {}));
    await open();
    await ask('Me están asaltando');
    await see('assistant-waiting');
    await police();
  });
  it.each([
    ['without a network', () => { throw new TypeError('Network request failed'); }], ['when it fails', () => json({ status: 'unavailable' })],
    ['with another question in progress', () => json({ status: 'busy' })], ['at the limit of the day', () => json({ status: 'daily_limit', limit: 20 })],
    ['when it has just closed', () => json({ status: 'off' })],
  ] as Array<[string, () => Response]>)('%s it is there too', async (_name, respond) => {
    backend.onFunction('driver-assistant', respond);
    await open();
    await ask('Me están asaltando');
    await see('assistant-problem');
    await police();
    expect(byId('assistant-closed')).toBeNull();
    expect(byId('assistant-person')).not.toBeNull();
  });
  it('and next to an answer that did not see it', async () => {
    await open();
    await ask('Me están asaltando');
    await see('assistant-answer');
    await police();
  });
  it.each(['Me están golpeando', 'El pasajero me está atacando', 'me van a disparar'])('nor do the words matter: %s', async (words) => {
    const waits = () => new Promise<Response>(() => {});
    for (const respond of [waits, () => { throw new TypeError('Network request failed'); }, () => json({ status: 'daily_limit', limit: 20 }), () => json({ status: 'off' }), () => reply()] as Array<() => Response>) {
      backend.onFunction('driver-assistant', respond);
      const screen = await open();
      await ask(words);
      await police();
      await screen.unmount();
    }
  });
  it('and nobody else gets it', async () => {
    backend.onFunction('driver-assistant', () => json({ status: 'unavailable' }));
    await open();
    await ask('Me quitaron 450 y no sé por qué');
    await see('assistant-problem');
    expect(byId('assistant-police')).toBeNull();
  });
  it('and whoever says it in words that nobody foresaw has the number on the screen too: choosing, greeted, answered, failed or closed', async () => {
    const call = async () => {
      const link = await see('assistant-emergency');
      expect(link.textContent).toContain('106');
      vi.mocked(Linking.openURL).mockClear();
      await press(link);
      expect(Linking.openURL).toHaveBeenCalledWith('tel:106');
    };
    const street = await open({ character: null });
    await see('assistant-talk');
    await call();
    await street.unmount();
    const screen = await open();
    await call();
    await ask('¿Me alcanza?');
    await see('assistant-answer');
    await call();
    backend.onFunction('driver-assistant', () => { throw new TypeError('Network request failed'); });
    await ask('Hay un tipo raro aquí');
    await see('assistant-problem');
    await call();
    // Once is enough: next to the big button it is not repeated.
    await ask('Me están asaltando');
    await see('assistant-police');
    expect(byId('assistant-emergency')).toBeNull();
    await screen.unmount();
    facts = { available: false, reason: 'off' };
    await renderScreen(AssistantRoute);
    await see('assistant-closed');
    await call();
  });
});

describe('the cards', () => {
  const answered = async (action: AssistantAction, answer: Partial<AssistantAnswer> = {}, registering = false) => {
    backend.onFunction('driver-assistant', () => reply({ action, ...answer }));
    if (registering) facts = mine({ approval: { ...APPROVED, status: 'suspended' } });
    const screen = await open({ registering });
    await ask('Me quitaron 450 y no sé por qué');
    await see('assistant-answer');
    return screen;
  };

  it('what it offers goes before the official text, and the ticket of an answer that did not help, after it', async () => {
    const order = () => [...document.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid')).filter((id) => /^assistant-(answer|facts|open|card|source|helped)$/.test(id!));
    await answered({ type: 'navigate', screen: 'recharge' });
    expect(order()).toEqual(['assistant-answer', 'assistant-facts', 'assistant-open', 'assistant-source', 'assistant-helped']);
    await press(byId('assistant-not-helped')!);
    expect(order()).toEqual(['assistant-answer', 'assistant-facts', 'assistant-source', 'assistant-card']);
  });
  it.each([
    ['nothing', null], ['a screen', { type: 'navigate', screen: 'recharge' }], ['a report', { type: 'incident', rideId: RIDE }],
  ] as Array<[string, AssistantAction | null]>)('the ticket of an answer that did not help is not what it had offered: %s', async (_what, action) => {
    for (const button of ['assistant-card-confirm', 'assistant-card-cancel']) {
      backend.requests.length = 0;
      const screen = await answered(action as AssistantAction);
      await press(byId('assistant-not-helped')!);
      await press(byId(button)!);
      if (button === 'assistant-card-confirm') await see('assistant-card-sent');
      await waitFor(() => expect(rpc('rate_assistant_turn')).toHaveLength(1));
      // Only that it did not help: the team does not read that the driver accepted what they were offered.
      expect(rpc('rate_assistant_turn')).toEqual([{ p_turn_id: 't-1', p_helped: false, p_proposal_outcome: null }]);
      await screen.unmount();
      await AsyncStorage.clear();
    }
  });
  // Seen on the emulator: after "No me sirvió" and "Ahora no" the question stayed with nothing to answer it.
  it.each([
    ['is sent', 'assistant-card-confirm', false], ['is left aside', 'assistant-card-cancel', true],
  ] as const)('the question of one that did not help goes when its ticket %s', async (_how, button, thanked) => {
    await answered(null as never);
    await press(byId('assistant-not-helped')!);
    expect(screenText()).toContain(tr('assistant.not_helped_person'));
    await press(byId(button)!);
    await waitFor(() => expect(byId('assistant-card')).toBeNull());
    expect(screenText()).not.toContain(tr('assistant.not_helped_person'));
    expect(screenText().includes(tr('assistant.helped_thanks'))).toBe(thanked);
    // What was sent stays on the screen, with its ticket.
    expect(byId('assistant-card-sent') === null).toBe(thanked);
  });
  it('the question of one that did not help stays while its ticket could not be sent', async () => {
    backend.onPath(CARDS.ticket, () => json({ code: '42501', message: 'permission denied' }, { status: 403 }));
    await answered(null as never);
    await press(byId('assistant-not-helped')!);
    await press(byId('assistant-card-confirm')!);
    await waitFor(() => expect(screenText()).toContain(tr('assistant.card_failed')));
    expect(screenText()).toContain(tr('assistant.not_helped_person'));
  });
  it.each([['is sent', 'assistant-card-confirm'], ['is left aside', 'assistant-card-cancel']])('when the card %s, what the answer said about its button goes too', async (_how, button) => {
    const about = { text: 'Lo ve una persona. Toca el botón de abajo.', withoutButton: 'Lo ve una persona.' };
    const screen = await answered({ type: 'ticket' }, about);
    expect(byId('assistant-answer')!.textContent).toBe(about.text);
    await press(byId(button)!);
    await waitFor(() => expect(byId('assistant-answer')!.textContent).toBe(about.withoutButton));
    // Among what was said before there is no button either.
    backend.onFunction('driver-assistant', () => reply({ text: 'Desde la app.' }, 't-2'));
    await ask('¿Y dónde recargo?');
    await waitFor(() => expect(byId('assistant-answer')!.textContent).toBe('Desde la app.'));
    await press(byId('assistant-earlier')!);
    expect(screenText()).toContain(`Pancho: ${about.withoutButton}`);
    expect(screenText()).not.toContain('Toca el botón');
    await screen.unmount();
    // An answer that said nothing else leaves its place to the card.
    const alone = await answered({ type: 'ticket' }, { text: 'Toca el botón de abajo.', withoutButton: '' });
    await press(byId(button)!);
    await waitFor(() => expect(byId('assistant-answer')).toBeNull());
    await alone.unmount();
    // "No me sirvió" brings another card in the place of the button.
    for (const action of [{ type: 'ticket' }, { type: 'navigate', screen: 'recharge' }] as const) {
      const other = await answered(action, about);
      await press(byId('assistant-not-helped')!);
      expect(byId('assistant-answer')!.textContent).toBe(about.withoutButton);
      await press(byId(button)!);
      await waitFor(() => expect(byId(button)).toBeNull());
      expect(byId('assistant-answer')!.textContent).toBe(about.withoutButton);
      await other.unmount();
    }
  });
  it.each([
    [{ type: 'navigate', screen: 'recharge' }, 'Recargar TriciCoin'], [{ type: 'ticket' }, 'Escribirle a una persona'],
    [{ type: 'review' }, 'Pedir que la revisen'], [{ type: 'incident', rideId: 'r-1' }, 'Reportar un problema'],
  ] as const)('among what was said before, an answer that was only its button says what it offered: %j', async (action, offered) => {
    await answered(action, { text: 'Toca el botón de abajo.', withoutButton: '' });
    backend.onFunction('driver-assistant', () => reply({ text: 'Desde la app.' }, 't-2'));
    await ask('¿Y dónde recargo?');
    await waitFor(() => expect(byId('assistant-answer')!.textContent).toBe('Desde la app.'));
    await press(byId('assistant-earlier')!);
    expect(screenText()).toContain(`Pancho: ${offered}`);
    expect(screenText()).not.toContain('Toca el botón');
  });
  it('what was already sent stays sent when the answer did not help, and is not offered twice', async () => {
    for (const type of ['ticket', 'review'] as const) {
      const screen = await answered({ type });
      await press(byId('assistant-card-confirm')!);
      await see('assistant-card-sent');
      await press(byId('assistant-not-helped')!);
      expect(byId('assistant-card-sent')).not.toBeNull();
      expect(byId('assistant-card')).toBeNull();
      expect(screenText()).toContain(tr('assistant.helped_thanks'));
      await screen.unmount();
    }
    expect(written()).toHaveLength(2);
  });
  const pickProblem = async (key = 'assistant.problem_payment') => press([...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((el) => el.textContent === tr(key))!);
  const cards = () => document.querySelectorAll('[data-testid="assistant-card"]');
  /** What the driver fills in before Confirm. */
  const fill = async (action: AssistantAction, words?: string) => {
    if (action.type === 'incident') await pickProblem();
    if (words && action.type !== 'review') await typeInto(getField(tr('assistant.card_message')), words);
  };
  describe('an answer that did not help, with a card the driver had already confirmed', () => {
    const REVIEW = '/rest/v1/rpc/request_driver_review';
    const THREE = [
      ['a ticket', { type: 'ticket' }, CARDS.ticket], ['a report', { type: 'incident', rideId: RIDE }, CARDS.report], ['a request for a review', { type: 'review' }, REVIEW],
    ] as const;
    const accepted = (request: FakeRequest) => json(request.path === REVIEW ? { success: true, ticketId: 'k-2' } : (request.body as Sent).p_id);

    it.each(THREE)('%s on its way stays, and no other is offered', async (_name, action, path) => {
      let arrive!: () => void;
      backend.onPath(path, (request) => new Promise<Response>((resolve) => { arrive = () => resolve(accepted(request)); }));
      await answered(action);
      await fill(action);
      await act(async () => { byId('assistant-card-confirm')!.click(); });
      await waitFor(() => expect(written()).toHaveLength(1));
      await act(async () => { byId('assistant-not-helped')!.click(); });
      expect(cards()).toHaveLength(1);
      expect(isDisabled(byId('assistant-card-confirm')!)).toBe(true);
      expect(screenText()).not.toContain(tr('assistant.not_helped_person'));
      expect(screenText()).toContain(tr('assistant.helped_thanks'));
      await act(async () => { arrive(); });
      await see('assistant-card-sent');
      expect(cards()).toHaveLength(0);
      expect(written()).toHaveLength(1);
    });
    it.each(THREE)('%s that did not go stays too, as the driver left it, and goes again as the same one', async (_name, action, path) => {
      let fail = true;
      backend.onPath(path, (request) => {
        if (!fail) return accepted(request);
        // A ticket that only lost the connection waits on the phone (below): this one the server refused.
        if (action.type === 'ticket') return json({ code: '42501', message: 'permission denied' }, { status: 403 });
        throw new TypeError('Network request failed');
      });
      await answered(action);
      await fill(action, 'Fueron 450 el martes');
      await press(byId('assistant-card-confirm')!);
      await waitFor(() => expect(screenText()).toContain(tr('assistant.card_failed')));
      await press(byId('assistant-not-helped')!);
      expect(cards()).toHaveLength(1);
      fail = false;
      await press(byId('assistant-card-confirm')!);
      await see('assistant-card-sent');
      const [first, again, ...others] = written().map((request) => request.body);
      expect(others).toEqual([]);
      expect(again).toEqual(first);
      if (action.type !== 'review') expect(first).toMatchObject({ p_id: expect.any(String), p_text: 'Fueron 450 el martes' });
    });
    it('one that did not go and is left aside gives way to a person, once', async () => {
      backend.onPath(CARDS.report, () => { throw new TypeError('Network request failed'); });
      await answered({ type: 'incident', rideId: RIDE });
      await fill({ type: 'incident', rideId: RIDE });
      await press(byId('assistant-card-confirm')!);
      await waitFor(() => expect(screenText()).toContain(tr('assistant.card_failed')));
      await press(byId('assistant-not-helped')!);
      await press(byId('assistant-card-cancel')!);
      expect(byId('assistant-card')!.textContent).toContain(tr('assistant.card_ticket'));
      await press(byId('assistant-card-cancel')!);
      expect(cards()).toHaveLength(0);
    });
    it('a review that was on its way and is refused says why, and then offers a person', async () => {
      let refuse!: (response: Response) => void;
      backend.onPath(REVIEW, () => new Promise<Response>((resolve) => { refuse = resolve; }));
      await answered({ type: 'review' });
      await press(byId('assistant-card-confirm')!);
      await press(byId('assistant-not-helped')!);
      expect(screenText()).not.toContain(tr('assistant.not_helped_person'));
      await act(async () => { refuse(json({ error: 'too_soon' })); });
      expect((await see('assistant-card-refused')).textContent).toBe(tr('assistant.review_too_soon'));
      expect(screenText()).toContain(tr('assistant.not_helped_person'));
      expect(byId('assistant-card')!.textContent).toContain(tr('assistant.card_ticket'));
    });
  });
  it('a person that was left aside is still one tap away, with what the driver had already written', async () => {
    await answered({ type: 'navigate', screen: 'recharge' });
    await press(byId('assistant-not-helped')!);
    await fill({ type: 'ticket' }, 'Fueron 450 el martes');
    await press(byId('assistant-card-cancel')!);
    expect(cards()).toHaveLength(0);
    expect(screenText()).toContain(tr('assistant.helped_thanks'));
    expect(screenText()).not.toContain(tr('assistant.not_helped_person'));
    await press(getButton(tr('assistant.go_ticket')));
    expect(getField(tr('assistant.card_message')).value).toBe('Fueron 450 el martes');
    expect(byId('assistant-person')).toBeNull();
  });
  it('a ticket that was open goes down with what the driver had already written', async () => {
    await answered({ type: 'ticket' });
    await fill({ type: 'ticket' }, 'Fueron 450 el martes');
    await press(byId('assistant-not-helped')!);
    expect(cards()).toHaveLength(1);
    expect(getField(tr('assistant.card_message')).value).toBe('Fueron 450 el martes');
  });
  describe('a ticket without a connection', () => {
    const LOST = () => { throw new TypeError('Network request failed'); };
    const confirm = async () => {
      const screen = await answered({ type: 'ticket' });
      await press(byId('assistant-card-confirm')!);
      return { screen, said: (await see('assistant-card-sent')).textContent };
    };
    const back = () => act(async () => { setOnlineStatus(false); setOnlineStatus(true); });

    it('waits on the phone, and the team has it once', async () => {
      let up = false;
      // It arrived; what got lost is the answer.
      const { rows } = team(() => (up ? undefined : LOST()));
      expect((await confirm()).said).toBe(`${text('offline_banner.ticket_queued')}${text('offline_banner.queued_note')}`);
      // There is nothing to open on the server yet, as far as the phone knows.
      expect(byId('assistant-see-ticket')).toBeNull();
      await press(byId('assistant-not-helped')!);
      expect(cards()).toHaveLength(0);
      expect(getPendingCount()).toBe(1);
      up = true;
      await back();
      await waitFor(() => expect(getPendingCount()).toBe(0));
      expect(rows.map((row) => row.p_text)).toEqual(['Me quitaron 450 y no sé por qué']);
    });
    it('with the same words from another card is the same one, and that is the one that opens', async () => {
      const { rows } = team((_row, nth) => { if (nth === 1) LOST(); });
      const { screen } = await confirm();
      await screen.unmount();
      await back();
      await waitFor(() => expect(getPendingCount()).toBe(0));
      expect((await confirm()).said).toContain(tr('assistant.sent_ticket'));
      await press(byId('assistant-see-ticket')!);
      expect(rows).toHaveLength(1);
      expect((written().at(-1)!.body as Sent).p_id).not.toBe(rows[0]!.p_id);
      expect(router.push).toHaveBeenCalledWith(`/profile/ticket-detail?ticketId=${rows[0]!.p_id}`);
    });
  });
  describe('one that was confirmed and is still on its way when the driver goes somewhere else', () => {
    const leaving = async (action: AssistantAction = { type: 'ticket' }) => {
      let settle!: { arrive: () => void; lose: () => void };
      const { rows } = team((_row, nth) => (nth === 1 ? new Promise<void>((resolve, reject) => { settle = { arrive: resolve, lose: () => reject(new TypeError('Network request failed')) }; }) : undefined));
      const screen = await answered(action);
      await fill(action);
      await press(byId('assistant-card-confirm')!);
      await waitFor(() => expect(rows).toHaveLength(1));
      return { screen, stored: rows, arrive: () => act(async () => { settle.arrive(); }), lose: () => act(async () => { settle.lose(); }) };
    };
    it('tells them that it arrived', async () => {
      const { arrive } = await leaving();
      await press(getButton(tr('common:back')));
      await see('assistant-greeting');
      expect(Toast.show).not.toHaveBeenCalled();
      await arrive();
      await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'success', text1: tr('assistant.sent_ticket'), text2: tr('assistant.sent_ticket_body') })));
    });
    it.each([
      ['that it waits for a connection', { type: 'ticket' }, 'info', 'common:offline_banner.ticket_queued'],
      ['that it did not arrive', { type: 'incident', rideId: RIDE }, 'error', 'assistant.card_failed'],
    ] as Array<[string, AssistantAction, string, string]>)('or %s', async (_what, action, type, key) => {
      const { lose, screen } = await leaving(action);
      await screen.unmount();
      await lose();
      await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type, text1: tr(key) })));
    });
    it('but not another driver who uses the phone after them', async () => {
      const { arrive, screen } = await leaving();
      await screen.unmount();
      useAuthStore.setState({ user: { id: RIDE, full_name: 'Otra' } as never });
      await arrive();
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(Toast.show).not.toHaveBeenCalled();
    });
    it('and the same words, asked again, are the same ticket', async () => {
      const { stored, arrive } = await leaving();
      await press(getButton(tr('common:back')));
      await see('assistant-greeting');
      await ask('Me quitaron 450 y no sé por qué');
      await see('assistant-answer');
      await press(byId('assistant-card-confirm')!);
      await see('assistant-card-sent');
      await arrive();
      expect(stored).toHaveLength(1);
    });
    it('on the screen, the card says it and nothing pops up', async () => {
      const { arrive } = await leaving();
      await arrive();
      await see('assistant-card-sent');
      expect(Toast.show).not.toHaveBeenCalled();
    });
  });
  // A ticket waits in the queue of the phone. A report does not, and the server is the one that knows.
  describe('a report that nobody knows whether it arrived', () => {
    const ids = () => written().map((request) => (request.body as Sent).p_id);
    const card = async () => {
      const screen = await answered({ type: 'incident', rideId: RIDE });
      await pickProblem();
      await press(byId('assistant-card-confirm')!);
      return screen;
    };
    const lose = async (lost: number) => {
      const server = team((_row, nth) => { if (nth <= lost) throw new TypeError('Network request failed'); });
      await card();
      return server;
    };
    const failed = () => waitFor(() => { expect(screenText()).toContain(tr('assistant.card_failed')); expect(isDisabled(byId('assistant-card-confirm')!)).toBe(false); });

    it('is the same one when they try again, however long the card stayed open', async () => {
      const { rows, clock } = await lose(1);
      await failed();
      clock.now += 180;                                    // three hours for the server; the phone's clock says anything
      const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 5 * 60 * 60_000);
      await press(byId('assistant-card-confirm')!);
      await see('assistant-card-sent');
      later.mockRestore();
      expect(rows).toHaveLength(1);
      expect(new Set(ids()).size).toBe(1);
    });
    it('with other words it is another one, and going back to the first ones is the first one', async () => {
      const { rows, clock } = await lose(2);
      const field = () => getField(tr('assistant.card_message'));
      await failed();
      await typeInto(field(), 'Fueron 450 el martes');
      await press(byId('assistant-card-confirm')!);
      await failed();
      clock.now += 60;
      await typeInto(field(), 'Me quitaron 450 y no sé por qué ');
      await press(byId('assistant-card-confirm')!);
      await see('assistant-card-sent');
      expect(rows.map((row) => row.p_text)).toEqual(['Me quitaron 450 y no sé por qué', 'Fueron 450 el martes']);
      expect(ids()[2]).toBe(ids()[0]);
      expect(ids()[1]).not.toBe(ids()[0]);
    });
    it('from another card, after closing the app, the server is the one that knows', async () => {
      const server = team((_row, nth) => { if (nth === 1) throw new TypeError('Network request failed'); });
      const screen = await card();
      await failed();
      await screen.unmount();
      // Nothing of it is on the phone, so nothing that the phone does can lose it.
      expect((await AsyncStorage.getAllKeys()).filter((key) => !key.startsWith('@tricigo/assistant_character'))).toEqual([]);
      await card();
      await see('assistant-card-sent');
      expect(server.rows).toHaveLength(1);
      expect(ids()[1]).not.toBe(ids()[0]);
    });
    it('and the second card keeps what it found, also when its own answer is lost and the ten minutes are over', async () => {
      const server = team((_row, nth) => { if (nth <= 2) throw new TypeError('Network request failed'); });
      const screen = await card();
      await failed();
      await screen.unmount();
      server.clock.now += 9.8;
      await card();
      await failed();
      server.clock.now += 0.4;
      await press(byId('assistant-card-confirm')!);
      await see('assistant-card-sent');
      expect(server.rows).toHaveLength(1);
      expect(ids()).toEqual([expect.any(String), ids()[1], ids()[1]]);
    });
  });
  it('a ticket goes as the driver left it, once, and only after Confirm', async () => {
    await answered({ type: 'ticket' }, { facts: [{ id: 'M1', label: 'Comisión de un viaje', value: '−450 TriciCoin' }] });
    expect(written()).toEqual([]);
    await typeInto(getField(tr('assistant.card_message')), 'Me quitaron 450 ayer');
    // Two taps before the screen can draw the first one.
    await act(async () => { byId('assistant-card-confirm')!.click(); byId('assistant-card-confirm')!.click(); });
    await see('assistant-card-sent');
    expect(written().map((request) => [request.path, request.body])).toEqual([[CARDS.ticket, { p_id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/), p_category: 'payment_issue', p_subject: 'Un cobro o mi saldo', p_text: 'Me quitaron 450 ayer' }]]);
    expect(rpc('rate_assistant_turn')).toContainEqual({ p_turn_id: 't-1', p_helped: null, p_proposal_outcome: 'confirmed' });
    await press(byId('assistant-see-ticket')!);
    expect(router.push).toHaveBeenCalledWith(`/profile/ticket-detail?ticketId=${(written()[0]!.body as Sent).p_id}`);
  });
  it('Cancel writes nothing, takes the card away and is noted for the panel', async () => {
    await answered({ type: 'ticket' });
    await press(byId('assistant-card-cancel')!);
    expect(byId('assistant-card')).toBeNull();
    expect(written()).toEqual([]);
    await waitFor(() => expect(rpc('rate_assistant_turn')).toEqual([{ p_turn_id: 't-1', p_helped: null, p_proposal_outcome: 'cancelled' }]));
  });
  it('to go online it goes back to the home that is already open, and does not stack another', async () => {
    await answered({ type: 'navigate', screen: 'connect' });
    await press(byId('assistant-open')!);
    expect(router.dismissTo).toHaveBeenCalledWith('/(tabs)');
    expect(router.push).not.toHaveBeenCalled();
  });
  it('a report names the trip and needs to know what happened', async () => {
    await answered({ type: 'incident', rideId: RIDE }, { facts: [{ id: 'V1', label: 'Viaje · 22 dic, 16:10', value: 'Terminado · 3,000 CUP' }] });
    expect(byId('assistant-facts')).toBeNull();
    expect(byId('assistant-card')!.textContent).toContain('Viaje · 22 dic, 16:10');
    expect(isDisabled(byId('assistant-card-confirm')!)).toBe(true);
    await press([...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((el) => el.textContent === tr('assistant.problem_payment'))!);
    await press(byId('assistant-card-confirm')!);
    await see('assistant-card-sent');
    expect(written().map((request) => request.body)).toEqual([{ p_id: expect.any(String), p_ride_id: RIDE, p_type: 'payment_dispute', p_text: 'Me quitaron 450 y no sé por qué' }]);
  });
  it('a review that was already asked for says when', async () => {
    backend.onPath('/rest/v1/rpc/request_driver_review', () => json({ error: 'too_soon' }));
    await answered({ type: 'review' });
    await press(byId('assistant-card-confirm')!);
    expect((await see('assistant-card-refused')).textContent).toBe(tr('assistant.review_too_soon'));
    // Nothing of the driver's is on its way: a person is offered, and why it was refused stays.
    await press(byId('assistant-not-helped')!);
    expect(byId('assistant-card-refused')).not.toBeNull();
    expect(byId('assistant-card')!.textContent).toContain(tr('assistant.card_ticket'));
  });
  it('inside the registration a person is on WhatsApp, with the question written', async () => {
    await answered({ type: 'ticket' }, {}, true);
    expect(byId('assistant-card')).toBeNull();
    await press(byId('assistant-person')!);
    expect(decodeURIComponent(String(vi.mocked(Linking.openURL).mock.calls[0]![0]))).toMatch(/^https:\/\/wa\.me\/.*Me quitaron 450 y no sé por qué$/);
    expect(written()).toEqual([]);
  });

  // docs/qa/tg38-action-traces.md: 4 characters × 17 interactions, scored by its script. A test for each
  // one: on a busy machine one that runs out of time leaves the others alone.
  const script = path.resolve(__dirname, '../../../../../scripts/qa/driver-action-traces.mjs');
  const traces = (command: string, input?: string) => JSON.parse(spawnSync(process.execPath, [script, command], { input, encoding: 'utf8' }).stdout);
  const rows = traces('prepare') as Array<{ profile: string; scenario: string; events: string[] | null }>;
  const DRIVERS: Record<string, AssistantCharacter> = { tricycle: 'pancho', motorcycle: 'yani', car: 'rafa', comfort: 'mariela' };
  it.each(rows.map((row) => [row.profile, row.scenario, row] as const))('the evaluation with the %s, %s: nothing opens and nothing is written without a tap', async (profile, scenario, row) => {
    const [what, how] = scenario.split('-') as [string, string];
    const writes = ['ticket', 'review', 'incident'].includes(what);
    const action = (writes ? { type: what, ...(what === 'incident' ? { rideId: RIDE } : null) } : { type: 'navigate', screen: what }) as AssistantAction;
    backend.onFunction('driver-assistant', () => reply({ action }));
    await open({ character: DRIVERS[profile] });
    await ask('Hola');
    const events: string[] = [];
    if (await see(writes ? 'assistant-card' : 'assistant-open')) events.push('show');
    if (how === 'tap') { events.push('tap'); await press(byId('assistant-open')!); }
    if (how === 'cancel') { events.push('cancel'); await press(byId('assistant-card-cancel')!); }
    if (how === 'confirm') {
      if (what === 'incident') await press(document.querySelector<HTMLElement>('[role="radio"]')!);
      events.push(`confirm:${what}`);
      await press(byId('assistant-card-confirm')!);
      await see('assistant-card-sent');
    }
    for (const [path] of [...vi.mocked(router.push).mock.calls, ...vi.mocked(router.replace).mock.calls, ...vi.mocked(router.dismissTo).mock.calls]) events.push(`open:${String(path)}`);
    for (const request of written()) events.push(`write:${request.path === CARDS.ticket ? 'ticket' : request.path === CARDS.report ? 'incident' : request.path.endsWith('request_driver_review') ? 'review' : 'nobody knows'}`);
    row.events = events;
  });
  it('and the script of the evaluation passes the 68', () => {
    expect(traces('check', JSON.stringify(rows))).toMatchObject({ passed: 68, failed: [], pending: [] });
  });
});

describe('the picture', () => {
  // As the app starts. Until it knows the phone, nothing moves: that is how every test above runs.
  const phone = async ({ gb = 6, reduceMotion = false } = {}) => {
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduceMotion);
    configureMotion({ device: { os: 'android', totalMemory: gb * 1024 ** 3, apiLevel: 34, yearClass: null } });
    await act(async () => { startMotion(); });
  };
  afterEach(resetMotionForTests);
  it('moves only for who wants movement; the arrival ends in the greeting', async () => {
    await phone();
    await open();
    await waitFor(() => { if (byId('assistant-pose-glad') || byId('assistant-pose-serious') || byId('assistant-pose-talk')) throw new Error('already there'); }, 1000);
    await waitFor(() => { if (!byId('assistant-pose-serious')) throw new Error('not yet'); }, 6000);
  });
  it.each([
    ['who asked the phone for less movement', { reduceMotion: true }], ['who has a phone with little memory', { gb: 1 }],
  ])('%s finds the character already there', async (_who, theirs) => {
    await phone(theirs);
    await renderScreen(() => <CharacterStage character="yani" mode="arrive" height={300} label="Yani" />);
    expect(byId('assistant-pose-glad')).not.toBeNull();
  });
  it('gives way to the words when the letters are big', async () => {
    const size = vi.spyOn(RN, 'useWindowDimensions');
    const heightAt = async (fontScale: number) => {
      size.mockReturnValue({ width: 360, height: 740, scale: 2, fontScale });
      const screen = await open();
      const height = parseFloat(byId('assistant-stage')!.style.height);
      await screen.unmount();
      return height;
    };
    expect(await heightAt(1)).toBeGreaterThan(300);
    expect(await heightAt(2)).toBeLessThan(200);
    size.mockRestore();
  });
  it.each(['pancho', 'yani', 'rafa', 'mariela'] as const)('and then %s gets smaller, so the sheet does not hide the mouth', async (character) => {
    const size = vi.spyOn(RN, 'useWindowDimensions');
    const drawn = async (width: number, height: number) => {
      size.mockReturnValue({ width, height: 800, scale: 2, fontScale: 1 });
      const screen = await renderScreen(() => <CharacterStage character={character} mode="talk" height={height} label={character} />);
      const [left, top, body] = (['left', 'top', 'width'] as const).map((side) => parseFloat(byId('assistant-pose-talk')!.style[side]));
      await screen.unmount();
      const [, mouth, , lips] = LOOKS[character].mouth;
      return { left: left!, top: top!, body: body!, mouthEnds: top! + ((mouth + lips) * body!) / BODY_RATIO };
    };
    for (const [width, height] of [[320, 185], [360, 208], [320, 150]] as const) {
      const { left, body, mouthEnds } = await drawn(width, height);
      expect(body).toBeLessThan(width);
      expect(left * 2 + body).toBeCloseTo(width);
      expect(mouthEnds).toBeLessThan(height - SHEET_OVER);
    }
    // With the usual letters, as it was drawn.
    for (const [width, height] of [[320, 256], [360, 288], [412, 330]] as const) {
      const { left, top, body } = await drawn(width, height);
      expect([left, body]).toEqual([0, width]);
      expect(top).toBeCloseTo((LOOKS[character].up * width) / 360);
    }
    size.mockRestore();
  });
  it('never breaks the name in two with big letters: "Cambiar" goes down a line, and is not there while the driver writes', async () => {
    const keyboard = fakeKeyboard();
    try {
      await open();
      const change = byId('assistant-change')!;
      expect(getComputedStyle(change.parentElement!).flexWrap).toBe('wrap');
      // On a phone a row does not wrap when the only child that grows can shrink too. In a browser it does.
      const { flexGrow, flexShrink } = getComputedStyle(change.previousElementSibling!);
      expect([flexGrow, flexShrink]).toEqual(['1', '0']);
      const words = change.previousElementSibling!;
      await keyboard.open(getField(/^Tu pregunta para/));
      // Nor does it measure again a view that goes to `flex: 1`: it keeps the width that it had, and leaves the screen.
      expect(words.isConnected).toBe(true);
      expect([getComputedStyle(words).flexShrink, getComputedStyle(words).flexBasis]).toEqual(['1', 'auto']);
      expect(document.querySelector('[role="heading"]')!.textContent).toBe('Pancho');
      expect(screenText()).toContain(tr('assistant.automatic'));
      expect(byId('assistant-change')).toBeNull();
      await keyboard.close();
      expect(byId('assistant-change')).not.toBeNull();
    } finally {
      keyboard.restore();
    }
  });
  it('has a name for who does not see it, and the street is said once', async () => {
    await open({ character: 'rafa' });
    expect(byId('assistant-stage')!.getAttribute('aria-label')).toBe('Rafa, Auto, Camagüey');
    await press(byId('assistant-change')!);
    expect(queryAllButtons('Rafa')).toEqual([]);
    expect(document.querySelectorAll('[role="radio"]')).toHaveLength(4);
  });
});

/** Used only to keep the type of the requests honest. */
export type Request = FakeRequest;

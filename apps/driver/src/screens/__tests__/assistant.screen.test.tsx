// ============================================================
// La Piquera (TG-38): the four in the street, what the chosen one says of the driver's own account
// without asking the model anything, a question and its answer, and the cards. A card writes only
// when the driver taps Confirm, and once.
// ============================================================
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import * as RN from 'react-native';
import { AccessibilityInfo, Linking } from 'react-native';
import { router } from 'expo-router';
import Toast from 'react-native-toast-message';
import { i18n } from '@tricigo/i18n';
import type { AssistantAction, AssistantAnswer, AssistantApproval, AssistantCharacter } from '@tricigo/types';
import { getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr as text } from '@tricigo/screen-test/i18n';

import AssistantRoute from '../../../app/assistant';
import RegistrationAssistantRoute from '../../../app/onboarding/assistant';
import { CharacterStage } from '@/components/assistant/CharacterStage';
import { sendOnce } from '@/components/assistant/sentMessages';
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
const written = () => backend.requests.filter((request) => request.method === 'POST' && /^\/rest\/v1\/(support_tickets|incident_reports|rpc\/request_driver_review)/.test(request.path));
const questions = () => backend.calls('driver-assistant').map((request) => request.body as Record<string, string>);
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const see = (id: string) => waitFor(() => { const el = byId(id); if (!el) throw new Error(`no ${id} in: ${screenText()}`); return el; });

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
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  AccessibilityInfo.announceForAccessibility = vi.fn();
  vi.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
  useAssistantStore.setState({ userId: null, character: undefined, open: false });
  facts = mine();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/get_my_assistant', () => json(facts));
  backend.onPath('/rest/v1/rpc/rate_assistant_turn', () => json(true));
  backend.onPath('/rest/v1/support_tickets', (request) => json({ id: 'k-1', ...(request.body as object) }));
  backend.onPath('/rest/v1/incident_reports', (request) => json({ id: 'i-1', ...(request.body as object) }));
  backend.onPath('/rest/v1/rpc/request_driver_review', () => json({ success: true, ticketId: 'k-2' }));
  backend.onFunction('driver-assistant', () => reply());
  useAuthStore.setState({ user: { id: USER, full_name: 'Eduardo' } as never, isAuthenticated: true });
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
    expect(screenText()).toContain(tr('assistant.closed_title'));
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
  it('and whoever says it in words that nobody foresaw has the number on the screen too: greeted, answered, failed or closed', async () => {
    const call = async () => {
      const link = await see('assistant-emergency');
      expect(link.textContent).toContain('106');
      vi.mocked(Linking.openURL).mockClear();
      await press(link);
      expect(Linking.openURL).toHaveBeenCalledWith('tel:106');
    };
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
  describe('an answer that did not help, with a card the driver had already confirmed', () => {
    /** The table as the server keeps it. The answer to the first write waits, or is lost on the way back. */
    const slowTickets = () => {
      const stored = new Map<string, { description: string }>();
      let arrive!: () => void;
      backend.onPath('/rest/v1/support_tickets', async (request) => {
        const { id, ...row } = request.body as { id: string; description: string };
        stored.set(id, row);
        if (stored.size === 1) await new Promise<void>((resolve) => { arrive = resolve; });
        return json({ id, ...row });
      });
      return { stored, arrive: () => act(async () => { arrive(); }) };
    };
    const lostTickets = () => {
      const stored = new Map<string, { description: string }>();
      let lost = false;
      backend.onPath('/rest/v1/support_tickets', (request) => {
        if (request.method === 'GET') return restRowsResponse(request, [...stored].filter(([id]) => request.path.includes(id)).map(([id, row]) => ({ id, ...row, created_at: new Date().toISOString() })));
        const { id, ...row } = request.body as { id: string; description: string };
        if (stored.has(id)) return json({ code: '23505', message: 'duplicate key value violates unique constraint' }, { status: 409 });
        stored.set(id, row);
        if (!lost) { lost = true; throw new TypeError('Network request failed'); }
        return json({ id, ...row });
      });
      return stored;
    };

    it('one that is on its way is not offered again', async () => {
      const { stored, arrive } = slowTickets();
      await answered({ type: 'ticket' });
      await press(byId('assistant-card-confirm')!);
      await waitFor(() => expect(stored.size).toBe(1));
      await press(byId('assistant-not-helped')!);
      expect(isDisabled(byId('assistant-card-confirm')!)).toBe(true);
      expect(screenText()).not.toContain(tr('assistant.not_helped_person'));
      await arrive();
      await see('assistant-card-sent');
      expect(byId('assistant-card')).toBeNull();
      expect(stored.size).toBe(1);
    });
    it('one that failed stays there, and trying again does not open another', async () => {
      const stored = lostTickets();
      await answered({ type: 'ticket' });
      await press(byId('assistant-card-confirm')!);
      await waitFor(() => expect(screenText()).toContain(tr('assistant.card_failed')));
      await press(byId('assistant-not-helped')!);
      expect(screenText()).toContain(tr('assistant.card_failed'));
      await press(byId('assistant-card-confirm')!);
      await see('assistant-card-sent');
      expect(stored.size).toBe(1);
    });
    it('after cancelling one that failed a person is offered, and the same words are not a second ticket', async () => {
      const stored = lostTickets();
      await answered({ type: 'ticket' });
      await press(byId('assistant-card-confirm')!);
      await waitFor(() => expect(screenText()).toContain(tr('assistant.card_failed')));
      await press(byId('assistant-card-cancel')!);
      await press(byId('assistant-not-helped')!);
      expect(screenText()).toContain(tr('assistant.not_helped_person'));
      await press(byId('assistant-card-confirm')!);
      await see('assistant-card-sent');
      expect(stored.size).toBe(1);
    });
    it('a review that was on its way and is refused says why, and then offers a person', async () => {
      let refuse!: (response: Response) => void;
      backend.onPath('/rest/v1/rpc/request_driver_review', () => new Promise<Response>((resolve) => { refuse = resolve; }));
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
  describe('one that was confirmed and is still on its way when the driver goes somewhere else', () => {
    const leaving = async () => {
      const stored = new Map<string, { description: string }>();
      let settle!: { arrive: () => void; lose: () => void };
      backend.onPath('/rest/v1/support_tickets', async (request) => {
        const { id, ...row } = request.body as { id: string; description: string };
        stored.set(id, row);
        if (stored.size === 1 && !settle) await new Promise<void>((resolve, reject) => { settle = { arrive: resolve, lose: () => reject(new TypeError('Network request failed')) }; });
        return json({ id, ...row });
      });
      const screen = await answered({ type: 'ticket' });
      await press(byId('assistant-card-confirm')!);
      await waitFor(() => expect(stored.size).toBe(1));
      return { screen, stored, arrive: () => act(async () => { settle.arrive(); }), lose: () => act(async () => { settle.lose(); }) };
    };
    it('tells them that it arrived', async () => {
      const { arrive } = await leaving();
      await press(getButton(tr('common:back')));
      await see('assistant-greeting');
      expect(Toast.show).not.toHaveBeenCalled();
      await arrive();
      await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'success', text1: tr('assistant.sent_ticket'), text2: tr('assistant.sent_ticket_body') })));
    });
    it('or that it did not', async () => {
      const { lose, screen } = await leaving();
      await screen.unmount();
      await lose();
      await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text1: tr('assistant.card_failed') })));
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
      expect(stored.size).toBe(1);
    });
    it('on the screen, the card says it and nothing pops up', async () => {
      const { arrive } = await leaving();
      await arrive();
      await see('assistant-card-sent');
      expect(Toast.show).not.toHaveBeenCalled();
    });
  });
  it('the same words about another trip are another report', async () => {
    backend.onPath('/rest/v1/incident_reports', (request) => json({ id: (request.body as { id: string }).id }));
    for (const rideId of [RIDE, 'aaaaaaaa-0000-4000-8000-000000000002']) {
      const screen = await answered({ type: 'incident', rideId });
      await press([...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((el) => el.textContent === tr('assistant.problem_payment'))!);
      await press(byId('assistant-card-confirm')!);
      await see('assistant-card-sent');
      await screen.unmount();
    }
    const sent = written().map((request) => request.body as { id: string; description: string });
    expect(sent.map((one) => one.description)).toEqual(Array(2).fill('Me quitaron 450 y no sé por qué'));
    expect(sent[0]!.id).not.toBe(sent[1]!.id);
  });
  describe('nobody knows whether one that failed arrived', () => {
    const MINUTE = 60_000;
    /** The table: an id is written once, and who sends it again gets the one that was there. */
    const table = () => {
      const rows = new Map<string, { id: string; created_at: string; repeated?: true }>();
      let now = Date.now();
      const write = async (id: string) => {
        const there = rows.get(id);
        if (there) return { ...there, repeated: true as const };
        rows.set(id, { id, created_at: new Date(now).toISOString() });
        return rows.get(id)!;
      };
      return { rows, write, pass: (ms: number) => { now += ms; }, since: () => now - 10 * MINUTE };
    };
    const parts = [USER, 'ticket', null, null, 'Me quitaron 450'];

    it('the same words within ten minutes are the same one, and later they are another', async () => {
      const { rows, write, pass, since } = table();
      const first = await sendOnce(parts, since(), write);
      pass(9 * MINUTE);
      expect((await sendOnce(parts, since(), write)).id).toBe(first.id);
      pass(2 * MINUTE);
      const second = await sendOnce(parts, since(), write);
      expect(second.id).not.toBe(first.id);
      pass(MINUTE);
      expect((await sendOnce(parts, since(), write)).id).toBe(second.id);
      expect(rows.size).toBe(2);
      // However many times they have written it: one that was sent is never sent again.
      for (let month = 0; month < 40; month++) { pass(30 * 24 * 60 * MINUTE); await sendOnce(parts, since(), write); }
      expect(rows.size).toBe(42);
    });
    it('other words, another trip, another matter or another driver are another one', async () => {
      const { rows, write, since } = table();
      const others = [parts, [USER, 'ticket', null, null, 'Me quitaron 450.'], [USER, 'incident', null, null, 'Me quitaron 450'], [USER, 'ticket', RIDE, null, 'Me quitaron 450'],
        [USER, 'ticket', null, 'payment_dispute', 'Me quitaron 450'], [RIDE, 'ticket', null, null, 'Me quitaron 450']];
      for (const one of others) await sendOnce(one, since(), write);
      expect(rows.size).toBe(others.length);
      for (const id of rows.keys()) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    });
    it.each([['ticket', '/rest/v1/support_tickets', { type: 'ticket' }], ['report', '/rest/v1/incident_reports', { type: 'incident', rideId: RIDE }]] as const)(
      'the app is closed, the disk of the phone is broken, and the same words are the same %s', async (_what, path, action) => {
        const rows = new Map<string, object>();
        backend.onPath(path, (request) => {
          if (request.method === 'GET') return restRowsResponse(request, [...rows].filter(([id]) => request.path.includes(id)).map(([, row]) => row));
          const row = { ...(request.body as { id: string }), created_at: new Date().toISOString() };
          if (rows.has(row.id)) return json({ code: '23505', message: 'duplicate key value violates unique constraint' }, { status: 409 });
          rows.set(row.id, row);
          throw new TypeError('Network request failed');
        });
        const confirm = async () => {
          const screen = await answered(action as AssistantAction);
          if (action.type === 'incident') await press([...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((el) => el.textContent === tr('assistant.problem_payment'))!);
          await press(byId('assistant-card-confirm')!);
          return screen;
        };
        const screen = await confirm();
        await waitFor(() => expect(screenText()).toContain(tr('assistant.card_failed')));
        await screen.unmount();
        // Nothing of it is on the phone, so nothing that the phone does can lose it.
        expect((await AsyncStorage.getAllKeys()).filter((key) => !key.startsWith('@tricigo/assistant_character'))).toEqual([]);
        await confirm();
        await see('assistant-card-sent');
        expect(rows.size).toBe(1);
      });
    it('whose it is goes in the id: two drivers who write the same do not find each other', async () => {
      backend.onPath('/rest/v1/support_tickets', (request) => json({ ...(request.body as object), created_at: new Date().toISOString() }));
      await answered({ type: 'ticket' });
      await press(byId('assistant-card-confirm')!);
      await see('assistant-card-sent');
      const { id, description } = written()[0]!.body as { id: string; description: string };
      const idFor = (user: string) => sendOnce([user, 'ticket', null, null, description], 0, async (one) => ({ id: one, created_at: '' }));
      expect((await idFor(USER)).id).toBe(id);
      expect((await idFor(RIDE)).id).not.toBe(id);
    });
    it('a card that stayed open for hours still knows that it is the same one', async () => {
      const rows = new Map<string, { created_at: string }>();
      backend.onPath('/rest/v1/support_tickets', (request) => {
        if (request.method === 'GET') return restRowsResponse(request, [...rows].filter(([id]) => request.path.includes(id)).map(([, row]) => row));
        const row = { ...(request.body as { id: string }), created_at: new Date().toISOString() };
        if (rows.has(row.id)) return json({ code: '23505', message: 'duplicate key value violates unique constraint' }, { status: 409 });
        rows.set(row.id, row);
        throw new TypeError('Network request failed');
      });
      await answered({ type: 'ticket' });
      await press(byId('assistant-card-confirm')!);
      await waitFor(() => expect(screenText()).toContain(tr('assistant.card_failed')));
      const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3 * 60 * MINUTE);
      await press(byId('assistant-card-confirm')!);
      await see('assistant-card-sent');
      later.mockRestore();
      expect(rows.size).toBe(1);
    });
  });
  it('a ticket goes as the driver left it, once, and only after Confirm', async () => {
    await answered({ type: 'ticket' }, { facts: [{ id: 'M1', label: 'Comisión de un viaje', value: '−450 TriciCoin' }] });
    expect(written()).toEqual([]);
    await typeInto(getField(tr('assistant.card_message')), 'Me quitaron 450 ayer');
    // Two taps before the screen can draw the first one.
    await act(async () => { byId('assistant-card-confirm')!.click(); byId('assistant-card-confirm')!.click(); });
    await see('assistant-card-sent');
    expect(written().map((request) => request.body)).toEqual([{ id: expect.any(String), user_id: USER, ride_id: null, category: 'payment_issue', subject: 'Un cobro o mi saldo', description: 'Me quitaron 450 ayer' }]);
    expect(rpc('rate_assistant_turn')).toContainEqual({ p_turn_id: 't-1', p_helped: null, p_proposal_outcome: 'confirmed' });
    await press(byId('assistant-see-ticket')!);
    expect(router.push).toHaveBeenCalledWith(`/profile/ticket-detail?ticketId=${(written()[0]!.body as { id: string }).id}`);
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
  it('one that did not go stays there to try again', async () => {
    let fail = true;
    backend.onPath('/rest/v1/support_tickets', () => { if (fail) throw new TypeError('Network request failed'); return json({ id: 'k-1' }); });
    await answered({ type: 'ticket' });
    await press(byId('assistant-card-confirm')!);
    await waitFor(() => expect(screenText()).toContain(tr('assistant.card_failed')));
    fail = false;
    await press(byId('assistant-card-confirm')!);
    await see('assistant-card-sent');
  });
  describe.each([
    ['ticket', '/rest/v1/support_tickets', { type: 'ticket' } as AssistantAction],
    ['report', '/rest/v1/incident_reports', { type: 'incident', rideId: RIDE } as AssistantAction],
  ] as const)('a %s that arrived although its answer did not', (_name, table, action) => {
    const stored = new Map<string, { description: string }>();
    const lost = async () => {
      stored.clear();
      backend.onPath(table, (request) => {
        if (request.method === 'GET') return restRowsResponse(request, [...stored].filter(([id]) => request.path.includes(id)).map(([id, row]) => ({ id, ...row, created_at: new Date().toISOString() })));
        const { id, ...row } = request.body as { id: string; description: string };
        if (stored.has(id)) return json({ code: '23505', message: 'duplicate key value violates unique constraint' }, { status: 409 });
        stored.set(id, row);
        if (stored.size === 1) throw new TypeError('Network request failed');
        return json({ id, ...row });
      });
      await answered(action);
      if (action.type === 'incident') await press([...document.querySelectorAll<HTMLElement>('[role="radio"]')][0]!);
      await press(byId('assistant-card-confirm')!);
      await waitFor(() => expect(screenText()).toContain(tr('assistant.card_failed')));
    };
    it('is not sent twice by trying again', async () => {
      await lost();
      await press(byId('assistant-card-confirm')!);
      await see('assistant-card-sent');
      expect([...stored.values()].map((row) => row.description)).toEqual(['Me quitaron 450 y no sé por qué']);
    });
    it('goes again when the driver writes something else', async () => {
      await lost();
      await typeInto(getField(tr('assistant.card_message')), 'Fueron 450 el martes');
      await press(byId('assistant-card-confirm')!);
      await see('assistant-card-sent');
      expect([...stored.values()].at(-1)!.description).toBe('Fueron 450 el martes');
    });
  });
  it('a report names the trip and needs to know what happened', async () => {
    await answered({ type: 'incident', rideId: RIDE }, { facts: [{ id: 'V1', label: 'Viaje · 22 dic, 16:10', value: 'Terminado · 3,000 CUP' }] });
    expect(byId('assistant-facts')).toBeNull();
    expect(byId('assistant-card')!.textContent).toContain('Viaje · 22 dic, 16:10');
    expect(isDisabled(byId('assistant-card-confirm')!)).toBe(true);
    await press([...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((el) => el.textContent === tr('assistant.problem_payment'))!);
    await press(byId('assistant-card-confirm')!);
    await see('assistant-card-sent');
    expect(written().map((request) => request.body)).toEqual([expect.objectContaining({ ride_id: RIDE, reported_by: USER, type: 'payment_dispute', description: 'Me quitaron 450 y no sé por qué' })]);
  });
  it('a review that was already asked for says when', async () => {
    backend.onPath('/rest/v1/rpc/request_driver_review', () => json({ error: 'too_soon' }));
    await answered({ type: 'review' });
    await press(byId('assistant-card-confirm')!);
    expect((await see('assistant-card-refused')).textContent).toBe(tr('assistant.review_too_soon'));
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
    for (const request of written()) events.push(`write:${request.path.includes('support_tickets') ? 'ticket' : request.path.includes('incident_reports') ? 'incident' : 'review'}`);
    row.events = events;
  });
  it('and the script of the evaluation passes the 68', () => {
    expect(traces('check', JSON.stringify(rows))).toMatchObject({ passed: 68, failed: [], pending: [] });
  });
});

describe('the picture', () => {
  it('moves only for who wants movement; the arrival ends in the greeting', async () => {
    vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
    await open();
    await waitFor(() => { if (byId('assistant-pose-glad') || byId('assistant-pose-serious') || byId('assistant-pose-talk')) throw new Error('already there'); }, 1000);
    await waitFor(() => { if (!byId('assistant-pose-serious')) throw new Error('not yet'); }, 6000);
  });
  it('who asked the phone for less movement finds the character already there', async () => {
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

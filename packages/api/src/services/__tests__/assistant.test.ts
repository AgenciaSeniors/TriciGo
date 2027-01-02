import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupportFaqDraft } from '@tricigo/types';
import { AppError, NetworkError } from '../../errors';

const rpc = vi.fn();
const from = vi.fn();
const invoke = vi.fn();
vi.mock('../../client', () => ({ getSupabaseClient: () => ({ rpc, from, functions: { invoke } }) }));

import { assistantService, ASSISTANT_UNAVAILABLE } from '../assistant.service';
import { riderAssistantService } from '../rider-assistant.service';
import { supportFaqService, SUPPORT_FAQS_UNAVAILABLE } from '../support-faq.service';

const ok = (data: unknown) => ({ data, error: null });
const failed = (error: object) => ({ data: null, error });
const MISSING = failed({ code: 'PGRST202', message: 'Could not find the function' });
const OFFLINE = failed({ code: '', message: 'TypeError: Network request failed' });
const refusal = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => error as AppError);

beforeEach(() => { rpc.mockReset(); from.mockReset(); invoke.mockReset(); });
afterEach(() => vi.useRealTimers());

describe('assistantService: whether it is there', () => {
  it('asks for the facts only when the screen needs them', async () => {
    rpc.mockResolvedValue(ok({ available: true, reason: null, limit: 20, remaining: 18 }));
    await assistantService.getMine();
    await assistantService.getMine(true);
    expect(rpc.mock.calls).toEqual([['get_my_assistant', { p_with_facts: false }], ['get_my_assistant', { p_with_facts: true }]]);
  });
  it('is off for a database that does not have it yet, and unknown without a network', async () => {
    rpc.mockResolvedValueOnce(MISSING).mockResolvedValueOnce(OFFLINE);
    expect(await assistantService.getMine()).toEqual({ available: false, reason: 'off' });
    expect(await refusal(assistantService.getMine())).toBeInstanceOf(NetworkError);
  });
});

describe('assistantService: a question', () => {
  const question = { character: 'yani', locale: 'es', text: 'Hola', conversationId: 'c-1', clientMessageId: 'm-1' } as const;
  it('goes to the function with the id that lets it be repeated', async () => {
    const reply = { status: 'ok', turnId: 't-1', conversationId: 'c-1', remaining: 3, answer: { text: 'Hola' } };
    invoke.mockResolvedValue({ data: reply, error: null });
    expect(await assistantService.ask(question)).toEqual(reply);
    expect(invoke).toHaveBeenCalledWith('driver-assistant', {
      body: { character: 'yani', locale: 'es', text: 'Hola', conversation_id: 'c-1', client_message_id: 'm-1' }, signal: expect.any(AbortSignal),
    });
  });
  it('knows a function that refused from a network that is not there', async () => {
    invoke.mockResolvedValueOnce({ data: null, error: Object.assign(new Error('non-2xx'), { context: new Response('{}', { status: 403 }) }) });
    expect(await assistantService.ask(question)).toEqual({ status: 'unavailable' });
    invoke.mockResolvedValueOnce({ data: null, error: Object.assign(new Error('fetch'), { context: new TypeError('Network request failed') }) });
    expect(await refusal(assistantService.ask(question))).toBeInstanceOf(NetworkError);
  });
  it('does not draw an answer it does not know', async () => {
    for (const data of [null, {}, { status: 'party' }]) {
      invoke.mockResolvedValueOnce({ data, error: null });
      expect(await assistantService.ask(question)).toEqual({ status: 'unavailable' });
    }
  });
  it('stops waiting after 40 seconds', async () => {
    vi.useFakeTimers();
    invoke.mockImplementation((_name: string, { signal }: { signal: AbortSignal }) => new Promise((resolve) => {
      signal.addEventListener('abort', () => resolve({ data: null, error: Object.assign(new Error('aborted'), { context: new Error('aborted') }) }));
    }));
    const pending = refusal(assistantService.ask(question));
    await vi.advanceTimersByTimeAsync(40_000);
    expect(await pending).toBeInstanceOf(NetworkError);
  });
});

describe('assistantService: what the driver says and asks for', () => {
  it('rates without ever failing', async () => {
    rpc.mockResolvedValueOnce(ok(true)).mockResolvedValueOnce(ok(false)).mockResolvedValueOnce(OFFLINE);
    expect(await assistantService.rate('t-1', { helped: false })).toBe(true);
    expect(await assistantService.rate('t-1', { proposalOutcome: 'confirmed' })).toBe(false);
    expect(await assistantService.rate('t-1', { helped: true })).toBe(false);
    expect(rpc.mock.calls[0]).toEqual(['rate_assistant_turn', { p_turn_id: 't-1', p_helped: false, p_proposal_outcome: null }]);
    expect(rpc.mock.calls[1]![1]).toEqual({ p_turn_id: 't-1', p_helped: null, p_proposal_outcome: 'confirmed' });
  });
  it('gives the ticket of the review, or why there is none', async () => {
    rpc.mockResolvedValueOnce(ok({ success: true, ticketId: 'k-1' })).mockResolvedValueOnce(ok({ error: 'too_soon' }));
    expect(await assistantService.requestReview()).toEqual({ ticketId: 'k-1' });
    expect(await assistantService.requestReview()).toEqual({ refused: 'too_soon' });
  });
});

describe('assistantService: what the driver confirmed in a card', () => {
  it('goes to the function that writes it once, and gives the id of the one that is there', async () => {
    rpc.mockResolvedValueOnce(ok('k-1')).mockResolvedValueOnce(ok('i-1'));
    expect(await assistantService.sendTicket({ id: 'a', category: 'payment_issue', subject: 'Un cobro', text: 'Me quitaron 450' })).toBe('k-1');
    expect(await assistantService.sendReport({ id: 'b', rideId: 'r-1', type: 'payment_dispute', text: 'No pagó' })).toBe('i-1');
    expect(rpc.mock.calls).toEqual([
      ['send_assistant_ticket', { p_id: 'a', p_category: 'payment_issue', p_subject: 'Un cobro', p_text: 'Me quitaron 450' }],
      ['send_assistant_report', { p_id: 'b', p_ride_id: 'r-1', p_type: 'payment_dispute', p_text: 'No pagó' }],
    ]);
    expect(from).not.toHaveBeenCalled();
  });
  it('one that did not go is an error, never a yes', async () => {
    rpc.mockResolvedValueOnce(OFFLINE).mockResolvedValueOnce(MISSING).mockResolvedValueOnce(failed({ code: 'P0001', details: 'incident_not_your_ride', message: 'x' })).mockResolvedValueOnce(ok(null));
    const report = { id: 'b', rideId: 'r-1', type: 'payment_dispute', text: 'x' } as const;
    expect(await refusal(assistantService.sendReport(report))).toBeInstanceOf(NetworkError);
    expect((await refusal(assistantService.sendReport(report)))?.code).toBe(ASSISTANT_UNAVAILABLE);
    expect((await refusal(assistantService.sendReport(report)))?.code).toBe('P0001');
    expect((await refusal(assistantService.sendReport(report)))?.code).toBe(ASSISTANT_UNAVAILABLE);
  });
});

describe('assistantService: the panel', () => {
  it('pages the conversations and counts them all', async () => {
    rpc.mockResolvedValueOnce(ok([{ conversation_id: 'c-1', total_count: 41 }])).mockResolvedValueOnce(ok([]));
    expect(await assistantService.listConversations({ filter: 'not_helped', search: ' saldo ', page: 2, pageSize: 20 })).toEqual({ rows: [{ conversation_id: 'c-1', total_count: 41 }], total: 41 });
    expect(rpc).toHaveBeenLastCalledWith('admin_assistant_conversations', { p_filter: 'not_helped', p_search: 'saldo', p_limit: 20, p_offset: 40 });
    expect(await assistantService.listConversations({ filter: 'all', search: '', page: 0, pageSize: 20 })).toEqual({ rows: [], total: 0 });
  });
  it('says that the assistant is not there yet', async () => {
    rpc.mockResolvedValue(MISSING);
    for (const promise of [assistantService.getStats(), assistantService.getTurns('c-1'), assistantService.listConversations({ filter: 'all', search: '', page: 0, pageSize: 20 })]) {
      expect((await refusal(promise))?.code).toBe(ASSISTANT_UNAVAILABLE);
    }
  });
});

describe('riderAssistantService', () => {
  it('asks whether it is there for the passengers, which is another switch', async () => {
    rpc.mockResolvedValueOnce(ok({ available: true, reason: null, limit: 20, remaining: 18 })).mockResolvedValueOnce(MISSING);
    expect(await riderAssistantService.getMine(true)).toMatchObject({ available: true });
    expect(await riderAssistantService.getMine()).toEqual({ available: false, reason: 'off' });
    rpc.mockResolvedValueOnce(ok(null));
    expect(await riderAssistantService.getMine()).toEqual({ available: false, reason: 'off' });
    expect(rpc.mock.calls.slice(0, 2)).toEqual([['get_my_rider_assistant', { p_with_facts: true }], ['get_my_rider_assistant', { p_with_facts: false }]]);
  });
  it('says who the passenger chose to talk to', async () => {
    invoke.mockResolvedValue({ data: { status: 'busy' }, error: null });
    await riderAssistantService.ask({ character: 'keyla', locale: 'es', text: 'Hola', conversationId: null, clientMessageId: 'm-1' });
    expect(invoke.mock.calls.at(-1)![1].body).toMatchObject({ audience: 'rider', character: 'keyla', text: 'Hola' });
  });
  it('says from which app the question comes', async () => {
    invoke.mockResolvedValue({ data: { status: 'busy' }, error: null });
    expect(await riderAssistantService.ask({ character: 'chago', locale: 'pt', text: 'Oi', conversationId: null, clientMessageId: 'm-1' })).toEqual({ status: 'busy' });
    expect(invoke).toHaveBeenCalledWith('driver-assistant', {
      body: { audience: 'rider', character: 'chago', locale: 'pt', text: 'Oi', conversation_id: null, client_message_id: 'm-1' }, signal: expect.any(AbortSignal),
    });
  });
  it('sends a ticket with its trip, or without one', async () => {
    rpc.mockResolvedValueOnce(ok('k-1')).mockResolvedValueOnce(ok('k-2')).mockResolvedValueOnce(ok(null));
    const ticket = { id: 'a', category: 'ride_issue', subject: 'Un viaje', text: 'Me cobraron de más' } as const;
    expect(await riderAssistantService.sendTicket({ ...ticket, rideId: 'r-1' })).toBe('k-1');
    expect(await riderAssistantService.sendTicket(ticket)).toBe('k-2');
    expect(rpc.mock.calls).toEqual([
      ['send_rider_assistant_ticket', { p_id: 'a', p_category: 'ride_issue', p_subject: 'Un viaje', p_text: 'Me cobraron de más', p_ride_id: 'r-1' }],
      ['send_rider_assistant_ticket', { p_id: 'a', p_category: 'ride_issue', p_subject: 'Un viaje', p_text: 'Me cobraron de más', p_ride_id: null }],
    ]);
    expect((await refusal(riderAssistantService.sendTicket(ticket)))?.code).toBe(ASSISTANT_UNAVAILABLE);
  });
});

describe('the panel, by app', () => {
  it('reads the passengers with the functions of 00886; the drivers do not wait for it', async () => {
    rpc.mockResolvedValue(ok([]));
    await assistantService.listConversations({ audience: 'rider', filter: 'all', search: '', page: 1, pageSize: 20 });
    expect(rpc).toHaveBeenLastCalledWith('admin_assistant_conversations_of', { p_audience: 'rider', p_filter: 'all', p_search: null, p_limit: 20, p_offset: 20 });
    await assistantService.listConversations({ audience: 'driver', filter: 'all', search: '', page: 1, pageSize: 20 });
    expect(rpc).toHaveBeenLastCalledWith('admin_assistant_conversations', { p_filter: 'all', p_search: null, p_limit: 20, p_offset: 20 });
    rpc.mockResolvedValue(ok({ questions: 3 }));
    await assistantService.getStats(7, 'rider');
    expect(rpc).toHaveBeenLastCalledWith('admin_assistant_stats', { p_audience: 'rider', p_days: 7 });
    await assistantService.getStats(7);
    expect(rpc).toHaveBeenLastCalledWith('admin_assistant_stats', { p_days: 7 });
  });
});

describe('supportFaqService', () => {
  const query = (result: object) => {
    const chain: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const name of ['select', 'eq']) chain[name] = vi.fn(() => chain);
    chain.order = vi.fn().mockReturnValueOnce(chain).mockReturnValueOnce(Promise.resolve(result));
    from.mockReturnValueOnce(chain);
    return chain;
  };
  it('reads the published questions in the language of the app', async () => {
    const chain = query(ok([{ topic: 'saldo', question_pt: 'Saldo?', answer_pt: 'Paga a comissão.' }]));
    expect(await supportFaqService.getDriverFaqs('pt')).toEqual([{ topic: 'saldo', question: 'Saldo?', answer: 'Paga a comissão.' }]);
    expect(from).toHaveBeenCalledWith('support_faqs');
    expect(chain.select).toHaveBeenCalledWith('topic, question_pt, answer_pt');
    expect(chain.eq!.mock.calls).toEqual([['audience', 'driver'], ['is_active', true]]);
  });
  it('never gives an empty list for one it could not read', async () => {
    query(failed({ code: 'PGRST205', message: 'Could not find the table' }));
    expect((await refusal(supportFaqService.getDriverFaqs('es')))?.code).toBe(SUPPORT_FAQS_UNAVAILABLE);
    query(OFFLINE);
    expect(await refusal(supportFaqService.getDriverFaqs('es'))).toBeInstanceOf(NetworkError);
  });
  it('tells the questions of the passengers that were withdrawn from the ones that were never there', async () => {
    const shown = [{ topic: 'cancel', question: 'Do I pay to cancel?', answer: 'No.' }];
    for (const answer of [shown, [], null]) {
      rpc.mockResolvedValueOnce(ok(answer));
      expect(await supportFaqService.getRiderFaqs('en')).toEqual(answer);
    }
    expect(rpc).toHaveBeenLastCalledWith('get_rider_support_faqs', { p_locale: 'en' });
    rpc.mockResolvedValueOnce(MISSING);
    expect((await refusal(supportFaqService.getRiderFaqs('es')))?.code).toBe(SUPPORT_FAQS_UNAVAILABLE);
    rpc.mockResolvedValueOnce(OFFLINE);
    expect(await refusal(supportFaqService.getRiderFaqs('es'))).toBeInstanceOf(NetworkError);
  });
  it('saves over the revision it was looking at, and says when somebody saved before', async () => {
    const draft = { question_es: '¿?', is_active: false } as SupportFaqDraft;
    rpc.mockResolvedValueOnce(ok({ success: true, revision: 4 })).mockResolvedValueOnce(ok({ error: 'faq_changed', revision: 5 }));
    expect(await supportFaqService.save('saldo', 3, draft)).toBe(4);
    expect(rpc).toHaveBeenCalledWith('admin_save_support_faq', { p_audience: 'driver', p_topic: 'saldo', p_expected_revision: 3, p_faq: draft });
    expect(await refusal(supportFaqService.save('saldo', 3, draft))).toMatchObject({ code: 'faq_changed', details: { revision: 5 } });
  });
  it('keeps the questions of the two apps apart, also when they have the same topic', async () => {
    const rows = [{ audience: 'driver', topic: 'cancel' }, { audience: 'rider', topic: 'cancel' }];
    rpc.mockResolvedValue(ok(rows));
    expect(await supportFaqService.list()).toEqual([rows[0]]);
    expect(rpc).toHaveBeenLastCalledWith('admin_support_faqs', undefined);
    expect(await supportFaqService.list('rider')).toEqual([rows[1]]);
    expect(rpc).toHaveBeenLastCalledWith('admin_support_faqs_of', { p_audience: 'rider' });
    rpc.mockResolvedValueOnce(MISSING);
    expect((await refusal(supportFaqService.list('rider')))?.code).toBe(SUPPORT_FAQS_UNAVAILABLE);
    rpc.mockResolvedValue(ok([]));
    await supportFaqService.history('cancel', 'rider');
    expect(rpc).toHaveBeenLastCalledWith('admin_support_faq_history', { p_audience: 'rider', p_topic: 'cancel' });
    rpc.mockResolvedValue(ok({ success: true, revision: 1 }));
    await supportFaqService.save('cancel', 0, {} as SupportFaqDraft, 'rider');
    expect(rpc).toHaveBeenLastCalledWith('admin_save_support_faq', { p_audience: 'rider', p_topic: 'cancel', p_expected_revision: 0, p_faq: {} });
  });
  it('reads every text a question has had', async () => {
    rpc.mockResolvedValueOnce(ok([{ revision: 2, editor: 'Ana' }])).mockResolvedValueOnce(ok(null)).mockResolvedValueOnce(MISSING);
    expect(await supportFaqService.history('saldo')).toEqual([{ revision: 2, editor: 'Ana' }]);
    expect(rpc).toHaveBeenCalledWith('admin_support_faq_history', { p_audience: 'driver', p_topic: 'saldo' });
    expect(await supportFaqService.history('saldo')).toEqual([]);
    expect((await refusal(supportFaqService.history('saldo')))?.code).toBe(SUPPORT_FAQS_UNAVAILABLE);
  });
});

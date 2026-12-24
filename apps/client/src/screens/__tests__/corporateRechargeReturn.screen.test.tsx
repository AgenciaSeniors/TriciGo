// ============================================================
// Cuenta Corporativa, back from the payment page: /profile/corporate?intent=<id>.
//
// The check waited for the companies in an effect that never ran again, so since
// #264 the payment was never asked about: no "Verificando tu pago…", no result and
// the balance of before. Now it starts once, when the companies are there, and the
// page says what the server knows (00736, TG-133): a read that failed is not a
// result, and neither is a first decline, because the paid notice can come after it.
//
// The payment row and get_recharge_result answer here as the database does; the
// screen, the services and supabase-js are the real ones.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, flush, getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { countedRowsResponse, emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { AppState } from 'react-native';
import Toast from 'react-native-toast-message';

// The payment WebView is a native module.
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
}));

import CorporateProfileScreen from '../../../app/profile/corporate';
import { useAuthStore } from '@/stores/auth.store';

const PAYER = '00000000-0000-4000-8000-00000000c001';
const OTHER = '00000000-0000-4000-8000-00000000c002';
const COMPANY_2 = '00000000-0000-4000-8000-00000000c0b2';
const COMPANY = '00000000-0000-4000-8000-00000000c0a1';
const INTENT = 'e0000000-0000-4000-8000-000000000001';
const INTENT_2 = 'e0000000-0000-4000-8000-000000000002';

const company = {
  id: COMPANY, name: 'Empresa Uno', status: 'approved', created_by: PAYER, contact_phone: '+5350000001',
  monthly_budget_trc: 9000, per_ride_cap_trc: 0, current_month_spent: 0,
  allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
};

const r = (key: string, values?: Record<string, string>) => tr(`corporate.${key}`, { ns: 'rider', ...values });
const CHECKING = () => tr('wallet.processing_recharge');
const CREDITED = () => r('recharge_success');
const FAILED = () => r('recharge_failed');
const OLD_BALANCE = /12[.,]?345 TriciCoin/;
const NEW_BALANCE = /27[.,]?345 TriciCoin/;

type Answer = (req: FakeRequest) => Response | Promise<Response>;
const failure: Answer = () => json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 });
const offline: Answer = () => { throw new TypeError('Network request failed'); };

let backend: FakeSupabase;
/** The payment, as the server has it now. `closed`: the status in which NETOPIA said that it ended (00736). */
let payment: { user_id: string; status: string; closed?: number };
/** When set, what the read of the row, or of the result, answers instead. */
let rowAnswer: Answer | null;
let resultAnswer: Answer | null;
/** The list of companies answers when this ends. */
let companiesReady: Promise<void>;
/** The companies of the account, as the next read of the list answers. */
let companies: Array<typeof company>;
let signedIn: string;
/** null: its read fails. */
let balance: number | null;

/** get_recharge_result, as 00736 writes it. */
function resultOf({ status, closed }: typeof payment): string {
  if (status === 'completed') return 'credited';
  if (status === 'refunded') return 'refunded';
  if (status === 'failed') return closed === 4 ? 'canceled' : closed ? 'declined' : 'confirming';
  if (closed) return 'closed';
  return status === 'expired' ? 'unconfirmed' : 'processing';
}

const rowReads = () => backend.requests.filter((q) => q.path.startsWith('/rest/v1/payment_intents')).length;
const resultReads = () => backend.requests.filter((q) => q.path.startsWith('/rest/v1/rpc/get_recharge_result')).length;
const paymentReads = () => rowReads() + resultReads();
const balanceReads = () => backend.requests.filter((q) => q.path.startsWith('/rest/v1/rpc/get_corporate_balance')).length;
const toasts = () => vi.mocked(Toast.show).mock.calls.map(([toast]) => (toast as { text1?: string }).text1 ?? '');
/** What the person is told: on the page or in a toast. */
const said = () => [screenText(), ...toasts()].join('\n');

async function signIn(id: string) {
  await backend.signIn({ id });
  signedIn = id;
  await act(async () => { useAuthStore.setState({ user: { id } as never }); });
}

beforeEach(async () => {
  vi.useFakeTimers();
  payment = { user_id: PAYER, status: 'pending' };
  rowAnswer = resultAnswer = null;
  companiesReady = Promise.resolve();
  companies = [company];
  balance = 12345;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/corporate_employees', async (req) => {
    await companiesReady;
    return restRowsResponse(req, companies.map((c) => ({ role: 'admin', corporate_account_id: c.id, corporate_accounts: c })));
  });
  backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [company]));
  backend.onPath('/rest/v1/corporate_rides', (req) => countedRowsResponse(req, []));
  backend.onPath('/rest/v1/rpc/get_corporate_balance', (req) => (balance === null ? failure(req) : json({ available: balance, held: 0 })));
  // pi_own_select: the row is shown only to its payer. An address without a uuid is 22P02.
  backend.onPath('/rest/v1/payment_intents', (req) => {
    if (rowAnswer) return rowAnswer(req);
    const id = /id=eq\.([^&]+)/.exec(req.path)?.[1] ?? '';
    if (!/^[0-9a-f-]{36}$/.test(id)) return json({ code: '22P02', message: 'invalid input syntax for type uuid' }, { status: 400 });
    if (payment.user_id !== signedIn) return emptyRestResponse(req);
    return restRowsResponse(req, [{ id, user_id: payment.user_id, status: payment.status, corporate_account_id: COMPANY }]);
  });
  // Open to anyone who has the id, also for a payment of somebody else.
  backend.onPath('/rest/v1/rpc/get_recharge_result', (req) => (resultAnswer ? resultAnswer(req) : json(resultOf(payment))));
  await signIn(PAYER);
  setSearchParams({ intent: INTENT });
});

afterEach(() => { vi.useRealTimers(); });

/** The screen as the return route opens it, with its companies read. */
async function comeBack() {
  await renderScreen(CorporateProfileScreen);
  await advance(100);
}
const credit = () => { payment.status = 'completed'; balance = 27345; };

describe('back from the payment page of a company recharge', () => {
  it('asks about the payment when the companies arrive, says the result and reads the balance again', async () => {
    let arrive!: () => void;
    companiesReady = new Promise((resolve) => { arrive = resolve; });
    await comeBack();
    expect(paymentReads()).toBe(0);

    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    rowAnswer = async (req) => { await held; rowAnswer = null; return restRowsResponse(req, [{ id: INTENT, user_id: PAYER, status: payment.status, corporate_account_id: COMPANY }]); };
    arrive();
    await flush();
    expect(said()).toContain(CHECKING());

    answer();
    await flush();
    expect(paymentReads()).toBeGreaterThan(0);
    expect(said()).toContain(r('return_processing'));
    expect(said()).not.toContain(CREDITED());

    credit();
    await advance(5_000);
    expect(said()).toContain(CREDITED());
    expect(screenText()).not.toContain(r('return_processing'));
    expect(screenText()).toMatch(NEW_BALANCE);
    expect(screenText()).not.toMatch(OLD_BALANCE);
  });

  it('is one check: coming back to the screen or to the app does not start another, and a credited payment is not asked about again', async () => {
    const listeners: Array<(state: string) => void> = [];
    const spy = vi.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, fn: (state: string) => void) => {
      listeners.push(fn);
      return { remove: () => undefined };
    }) as never);
    const comeForward = () => act(async () => { refocusScreens(); for (const fn of listeners) { fn('background'); fn('active'); } });

    await comeBack();
    // The same time on the screen, with and without coming back to it, asks the same.
    let before = paymentReads();
    await advance(6_000);
    const alone = paymentReads() - before;
    expect(alone).toBeGreaterThan(0);
    before = paymentReads();
    for (let i = 0; i < 5; i++) await comeForward();
    await advance(6_000);
    expect(paymentReads() - before).toBe(alone);
    expect(backend.maxInFlight('/rest/v1/payment_intents')).toBe(1);

    credit();
    await advance(5_000);
    expect(said()).toContain(CREDITED());
    const asked = paymentReads();
    for (let i = 0; i < 5; i++) { await comeForward(); await advance(20_000); }
    expect(paymentReads()).toBe(asked);
    expect(said().split(CREDITED())).toHaveLength(2);
    spy.mockRestore();
  });

  it('credited with "Facturación" open: a balance that cannot be read does not leave the one before the payment', async () => {
    await comeBack();
    await press(getButton(r('billing_section')));
    await flush();
    expect(screenText()).toMatch(OLD_BALANCE);
    balance = null;
    payment.status = 'completed';
    await advance(5_000);
    expect(screenText()).toContain(CREDITED());
    expect(screenText()).toContain(r('balance_load_error'));
    expect(screenText()).not.toMatch(OLD_BALANCE);
  });

  it('a list of companies that comes back empty and then full does not start it over', async () => {
    credit();
    await comeBack();
    expect(said()).toContain(CREDITED());
    const [asked, balances] = [paymentReads(), balanceReads()];
    for (const list of [[], [company]]) {
      companies = list;
      await act(async () => { refocusScreens(); });
      await advance(5_000);
    }
    expect(screenText()).toContain('Empresa Uno');
    expect(paymentReads()).toBe(asked);
    // Only the open section, read again as the rest of the screen on each return: once each time.
    expect(balanceReads() - balances).toBe(2);
  });

  it('a second payment on the same screen has its own check, and never the result of the first', async () => {
    credit();
    await comeBack();
    expect(said()).toContain(CREDITED());
    payment.status = 'pending';
    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    resultAnswer = async () => { await held; return json(resultOf(payment)); };
    setSearchParams({ intent: INTENT_2 });
    await act(async () => { refocusScreens(); });
    await flush();
    expect(screenText()).toContain(CHECKING());
    expect(screenText()).not.toContain(CREDITED());
    answer();
    await flush();
    expect(screenText()).not.toContain(CREDITED());
    expect(screenText()).toContain(r('return_processing'));
    credit();
    balance = 30345;
    await advance(5_000);
    expect(screenText()).toContain(CREDITED());
    expect(screenText()).toMatch(/30[.,]?345 TriciCoin/);
  });

  it.each([
    ['declined', 23],
    ['canceled', 4],
  ])('%s, with NETOPIA saying that it ended, and a paid notice after it: credited too', async (word, closed) => {
    payment = { user_id: PAYER, status: 'failed', closed };
    await comeBack();
    expect(said()).toContain(r(`return_${word}`));
    payment = { user_id: PAYER, status: 'completed' };
    balance = 27345;
    await advance(5_000);
    expect(said()).toContain(CREDITED());
    expect(screenText()).toMatch(NEW_BALANCE);
  });

  it('before 00736 is applied, the row of the payer answers', async () => {
    resultAnswer = () => json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 });
    payment.status = 'failed';
    await comeBack();
    expect(said()).toContain(r('return_confirming'));
    credit();
    await advance(5_000);
    expect(said()).toContain(CREDITED());
  });

  it.each([
    ['still being checked', 'pending', undefined, true, true],
    ['in process', 'pending', undefined, false, true],
    ['declined once', 'failed', undefined, false, true],
    ['without a notice for a day', 'expired', undefined, false, true],
    ['ended without a charge', 'failed', 23, false, false],
    ['credited', 'completed', undefined, false, false],
  ])('a payment %s: "Recargar" is offered only when it cannot be charged any more', async (_what, status, closed, held, blocked) => {
    payment = { user_id: PAYER, status, closed };
    if (held) rowAnswer = () => new Promise<Response>(() => undefined);
    await comeBack();
    if (status !== 'completed') await press(getButton(r('billing_section')));
    await flush();
    await typeInto(getField(r('recharge_amount_usd')), '500');
    expect(isDisabled(getButton(r('recharge_btn')))).toBe(blocked);
    expect(screenText().includes(r('return_pay_wait'))).toBe(blocked);
  });

  it('credited while an amount is typed for another company: that company stays open', async () => {
    companies = [company, { ...company, id: COMPANY_2, name: 'Empresa Dos' }];
    await comeBack();
    await press(queryAllButtons(r('billing_section'))[1]!);
    await flush();
    await typeInto(getField(r('recharge_amount_usd')), '500');
    credit();
    await advance(5_000);
    expect(screenText()).toContain(CREDITED());
    const text = screenText();
    expect(text.indexOf(r('recharge_btn'))).toBeGreaterThan(text.indexOf('Empresa Dos'));
  });

  it('a first decline is not a result: the paid notice that comes later is credited on the page', async () => {
    payment.status = 'failed';
    await comeBack();
    expect(said()).toContain(r('return_confirming'));
    expect(said()).not.toContain(FAILED());
    expect(screenText()).toContain(r('return_reference', { reference: INTENT.slice(0, 8).toUpperCase() }));

    await advance(60_000);
    expect(said()).toContain(r('return_confirming'));
    credit();
    await advance(5_000);
    expect(said()).toContain(CREDITED());
    expect(screenText()).not.toContain(r('return_confirming'));
    expect(screenText()).toMatch(NEW_BALANCE);
  });

  it.each([
    ['the server fails', failure],
    ['there is no connection', offline],
  ])('%s when it asks whose the payment is: it says it could not check it, no result, and keeps asking', async (_what, answer) => {
    payment.status = 'completed';
    rowAnswer = answer;
    await comeBack();
    await advance(10_000);
    expect(said()).toContain(r('return_unread'));
    for (const text of [CREDITED(), FAILED()]) expect(said()).not.toContain(text);

    rowAnswer = null;
    credit();
    await advance(5_000);
    expect(said()).toContain(CREDITED());
    expect(screenText()).not.toContain(r('return_unread'));
  });

  it.each([
    ['fails', failure],
    ['has no connection', offline],
    ['answers a word the app does not know', () => json('something_new')],
  ])('the read of the result %s: the payment is in process, and what was known stays', async (_what, answer) => {
    payment.status = 'completed';
    resultAnswer = answer;
    await comeBack();
    await advance(10_000);
    expect(said()).toContain(r('return_processing'));
    for (const text of [CREDITED(), FAILED()]) expect(said()).not.toContain(text);

    payment.status = 'failed';
    resultAnswer = null;
    await advance(5_000);
    expect(said()).toContain(r('return_confirming'));
    resultAnswer = answer;
    await advance(10_000);
    expect(screenText()).toContain(r('return_confirming'));
  });

  it.each([
    ['canceled', 'failed', 4], ['declined', 'failed', 23], ['closed', 'pending', 23],
    ['unconfirmed', 'expired', undefined], ['refunded', 'refunded', undefined],
  ])('says that the payment is %s, and does not touch the balance', async (word, status, closed) => {
    payment = { user_id: PAYER, status, closed };
    await comeBack();
    expect(screenText()).toContain(r(`return_${word}`));
    expect(said()).not.toContain(CREDITED());
    expect(balanceReads()).toBe(0);
    const asked = resultReads();
    await advance(10_000);
    if (word === 'refunded') expect(resultReads()).toBe(asked);
    else expect(resultReads()).toBeGreaterThan(asked);
  });

  it.each(['the row', 'the result'])('another payment while %s of the first is on its way: its late answer changes nothing', async (what) => {
    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    const late: Answer = async (req) => {
      await held;
      return what === 'the row' ? restRowsResponse(req, [{ id: INTENT, user_id: OTHER, status: 'completed' }]) : json('credited');
    };
    if (what === 'the row') rowAnswer = late;
    else resultAnswer = late;
    await comeBack();
    rowAnswer = resultAnswer = null;
    setSearchParams({ intent: INTENT_2 });
    await act(async () => { refocusScreens(); });
    await flush();
    expect(screenText()).toContain(r('return_processing'));
    answer();
    await flush();
    expect(screenText()).toContain(r('return_processing'));
    expect(screenText()).not.toContain(CREDITED());
  });

  it('a payment of another person says nothing, whatever its result, and is not asked about again', async () => {
    payment = { user_id: OTHER, status: 'completed' };
    await comeBack();
    await advance(30_000);
    expect(rowReads()).toBe(1);
    expect(resultReads()).toBe(0);
    expect(balanceReads()).toBe(0);
    for (const text of [CHECKING(), CREDITED(), r('return_processing'), r('return_unread')]) expect(screenText()).not.toContain(text);
  });

  it('a row that is not of who is signed in says nothing either: an admin reads every payment', async () => {
    rowAnswer = (req) => restRowsResponse(req, [{ id: INTENT, user_id: OTHER, status: 'completed', corporate_account_id: COMPANY }]);
    payment.status = 'completed';
    await comeBack();
    await advance(10_000);
    expect(said()).not.toContain(CREDITED());
    expect(resultReads()).toBe(0);
  });

  it('without the session of the payer, "none" is not "not yours": the payment is asked about again', async () => {
    await comeBack();
    setSearchParams({ intent: INTENT_2 });
    signedIn = OTHER; // PostgREST answers as somebody else while the app still shows the payer.
    await backend.signIn({ id: OTHER });
    await act(async () => { refocusScreens(); });
    await advance(10_000);
    expect(screenText()).toContain(r('return_unread'));
    signedIn = PAYER;
    await backend.signIn({ id: PAYER });
    credit();
    await advance(5_000);
    expect(said()).toContain(CREDITED());
  });

  it('an address without a payment id, or with none, asks nothing more and says nothing', async () => {
    setSearchParams({ intent: 'success' });
    await comeBack();
    await advance(30_000);
    expect(rowReads()).toBeLessThanOrEqual(1);
    expect(screenText()).not.toContain(CHECKING());
    expect(screenText()).not.toContain(r('return_unread'));
    setSearchParams({});
    const { unmount } = await renderScreen(CorporateProfileScreen);
    const asked = paymentReads();
    await advance(10_000);
    expect(paymentReads()).toBe(asked);
    await unmount();
  });

  it('another account signs in on the same screen: nothing of the payment is left', async () => {
    payment.status = 'failed';
    await comeBack();
    expect(screenText()).toContain(r('return_confirming'));
    await signIn(OTHER);
    await advance(10_000);
    expect(screenText()).not.toContain(r('return_confirming'));
    credit();
    await advance(10_000);
    expect(said()).not.toContain(CREDITED());
  });

  it('stops when the screen closes', async () => {
    const screen = await renderScreen(CorporateProfileScreen);
    await advance(100);
    await screen.unmount();
    const asked = paymentReads();
    await advance(60_000);
    expect(paymentReads()).toBe(asked);
  });

  it('asks for 20 minutes, and after that once each time the person comes back', async () => {
    await comeBack();
    await advance(21 * 60_000);
    let asked = resultReads();
    expect(asked).toBeLessThanOrEqual(112);
    await advance(5 * 60_000);
    expect(resultReads()).toBe(asked);
    expect(screenText()).toContain(r('return_processing'));

    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    resultAnswer = async () => { await held; return json(resultOf(payment)); };
    await act(async () => { refocusScreens(); refocusScreens(); });
    await flush();
    expect(resultReads()).toBe(asked + 1);
    answer();
    await flush();
    asked += 1;
    credit();
    await act(async () => { refocusScreens(); });
    await flush();
    expect(resultReads()).toBe(asked + 1);
    expect(said()).toContain(CREDITED());
  });
});

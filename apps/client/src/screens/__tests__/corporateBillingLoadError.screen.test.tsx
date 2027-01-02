// ============================================================
// Cuenta Corporativa, Facturación: a read that failed is not a figure (TG-459).
//
// A failed read of the month's rides printed 0 rides, 0 spent and the whole
// budget as facts, and a failed balance printed 0. The section now says what it
// could not load, with one retry, and keeps what it did load. Answers can cross
// (two companies, a retry, a card payment): each one stays with its company, and
// an older one never replaces a newer one.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, queryAllButtons, queryAllByText, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { AppState, Dimensions } from 'react-native';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { countedRowsResponse, emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const checkout = vi.hoisted(() => ({ present: vi.fn(async () => undefined), prewarm: vi.fn(async () => undefined) }));
// The payment WebView is a native module.
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ ...checkout, checkoutElement: null }),
}));

import { paymentService } from '@tricigo/api';
import CorporateProfileScreen from '../../../app/profile/corporate';
import { useAuthStore } from '@/stores/auth.store';

const USER = '00000000-0000-4000-8000-00000000c001';
const company = (id: string, name: string, budget: number) => ({
  id, name, status: 'approved', created_by: USER, contact_phone: '+5350000001',
  monthly_budget_trc: budget, per_ride_cap_trc: 0, current_month_spent: 0,
  allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
});
const A = company('00000000-0000-4000-8000-00000000c0a1', 'Empresa Uno', 9000);
const B = company('00000000-0000-4000-8000-00000000c0b2', 'Empresa Dos', 0);

const r = (key: string) => tr(`corporate.${key}`, { ns: 'rider' });
const BILLING = () => r('billing_section');
const BILLING_ERROR = () => r('billing_load_error');
const BALANCE_ERROR = () => r('balance_load_error');
const RETRY = () => tr('retry');
const OLD_MONTH = () => r('billing_last_known');
const OLD_BALANCE = () => tr('home.balance_last_known', { ns: 'rider' });
const amount = (n: string) => new RegExp(`(?<![\\d.,−-])${n} TriciCoin`);
const ZERO = amount('0');

type Answer = (req: FakeRequest) => Response | Promise<Response>;
let backend: FakeSupabase;
let companies: Array<typeof A>;
/** What each read of a company answers now. */
let month: Record<string, Answer>;
let recent: Record<string, Answer>;
let balance: Record<string, Answer>;

const failure: Answer = () => json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 });
/** With the count: the month is read until its rides are as many as the server says. */
const rides = (...fares: number[]): Answer => (req) =>
  countedRowsResponse(req, fares.map((fare_trc, i) => ({ id: `ride-${i}`, fare_trc, created_at: '2026-12-10T15:00:00Z' })));
const available = (n: number): Answer => () => json({ available: n, held: 0 });
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { after: (answer: Answer): Answer => async (req) => { await wait; return answer(req); }, open: () => act(async () => { release(); }) };
}
const idOf = (req: FakeRequest) => [A, B].find((c) => decodeURIComponent(req.path).includes(c.id))!.id;

beforeEach(async () => {
  checkout.present.mockClear();
  companies = [A];
  month = { [A.id]: rides(300, 200), [B.id]: rides(70) };
  recent = { ...month };
  balance = { [A.id]: available(12345), [B.id]: available(777) };
  backend = installFakeSupabase();
  await backend.signIn({ id: USER, phone: '+34600000001' });
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/corporate_employees', (req) =>
    restRowsResponse(req, companies.map((c) => ({ role: 'admin', corporate_account_id: c.id, corporate_accounts: c }))));
  backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [[A, B].find((c) => req.path.includes(c.id)) ?? A]));
  backend.onPath('/rest/v1/corporate_rides', (req) =>
    (req.path.includes('created_at=gte.') ? month : recent)[idOf(req)]!(req));
  backend.onPath('/rest/v1/rpc/get_corporate_balance', (req) =>
    balance[(req.body as { p_account_id: string }).p_account_id]!(req));
  // With a phone: the country of the card starts with its country, and without one the payment is not opened (TG-491).
  useAuthStore.setState({ user: { id: USER, phone: '+34600000001' } as never });
});

async function openBilling(index = 0) {
  await waitFor(() => expect(queryAllButtons(BILLING())).toHaveLength(companies.length), 10_000);
  await press(queryAllButtons(BILLING())[index]!);
}
const loaded = () => waitFor(() => expect(screenText()).toContain(r('billing_total_rides')));

describe('Facturación: a read that fails', { timeout: 30_000 }, () => {
  it('shows the month and the balance when both are read', async () => {
    await renderScreen(CorporateProfileScreen);
    await openBilling();
    await loaded();
    for (const n of ['500', '8[.,]?500', '12[.,]?345']) expect(screenText()).toMatch(amount(n));
    expect(queryAllButtons(RETRY())).toHaveLength(0);
  });

  it.each([['the month', () => { month[A.id] = failure; }], ['the recent rides', () => { recent[A.id] = failure; }]])(
    '%s fails: it says so with a retry, never 0 rides or the whole budget, and the balance stays', async (_what, fail) => {
      fail();
      await renderScreen(CorporateProfileScreen);
      await openBilling();
      await waitFor(() => expect(screenText()).toContain(BILLING_ERROR()));
      expect(screenText()).not.toContain(r('billing_total_rides'));
      // Only the company's own card names the budget; the section does not.
      expect(screenText().split(r('billing_budget_remaining'))).toHaveLength(2);
      expect(screenText()).not.toMatch(ZERO);
      expect(screenText()).toMatch(amount('12[.,]?345'));

      month[A.id] = rides(300, 200);
      recent[A.id] = rides(300, 200);
      await press(getButton(RETRY()));
      await loaded();
      expect(screenText()).toMatch(amount('8[.,]?500'));
      expect(screenText()).not.toContain(BILLING_ERROR());
    });

  it('the state of the company goes under its name when both do not fit', async () => {
    await renderScreen(CorporateProfileScreen);
    await waitFor(() => expect(queryAllButtons(BILLING())).toHaveLength(1), 10_000);
    const state = Array.from(document.querySelectorAll('*')).find((e) => e.children.length === 0 && e.textContent === r('status_approved'))!;
    let row = state.parentElement!;
    while (!row.textContent!.includes('Empresa Uno')) row = row.parentElement!;
    expect(getComputedStyle(row).flexWrap).toBe('wrap');
  });

  // At 320 points with text at 200 % «Presup/uesto» and «No pu/dimos» broke inside the word, the total spent ran out of
  // the card on the right, and the arrow of «Reportes por empleado» was outside of it.
  it.each([1, 2])('with the text at %i00 % each figure keeps its words, and each arrow stays in the card', async (fontScale) => {
    const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale });
    try {
      balance[A.id] = failure;
      await renderScreen(CorporateProfileScreen);
      await openBilling();
      await loaded();
      await waitFor(() => expect(screenText()).toContain(BALANCE_ERROR()));
      const last = (text: string) => queryAllByText(text).at(-1)!;
      for (const [one, other] of [['billing_total_rides', 'billing_total_spent'], ['billing_budget_remaining', 'billing_balance']] as const) {
        const [start, end] = [last(r(one)).parentElement!, last(r(other)).parentElement!];
        expect(start.parentElement).toBe(end.parentElement);
        expect(getComputedStyle(start.parentElement!).flexWrap).toBe('wrap');
        for (const figure of [start, end]) {
          expect(getComputedStyle(figure).maxWidth).toBe('100%');
          // Half of the row each, whatever they say, is what broke the words.
          expect(figure.className).not.toMatch(/flex-1/);
        }
        // One under the other, they start at the same edge.
        expect(getComputedStyle(end).alignItems === 'flex-end').toBe(fontScale === 1);
      }
      expect(last(BALANCE_ERROR()).parentElement).toBe(last(r('billing_balance')).parentElement);
    } finally { dimensions.mockRestore(); }
  });

  it('the balance fails: it says so instead of 0, the month stays, and the retry reads it', async () => {
    balance[A.id] = failure;
    await renderScreen(CorporateProfileScreen);
    await openBilling();
    await waitFor(() => expect(screenText()).toContain(BALANCE_ERROR()));
    expect(screenText()).not.toMatch(ZERO);
    expect(screenText()).toMatch(amount('8[.,]?500'));

    balance[A.id] = available(12345);
    await press(getButton(RETRY()));
    await waitFor(() => expect(screenText()).toMatch(amount('12[.,]?345')));
    expect(screenText()).not.toContain(BALANCE_ERROR());
    expect(queryAllButtons(RETRY())).toHaveLength(0);
  });

  it('both fail: one retry reads both, and a retry that fails says it again', async () => {
    month[A.id] = failure;
    balance[A.id] = failure;
    await renderScreen(CorporateProfileScreen);
    await openBilling();
    await waitFor(() => expect(screenText()).toContain(BILLING_ERROR()));
    expect(screenText()).toContain(BALANCE_ERROR());
    expect(queryAllButtons(RETRY())).toHaveLength(1);
    await press(getButton(RETRY()));
    await settle();
    expect(screenText()).toContain(BILLING_ERROR());
    expect(screenText()).not.toMatch(ZERO);

    month[A.id] = rides(300, 200);
    balance[A.id] = available(12345);
    await press(getButton(RETRY()));
    await loaded();
    expect(screenText()).toMatch(amount('12[.,]?345'));
  });

  it.each([
    ['the month', () => { month[A.id] = () => new Promise<Response>(() => undefined); }, amount('12[.,]?345')],
    ['the balance', () => { balance[A.id] = () => new Promise<Response>(() => undefined); }, amount('8[.,]?500')],
  ])('%s takes long: what is read shows without waiting for it', async (_what, hold, other) => {
    hold();
    await renderScreen(CorporateProfileScreen);
    await openBilling();
    await waitFor(() => expect(screenText()).toMatch(other));
    expect(screenText()).toContain(tr('loading'));
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(queryAllButtons(RETRY())).toHaveLength(0);
  });

  it('a real 0 is shown as 0, and a company without a budget says so, not −1', async () => {
    companies = [B];
    month[B.id] = rides();
    recent[B.id] = rides();
    balance[B.id] = available(0);
    await renderScreen(CorporateProfileScreen);
    await openBilling();
    await loaded();
    expect(screenText()).toMatch(ZERO);
    expect(screenText()).toContain(r('billing_unlimited'));
    expect(screenText()).not.toMatch(/[−-]1 TriciCoin/);
    expect(queryAllButtons(RETRY())).toHaveLength(0);
  });
});

describe('Facturación: answers that cross', { timeout: 30_000 }, () => {
  it('a late answer of one company never shows under another', async () => {
    companies = [A, B];
    const late = gate();
    month[A.id] = late.after(rides(300, 200));
    balance[A.id] = late.after(available(12345));
    await renderScreen(CorporateProfileScreen);
    await openBilling(0);
    await press(queryAllButtons(BILLING())[1]!);
    await waitFor(() => expect(screenText()).toMatch(amount('777')));
    await late.open();
    await settle();
    expect(screenText()).toMatch(amount('777'));
    expect(screenText()).not.toMatch(amount('12[.,]?345'));
    expect(screenText()).not.toMatch(amount('500'));
  });

  it('an older read that ends last does not replace the retry', async () => {
    const late = gate();
    let reads = 0;
    balance[A.id] = (req) => {
      reads += 1;
      if (reads === 1) return late.after(available(5))(req);
      return available(12345)(req);
    };
    await renderScreen(CorporateProfileScreen);
    await openBilling();
    await press(queryAllButtons(BILLING())[0]!); // close and open again: a second read
    await press(queryAllButtons(BILLING())[0]!);
    await waitFor(() => expect(screenText()).toMatch(amount('12[.,]?345')));
    await late.open();
    await settle();
    expect(screenText()).toMatch(amount('12[.,]?345'));
  });

  it('an older read that fails does not say so while a newer one is on its way', async () => {
    const [first, second] = [gate(), gate()];
    let reads = 0;
    balance[A.id] = (req) => { reads += 1; return reads === 1 ? first.after(failure)(req) : second.after(available(12345))(req); };
    await renderScreen(CorporateProfileScreen);
    await openBilling();
    await press(queryAllButtons(BILLING())[0]!);
    await press(queryAllButtons(BILLING())[0]!);
    await first.open();
    await settle();
    expect(screenText()).not.toContain(BALANCE_ERROR());
    await second.open();
    await waitFor(() => expect(screenText()).toMatch(amount('12[.,]?345')));
  });

  // A zero from an earlier read is not today's: rides, spending, budget and balance can all be old.
  it('a refresh that fails keeps the figures, says they are not up to date and offers a retry', async () => {
    month[A.id] = rides();
    await renderScreen(CorporateProfileScreen);
    await openBilling();
    await loaded();
    expect(screenText()).not.toContain(OLD_MONTH());
    await press(queryAllButtons(BILLING())[0]!);
    month[A.id] = failure;
    balance[A.id] = failure;
    await press(queryAllButtons(BILLING())[0]!);
    await waitFor(() => expect(screenText()).toContain(OLD_MONTH()));
    expect(screenText()).toContain(OLD_BALANCE());
    expect(screenText()).toMatch(amount('12[.,]?345'));
    month[A.id] = rides(300, 200);
    balance[A.id] = available(500);
    await press(getButton(RETRY()));
    await waitFor(() => expect(screenText()).toMatch(amount('8[.,]?500')));
    expect(screenText()).not.toContain(OLD_MONTH());
    expect(screenText()).not.toContain(OLD_BALANCE());
    expect(queryAllButtons(RETRY())).toHaveLength(0);
  });

  it('an older read that ends well after a newer one failed: its figure, said to be the last one known', async () => {
    const late = gate();
    let reads = 0;
    balance[A.id] = (req) => { reads += 1; return reads === 1 ? late.after(available(12345))(req) : failure(req); };
    await renderScreen(CorporateProfileScreen);
    await openBilling();
    await press(queryAllButtons(BILLING())[0]!);
    await press(queryAllButtons(BILLING())[0]!);
    await waitFor(() => expect(screenText()).toContain(BALANCE_ERROR()));
    await late.open();
    await waitFor(() => expect(screenText()).toMatch(amount('12[.,]?345')));
    expect(screenText()).not.toContain(BALANCE_ERROR());
    expect(screenText()).toContain(OLD_BALANCE());
    expect(queryAllButtons(RETRY())).toHaveLength(1);
  });

  it('after a credited payment, a balance that cannot be read says so and does not keep the old one', async () => {
    const pay = vi.spyOn(paymentService, 'createRechargeIntent').mockResolvedValue({ intentId: 'intent-1', redirectUrl: 'https://pay.test/1' } as never);
    vi.spyOn(paymentService, 'pollIntentStatus').mockResolvedValue({ status: 'completed', corporate_account_id: A.id } as never);
    await renderScreen(CorporateProfileScreen);
    await openBilling();
    await waitFor(() => expect(screenText()).toMatch(amount('12[.,]?345')));
    balance[A.id] = failure;
    month[A.id] = failure;
    await typeInto(getField(r('recharge_amount_usd')), '150');
    await press(getButton(r('recharge_btn')));
    await waitFor(() => expect(screenText()).toContain(BALANCE_ERROR()), 5_000);
    expect(pay).toHaveBeenLastCalledWith(expect.objectContaining({ billingCountryShown: 'ES' }));
    expect(screenText()).not.toMatch(amount('12[.,]?345'));
    // The month did not change with the payment: what was read stays.
    expect(screenText()).toMatch(amount('8[.,]?500'));

    balance[A.id] = available(27345);
    await press(getButton(RETRY()));
    await waitFor(() => expect(screenText()).toMatch(amount('27[.,]?345')));
  });

  it('a credited payment takes away the balance of every company that pays from that wallet', async () => {
    companies = [A, B];
    vi.spyOn(paymentService, 'createRechargeIntent').mockResolvedValue({ intentId: 'intent-1', redirectUrl: 'https://pay.test/1' } as never);
    vi.spyOn(paymentService, 'pollIntentStatus').mockResolvedValue({ status: 'completed', corporate_account_id: A.id } as never);
    await renderScreen(CorporateProfileScreen);
    await openBilling(1);
    await waitFor(() => expect(screenText()).toMatch(amount('777')));
    await openBilling(0);
    await waitFor(() => expect(screenText()).toMatch(amount('12[.,]?345')));
    balance[A.id] = available(27345);
    const sibling = gate();
    balance[B.id] = sibling.after(available(27345));
    await typeInto(getField(r('recharge_amount_usd')), '150');
    await press(getButton(r('recharge_btn')));
    await waitFor(() => expect(screenText()).toMatch(amount('27[.,]?345')), 5_000);
    await openBilling(1);
    await settle();
    expect(screenText()).not.toMatch(amount('777'));
    await sibling.open();
    await waitFor(() => expect(screenText()).toMatch(amount('27[.,]?345')));
  });

  it('back from the payment page, the payment is asked about once the companies are read', async () => {
    const list = gate();
    backend.onPath('/rest/v1/corporate_employees', list.after((req) =>
      restRowsResponse(req, companies.map((c) => ({ role: 'admin', corporate_account_id: c.id, corporate_accounts: c })))));
    const poll = vi.spyOn(paymentService, 'pollIntentStatus').mockResolvedValue({ status: 'completed', corporate_account_id: A.id } as never);
    poll.mockClear();
    setSearchParams({ intent: 'intent-1' });
    await renderScreen(CorporateProfileScreen);
    await settle();
    expect(poll).not.toHaveBeenCalled();
    await list.open();
    await waitFor(() => expect(screenText()).toMatch(amount('12[.,]?345')), 5_000);
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it('back on the screen, an open section is read again', async () => {
    const listeners: Array<(state: string) => void> = [];
    const spy = vi.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, fn: (state: string) => void) => {
      listeners.push(fn);
      return { remove: () => undefined };
    }) as never);
    await renderScreen(CorporateProfileScreen);
    await openBilling();
    await waitFor(() => expect(screenText()).toMatch(amount('12[.,]?345')));
    balance[A.id] = available(20000);
    month[A.id] = rides(300, 200, 100);
    await act(async () => { for (const fn of listeners) { fn('background'); fn('active'); } });
    await waitFor(() => expect(screenText()).toMatch(amount('20[.,]?000')));
    expect(screenText()).toMatch(amount('600'));
    spy.mockRestore();
  });
});

describe('Facturación: the month ends', { timeout: 30_000 }, () => {
  const at = (iso: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso)); };
  afterEach(() => { vi.useRealTimers(); });

  it("a read that fails does not show the old month's figures as the last ones known", async () => {
    at('2026-12-31T23:59:30-04:00');
    await backend.signIn({ id: USER, phone: '+34600000001' });
    await renderScreen(CorporateProfileScreen);
    await openBilling();
    await loaded();
    await press(queryAllButtons(BILLING())[0]!);
    at('2027-01-01T00:00:30-04:00');
    month[A.id] = failure;
    await press(queryAllButtons(BILLING())[0]!);
    await waitFor(() => expect(screenText()).toContain(BILLING_ERROR()));
    expect(screenText()).not.toMatch(amount('500'));
    expect(screenText()).not.toContain(OLD_MONTH());
  });

  it('with the section open, the new month is read at the next change of the screen', async () => {
    at('2026-12-31T23:59:30-04:00');
    await backend.signIn({ id: USER, phone: '+34600000001' });
    await renderScreen(CorporateProfileScreen);
    await openBilling();
    await loaded();
    expect(screenText()).toMatch(amount('500'));
    at('2027-01-01T00:00:30-04:00');
    month[A.id] = rides(70);
    await typeInto(getField(r('recharge_amount_usd')), '1');
    await waitFor(() => expect(screenText()).toMatch(amount('70')));
    expect(screenText()).not.toMatch(amount('500'));
  });
});

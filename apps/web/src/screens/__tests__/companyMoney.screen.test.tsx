// ============================================================
// The money of a company account on /profile/corporate (TG-17).
//
// - After a credited recharge the balance of before could stay on the page,
//   with nothing said, when the payment could not be read.
// - "10,000", as the hint wrote it, was not an amount, and "100,000" started a
//   payment of 100.
// - "Cancelar" left the rules on their way to the server, and what was typed
//   next was lost when they arrived.
// - A suspended company showed its creator an empty request form.
// - The invoice said "Sin nombre" for everybody but the admin who made it.
// - With two companies, two recharges at once raced, and the browser went to
//   the payment that answered last (#2063, B1).
//
// The backend is the fake Supabase over HTTP: the services are the real ones.
// ============================================================

import { act, type AnchorHTMLAttributes } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, flush, getButton, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { getSupabaseClient } from '@tricigo/api';
import { countedRowsResponse, emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: new URLSearchParams(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => navigation.params,
  usePathname: () => '/profile/corporate',
}));
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));

/** Every text the invoice wrote, and the name of its file. */
const pdf = vi.hoisted(() => ({ texts: [] as string[], file: '' }));
vi.mock('jspdf', () => ({
  jsPDF: class {
    text(text: string) { pdf.texts.push(text); }
    save(file: string) { pdf.file = file; }
    setFontSize() {} setFont() {} setFillColor() {} setDrawColor() {} rect() {} line() {} addPage() {}
  },
}));

import CorporatePage from '@/app/profile/corporate/page';
import { SignedIn } from '@/components/SignedIn';
import { STILL_HERE_MS } from '@/components/company/useCompanyRecharge';
import styles from '@/components/ui/ui.module.css';

const ANA = { id: '11111111-1111-4111-8111-111111111111', phone: '+5355550101' };
const LUIS = '22222222-2222-4222-8222-222222222222';
const EVA = '33333333-3333-4333-8333-333333333333';
const INTENT = 'e0000000-0000-4000-8000-000000000001';
const COMPANY = {
  id: '44444444-4444-4444-8444-444444444444', name: 'Panadería El Trigal', status: 'approved', created_by: ANA.id, is_fleet_owner: false,
  contact_phone: '+5355550122', contact_email: null, tax_id: null, suspended_reason: null, created_at: '2025-11-20T12:00:00Z',
  monthly_budget_trc: 5_000, per_ride_cap_trc: 0, current_month_spent: 0, allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
};
const PEOPLE = [
  { id: 'e-1', user_id: ANA.id, role: 'admin', is_active: true, full_name: 'Ana Pérez', phone: ANA.phone },
  { id: 'e-2', user_id: LUIS, role: 'employee', is_active: true, full_name: 'Luis Díaz', phone: '+5355550133' },
  { id: 'e-3', user_id: EVA, role: 'employee', is_active: true, full_name: null, phone: '+5355550144' },
];

const web = (key: string, options?: Record<string, unknown>) => tr(key, { ns: 'web', ...options });
const failed = () => json({ code: 'XX000', message: 'failed' }, { status: 400 });
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent ?? '');
const field = (name: string) => document.getElementById(`${name}-${COMPANY.id}`) as HTMLInputElement;
const requests = (method: string, path: string) => backend.requests.filter((r) => r.method === method && r.path.startsWith(path));
const payments = () => backend.calls('create-netopia-payment-intent');

let backend: FakeSupabase;
let role: 'admin' | 'employee';
let balance: () => Response;
let rides: unknown[];

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Element.prototype.scrollIntoView = vi.fn();
  navigation.params = new URLSearchParams();
  role = 'admin';
  rides = [];
  balance = () => json([{ available: 1_000, held: 0 }]);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/corporate_employees', (req) =>
    restRowsResponse(req, [{ id: 'e-2', role, corporate_account_id: COMPANY.id, corporate_accounts: COMPANY }]));
  backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [COMPANY]));
  backend.onPath('/rest/v1/corporate_rides', (req) => countedRowsResponse(req, rides));
  backend.onPath('/rest/v1/rpc/get_corporate_balance', () => balance());
  backend.onPath('/rest/v1/rpc/get_corporate_employees', () => json(PEOPLE));
  await backend.signIn(ANA);
});

async function open() {
  await renderScreen(CorporatePage);
  await waitFor(() => expect(screenText()).toContain(COMPANY.name));
  await flush();
}

describe('back from a recharge that was credited', () => {
  let result: string;
  /** The database shows a payment only to its account. */
  let seenBy: string;
  beforeEach(() => {
    seenBy = ANA.id;
    result = 'processing';
    navigation.params = new URLSearchParams({ intent: INTENT });
    backend.onPath('/rest/v1/rpc/get_recharge_result', () => json(result));
    backend.onPath('/rest/v1/payment_intents', (req) => restRowsResponse(req, seenBy === ANA.id ? [{ id: INTENT, user_id: ANA.id, corporate_account_id: null }] : []));
  });

  /** The balance of before is on the page; then the result arrives. */
  async function credit() {
    await open();
    await waitFor(() => expect(screenText()).toContain('1,000 TriciCoin'));
    result = 'credited';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  }

  it('its card says so and shows the new balance', async () => {
    backend.onPath('/rest/v1/payment_intents', (req) => restRowsResponse(req, [{ id: INTENT, user_id: ANA.id, corporate_account_id: COMPANY.id }]));
    balance = () => json([{ available: result === 'credited' ? 26_000 : 1_000, held: 0 }]);
    await credit();
    await waitFor(() => expect(screenText()).toContain('26,000 TriciCoin'));
    await waitFor(() => expect(screenText()).toContain(web('corporate_recharge_success')));
    expect(screenText().split(web('corporate_recharge_success'))).toHaveLength(2);
  });

  it('also when the payment names no company: the balance is read again and the page says it', async () => {
    balance = () => json([{ available: result === 'credited' ? 26_000 : 1_000, held: 0 }]);
    await credit();
    await waitFor(() => expect(screenText()).toContain('26,000 TriciCoin'));
    await waitFor(() => expect(screenText()).toContain(web('corporate_recharge_success')));
  });

  it('never leaves the balance of before when the new one cannot be read', async () => {
    balance = () => (result === 'credited' ? failed() : json([{ available: 1_000, held: 0 }]));
    await credit();
    await waitFor(() => expect(alerts().join()).toContain(web('corporate_balance_load_error')));
    expect(screenText()).not.toContain('1,000 TriciCoin');
  });

  it('says nothing of it to another account that signs in', async () => {
    result = 'credited';
    await open();
    await waitFor(() => expect(screenText()).toContain(web('corporate_recharge_success')));
    await act(async () => { await backend.signIn({ id: LUIS, phone: '+5355550133' }); });
    await waitFor(() => expect(screenText()).toContain(web('corporate_request.page_session_changed')));
    expect(screenText()).not.toContain(web('corporate_recharge_success'));
  });

  // Review of #2063: SignedIn draws the page anew for the other account, and the address still has the payment.
  // Anyone with its id can read its result (00736).
  it.each(['credited', 'declined', 'processing'])('nor when the page is drawn anew for it, with one %s', async (answer) => {
    result = answer;
    const said = web(answer === 'credited' ? 'corporate_recharge_success' : `recharge.${answer}`);
    await renderScreen(() => <SignedIn><CorporatePage /></SignedIn>);
    await waitFor(() => expect(screenText()).toContain(said));
    seenBy = LUIS;
    await act(async () => { await backend.signIn({ id: LUIS, phone: '+5355550133' }); });
    await waitFor(() => {
      expect(screenText()).toContain(COMPANY.name);
      expect(screenText()).not.toContain(said);
    });
    await flush();
    expect(screenText()).not.toContain(said);
    // And it can recharge: that payment is not its own.
    await press(await waitFor(() => getButton(web('corporate_recharge_btn'))));
    await typeInto(field('recharge'), '1500');
    expect(isDisabled(getButton(web('account.company_pay')))).toBe(false);
  });

  /** Anything that would tell that there is a payment, whose, or how it went. */
  const saysOfThePayment = () => [
    ...['processing', 'confirming', 'unconfirmed', 'declined', 'canceled', 'closed', 'refunded'].map((one) => web(`recharge.${one}`)),
    web('corporate_recharge_success'), web('recharge_check.left'), web('recharge_check.retry'), web('recharge_check.support'),
    INTENT.slice(0, 8).toUpperCase(),
  ].filter((said) => screenText().includes(said));
  const canPay = async () => {
    if (!field('recharge')) await press(await waitFor(() => getButton(web('corporate_recharge_btn'))));
    await typeInto(field('recharge'), '1500');
    return !isDisabled(getButton(web('account.company_pay')));
  };

  // Cross-review of #2063 (r3, B1): it showed "Pago en proceso", "Salí sin pagar" and the reference of Ana's payment.
  it('while the next account cannot read whose it is, says only that it could not check, and offers no other payment', async () => {
    await renderScreen(() => <SignedIn><CorporatePage /></SignedIn>);
    await waitFor(() => expect(screenText()).toContain(web('recharge_check.left')));
    backend.onPath('/rest/v1/payment_intents', failed);
    await act(async () => { await backend.signIn({ id: LUIS, phone: '+5355550133' }); });
    await waitFor(() => expect(screenText()).toContain(COMPANY.name));
    await flush();
    expect(saysOfThePayment()).toEqual([]);
    await waitFor(() => expect(alerts().join()).toContain(web('account.company_payment_unread')));
    expect(saysOfThePayment()).toEqual([]);
    expect(await canPay()).toBe(false);

    // "Reintentar": it is not of this account, so there is nothing to say and it can pay.
    backend.onPath('/rest/v1/payment_intents', (req) => emptyRestResponse(req));
    await press(getButton(tr('common:retry')));
    await waitFor(() => expect(screenText()).not.toContain(web('account.company_payment_unread')));
    expect(saysOfThePayment()).toEqual([]);
    expect(await canPay()).toBe(true);
  });

  it.each(['credited', 'declined', 'processing'])('says nothing of one %s to whoever paid it either, until it is known; "Reintentar" shows it', async (answer) => {
    const read = (req: FakeRequest) => restRowsResponse(req, [{ id: INTENT, user_id: ANA.id, corporate_account_id: null }]);
    let release: (() => void) | undefined;
    backend.onPath('/rest/v1/payment_intents', () => new Promise<Response>((resolve) => { release = () => resolve(failed()); }));
    result = answer;
    await open();
    await waitFor(() => expect(release).toBeDefined());
    expect(screenText()).toContain(web('account.company_payment_asking'));
    expect(saysOfThePayment()).toEqual([]);
    expect(await canPay()).toBe(false);

    await act(async () => { release!(); });
    await waitFor(() => expect(alerts().join()).toContain(web('account.company_payment_unread')));
    expect(saysOfThePayment()).toEqual([]);

    backend.onPath('/rest/v1/payment_intents', read);
    await press(getButton(tr('common:retry')));
    await waitFor(() => expect(screenText()).toContain(web(answer === 'credited' ? 'corporate_recharge_success' : `recharge.${answer}`)));
    expect(screenText()).not.toContain(web('account.company_payment_unread'));
  });

  it('is still of who paid it when that account comes back after another one', async () => {
    backend.onPath('/rest/v1/payment_intents', failed);
    await open();
    // Read with the session of Luis, the payment does not exist: it is not a reason to forget it.
    backend.onPath('/rest/v1/payment_intents', (req) => emptyRestResponse(req));
    await act(async () => { await backend.signIn({ id: LUIS, phone: '+5355550133' }); });
    await waitFor(() => expect(screenText()).toContain(web('corporate_request.page_session_changed')));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await flush();
    backend.onPath('/rest/v1/payment_intents', (req) => restRowsResponse(req, [{ id: INTENT, user_id: ANA.id, corporate_account_id: null }]));
    await act(async () => { await backend.signIn(ANA); });
    await waitFor(() => expect(screenText()).toContain(web('recharge_check.left')));
    expect(await canPay()).toBe(false);
  });

  it('is not forgotten because it was asked without the session, which could not be renewed', async () => {
    backend.onPath('/rest/v1/payment_intents', failed);
    await open();
    await waitFor(() => expect(alerts().join()).toContain(web('account.company_payment_unread')));
    // The database shows it to the token of Ana; to the key of the site alone, no row and no error.
    backend.onPath('/rest/v1/payment_intents', (req) =>
      ((req.headers.authorization ?? '').split('.').length === 3 ? restRowsResponse(req, [{ id: INTENT, user_id: ANA.id, corporate_account_id: null }]) : emptyRestResponse(req)));
    const session = vi.spyOn(getSupabaseClient().auth, 'getSession').mockResolvedValue({ data: { session: null }, error: null });
    await press(getButton(tr('common:retry')));
    await flush();
    expect(alerts().join()).toContain(web('account.company_payment_unread'));
    expect(await canPay()).toBe(false);
    session.mockRestore();
    await press(getButton(tr('common:retry')));
    await waitFor(() => expect(screenText()).toContain(web('recharge_check.left')));
    expect(await canPay()).toBe(false);
  });

  it('"Reintentar" after the twenty minutes of reads starts them again: a credit that comes later shows', async () => {
    backend.onPath('/rest/v1/payment_intents', failed);
    await open();
    await waitFor(() => expect(alerts().join()).toContain(web('account.company_payment_unread')));
    vi.useFakeTimers();
    try {
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      await advance(25 * 60_000);
      const asked = requests('GET', '/rest/v1/payment_intents').length;
      await advance(60_000);
      expect(requests('GET', '/rest/v1/payment_intents')).toHaveLength(asked);

      backend.onPath('/rest/v1/payment_intents', (req) => restRowsResponse(req, [{ id: INTENT, user_id: ANA.id, corporate_account_id: null }]));
      await press(getButton(tr('common:retry')));
      await advance(100);
      expect(screenText()).toContain(web('recharge_check.left'));
      result = 'credited';
      await advance(4_000);
      expect(screenText()).toContain(web('corporate_recharge_success'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('an address with the id of no payment does not stop the recharges', async () => {
    navigation.params = new URLSearchParams({ intent: 'success' });
    backend.onPath('/rest/v1/payment_intents', () => json({ code: '22P02', message: 'invalid input syntax for type uuid: "success"' }, { status: 400 }));
    await open();
    await waitFor(() => expect(screenText()).not.toContain(web('account.company_payment_asking')));
    expect(await canPay()).toBe(true);
  });

  it('starts no other payment while this one can still be charged', async () => {
    await open();
    await press(await waitFor(() => getButton(web('corporate_recharge_btn'))));
    await typeInto(field('recharge'), '1500');
    expect(isDisabled(getButton(web('account.company_pay')))).toBe(true);
    await act(async () => { field('recharge').form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(payments()).toHaveLength(0);
  });
});

describe('the amount of a recharge', () => {
  beforeEach(async () => {
    backend.onFunction('create-netopia-payment-intent', () => json({ error: 'provider_unavailable' }, { status: 502 }));
    await open();
    await press(await waitFor(() => getButton(web('corporate_recharge_btn'))));
  });

  it.each(['10,000', '100,000', '1.500,00', '99', '10001', '-200', ''])('%s is refused under the field, never read as another number', async (typed) => {
    await typeInto(field('recharge'), typed);
    await press(getButton(web('account.company_pay')));
    expect(alerts()).toEqual([web('corporate_recharge_invalid_range')]);
    expect(payments()).toHaveLength(0);
  });

  it.each([['1500', 1500], ['250,50', 250.5]])('%s goes to the server as %d, once for two submits', async (typed, usd) => {
    let release: (() => void) | undefined;
    backend.onFunction('create-netopia-payment-intent', () => new Promise<Response>((resolve) => {
      release = () => resolve(json({ error: 'provider_unavailable' }, { status: 502 }));
    }));
    await typeInto(field('recharge'), typed);
    const submit = () => act(async () => { field('recharge').form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await submit();
    await submit();
    await waitFor(() => expect(release).toBeDefined());
    expect(payments()).toHaveLength(1);
    expect(payments()[0]!.body).toMatchObject({ amount_usd: usd, corporate_account_id: COMPANY.id });
    await act(async () => { release!(); });
    await waitFor(() => expect(alerts()).toHaveLength(1));
  });
});

describe('two companies, one browser', () => {
  const OTHER = { ...COMPANY, id: '55555555-5555-4555-8555-555555555555', name: 'Hostal Brisas' };
  /** The page each payment sends the browser to. Only the hash changes: jsdom follows no other address. */
  const paymentOf = (id: string) => `${window.location.origin}/profile/corporate#pay-${id}`;
  let answers: Map<string, (response: Response) => Promise<void>>;
  const amountOf = (id: string) => document.getElementById(`recharge-${id}`) as HTMLInputElement;
  const payOf = (id: string) => document.getElementById(`pay-${id}`) as HTMLButtonElement;
  const submit = (id: string) => act(async () => { amountOf(id).form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  const paid = (id: string) => answers.get(id)!(json({ ok: true, intentId: INTENT, redirectUrl: paymentOf(id) }));

  beforeEach(async () => {
    window.history.replaceState({}, '', '/profile/corporate');
    answers = new Map();
    backend.onPath('/rest/v1/corporate_employees', (req) => {
      if (req.path.includes('select=role')) return restRowsResponse(req, [{ role: 'admin' }]);
      return restRowsResponse(req, [COMPANY, OTHER].map((one) => ({ id: one.id, role: 'admin', corporate_account_id: one.id, corporate_accounts: one })));
    });
    backend.onFunction('create-netopia-payment-intent', (req) => new Promise<Response>((resolve) => {
      const id = (req.body as { corporate_account_id: string }).corporate_account_id;
      answers.set(id, (response) => act(async () => { resolve(response); }));
    }));
    await open();
    await waitFor(() => expect(queryAllButtons(web('corporate_recharge_btn'))).toHaveLength(2));
    for (const button of queryAllButtons(web('corporate_recharge_btn'))) await press(button);
    await typeInto(amountOf(COMPANY.id), '200');
    await typeInto(amountOf(OTHER.id), '500');
  });

  it('opens one payment at a time, and the other company says why it waits', async () => {
    await submit(COMPANY.id);
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(isDisabled(payOf(OTHER.id))).toBe(true);
    expect(document.getElementById(payOf(OTHER.id).getAttribute('aria-describedby')!)?.textContent).toBe(web('account.company_pay_other'));
    // The amount on its way is the one the person sees, and it cannot be called back.
    expect(amountOf(COMPANY.id).readOnly).toBe(true);
    expect(queryAllButtons(web('corporate_cancel')).map(isDisabled)).toEqual([true, false]);

    await submit(OTHER.id);
    await flush();
    expect(payments()).toHaveLength(1);
    await paid(COMPANY.id);
    await waitFor(() => expect(window.location.hash).toBe(`#pay-${COMPANY.id}`));
    // The browser is on its way: no other payment starts behind it.
    await submit(OTHER.id);
    await flush();
    expect(payments()).toHaveLength(1);
  });

  it('two at the same instant are one', async () => {
    await act(async () => {
      for (const id of [COMPANY.id, OTHER.id]) amountOf(id).form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(payments().map((r) => (r.body as { corporate_account_id: string }).corporate_account_id)).toEqual([COMPANY.id]);
  });

  it('after a payment that did not start, the other one can', async () => {
    await submit(COMPANY.id);
    await waitFor(() => expect(answers.has(COMPANY.id)).toBe(true));
    await answers.get(COMPANY.id)!(json({ error: 'provider_unavailable' }, { status: 502 }));
    await waitFor(() => expect(alerts()).toHaveLength(1));
    expect(isDisabled(payOf(OTHER.id))).toBe(false);
    await submit(OTHER.id);
    await waitFor(() => expect(answers.has(OTHER.id)).toBe(true));
    await paid(OTHER.id);
    await waitFor(() => expect(window.location.hash).toBe(`#pay-${OTHER.id}`));
  });

  it('an answer that comes when another account is signed in, or nobody is on the page, moves nobody', async () => {
    await submit(COMPANY.id);
    await waitFor(() => expect(answers.has(COMPANY.id)).toBe(true));
    await act(async () => { await backend.signIn({ id: LUIS, phone: '+5355550133' }); });
    await paid(COMPANY.id);
    await flush();
    expect(window.location.hash).toBe('');
  });

  const comeBack = () => act(async () => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })); });

  it('after leaving while it was being opened and coming back, the old answer moves nobody and frees nothing', async () => {
    const first: ((response: Response) => Promise<void>)[] = [];
    await submit(COMPANY.id);
    await waitFor(() => expect(answers.has(COMPANY.id)).toBe(true));
    first.push(answers.get(COMPANY.id)!);
    await comeBack();
    expect(isDisabled(payOf(OTHER.id))).toBe(false);
    await submit(OTHER.id);
    await waitFor(() => expect(answers.has(OTHER.id)).toBe(true));

    await first[0]!(json({ ok: true, intentId: INTENT, redirectUrl: paymentOf(COMPANY.id) }));
    await flush();
    expect(window.location.hash).toBe('');
    // The payment on its way is still the only one.
    expect(isDisabled(payOf(COMPANY.id))).toBe(true);
    await submit(COMPANY.id);
    await flush();
    expect(payments()).toHaveLength(2);
    await paid(OTHER.id);
    await waitFor(() => expect(window.location.hash).toBe(`#pay-${OTHER.id}`));
  });

  it('nor does an old one that failed', async () => {
    await submit(COMPANY.id);
    await waitFor(() => expect(answers.has(COMPANY.id)).toBe(true));
    await comeBack();
    await submit(OTHER.id);
    await waitFor(() => expect(answers.has(OTHER.id)).toBe(true));
    await answers.get(COMPANY.id)!(json({ error: 'provider_unavailable' }, { status: 502 }));
    await flush();
    expect(alerts()).toEqual([]);
    expect(isDisabled(payOf(COMPANY.id))).toBe(true);
  });

  it('a payment page that never came does not lock the companies for ever', async () => {
    const later = vi.spyOn(window, 'setTimeout');
    await submit(COMPANY.id);
    await waitFor(() => expect(answers.has(COMPANY.id)).toBe(true));
    await paid(COMPANY.id);
    await waitFor(() => expect(window.location.hash).not.toBe(''));
    expect(isDisabled(payOf(OTHER.id))).toBe(true);
    // The last one: a request has a limit of its own before it.
    const [giveUp] = later.mock.calls.filter(([, ms]) => ms === STILL_HERE_MS).at(-1)!;
    later.mockRestore();
    await act(async () => { (giveUp as () => void)(); });
    expect(isDisabled(payOf(OTHER.id))).toBe(false);
  });

  it('back from the payment page, the page as it was left can pay again', async () => {
    await submit(COMPANY.id);
    await waitFor(() => expect(answers.has(COMPANY.id)).toBe(true));
    await paid(COMPANY.id);
    await waitFor(() => expect(window.location.hash).not.toBe(''));
    expect(isDisabled(payOf(OTHER.id))).toBe(true);
    await comeBack();
    expect(isDisabled(payOf(OTHER.id))).toBe(false);
  });
});

it('leaving the page while a payment is being opened moves nobody', async () => {
  window.history.replaceState({}, '', '/profile/corporate');
  let answer!: () => void;
  backend.onFunction('create-netopia-payment-intent', () => new Promise<Response>((resolve) => {
    answer = () => resolve(json({ ok: true, intentId: INTENT, redirectUrl: `${window.location.origin}/profile/corporate#pay` }));
  }));
  const page = await renderScreen(CorporatePage);
  await press(await waitFor(() => getButton(web('corporate_recharge_btn'))));
  await typeInto(field('recharge'), '200');
  await press(getButton(web('account.company_pay')));
  await waitFor(() => expect(answer).toBeDefined());
  await page.unmount();
  await act(async () => { answer(); });
  await flush();
  expect(window.location.hash).toBe('');
});

describe('what is reserved for shipments in progress', () => {
  it('is said beside a balance that does not have it any more', async () => {
    balance = () => json([{ available: 0, held: 781 }]);
    await open();
    await waitFor(() => expect(screenText()).toContain(web('corporate_balance_held', { amount: '781 TriciCoin' })));
  });

  it('with nothing reserved there is no word about it', async () => {
    await open();
    await waitFor(() => expect(screenText()).toContain('1,000 TriciCoin'));
    expect(screenText()).not.toContain('reservad');
  });
});

describe('who sees and does what', () => {
  it('a plain employee sees the rules, and nothing of the money', async () => {
    role = 'employee';
    await open();
    await waitFor(() => expect(screenText()).toContain(web('corporate_per_ride')));
    expect(screenText()).not.toContain('5,000');
    for (const key of ['corporate_balance', 'corporate_budget', 'corporate_remaining', 'corporate_recharge_btn', 'corporate_billing_total_spent', 'account.company_invoice']) {
      expect(screenText()).not.toContain(web(key));
    }
    for (const key of ['corporate_edit_policies_btn', 'corporate_recharge_btn', 'corporate_add_employee']) {
      expect(queryAllButtons(web(key))).toHaveLength(0);
    }
    expect(requests('POST', '/rest/v1/rpc/get_corporate_balance')).toHaveLength(0);
    expect(requests('GET', '/rest/v1/corporate_rides')).toHaveLength(0);
  });

  /** The answer to the question on screen. */
  const reply = async (yes: boolean) => {
    const buttons = (await waitFor(() => document.querySelector<HTMLElement>('[role="alertdialog"]')!)).querySelectorAll<HTMLElement>('button');
    await press(buttons[yes ? 1 : 0]!);
  };
  const question = () => waitFor(() => {
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    return dialog!.textContent ?? '';
  });
  const missing = () => json({ code: 'PGRST202', message: 'Could not find the function in the schema cache' }, { status: 404 });
  const removals = () => requests('POST', '/rest/v1/rpc/remove_corporate_employee');

  // TG-492: a ride without a driver is canceled with it, one with a driver goes on and the company pays it.
  it('the question says what happens to their rides, and the server removes with those numbers', async () => {
    let answer: () => Response = () => json({ error: 'rides_changed', to_cancel: 0, to_pay: 3 });
    backend.onPath('/rest/v1/rpc/corporate_open_rides', () => json({ to_cancel: 1, to_pay: 2 }));
    backend.onPath('/rest/v1/rpc/remove_corporate_employee', () => answer());
    await open();
    await press(await waitFor(() => getButton(web('account.company_remove', { name: 'Luis Díaz' }))));
    const text = await question();
    expect(text).toContain('Tiene 1 viaje sin conductor: se cancela, y le avisamos que puede pedirlo por su cuenta.');
    expect(text).toContain('Tiene 2 viajes con conductor: siguen, y los paga la empresa.');
    expect(requests('POST', '/rest/v1/rpc/corporate_open_rides').at(-1)!.body).toEqual({ p_account_id: COMPANY.id, p_user_id: LUIS });
    expect(removals()).toHaveLength(0);

    // A driver took one while Ana was deciding: nobody is removed, and it asks again with the numbers of now.
    await reply(true);
    const now = await waitFor(() => {
      const again = document.querySelector('[role="alertdialog"]')?.textContent ?? '';
      expect(again).toContain('Sus viajes cambiaron mientras decidías.');
      return again;
    });
    expect(now).toContain('Tiene 3 viajes con conductor');
    expect(now).not.toContain('sin conductor');
    await reply(false);
    expect(screenText()).toContain('Luis Díaz');
    expect(removals()).toHaveLength(1);

    answer = () => json({ removed: true, to_cancel: 1, to_pay: 2 });
    await press(getButton(web('account.company_remove', { name: 'Luis Díaz' })));
    await question();
    await reply(true);
    await waitFor(() => expect(screenText()).not.toContain('Luis Díaz'));
    expect(removals().at(-1)!.body).toEqual({ p_account_id: COMPANY.id, p_user_id: LUIS, p_expected_cancel: 1, p_expected_pay: 2 });
    expect(requests('PATCH', '/rest/v1/corporate_employees')).toHaveLength(0);
  });

  it('nobody is removed when their rides cannot be read', async () => {
    backend.onPath('/rest/v1/rpc/corporate_open_rides', () => failed());
    await open();
    await press(await waitFor(() => getButton(web('account.company_remove', { name: 'Luis Díaz' }))));
    await waitFor(() => expect(alerts()).toHaveLength(1));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(screenText()).toContain('Luis Díaz');
    expect(removals()).toHaveLength(0);
  });

  it('before 00855: a person is removed only after the question, never the creator, and stays when the server refuses', async () => {
    backend.onPath('/rest/v1/rpc/corporate_open_rides', missing);
    await open();
    const remove = await waitFor(() => getButton(web('account.company_remove', { name: 'Luis Díaz' })));
    expect(queryAllButtons(web('account.company_remove', { name: 'Ana Pérez' }))).toHaveLength(0);
    let answer: () => Response = () => json([]);
    backend.onPath('/rest/v1/corporate_employees', (req) => (req.method === 'PATCH' ? answer() : restRowsResponse(req, [])));
    const dialog = async (yes: boolean) => { await question(); await reply(yes); };
    await press(remove);
    // It promises nothing of the rides: this server does nothing with them.
    expect(await question()).toBe([web('corporate_remove_employee_confirm'), 'Luis Díaz', web('corporate_cancel'), web('account.company_remove_confirm')].join(''));
    await dialog(false);
    expect(requests('PATCH', '/rest/v1/corporate_employees')).toHaveLength(0);

    // RLS answers no row to somebody who no longer manages the company.
    await press(remove);
    await dialog(true);
    await waitFor(() => expect(alerts()).toHaveLength(1));
    expect(screenText()).toContain('Luis Díaz');

    answer = () => json([{ id: 'e-2' }]);
    await press(getButton(web('account.company_remove', { name: 'Luis Díaz' })));
    await dialog(true);
    await waitFor(() => expect(screenText()).not.toContain('Luis Díaz'));
    const last = requests('PATCH', '/rest/v1/corporate_employees').at(-1)!;
    expect(last.path).toContain(`user_id=eq.${LUIS}`);
    expect(last.body).toEqual({ is_active: false });
  });

  it('the rules on their way to the server cannot be canceled', async () => {
    let release: (() => void) | undefined;
    backend.onPath('/rest/v1/corporate_accounts', (req) => (req.method === 'PATCH'
      ? new Promise<Response>((resolve) => { release = () => resolve(json([req.body])); })
      : restRowsResponse(req, [COMPANY])));
    await open();
    await press(getButton(web('corporate_edit_policies_btn')));
    await typeInto(field('budget'), '9000');
    await press(document.getElementById(`rules-${COMPANY.id}`)!);
    await waitFor(() => expect(release).toBeDefined());
    const cancel = getButton(web('corporate_cancel'));
    expect(isDisabled(cancel)).toBe(true);
    await press(cancel);
    expect(field('budget').value).toBe('9000');
    await act(async () => { release!(); });
    await waitFor(() => expect(screenText()).toContain(web('corporate_saved')));
    expect(screenText()).toContain('9,000');
  });
});

describe('the month and its invoice', () => {
  const ride = (n: number, employee: string, fare: number) => ({ ride_id: `r-${n}`, id: `cr-${n}`, corporate_account_id: COMPANY.id, employee_user_id: employee, fare_trc: fare, created_at: new Date(Date.now() - n * 60_000).toISOString() });

  it('say who made each ride, with the same total, and who has no name by their phone', async () => {
    rides = [ride(1, LUIS, 1_500), ride(2, EVA, 700), ride(3, LUIS, 500)];
    pdf.texts = [];
    await open();
    await waitFor(() => expect(screenText()).toContain('2,700 TriciCoin'));
    expect(screenText()).toContain('+53 5555 0144');
    await press(getButton(web('account.company_invoice')));
    await waitFor(() => expect(pdf.file).toContain('factura-'));
    expect(pdf.texts.filter((text) => text === 'Luis Díaz')).toHaveLength(2);
    expect(pdf.texts.filter((text) => text === 'Sin nombre')).toHaveLength(1);
    expect(pdf.texts).toContain('+53 5555 0144');
    expect(pdf.texts).toContain('Total: 2,700 TriciCoin');
    expect(pdf.texts).toContain('Total viajes: 3');
  });

  it('is not saved for whoever is signed in when it is ready', async () => {
    rides = [ride(1, LUIS, 1_500)];
    pdf.file = '';
    await open();
    await waitFor(() => expect(screenText()).toContain(web('account.company_invoice')));
    let release: (() => void) | undefined;
    backend.onPath('/rest/v1/corporate_rides', (req) => new Promise<Response>((resolve) => { release = () => resolve(countedRowsResponse(req, rides)); }));
    await press(getButton(web('account.company_invoice')));
    await waitFor(() => expect(release).toBeDefined());
    await act(async () => { await backend.signIn({ id: LUIS, phone: '+5355550133' }); });
    pdf.texts = [];
    await act(async () => { release!(); });
    // Everything it needs to read is read, and it is not saved.
    await waitFor(() => expect(pdf.texts).toContain('Factura Corporativa'));
    await flush();
    expect(pdf.file).toBe('');
  });

  // Another month chosen meanwhile had a button that did nothing, and then the error of the first one.
  it('stay the ones on the page while the invoice is being made', async () => {
    rides = [ride(1, LUIS, 1_500)];
    await open();
    await waitFor(() => expect(screenText()).toContain(web('account.company_invoice')));
    const month = () => field('month') as unknown as HTMLSelectElement;
    const asked = month().value;
    expect(month().disabled).toBe(false);
    let fail: (() => void) | undefined;
    backend.onPath('/rest/v1/corporate_rides', () => new Promise<Response>((resolve) => { fail = () => resolve(failed()); }));
    await press(getButton(web('account.company_invoice')));
    await waitFor(() => expect(fail).toBeDefined());
    expect(month().disabled).toBe(true);

    await act(async () => { fail!(); });
    await waitFor(() => expect(alerts()).toContain(web('corporate_invoice_error')));
    expect(month().value).toBe(asked);
    expect(month().disabled).toBe(false);
  });

  it('go back to the month the company started', async () => {
    await open();
    const options = [...(await waitFor(() => field('month') as unknown as HTMLSelectElement)).options].map((o) => o.value);
    expect(options.at(-1)).toBe('2025-11');
    expect(new Set(options).size).toBe(options.length);
    expect(options).toEqual([...options].sort().reverse());
  });

  it('is asked for by the hours of Cuba, wherever the browser is', async () => {
    await open();
    const select = await waitFor(() => field('month') as unknown as HTMLSelectElement);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, '2025-12');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitFor(() => expect(requests('GET', '/rest/v1/corporate_rides').some((r) => {
      const query = decodeURIComponent(r.path);
      return query.includes('created_at=gte.2025-12-01T05:00:00.000Z') && query.includes('created_at=lt.2026-01-01T05:00:00.000Z');
    })).toBe(true));
  });
});

it('a company that was suspended says so, and offers support instead of a new request', async () => {
  backend.onPath('/rest/v1/corporate_employees', (req) => restRowsResponse(req, [{ corporate_account_id: COMPANY.id, corporate_accounts: { ...COMPANY, status: 'suspended' } }]));
  backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [{ ...COMPANY, status: 'suspended' }]));
  await renderScreen(CorporatePage);
  await waitFor(() => expect(screenText()).toContain(web('account.company_suspended')));
  expect(screenText()).toContain(COMPANY.name);
  expect(document.getElementById('company-request-submit')).toBeNull();
  expect(document.querySelector('main a[href="/support"]')).not.toBeNull();
});

it.each([
  { budget: 50_000, spent: 18_450, text: '31,550 / 50,000', bar: '63.1%' },
  // Over the budget: nothing left, never a bar that goes backwards.
  { budget: 5_000, spent: 6_000, text: '0 / 5,000', bar: '0%' },
  { budget: 0, spent: 900, text: null, bar: null },
])('the bar of the budget is what is left: $text', async ({ budget, spent, text, bar }) => {
  const account = { ...COMPANY, monthly_budget_trc: budget, current_month_spent: spent };
  backend.onPath('/rest/v1/corporate_employees', (req) => restRowsResponse(req, [{ id: 'e-1', role, corporate_account_id: COMPANY.id, corporate_accounts: account }]));
  await open();
  const meter = document.querySelector<HTMLElement>(`.${styles.meter}`);
  expect(meter ? (meter.firstElementChild as HTMLElement).style.width : null).toBe(bar);
  if (!meter) {
    expect(screenText()).toContain(web('account.company_no_limit'));
    return;
  }
  // The amount is in the text; a reader skips the drawing of it.
  expect(meter.getAttribute('aria-hidden')).toBe('true');
  expect(meter.parentElement!.textContent).toContain(text!);
});

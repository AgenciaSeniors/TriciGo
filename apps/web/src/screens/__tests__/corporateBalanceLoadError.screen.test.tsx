// ============================================================
// /profile/corporate: a company balance that did not load is not 0 (TG-454).
//
// corporateService.getCorporateBalance answers 0 when the read fails, so the
// company page printed "0 TriciCoin" under "Saldo corporativo" as a fact. The
// page now reads the balance with a call that throws, says it could not be
// loaded with a retry, and keeps the rest of the company on screen. After a
// credited card payment a re-read that fails does not write 0 either.
// A company approved while the page is open is listed before its balance is
// read (TG-273): that is loading, neither 0 nor an error. Reads can overlap:
// the answer of an older one never replaces what a newer one said.
// ============================================================

import { act, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const nav = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: new URLSearchParams(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  useSearchParams: () => nav.params,
  usePathname: () => '/profile/corporate',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', email: null };
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import CorporatePage from '@/app/profile/corporate/page';

const INTENT = 'e0000000-0000-4000-8000-000000000001';
const COMPANY = {
  id: '44444444-4444-4444-8444-444444444444', name: 'Empresa Prueba', contact_phone: '+5350000002',
  contact_email: null, tax_id: null, status: 'approved', created_by: RIDER.id, monthly_budget_trc: 0,
  per_ride_cap_trc: 0, allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
  current_month_spent: 0, approved_at: '2026-12-01T00:00:00Z', suspended_at: null, suspended_reason: null,
  commission_percent: null, is_fleet_owner: false, created_at: '2026-12-01T00:00:00Z',
};

const LOAD_ERROR = () => tr('corporate_balance_load_error', { ns: 'web' });
const RETRY = () => tr('retry');
const LOADING = () => tr('wallet.loading_balance', { ns: 'web' });
const LAST_KNOWN = () => tr('home.balance_last_known', { ns: 'rider' });
/** A balance of 0, not the end of 10 or 1,230. */
const ZERO = /(?<![\d.,])0 TriciCoin/;

let backend: FakeSupabase;
/** What get_corporate_balance answers now. */
let balance: (req: FakeRequest) => Response | Promise<Response>;

function serverError(): Response {
  return json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 });
}
function balanceOf(available: number) {
  return () => json({ available, held: 0 });
}
function balanceReads(): FakeRequest[] {
  return backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/get_corporate_balance'));
}
/** The card with the balance of a company: the first one under its name. */
function balanceCard(name = COMPANY.name): HTMLElement {
  const title = [...document.querySelectorAll('h2')].find((h) => h.textContent === name);
  const card = title?.closest('section')?.querySelector<HTMLElement>('[tabindex="-1"]');
  if (!card) throw new Error(`no balance of ${name} on screen`);
  return card;
}
const balanceLine = (name?: string) => balanceCard(name).textContent ?? '';
const retryButton = () => [...balanceCard().querySelectorAll('button')].find((b) => b.textContent === RETRY())!;

beforeEach(async () => {
  window.history.replaceState({}, '', '/profile/corporate');
  nav.params = new URLSearchParams();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  // getMyAccounts and getEmployeeRole both read corporate_employees.
  backend.onPath('/rest/v1/corporate_employees', (req) =>
    restRowsResponse(req, [{ corporate_account_id: COMPANY.id, role: 'admin', corporate_accounts: COMPANY }]),
  );
  balance = serverError;
  backend.onPath('/rest/v1/rpc/get_corporate_balance', (req) => balance(req));
  await backend.signIn(RIDER);
});

describe('/profile/corporate: the company balance', { timeout: 30_000 }, () => {
  it('a failed read says so with a retry instead of 0, and the retry loads it', async () => {
    await renderScreen(CorporatePage);

    await waitFor(() => expect(balanceLine()).toContain(LOAD_ERROR()), 15_000);
    expect(balanceLine()).not.toMatch(ZERO);
    // The company itself is on screen, not "could not load the accounts".
    expect(screenText()).toContain('Empresa Prueba');
    expect(screenText()).not.toContain(tr('account.company_load_error', { ns: 'web' }));

    balance = balanceOf(12345);
    const reads = balanceReads().length;
    await press(retryButton());
    await waitFor(() => expect(balanceLine()).toMatch(/12[.,]?345 TriciCoin/));
    expect(balanceReads().length).toBeGreaterThan(reads);
    expect(balanceLine()).not.toContain(LOAD_ERROR());
  });

  it('"Reintentar" says that it is reading at once, and can be pressed again if it fails again', async () => {
    await renderScreen(CorporatePage);
    await waitFor(() => expect(balanceLine()).toContain(LOAD_ERROR()), 15_000);

    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    balance = async () => { await held; return serverError(); };
    await press(retryButton());
    // The button stays in its place while it reads, so the focus is not lost.
    expect(balanceCard().querySelector('button')!.textContent).toBe(tr('loading'));
    expect(balanceLine()).not.toMatch(ZERO);

    await act(async () => { answer(); });
    await waitFor(() => expect(retryButton()).toBeDefined());
    expect(balanceLine()).toContain(LOAD_ERROR());
    expect(balanceLine()).not.toMatch(ZERO);
  });

  it('a real balance of 0 is shown as 0', async () => {
    balance = balanceOf(0);
    await renderScreen(CorporatePage);
    await waitFor(() => expect(balanceLine()).toMatch(ZERO), 15_000);
    expect(balanceLine()).not.toContain(LOAD_ERROR());
  });

  it('a company just approved says its balance is loading, not 0 or an error, until it is read', async () => {
    // The first read of the list was before the approval; the status read has it, so the page reads the list again.
    let listReads = 0;
    backend.onPath('/rest/v1/corporate_employees', (req) => {
      listReads += 1;
      return restRowsResponse(req, listReads === 1 ? [] : [{ corporate_account_id: COMPANY.id, role: 'admin', corporate_accounts: COMPANY }]);
    });
    backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [COMPANY]));
    let read!: () => void;
    const held = new Promise<void>((resolve) => { read = resolve; });
    balance = async () => { await held; return json({ available: 12345, held: 0 }); };

    await renderScreen(CorporatePage);
    await waitFor(() => expect(balanceLine()).toContain(LOADING()), 15_000);
    expect(balanceLine()).not.toMatch(ZERO);
    expect(balanceLine()).not.toContain(LOAD_ERROR());

    read();
    await waitFor(() => expect(balanceLine()).toMatch(/12[.,]?345 TriciCoin/));
  });

  it('back from a credited card payment, a re-read that fails does not write 0', async () => {
    balance = balanceOf(12345);
    let credit!: () => void;
    const credited = new Promise<void>((resolve) => { credit = resolve; });
    backend.onPath('/rest/v1/rpc/get_recharge_result', async () => { await credited; return json('credited'); });
    backend.onPath('/rest/v1/payment_intents', (req) =>
      restRowsResponse(req, [{ id: INTENT, user_id: RIDER.id, status: 'completed', corporate_account_id: COMPANY.id }]));
    window.history.replaceState({}, '', `/profile/corporate?intent=${INTENT}`);
    nav.params = new URLSearchParams(window.location.search);

    await renderScreen(CorporatePage);
    await waitFor(() => expect(balanceLine()).toMatch(/12[.,]?345 TriciCoin/), 15_000);

    balance = serverError;
    const reads = balanceReads().length;
    await act(async () => { credit(); });
    await waitFor(() => expect(balanceReads().length).toBeGreaterThan(reads));
    await waitFor(() => expect(balanceLine()).toContain(LOAD_ERROR()));
    expect(balanceLine()).not.toMatch(ZERO);
  });
});

describe('/profile/corporate: balance reads that overlap', { timeout: 30_000 }, () => {
  /** The company whose request is approved while the page is open. */
  const NEW = { ...COMPANY, id: '55555555-5555-4555-8555-555555555555', name: 'Empresa Nueva' };
  const row = (company: typeof COMPANY) => ({ corporate_account_id: company.id, role: 'admin', corporate_accounts: company });
  const NUMBER = (amount: string) => new RegExp(`(?<![\\d.,])${amount} TriciCoin`);
  /** Balance reads of the first company so far, the one being answered included. */
  let ownReads: number;
  /** What the first company's read number n answers. */
  let own: (n: number) => Response | Promise<Response>;

  function gate(): { wait: Promise<void>; open: () => Promise<void> } {
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    return { wait, open: () => act(async () => { release(); }) };
  }
  /** Lets an answer that should change nothing have the time to change it. */
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 100)); });

  beforeEach(() => {
    ownReads = 0;
    balance = (req) => {
      if ((req.body as { p_account_id: string }).p_account_id === NEW.id) return json({ available: 777, held: 0 });
      ownReads += 1;
      return own(ownReads);
    };
  });
  /** The first read of the list has one company; the status read has the approval, so the list is read again. */
  function approveWhileOpen() {
    let lists = 0;
    backend.onPath('/rest/v1/corporate_employees', (req) => {
      if (req.path.includes('select=role')) return restRowsResponse(req, [row(COMPANY)]);
      lists += 1;
      return restRowsResponse(req, lists === 1 ? [row(COMPANY)] : [row(COMPANY), row(NEW)]);
    });
    backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [NEW]));
  }

  /** The person comes back to the tab: the balance is read again. */
  const again = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });

  it('a company approved meanwhile brings its own balance, and the first one keeps its own', async () => {
    approveWhileOpen();
    const first = gate();
    own = async () => { await first.wait; return json({ available: 5000, held: 0 }); };
    await renderScreen(CorporatePage);
    await waitFor(() => expect(balanceLine(NEW.name)).toMatch(NUMBER('777')), 5_000);
    expect(balanceLine()).toContain(LOADING());

    await first.open();
    await waitFor(() => expect(balanceLine()).toMatch(NUMBER('5[.,]?000')));
    expect(balanceLine(NEW.name)).toMatch(NUMBER('777'));
  });

  it('the older read ends last: what the newer one read stays', async () => {
    const first = gate();
    own = async (n) => { if (n === 1) { await first.wait; return json({ available: 5000, held: 0 }); } return json({ available: 12345, held: 0 }); };
    await renderScreen(CorporatePage);
    await waitFor(() => expect(ownReads).toBe(1), 5_000);
    await again();
    await waitFor(() => expect(balanceLine()).toMatch(NUMBER('12[.,]?345')));

    await first.open();
    await settle();
    expect(balanceLine()).toMatch(NUMBER('12[.,]?345'));
  });

  it('a newer read that fails keeps the balance, and says that it is the last one known', async () => {
    own = (n) => (n === 1 ? json({ available: 12345, held: 0 }) : serverError());
    await renderScreen(CorporatePage);
    await waitFor(() => expect(balanceLine()).toMatch(NUMBER('12[.,]?345')), 5_000);
    expect(balanceLine()).not.toContain(LAST_KNOWN());
    await again();
    await waitFor(() => expect(balanceLine()).toContain(LAST_KNOWN()));
    expect(balanceLine()).toMatch(NUMBER('12[.,]?345'));

    // And no longer once it can be read.
    own = () => json({ available: 777, held: 0 });
    await again();
    await waitFor(() => expect(balanceLine()).toMatch(NUMBER('777')));
    expect(balanceLine()).not.toContain(LAST_KNOWN());
  });

  it('an old answer after a newer read failed is not shown as the balance of now', async () => {
    const first = gate();
    own = async (n) => { if (n === 1) { await first.wait; return json({ available: 5000, held: 0 }); } return serverError(); };
    await renderScreen(CorporatePage);
    await waitFor(() => expect(ownReads).toBe(1), 5_000);
    await again();
    await waitFor(() => expect(balanceLine()).toContain(LOAD_ERROR()));

    await first.open();
    await settle();
    expect(balanceLine()).toContain(LOAD_ERROR());
    expect(balanceLine()).not.toMatch(NUMBER('5[.,]?000'));
  });

  it.each([
    ['answers what it read before', () => json({ available: 5000, held: 0 })],
    ['fails', () => serverError()],
  ])('the balance of a credited payment stays when an older read %s', async (_what, late) => {
    const first = gate();
    const credit = gate();
    own = async (n) => { if (n === 1) { await first.wait; return late(); } return json({ available: 15000, held: 0 }); };
    backend.onPath('/rest/v1/rpc/get_recharge_result', async () => { await credit.wait; return json('credited'); });
    backend.onPath('/rest/v1/payment_intents', (req) =>
      restRowsResponse(req, [{ id: INTENT, user_id: RIDER.id, status: 'completed', corporate_account_id: COMPANY.id }]));
    window.history.replaceState({}, '', `/profile/corporate?intent=${INTENT}`);
    nav.params = new URLSearchParams(window.location.search);
    await renderScreen(CorporatePage);
    // The company is on screen without waiting for the first read.
    await waitFor(() => expect(ownReads).toBe(1), 5_000);
    expect(balanceLine()).toContain(LOADING());
    await credit.open();
    await waitFor(() => expect(balanceLine()).toMatch(NUMBER('15[.,]?000')), 5_000);

    await first.open();
    await settle();
    expect(balanceLine()).toMatch(NUMBER('15[.,]?000'));
  });

  it('a balance that takes long does not hide the company', async () => {
    own = () => new Promise<Response>(() => undefined);
    await renderScreen(CorporatePage);
    await waitFor(() => expect(screenText()).toContain('Empresa Prueba'), 5_000);
    expect(balanceLine()).toContain(LOADING());
  });
});

describe('/profile/corporate: "Reintentar" with a keyboard or a screen reader', { timeout: 30_000 }, () => {
  it('says what it reads again, and the focus stays on the balance', async () => {
    await renderScreen(CorporatePage);
    await waitFor(() => expect(balanceLine()).toContain(LOAD_ERROR()), 15_000);
    const retry = retryButton();
    expect(document.getElementById(retry.getAttribute('aria-describedby')!)?.textContent).toBe(LOAD_ERROR());

    balance = balanceOf(12345);
    await act(async () => { retry.focus(); });
    await press(retry);
    await waitFor(() => expect(balanceLine()).toMatch(/12[.,]?345 TriciCoin/));
    await waitFor(() => expect(document.activeElement).toBe(balanceCard()));
  });

  it('does not take the focus from where the person went meanwhile', async () => {
    await renderScreen(CorporatePage);
    await waitFor(() => expect(balanceLine()).toContain(LOAD_ERROR()), 15_000);
    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    balance = async () => { await held; return json({ available: 12345, held: 0 }); };
    await press(retryButton());
    const elsewhere = document.querySelector<HTMLElement>('select')!;
    await act(async () => { elsewhere.focus(); });
    await act(async () => { answer(); });
    await waitFor(() => expect(balanceLine()).toMatch(/12[.,]?345 TriciCoin/));
    expect(document.activeElement).toBe(elsewhere);
  });
});

// ============================================================
// /profile/corporate, "Ver facturación": a month that did not load is not empty (TG-459).
//
// A failed read of the rides printed 0 rides, 0 spent and the whole budget, and
// any other failure said "no billing activity this month". The section now says it
// could not be loaded, with a retry. Answers can cross (two companies, close and
// open, a retry): each one stays with its company, and an older one never replaces
// a newer one. The company balance is corporateBalanceLoadError.screen.test.tsx.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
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

const company = (id: string, name: string, budget: number) => ({
  id, name, contact_phone: '+5350000002', contact_email: null, tax_id: null, status: 'approved', created_by: RIDER.id,
  monthly_budget_trc: budget, per_ride_cap_trc: 0, allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
  current_month_spent: 0, approved_at: '2026-12-01T00:00:00Z', suspended_at: null, suspended_reason: null,
  commission_percent: null, is_fleet_owner: false, created_at: '2026-12-01T00:00:00Z',
});
const A = company('44444444-4444-4444-8444-444444444444', 'Empresa Uno', 9000);
const B = company('55555555-5555-4555-8555-555555555555', 'Empresa Dos', 0);

const w = (key: string) => tr(key, { ns: 'web' });
const SHOW = () => w('corporate_billing_show');
const HIDE = () => w('corporate_billing_hide');
const ERROR = () => w('corporate_billing_load_error');
const LOADING = () => w('corporate_billing_loading');
const RETRY = () => w('corporate_balance_retry');
const OLD = () => w('corporate_billing_last_known');
const amount = (n: string) => new RegExp(`(?<![\\d.,−-])${n} TriciCoin`);

type Answer = (req: FakeRequest) => Response | Promise<Response>;
let backend: FakeSupabase;
let companies: Array<typeof A>;
let month: Record<string, Answer>;
let recent: Record<string, Answer>;

const failure: Answer = () => json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 });
const rides = (...fares: number[]): Answer => () => json(fares.map((fare_trc, i) => ({ id: `ride-${i}`, fare_trc, created_at: '2026-12-10T15:00:00Z' })));
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { after: (answer: Answer): Answer => async (req) => { await wait; return answer(req); }, open: () => act(async () => { release(); }) };
}
const idOf = (req: FakeRequest) => [A, B].find((c) => decodeURIComponent(req.path).includes(c.id))!.id;

beforeEach(async () => {
  window.history.replaceState({}, '', '/profile/corporate');
  nav.params = new URLSearchParams();
  companies = [A];
  month = { [A.id]: rides(300, 200), [B.id]: rides(70) };
  recent = { ...month };
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/corporate_employees', (req) =>
    restRowsResponse(req, companies.map((c) => ({ corporate_account_id: c.id, role: 'admin', corporate_accounts: c }))));
  backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [A, B].filter((c) => req.path.includes(c.id))));
  backend.onPath('/rest/v1/corporate_rides', (req) =>
    (req.path.includes('select=fare_trc') ? month : recent)[idOf(req)]!(req));
  backend.onPath('/rest/v1/rpc/get_corporate_balance', () => json({ available: 12345, held: 0 }));
  await backend.signIn(RIDER);
});

async function open(index = 0) {
  await waitFor(() => expect(queryAllButtons(SHOW()).length).toBeGreaterThan(index), 15_000);
  await press(queryAllButtons(SHOW())[index]!);
}

describe('/profile/corporate: the billing of the month', { timeout: 30_000 }, () => {
  it.each([['the month', () => { month[A.id] = failure; }], ['the recent rides', () => { recent[A.id] = failure; }]])(
    '%s fails: it says so with a retry, never 0 rides, the whole budget or "no activity"', async (_what, fail) => {
      fail();
      await renderScreen(CorporatePage);
      await open();
      await waitFor(() => expect(screenText()).toContain(ERROR()));
      expect(screenText()).not.toContain(w('corporate_billing_total_rides'));
      expect(screenText()).not.toContain('Sin actividad');
      expect(document.querySelector('[role="alert"]')?.textContent).toBe(ERROR());

      month[A.id] = rides(300, 200);
      recent[A.id] = rides(300, 200);
      await press(getButton(RETRY()));
      await waitFor(() => expect(screenText()).toMatch(amount('8[.,]?500')));
      expect(screenText()).toMatch(amount('500'));
      expect(screenText()).not.toContain(ERROR());
    });

  it('a retry says loading at once, and the error again if it fails again', async () => {
    month[A.id] = failure;
    await renderScreen(CorporatePage);
    await open();
    await waitFor(() => expect(screenText()).toContain(ERROR()));
    const held = gate();
    month[A.id] = held.after(failure);
    await press(getButton(RETRY()));
    expect(screenText()).toContain(LOADING());
    expect(screenText()).not.toContain(ERROR());
    await held.open();
    await waitFor(() => expect(screenText()).toContain(ERROR()));
  });

  it('a month without rides is a real 0', async () => {
    companies = [B];
    month[B.id] = rides();
    recent[B.id] = rides();
    await renderScreen(CorporatePage);
    await open();
    await waitFor(() => expect(screenText()).toMatch(amount('0')));
    expect(screenText()).toContain(w('corporate_billing_unlimited'));
    expect(screenText()).not.toContain(ERROR());
  });

  it('a late answer of one company never shows under another', async () => {
    companies = [A, B];
    const late = gate();
    month[A.id] = late.after(rides(300, 200));
    await renderScreen(CorporatePage);
    await open(0);
    await open(0); // the first company's button now says "Ocultar"
    await waitFor(() => expect(screenText()).toMatch(amount('70')));
    await late.open();
    await settle();
    expect(screenText()).toMatch(amount('70'));
    expect(screenText()).not.toMatch(amount('500'));
  });

  it.each([['fails', failure], ['ends well', rides(5)]])('an older read that %s last does not replace a newer one', async (_how, older) => {
    const late = gate();
    let reads = 0;
    month[A.id] = (req) => { reads += 1; return reads === 1 ? late.after(older)(req) : rides(300, 200)(req); };
    await renderScreen(CorporatePage);
    await open();
    await press(getButton(HIDE()));
    await open();
    await waitFor(() => expect(screenText()).toMatch(amount('500')));
    await late.open();
    await settle();
    expect(screenText()).toMatch(amount('500'));
    expect(screenText()).not.toContain(ERROR());
  });

  it('an older read that fails does not say so while a newer one is on its way', async () => {
    const [first, second] = [gate(), gate()];
    let reads = 0;
    month[A.id] = (req) => { reads += 1; return reads === 1 ? first.after(failure)(req) : second.after(rides(300, 200))(req); };
    await renderScreen(CorporatePage);
    await open();
    await press(getButton(HIDE()));
    await open();
    await first.open();
    await settle();
    expect(screenText()).toContain(LOADING());
    expect(screenText()).not.toContain(ERROR());
    await second.open();
    await waitFor(() => expect(screenText()).toMatch(amount('500')));
  });

  // A zero from an earlier read is not today's: rides, spending and the budget left can all be old.
  it('a refresh that fails keeps the figures, says they are not up to date and offers a retry', async () => {
    month[A.id] = rides();
    await renderScreen(CorporatePage);
    await open();
    await waitFor(() => expect(screenText()).toMatch(amount('0')));
    expect(screenText()).not.toContain(OLD());
    await press(getButton(HIDE()));
    month[A.id] = failure;
    await open();
    await waitFor(() => expect(screenText()).toContain(OLD()));
    expect(screenText()).toMatch(amount('0'));
    // While the retry is on its way they are still the last ones known.
    const held = gate();
    month[A.id] = held.after(rides(300, 200));
    await press(getButton(RETRY()));
    await settle();
    expect(screenText()).toContain(OLD());
    expect(screenText()).toMatch(amount('0'));
    await held.open();
    await waitFor(() => expect(screenText()).toMatch(amount('500')));
    expect(screenText()).not.toContain(OLD());
    expect(queryAllButtons(RETRY())).toHaveLength(0);
  });

  describe('when the month ends', () => {
    const at = (iso: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso)); };
    afterEach(() => { vi.useRealTimers(); });

    it("a read that fails does not show the old month's figures as the last ones known", async () => {
      at('2026-12-31T23:59:30');
      await backend.signIn(RIDER);
      await renderScreen(CorporatePage);
      await open();
      await waitFor(() => expect(screenText()).toMatch(amount('500')));
      await press(getButton(HIDE()));
      at('2027-01-01T00:00:30');
      month[A.id] = failure;
      await open();
      await waitFor(() => expect(screenText()).toContain(ERROR()));
      expect(screenText()).not.toMatch(amount('500'));
      expect(screenText()).not.toContain(OLD());
    });

    it('an answer for the old month that arrives in the new one is not shown as its figures', async () => {
      at('2026-12-31T23:59:30');
      await backend.signIn(RIDER);
      const late = gate();
      month[A.id] = late.after(rides(300, 200));
      await renderScreen(CorporatePage);
      await open();
      at('2027-01-01T00:00:30');
      await late.open();
      await waitFor(() => expect(screenText()).toContain(ERROR()));
      expect(screenText()).not.toMatch(amount('500'));
    });

    it('with the section open, the new month is read at the next change of the page', async () => {
      at('2026-12-31T23:59:30');
      await backend.signIn(RIDER);
      await renderScreen(CorporatePage);
      await open();
      await waitFor(() => expect(screenText()).toMatch(amount('500')));
      at('2027-01-01T00:00:30');
      month[A.id] = rides(70);
      await press(getButton(w('corporate_recharge_btn')));
      await waitFor(() => expect(screenText()).toMatch(amount('70')));
      expect(screenText()).not.toMatch(amount('500'));
    });
  });

  it('an older read that ends well after a newer one failed: its figures, said to be the last ones known', async () => {
    const late = gate();
    let reads = 0;
    month[A.id] = (req) => { reads += 1; return reads === 1 ? late.after(rides(300, 200))(req) : failure(req); };
    await renderScreen(CorporatePage);
    await open();
    await press(getButton(HIDE()));
    await open();
    await waitFor(() => expect(screenText()).toContain(ERROR()));
    await late.open();
    await waitFor(() => expect(screenText()).toMatch(amount('500')));
    expect(screenText()).toContain(OLD());
    expect(queryAllButtons(RETRY())).toHaveLength(1);
  });

  it('the balance and the billing fail together: each retry has its own name', async () => {
    month[A.id] = failure;
    backend.onPath('/rest/v1/rpc/get_corporate_balance', failure);
    await renderScreen(CorporatePage);
    await open();
    await waitFor(() => expect(queryAllButtons(RETRY())).toHaveLength(2));
    const names = queryAllButtons(RETRY()).map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual([`${RETRY()}: Empresa Uno`, `${w('corporate_billing_retry')}: Empresa Uno`]);
  });

  it('the retry names the company, and the focus stays in its billing', async () => {
    month[A.id] = failure;
    await renderScreen(CorporatePage);
    await open();
    await waitFor(() => expect(screenText()).toContain(ERROR()));
    const retry = getButton(RETRY());
    expect(retry.getAttribute('aria-label')).toBe(`${w('corporate_billing_retry')}: Empresa Uno`);
    month[A.id] = rides(300, 200);
    await act(async () => { retry.focus(); });
    await press(retry);
    await waitFor(() => expect(screenText()).toMatch(amount('500')));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.textContent).toMatch(amount('500'));
  });
});

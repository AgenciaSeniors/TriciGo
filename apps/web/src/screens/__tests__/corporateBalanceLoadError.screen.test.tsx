// ============================================================
// /profile/corporate: a company balance that did not load is not 0.
//
// corporateService.getCorporateBalance answers 0 when the read fails, so the
// company page printed "0 TriciCoin" under "Saldo corporativo" as a fact, the
// same bug #1278 fixed on /wallet. The page now reads the balance with a call
// that throws, says the balance could not be loaded with a retry, and keeps
// the rest of the company on screen. After a credited card payment a re-read
// that fails does not write 0 either.
// ============================================================

import { act, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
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
const RETRY = () => tr('corporate_balance_retry', { ns: 'web' });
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
/** The text under "Saldo corporativo". */
function balanceLine(): string {
  const label = Array.from(document.querySelectorAll('p')).find((p) => p.textContent === tr('corporate_balance', { ns: 'web' }));
  if (!label) throw new Error('no "Saldo corporativo" on screen');
  return label.parentElement?.textContent ?? '';
}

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
    expect(screenText()).not.toContain(tr('corporate_load_error', { ns: 'web' }));

    balance = balanceOf(12345);
    const reads = balanceReads().length;
    await press(getButton(RETRY()));
    await waitFor(() => expect(balanceLine()).toMatch(/12[.,]?345 TriciCoin/));
    expect(balanceReads().length).toBeGreaterThan(reads);
    expect(balanceLine()).not.toContain(LOAD_ERROR());
  });

  it('a real balance of 0 is shown as 0', async () => {
    balance = balanceOf(0);
    await renderScreen(CorporatePage);
    await waitFor(() => expect(balanceLine()).toMatch(ZERO), 15_000);
    expect(balanceLine()).not.toContain(LOAD_ERROR());
  });

  it('back from a credited card payment, a re-read that fails does not write 0', async () => {
    balance = balanceOf(12345);
    let credit!: () => void;
    const credited = new Promise<void>((resolve) => { credit = resolve; });
    backend.onPath('/rest/v1/rpc/get_recharge_result', async () => { await credited; return json('credited'); });
    backend.onPath('/rest/v1/payment_intents', (req) =>
      restRowsResponse(req, [{ id: INTENT, status: 'completed', corporate_account_id: COMPANY.id }]));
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

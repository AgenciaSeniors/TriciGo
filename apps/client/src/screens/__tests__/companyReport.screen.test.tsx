// ============================================================
// "Reportes por empleado" of a company, on "Cuenta Corporativa".
//
// The page kept one report and one month for every company of the person: a
// late answer for A showed A's staff, with their phones and what they spent,
// under B, and an older month could take the place of the newest one. A read
// that failed said "Sin viajes este mes", and opening the section read twice.
//
// The backend is the fake Supabase over HTTP: the services are the real ones.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, press, queryAllButtons, queryAllByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatPhoneForDisplay } from '@tricigo/utils';
// The payment WebView is a native module.
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
}));

import CorporateProfileScreen from '../../../app/profile/corporate';
import { useAuthStore } from '@/stores/auth.store';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANA = { id: uuid(1) };
const BETO = { id: uuid(2) };

const company = (n: number, name: string) => ({
  id: uuid(900 + n), name, status: 'approved', created_by: ANA.id, is_fleet_owner: false,
  contact_phone: '+5355550122', contact_email: null, tax_id: null, suspended_reason: null, created_at: '2026-01-20T12:00:00Z',
  monthly_budget_trc: 0, per_ride_cap_trc: 0, current_month_spent: 0,
  allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
});
type Company = ReturnType<typeof company>;
const A = company(1, 'Panadería El Trigal');
const B = company(2, 'Farmacia La Luz');

/** Who works in each company. */
const STAFF: Record<string, Array<{ user_id: string; full_name: string; phone: string }>> = {
  [A.id]: [
    { user_id: uuid(101), full_name: 'Trigal Uno', phone: '+5355510101' },
    { user_id: uuid(102), full_name: 'Trigal Dos', phone: '+5355510102' },
  ],
  [B.id]: [{ user_id: uuid(201), full_name: 'Luz Uno', phone: '+5355520201' }],
};

/** "2026-12", as the server is asked for it: this month, or `ago` months before. */
const monthKey = (ago: number) => {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() - ago, 1);
  return `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}`;
};
const NOW = monthKey(0);
const BEFORE = monthKey(1);

const rider = (key: string) => tr(key, { ns: 'rider' });
const REPORTS = rider('corporate.reports_section');
const NO_RIDES = rider('corporate.no_reports');
const LOADING = tr('loading');
const RETRY = tr('retry');

const query = (req: FakeRequest) => new URL(req.path, 'https://screen-test.invalid').searchParams;
const eq = (req: FakeRequest, column: string) => query(req).get(column)?.replace(/^eq\./, '') ?? '';
/** Whose session the request carries: what the server sees, whoever is on the screen by then. */
const caller = (req: FakeRequest): string => JSON.parse(atob(req.headers['authorization']!.split('.')[1]!)).sub;
const refused = () => json({ code: 'XX000', message: 'failed' }, { status: 400 });

/** A month of a company as PostgREST gives it: one ride of 1,000 for each person of `who`. */
function ridesOf(accountId: string, month: string, who = STAFF[accountId]!.map((p) => p.user_id)): Response {
  const rows = who.map((user, i) => ({
    id: uuid(5_000 + i), ride_id: uuid(6_000 + i), employee_user_id: user, fare_trc: 1_000 * (who.length - i), created_at: `${month}-10T15:00:0${i}.000Z`,
  }));
  return json(rows, { headers: { 'Content-Range': `${rows.length ? `0-${rows.length - 1}` : '*'}/${rows.length}` } });
}

let backend: FakeSupabase;
/** The companies each person manages. */
let managed: Record<string, Company[]>;
/** How a read is answered, when it is not just what the server has. */
let ridesAnswer: (accountId: string, month: string) => Response | Promise<Response> | undefined;
let namesAnswer: () => Response | undefined;

beforeEach(async () => {
  managed = { [ANA.id]: [A, B], [BETO.id]: [] };
  ridesAnswer = () => undefined;
  namesAnswer = () => undefined;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, []));
  backend.onPath('/rest/v1/corporate_employees', (req) => {
    const mine = managed[caller(req)]!;
    const accountId = eq(req, 'corporate_account_id');
    if (accountId) return restRowsResponse(req, mine.some((c) => c.id === accountId) ? [{ role: 'admin' }] : []);
    return json(mine.map((c) => ({ corporate_account_id: c.id, corporate_accounts: c })));
  });
  backend.onPath('/rest/v1/rpc/get_corporate_employees', (req) =>
    namesAnswer() ?? json(STAFF[(req.body as { p_account_id: string }).p_account_id]));
  backend.onPath('/rest/v1/corporate_rides', (req) => {
    const accountId = eq(req, 'corporate_account_id');
    const month = monthAsked(req);
    return ridesAnswer(accountId, month) ?? ridesOf(accountId, month);
  });
  await signIn(ANA);
});

/** The month starts at 04:00 or 05:00 UTC of its first day in Cuba. */
const monthAsked = (req: FakeRequest) => query(req).get('created_at')!.replace(/^gte\./, '').slice(0, 7);
/** The reports that were read: of which company, of which month and for whom. */
const reads = () => backend.requests
  .filter((r) => r.path.startsWith('/rest/v1/corporate_rides'))
  .map((r) => ({ of: eq(r, 'corporate_account_id'), month: monthAsked(r), by: caller(r) }));

/** Another person signs in on this phone, or the first one does. */
async function signIn(person: { id: string }) {
  await act(async () => {
    await backend.signIn(person);
    useAuthStore.setState({ user: { id: person.id } as never });
  });
}

/** An answer that arrives when the test says. */
function late() {
  let release!: (value: Response) => void;
  const promise = new Promise<Response>((resolve) => { release = resolve; });
  return { promise, release: async (value: Response) => { await act(async () => { release(value); }); await flush(); } };
}

const follows = (first: Node, second: Node) => !!(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
/** Opens or closes the report of a company. */
const toggle = async (of: Company) => press(await waitFor(() => {
  const button = queryAllButtons(REPORTS).find((b) => follows(getByText(of.name), b));
  expect(button, of.name).toBeDefined();
  return button!;
}));
/** Who is in the open report. */
const names = () => queryAllByText(/^(Trigal|Luz) (Uno|Dos)$/).map((el) => el.textContent);
const month = () => getByText(/^[A-Z][a-z]{2} \d{4}$/);
const monthLabel = (ago: number) => {
  const [year, number] = monthKey(ago).split('-');
  return `${['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'][Number(number) - 1]} ${year}`;
};
const previousMonth = () => press(month().previousElementSibling as HTMLElement);
const nextMonth = () => press(month().nextElementSibling as HTMLElement);

async function openPage() {
  await renderScreen(CorporateProfileScreen);
  await waitFor(() => { getByText(A.name); getByText(B.name); });
  await flush();
}

describe('the report of a person with two companies', () => {
  it('never shows the staff of A under B, also when A answers last', async () => {
    const slow = late();
    ridesAnswer = (accountId) => (accountId === A.id ? slow.promise : undefined);
    await openPage();
    await toggle(A);
    await toggle(B);
    await waitFor(() => expect(names()).toEqual(['Luz Uno']));
    await slow.release(ridesOf(A.id, NOW));
    expect(names()).toEqual(['Luz Uno']);
    expect(screenText()).toContain(formatPhoneForDisplay('+5355520201'));
    expect(screenText()).not.toContain(formatPhoneForDisplay('+5355510101'));
  });

  it('nor does a late failure of A take away the report of B', async () => {
    const slow = late();
    ridesAnswer = (accountId) => (accountId === A.id ? slow.promise : undefined);
    await openPage();
    await toggle(A);
    await toggle(B);
    await waitFor(() => expect(names()).toEqual(['Luz Uno']));
    await slow.release(refused());
    expect(names()).toEqual(['Luz Uno']);
  });

  it('says it is loading, never the report of A, while the one of B is on its way', async () => {
    const slow = late();
    ridesAnswer = (accountId) => (accountId === B.id ? slow.promise : undefined);
    await openPage();
    await toggle(A);
    await waitFor(() => expect(names()).toEqual(['Trigal Uno', 'Trigal Dos']));
    await toggle(B);
    expect(names()).toEqual([]);
    getByText(LOADING);
    await slow.release(ridesOf(B.id, NOW));
    expect(names()).toEqual(['Luz Uno']);
  });

  it('keeps the month of each company', async () => {
    await openPage();
    await toggle(A);
    await previousMonth();
    await toggle(B);
    expect(month().textContent).toBe(monthLabel(0));
    await toggle(A);
    expect(month().textContent).toBe(monthLabel(1));
    await waitFor(() => expect(names()).toEqual(['Trigal Uno', 'Trigal Dos']));
    expect(reads().at(-1)).toMatchObject({ of: A.id, month: BEFORE });
  });
});

describe('changing the month', () => {
  it('never shows an older month that answers last', async () => {
    const slow = late();
    ridesAnswer = (_accountId, asked) => (asked === NOW ? slow.promise : ridesOf(A.id, asked, [uuid(102)]));
    await openPage();
    await toggle(A);
    await previousMonth();
    await waitFor(() => expect(names()).toEqual(['Trigal Dos']));
    await slow.release(ridesOf(A.id, NOW));
    expect(month().textContent).toBe(monthLabel(1));
    expect(names()).toEqual(['Trigal Dos']);
  });

  it('keeps the newest answer of a month that was asked for twice', async () => {
    const first = late();
    let asked = 0;
    ridesAnswer = (_accountId, of) => (of === NOW && ++asked === 1 ? first.promise : undefined);
    await openPage();
    await toggle(A);
    await previousMonth();
    await nextMonth();
    await waitFor(() => expect(names()).toEqual(['Trigal Uno', 'Trigal Dos']));
    await first.release(ridesOf(A.id, NOW, [uuid(101)]));
    expect(month().textContent).toBe(monthLabel(0));
    expect(names()).toEqual(['Trigal Uno', 'Trigal Dos']);
  });
});

describe('another person who signs in on the same phone', () => {
  it('never sees what the one before them asked for', async () => {
    managed[BETO.id] = [B];
    const slow = late();
    ridesAnswer = (accountId) => (accountId === A.id ? slow.promise : undefined);
    await openPage();
    await toggle(A);
    await signIn(BETO);
    await toggle(B);
    await waitFor(() => expect(names()).toEqual(['Luz Uno']));
    await slow.release(ridesOf(A.id, NOW));
    expect(names()).toEqual(['Luz Uno']);
  });

  it('nor what the one before them read of the same company: it is read again, for them', async () => {
    managed[BETO.id] = [A];
    await openPage();
    await toggle(A);
    await waitFor(() => expect(names()).toEqual(['Trigal Uno', 'Trigal Dos']));
    const his = late();
    ridesAnswer = () => his.promise;
    await signIn(BETO);
    await waitFor(() => expect(reads().at(-1)).toEqual({ of: A.id, month: NOW, by: BETO.id }));
    expect(names()).toEqual([]);
    await his.release(ridesOf(A.id, NOW, [uuid(102)]));
    expect(names()).toEqual(['Trigal Dos']);
  });
});

describe('a report that could not be read', () => {
  it.each([
    ['the rides', () => { ridesAnswer = refused; }, () => { ridesAnswer = () => undefined; }],
    ['the names', () => { namesAnswer = refused; }, () => { namesAnswer = () => undefined; }],
  ])('says so, not "Sin viajes este mes", and reads it again when asked (%s)', async (_what, fail, recover) => {
    fail();
    await openPage();
    await toggle(A);
    const message = await waitFor(() => getByText(rider('corporate.reports_error')));
    expect(message.closest('[role="alert"]')).not.toBeNull();
    expect(screenText()).not.toContain(NO_RIDES);

    recover();
    await press(getButton(RETRY));
    await waitFor(() => expect(names()).toEqual(['Trigal Uno', 'Trigal Dos']));
    expect(queryAllButtons(RETRY)).toHaveLength(0);
    expect(reads().at(-1)).toMatchObject({ of: A.id, month: NOW });
  });

  it('is loading while it is read again, and says it again if that fails too', async () => {
    ridesAnswer = refused;
    await openPage();
    await toggle(A);
    await waitFor(() => getByText(rider('corporate.reports_error')));
    const second = late();
    ridesAnswer = () => second.promise;
    await press(getButton(RETRY));
    getByText(LOADING);
    expect(queryAllButtons(RETRY)).toHaveLength(0);
    await second.release(refused());
    getByText(rider('corporate.reports_error'));
    getButton(RETRY);
  });

  it('still says "Sin viajes este mes" of a month without rides', async () => {
    ridesAnswer = (accountId, asked) => ridesOf(accountId, asked, []);
    await openPage();
    await toggle(A);
    await waitFor(() => getByText(NO_RIDES));
    expect(queryAllButtons(RETRY)).toHaveLength(0);
  });
});

describe('how many times it reads', () => {
  it('once when it is opened, once for each month and once when it is opened again', async () => {
    await openPage();
    expect(reads()).toEqual([]);
    await toggle(A);
    await waitFor(() => expect(names()).toHaveLength(2));
    expect(reads().map((r) => r.month)).toEqual([NOW]);
    await previousMonth();
    await waitFor(() => expect(names()).toHaveLength(2));
    expect(reads().map((r) => r.month)).toEqual([NOW, BEFORE]);
    await toggle(A); // closes it
    expect(names()).toEqual([]);
    await toggle(A);
    await waitFor(() => expect(names()).toHaveLength(2));
    expect(reads().map((r) => r.month)).toEqual([NOW, BEFORE, BEFORE]);
  });
});

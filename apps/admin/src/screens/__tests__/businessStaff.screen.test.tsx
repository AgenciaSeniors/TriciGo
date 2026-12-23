// ============================================================
// Who works in a company, on /businesses/[id] (TG-444).
//
// The panel asked for 50 people and showed that number as how many there were.
// The staff was read with the rest of the page: when it failed, a company that
// exists was "Empresa no encontrada". And an answer for the company of before
// was put on the page of the next one.
//
// The backend is the fake Supabase over HTTP: the services are the real ones.
// ============================================================

import { act, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import Business from '@/app/businesses/[id]/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { countResponse, deferred, params } from './pagingFixture';

const route = vi.hoisted(() => ({ id: 'company-a', userId: 'qa-reviewer' }));
vi.mock('@/components/FleetReview', () => ({ FleetReview: () => null }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: route.id }), useRouter: () => ({}) }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'admin', loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: route.userId }) }));

const admin = (key: string) => tr(key, { ns: 'admin' });
const failed = () => json({ code: 'XX000', message: 'internal' }, { status: 400 });
const NAMES: Record<string, string> = { 'company-a': 'Panadería El Trigal', 'company-b': 'Farmacia La Luz' };

const person = (prefix: string, n: number, active = true) => ({
  id: `${prefix}-${String(n).padStart(4, '0')}`, user_id: `u-${prefix}-${n}`, role: n ? 'employee' : 'admin', is_active: active,
  created_at: new Date(Date.UTC(2026, 10, 30) - n * 60_000).toISOString(), full_name: `${prefix} ${String(n + 1).padStart(3, '0')}`, phone: `+53555${String(n).padStart(5, '0')}`,
});
const staff = (prefix: string, count: number) => Array.from({ length: count }, (_, n) => person(prefix, n));

let backend: FakeSupabase;
let people: Record<string, ReturnType<typeof staff>>;
/** What answers instead: the staff, or anything else of a company. */
let staffAnswer: (accountId: string, req: FakeRequest) => Response | Promise<Response> | undefined;
let companyAnswer: (accountId: string) => Response | Promise<Response> | undefined;
let show: (id: string, userId?: string) => Promise<void>;

beforeEach(() => {
  Object.assign(route, { id: 'company-a', userId: 'qa-reviewer' });
  people = { 'company-a': staff('Trigal', 3), 'company-b': staff('Luz', 2) };
  staffAnswer = () => undefined;
  companyAnswer = () => undefined;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => restRowsResponse(req, []));
  backend.onPath('/rest/v1/corporate_accounts', (req) => {
    const id = params(req).get('id')!.slice(3);
    return companyAnswer(id) ?? restRowsResponse(req, [{
      id, name: NAMES[id], status: 'approved', is_fleet_owner: false, contact_phone: '+5355550122', created_at: '2026-11-01T12:00:00Z',
      allowed_service_types: [], monthly_budget_trc: 0, current_month_spent: 0, per_ride_cap_trc: 0, commission_percent: null,
    }]);
  });
  backend.onPath('/rest/v1/rpc/get_corporate_balance', () => json([{ available: 0, held: 0 }]));
  // As PostgREST: the filter, the order and the range of the request.
  backend.onPath('/rest/v1/rpc/get_corporate_employees', (req) => {
    const id = (req.body as { p_account_id: string }).p_account_id;
    const asked = params(req);
    const rows = people[id]!.filter((p) => asked.get('is_active') !== 'eq.true' || p.is_active);
    const from = Number(asked.get('offset') ?? 0);
    return staffAnswer(id, req) ?? json(rows.slice(from, from + Number(asked.get('limit') ?? 1_000)));
  });
  backend.onPath('/rest/v1/corporate_employees', (req) => {
    const rows = people[params(req).get('corporate_account_id')!.slice(3)]!;
    return req.method === 'HEAD' ? countResponse(rows.filter((p) => p.is_active).length) : json(rows);
  });
});

async function open() {
  function Host() {
    const [, again] = useState(0);
    show = (id, userId = route.userId) => act(async () => { Object.assign(route, { id, userId }); again((n) => n + 1); });
    return <AdminToastProvider><Business /></AdminToastProvider>;
  }
  await renderScreen(Host);
}

/** The part of the page under the title of the staff. */
const section = () => {
  const heading = [...document.querySelectorAll('h3')].find((h) => h.textContent?.startsWith(admin('businesses.employees_title')));
  expect(heading, 'the title of the staff').toBeDefined();
  return heading!.parentElement!;
};
const title = () => section().querySelector('h3')!.textContent;
const rows = () => [...section().querySelectorAll('tbody tr')].map((tr) => tr.querySelector('td')!.textContent);
const button = (name: string) => [...section().querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name)!;
const next = () => {
  const found = button(admin('pagination.next_page'));
  expect(found, 'the button to the next page').toBeDefined();
  return found;
};

describe('everyone who works in the company', () => {
  it.each([[49, 49], [50, 50], [51, 50]])('of %i people the first page has %i, and the title says how many there are', async (count, first) => {
    people['company-a'] = [...staff('Trigal', count), person('Trigal', 90, false)];
    await open();
    await waitFor(() => expect(rows()).toHaveLength(first));
    await waitFor(() => expect(title()).toBe(`${admin('businesses.employees_title')} (${count})`));
    expect(rows()[0]).toBe('Trigal 001');
    expect(isDisabled(next())).toBe(count === first);
    if (count > first) {
      await press(next());
      await waitFor(() => expect(rows()).toEqual(['Trigal 051']));
      expect(isDisabled(next())).toBe(true);
      expect(title()).toBe(`${admin('businesses.employees_title')} (${count})`);
    }
    // Who left the company is in neither.
    expect(section().textContent).not.toContain('Trigal 091');
  });

  it('a count that could not be read is left out: never 0, never the rows of the page', async () => {
    people['company-a'] = staff('Trigal', 51);
    backend.onPath('/rest/v1/corporate_employees', () => new Response(null, { status: 500 }));
    await open();
    await waitFor(() => expect(rows()).toHaveLength(50));
    await flush();
    expect(title()).toBe(admin('businesses.employees_title'));
    expect(isDisabled(next())).toBe(false);
  });
});

describe('the company removes people while a page is open here', () => {
  /** Every text put on the section, also one that lasts a single render: a node that left keeps its own. */
  const watch = () => {
    const said: string[] = [];
    const keep = (records: MutationRecord[]) => { for (const record of records) for (const node of record.addedNodes) said.push(node.textContent ?? ''); };
    const observer = new MutationObserver(keep);
    observer.observe(section(), { childList: true, subtree: true });
    return () => { keep(observer.takeRecords()); observer.disconnect(); return said.join(' | '); };
  };

  it('the next page is empty now: goes back to the last one with people, and never says that there is nobody', async () => {
    people['company-a'] = staff('Trigal', 51);
    await open();
    await waitFor(() => expect(rows()).toHaveLength(50));
    people['company-a']!.splice(10, 1);
    const said = watch();
    await press(next());
    await waitFor(() => { expect(rows()).toHaveLength(50); expect(rows()).toContain('Trigal 051'); });
    await waitFor(() => expect(title()).toBe(`${admin('businesses.employees_title')} (50)`));
    expect(isDisabled(next())).toBe(true);
    expect(isDisabled(button(admin('pagination.previous_page')))).toBe(true);
    const words = said();
    expect(words).toContain('Trigal 051');
    expect(words).not.toContain('Sin empleados');
    expect(words).not.toContain(admin('pagination.empty'));
  });

  it('goes back as many pages as it takes', async () => {
    people['company-a'] = staff('Trigal', 151);
    await open();
    for (const first of ['Trigal 051', 'Trigal 101']) {
      await press(await waitFor(() => { expect(isDisabled(next())).toBe(false); return next(); }));
      await waitFor(() => expect(rows()[0]).toBe(first));
    }
    people['company-a'] = staff('Trigal', 60);
    await press(next());
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(rows()[0]).toBe('Trigal 051');
    await waitFor(() => expect(title()).toBe(`${admin('businesses.employees_title')} (60)`));
  });

  it('a company with nobody left says so, at its first page', async () => {
    people['company-a'] = [];
    await open();
    await waitFor(() => expect(section().textContent).toContain('Sin empleados'));
  });
});

it('the staff that could not be read says so and is read again; the company stays on the page', async () => {
  staffAnswer = failed;
  await open();
  const retry = await waitFor(() => { const b = button(admin('common.retry')); expect(b).toBeDefined(); return b; });
  expect(screenText()).toContain(NAMES['company-a']);
  expect(section().textContent).toContain(admin('businesses.employees_error'));
  expect(section().textContent).not.toContain('Sin empleados');
  expect(section().textContent).not.toContain(admin('pagination.empty'));
  expect(section().textContent).not.toContain('internal');
  staffAnswer = () => undefined;
  await press(retry);
  await waitFor(() => expect(rows()).toEqual(['Trigal 001', 'Trigal 002', 'Trigal 003']));
  expect(section().textContent).not.toContain(admin('businesses.employees_error'));
});

describe('from one company to another', () => {
  it('never shows the staff of A under B, also when A answers last', async () => {
    const late = deferred();
    staffAnswer = (id) => (id === 'company-a' ? late.promise : undefined);
    await open();
    await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/rpc/get_corporate_employees'))).toBe(true));
    await show('company-b');
    await waitFor(() => expect(rows()).toEqual(['Luz 001', 'Luz 002']));
    await act(async () => { late.release(json(people['company-a'])); });
    await flush();
    expect(rows()).toEqual(['Luz 001', 'Luz 002']);
    expect(title()).toBe(`${admin('businesses.employees_title')} (2)`);
  });

  it('nor the staff the person before could read, when another one signs in', async () => {
    const late = deferred();
    await open();
    await waitFor(() => expect(rows()).toHaveLength(3));
    staffAnswer = () => late.promise;
    await show('company-a', 'somebody-else');
    expect(section().textContent).not.toContain('Trigal 001');
    await act(async () => { late.release(json({ code: '42501', message: 'not_corporate_admin' }, { status: 403 })); });
    await waitFor(() => expect(section().textContent).toContain(admin('businesses.employees_error')));
    expect(section().textContent).not.toContain('Trigal 001');
  });

  it('nor the company of A in the page of B, with its actions', async () => {
    const late = deferred();
    companyAnswer = (id) => (id === 'company-a' ? late.promise : undefined);
    await open();
    await show('company-b');
    await waitFor(() => expect(rows()).toEqual(['Luz 001', 'Luz 002']));
    await act(async () => { late.release(json({ id: 'company-a', name: NAMES['company-a'], status: 'approved', allowed_service_types: [] })); });
    await flush();
    expect(screenText()).toContain(NAMES['company-b']);
    expect(screenText()).not.toContain(NAMES['company-a']);
  });

  it('starts B at its first page after the second one of A', async () => {
    people['company-a'] = staff('Trigal', 60);
    people['company-b'] = staff('Luz', 55);
    await open();
    await waitFor(() => expect(rows()).toHaveLength(50));
    await press(next());
    await waitFor(() => expect(rows()[0]).toBe('Trigal 051'));
    await show('company-b');
    await waitFor(() => expect(rows()[0]).toBe('Luz 001'));
    expect(rows()).toHaveLength(50);
  });
});

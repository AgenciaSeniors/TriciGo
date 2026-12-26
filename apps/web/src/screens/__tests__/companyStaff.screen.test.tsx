// ============================================================
// Who works in a company, on /profile/corporate (TG-444).
//
// Until #2063 the page kept one list and one form for every company of the
// person: a late answer for A showed A's staff under B, and the phone typed
// for A was in B's form. The list stopped at 20 (then at 500) and nothing said
// how many there were. An employee read the company's monthly budget.
//
// The backend is the fake Supabase over HTTP: the services are the real ones.
// ============================================================

import { act, type AnchorHTMLAttributes } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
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

import CorporatePage from '@/app/profile/corporate/page';
import styles from '@/components/ui/ui.module.css';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANA = { id: uuid(1), phone: '+5355550101' };
const BETO = { id: uuid(2), phone: '+5355550102' };

interface Company { id: string; name: string; monthly_budget_trc: number; current_month_spent: number; [key: string]: unknown }
interface Person { id: string; user_id: string; role: 'admin' | 'employee'; is_active: boolean; created_at: string; full_name: string | null; phone: string }

const company = (n: number, name: string): Company => ({
  id: uuid(900 + n), name, status: 'approved', created_by: ANA.id, is_fleet_owner: false,
  contact_phone: '+5355550122', contact_email: null, tax_id: null, suspended_reason: null, created_at: '2026-11-20T12:00:00Z',
  monthly_budget_trc: 50_000, per_ride_cap_trc: 1_250, current_month_spent: 18_450, allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
});
const A = company(1, 'Panadería El Trigal');
const B = company(2, 'Farmacia La Luz');

/** `count` people of a company, newest first, with Ana, who created it, the oldest. */
const staff = (prefix: string, count: number, from = 100): Person[] => Array.from({ length: count }, (_, i) => {
  const boss = i === count - 1;
  return {
    id: uuid(from + 1_000 + i), user_id: boss ? ANA.id : uuid(from + i), role: boss ? 'admin' : 'employee', is_active: true,
    created_at: new Date(Date.UTC(2026, 10, 30) - i * 60_000).toISOString(),
    full_name: boss ? 'Ana Pérez' : `${prefix} ${String(i + 1).padStart(3, '0')}`, phone: boss ? ANA.phone : `+53555${String(from + i).padStart(5, '0')}`,
  };
});

const web = (key: string, options?: Record<string, unknown>) => tr(key, { ns: 'web', ...options });
const failed = () => json({ code: 'XX000', message: 'failed' }, { status: 400 });
const query = (req: FakeRequest) => new URL(req.path, 'https://screen-test.invalid').searchParams;

/** As PostgREST: the filters, the order and the range of the request, 1000 rows at most, and the count it asked for. */
function pageOf(req: FakeRequest, all: Person[]): Response {
  const asked = query(req);
  const rows = all
    .filter((row) => asked.get('is_active') !== 'eq.true' || row.is_active)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id));
  const offset = Number(asked.get('offset') ?? 0);
  const page = rows.slice(offset, offset + Math.min(1_000, Number(asked.get('limit') ?? 1_000)));
  const count = (req.headers['prefer'] ?? '').includes('count=exact') ? rows.length : '*';
  return json(page, { headers: { 'Content-Range': `${page.length ? `${offset}-${offset + page.length - 1}` : '*'}/${count}` } });
}

let backend: FakeSupabase;
let companies: Company[];
let roles: Record<string, 'admin' | 'employee'>;
let people: Record<string, Person[]>;
/** How the staff of a company is answered, when it is not just its page. */
let answer: (req: FakeRequest, accountId: string) => Response | Promise<Response> | undefined;

const eq = (req: FakeRequest, column: string) => query(req).get(column)?.replace(/^eq\./, '') ?? '';

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Element.prototype.scrollIntoView = vi.fn();
  navigation.params = new URLSearchParams();
  companies = [A];
  roles = { [A.id]: 'admin', [B.id]: 'admin' };
  people = { [A.id]: staff('Trigal', 3), [B.id]: staff('Luz', 2, 300) };
  answer = () => undefined;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, companies));
  backend.onPath('/rest/v1/rpc/get_corporate_balance', () => json([{ available: 1_000, held: 0 }]));
  backend.onPath('/rest/v1/rpc/find_user_by_phone', () => json([{ id: uuid(777), full_name: 'Nora Gil', phone: '+5355512345' }]));
  backend.onPath('/rest/v1/rpc/get_corporate_employees', (req) => {
    const accountId = (req.body as { p_account_id: string }).p_account_id;
    if (roles[accountId] !== 'admin') return json({ code: '42501', message: 'not_corporate_admin' }, { status: 403 });
    return answer(req, accountId) ?? pageOf(req, people[accountId]!);
  });
  // Nobody here has an open ride (00855); what the question says about rides is in companyMoney.
  backend.onPath('/rest/v1/rpc/corporate_open_rides', () => json({ to_cancel: 0, to_pay: 0 }));
  backend.onPath('/rest/v1/rpc/remove_corporate_employee', (req) => {
    const { p_account_id, p_user_id } = req.body as { p_account_id: string; p_user_id: string };
    const gone = people[p_account_id]!.filter((p) => p.user_id === p_user_id && p.is_active);
    for (const person of gone) person.is_active = false;
    return json(gone.length ? { removed: true, to_cancel: 0, to_pay: 0 } : { error: 'not_removed' });
  });
  backend.onPath('/rest/v1/corporate_employees', (req) => {
    const accountId = eq(req, 'corporate_account_id');
    if (req.method === 'POST') {
      // One row for each person of a company, former ones included.
      const { corporate_account_id, user_id } = req.body as { corporate_account_id: string; user_id: string };
      if (people[corporate_account_id]!.some((p) => p.user_id === user_id)) return json({ code: '23505', message: 'duplicate key' }, { status: 409 });
      const row = { id: uuid(888), is_active: true, created_at: new Date().toISOString(), ...(req.body as { corporate_account_id: string }) };
      people[row.corporate_account_id]!.push({ ...row, full_name: 'Nora Gil', phone: '+5355512345' } as unknown as Person);
      return json(row, { status: 201 });
    }
    if (req.method === 'PATCH' && (req.body as { is_active: boolean }).is_active) {
      const back = people[accountId]!.filter((p) => p.user_id === eq(req, 'user_id') && !p.is_active);
      for (const person of back) Object.assign(person, req.body);
      return json(back.map(({ full_name: _name, phone: _phone, ...row }) => row));
    }
    // user_id and added_by both point to users: PostgREST refuses an embed that does not name one.
    if (/\busers\(/.test(query(req).get('select') ?? '')) return json({ code: 'PGRST201', message: 'more than one relationship was found' }, { status: 300 });
    // What RLS leaves to an employee of the company: their own row, with their own name.
    if (query(req).get('select')?.includes('users!')) {
      return json(people[accountId]!.filter((p) => p.user_id === ANA.id)
        .map(({ full_name, phone, ...row }) => ({ ...row, role: roles[accountId], users: { full_name, phone } })));
    }
    return restRowsResponse(req, accountId
      ? [{ role: roles[accountId] }]
      : companies.map((c) => ({ corporate_account_id: c.id, corporate_accounts: c })));
  });
  await backend.signIn(ANA);
});

/** The part of the page of one company. */
function card(of: Company) {
  const root = document.getElementById(`company-${of.id}`)!.closest<HTMLElement>(`.${styles.company}`)!;
  const group = (title: RegExp) => [...root.querySelectorAll('section')]
    .find((s) => title.test(s.querySelector('h2')?.textContent ?? '') && s.querySelector('h2')!.id !== `company-${of.id}`)!;
  const employees = () => group(new RegExp(`^${web('corporate_employees_section')}`));
  const button = (name: string) => [...root.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name);
  return {
    text: () => root.textContent ?? '',
    employees,
    title: () => employees().querySelector('h2')!.textContent,
    names: () => [...employees().querySelectorAll('ul[role="list"] > li')].map((li) => li.querySelector(`.${styles.rowTitle}`)!.textContent!),
    phone: () => document.getElementById(`employee-${of.id}`) as HTMLInputElement | null,
    role: () => employees().querySelector('form [aria-pressed="true"]')?.textContent,
    alerts: () => [...employees().querySelectorAll('[role="alert"]')].map((el) => el.textContent ?? '').join(),
    button,
    press: async (name: string) => press(await waitFor(() => { const b = button(name); expect(b, name).toBeDefined(); return b!; })),
  };
}
const add = web('corporate_add_employee');
const more = () => web('account.company_employees_more');
const removeButton = (name: string) => web('account.company_remove', { name });
const titleOf = (total: number) => web('account.company_employees_count', { total });

async function open() {
  await renderScreen(CorporatePage);
  await waitFor(() => { for (const c of companies) expect(screenText()).toContain(c.name); });
  await flush();
}

/** Asks to take somebody out, and answers the question with yes. */
async function remove(from: Company, name: string) {
  await card(from).press(removeButton(name));
  const dialog = await waitFor(() => { const el = document.querySelector('[role="alertdialog"]'); expect(el).not.toBeNull(); return el!; });
  await press(dialog.querySelectorAll<HTMLElement>('button')[1]!);
}

/** An answer that arrives when the test says. */
function late() {
  let release!: (value: Response) => void;
  const promise = new Promise<Response>((resolve) => { release = resolve; });
  return { promise, release: (value: Response) => act(async () => { release(value); }) };
}

describe('a person with two companies', () => {
  beforeEach(() => { companies = [A, B]; });

  it('never sees the staff of A under B, also when A answers last', async () => {
    const first = late();
    answer = (_req, accountId) => (accountId === A.id ? first.promise : undefined);
    await open();
    await waitFor(() => expect(card(B).names()).toEqual(['Luz 001', 'Ana Pérez']));
    expect(card(A).names()).toEqual([]);
    await first.release(json(people[A.id]));
    await waitFor(() => expect(card(A).names()).toEqual(['Trigal 001', 'Trigal 002', 'Ana Pérez']));
    expect(card(B).names()).toEqual(['Luz 001', 'Ana Pérez']);
  });

  it('leaves nothing for the next person: what Ana asked arrives after Beto signed in', async () => {
    const first = late();
    answer = () => first.promise;
    await open();
    await act(async () => { await backend.signIn(BETO); });
    await waitFor(() => expect(screenText()).not.toContain(A.name));
    await first.release(json(people[A.id]));
    await flush();
    expect(screenText()).not.toContain('Trigal 001');
    expect(screenText()).not.toContain('Ana Pérez');
  });

  it('finds an empty form in B after typing a phone and a role for A, and in A after coming back', async () => {
    await open();
    await card(A).press(add);
    await typeInto(card(A).phone()!, '55512345');
    await card(A).press(web('corporate_role_admin'));
    expect(card(A).role()).toBe(web('corporate_role_admin'));
    await card(B).press(add);
    expect(card(B).phone()!.value).toBe('');
    expect(card(B).role()).toBe(web('corporate_role_employee'));

    // Another person signs in on this tab, and then Ana again.
    await act(async () => { await backend.signIn(BETO); });
    await waitFor(() => expect(screenText()).not.toContain(A.name));
    await act(async () => { await backend.signIn(ANA); });
    await waitFor(() => expect(screenText()).toContain(A.name));
    await card(A).press(add);
    expect(card(A).phone()!.value).toBe('');
    expect(card(A).role()).toBe(web('corporate_role_employee'));
  });

  it('adds and removes in A without touching B, also when the answer of A is late', async () => {
    // Trigal 001 works in both.
    people[B.id]!.push({ ...people[A.id]![0]!, id: uuid(5_000), created_at: '2026-12-01T00:00:00.000Z' });
    await open();
    await waitFor(() => expect(card(B).names()).toEqual(['Trigal 001', 'Luz 001', 'Ana Pérez']));
    const lookup = late();
    backend.onPath('/rest/v1/rpc/find_user_by_phone', () => lookup.promise);
    await card(A).press(add);
    await typeInto(card(A).phone()!, '55512345');
    await press([...card(A).employees().querySelectorAll<HTMLElement>('form button')].find((b) => b.textContent === add)!);
    await card(B).press(add);
    await remove(A, 'Trigal 001');
    await waitFor(() => expect(card(A).names()).not.toContain('Trigal 001'));
    await lookup.release(json([{ id: uuid(777), full_name: 'Nora Gil', phone: '+5355512345' }]));
    await waitFor(() => expect(card(A).names()).toEqual(['Nora Gil', 'Trigal 002', 'Ana Pérez']));
    expect(card(A).title()).toBe(titleOf(3));
    expect(card(B).names()).toEqual(['Trigal 001', 'Luz 001', 'Ana Pérez']);
    expect(card(B).title()).toBe(titleOf(3));
    // The form open in B stays open and empty.
    expect(card(B).phone()!.value).toBe('');
  });
});

describe('everyone who works in the company', () => {
  it.each([
    { count: 19, first: 19 },
    { count: 20, first: 20 },
    { count: 21, first: 20 },
    { count: 45, first: 20 },
  ])('$count people: $first at once, the rest with "Ver más", and how many there are', async ({ count, first }) => {
    people[A.id] = staff('Trigal', count);
    // Somebody who left is neither in the list nor in the count.
    people[A.id]!.push({ ...people[A.id]![0]!, id: uuid(6_000), user_id: uuid(6_001), full_name: 'Quien se fue', is_active: false });
    await open();
    const all = people[A.id]!.filter((p) => p.is_active).map((p) => p.full_name);
    await waitFor(() => expect(card(A).names()).toEqual(all.slice(0, first)));
    expect(card(A).title()).toBe(titleOf(count));
    for (let shown = first; shown < count;) {
      await card(A).press(more());
      shown = Math.min(count, shown + 20);
      await waitFor(() => expect(card(A).names()).toEqual(all.slice(0, shown)));
    }
    expect(card(A).button(more())).toBeUndefined();
    expect(card(A).title()).toBe(titleOf(count));
  });

  it('somebody of the second page is removed and does not come back', async () => {
    people[A.id] = staff('Trigal', 22);
    await open();
    await card(A).press(more());
    await waitFor(() => expect(card(A).names()).toHaveLength(22));
    await remove(A, 'Trigal 021');
    await waitFor(() => expect(card(A).names()).toHaveLength(21));
    expect(card(A).names()).not.toContain('Trigal 021');
    // The others of that page stay, and there is nothing more to bring.
    expect(card(A).names().slice(-2)).toEqual(['Trigal 020', 'Ana Pérez']);
    expect(card(A).title()).toBe(titleOf(21));
    expect(card(A).button(more())).toBeUndefined();
  });

  it('after a removal in the first page nobody of the second is skipped', async () => {
    people[A.id] = staff('Trigal', 21);
    await open();
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    await remove(A, 'Trigal 002');
    await waitFor(() => expect(card(A).title()).toBe(titleOf(20)));
    await card(A).press(more());
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    expect(card(A).names()).toContain('Ana Pérez');
    expect(card(A).names()).not.toContain('Trigal 002');
    expect(card(A).button(more())).toBeUndefined();
  });

  it('is never "No hay empleados" while there are more to bring', async () => {
    people[A.id] = staff('Trigal', 21);
    await open();
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    for (const name of card(A).names()) {
      await remove(A, name);
      await waitFor(() => expect(card(A).names()).not.toContain(name));
    }
    expect(card(A).title()).toBe(titleOf(1));
    expect(card(A).text()).not.toContain(web('corporate_no_employees'));
    await card(A).press(more());
    await waitFor(() => expect(card(A).names()).toEqual(['Ana Pérez']));
  });

  it('a longer list asked before a removal does not bring the person back', async () => {
    people[A.id] = staff('Trigal', 30);
    await open();
    const before = pageOf({ path: '/?is_active=eq.true&limit=40', headers: { prefer: 'count=exact' } } as unknown as FakeRequest, people[A.id]!);
    const slow = late();
    let held = false;
    answer = (req) => {
      if (held || query(req).get('limit') === '20') return undefined;
      held = true;
      return slow.promise;
    };
    await card(A).press(more());
    await remove(A, 'Trigal 003');
    await waitFor(() => expect(card(A).names()).not.toContain('Trigal 003'));
    await slow.release(before);
    await waitFor(() => expect(card(A).names()).toHaveLength(29));
    expect(card(A).names()).not.toContain('Trigal 003');
    expect(card(A).title()).toBe(titleOf(29));
  });

  it('a person who was added is on top with their name, and counts once', async () => {
    people[A.id] = staff('Trigal', 21);
    await open();
    await card(A).press(add);
    await typeInto(card(A).phone()!, '55512345');
    await press([...card(A).employees().querySelectorAll<HTMLElement>('form button')].find((b) => b.textContent === add)!);
    await waitFor(() => expect(card(A).names()[0]).toBe('Nora Gil'));
    expect(card(A).title()).toBe(titleOf(22));
    await card(A).press(more());
    await waitFor(() => expect(card(A).names()).toHaveLength(22));
    expect(card(A).names().filter((name) => name === 'Nora Gil')).toHaveLength(1);
    expect(card(A).title()).toBe(titleOf(22));
  });
});

describe('a person who was added stays in sight', () => {
  const addNora = async () => {
    await card(A).press(add);
    await typeInto(card(A).phone()!, '55512345');
    await press([...card(A).employees().querySelectorAll<HTMLElement>('form button')].find((b) => b.textContent === add)!);
    await waitFor(() => expect(card(A).names()[0]).toBe('Nora Gil'));
  };

  it('and "Ver más" brings twenty more than what is there', async () => {
    people[A.id] = staff('Trigal', 50);
    await open();
    await addNora();
    expect(card(A).names()).toHaveLength(21);
    await card(A).press(more());
    await waitFor(() => expect(card(A).names()).toHaveLength(41));
  });

  it('also somebody who comes back, whom the server lists by the day they first came', async () => {
    people[A.id] = staff('Trigal', 50);
    people[A.id]!.push({ ...people[A.id]![1]!, id: uuid(7_000), user_id: uuid(777), full_name: 'Nora Gil', is_active: false, created_at: '2026-01-01T00:00:00.000Z' });
    await open();
    await addNora();
    expect(card(A).title()).toBe(titleOf(51));
    await card(A).press(more());
    await waitFor(() => expect(card(A).names()).toHaveLength(42));
    expect(card(A).names()[0]).toBe('Nora Gil');
    await card(A).press(more());
    await waitFor(() => expect(card(A).names()).toHaveLength(51));
    expect(card(A).names().filter((name) => name === 'Nora Gil')).toHaveLength(1);
    expect(card(A).button(more())).toBeUndefined();
  });
});

describe('the focus of who presses "Ver más"', () => {
  /** With the keyboard: the button has the focus when it is pressed. */
  const pressMore = async () => {
    const button = await waitFor(() => { const b = card(A).button(more()); expect(b).toBeDefined(); return b!; });
    await act(async () => { button.focus(); });
    await press(button);
    return button;
  };
  const focused = () => document.activeElement?.closest('li')?.querySelector(`.${styles.rowTitle}`)?.textContent;

  it('stays on the button while there are more, and goes to the first of the last people when it leaves', async () => {
    people[A.id] = staff('Trigal', 45);
    await open();
    const button = await pressMore();
    await waitFor(() => expect(card(A).names()).toHaveLength(40));
    expect(document.activeElement).toBe(button);
    await pressMore();
    await waitFor(() => expect(card(A).names()).toHaveLength(45));
    expect(card(A).button(more())).toBeUndefined();
    expect(focused()).toBe('Trigal 041');
  });

  it('is not taken from who went to another place meanwhile', async () => {
    people[A.id] = staff('Trigal', 21);
    await open();
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    const slow = late();
    answer = () => slow.promise;
    await pressMore();
    const elsewhere = card(A).button(add)!;
    await act(async () => { elsewhere.focus(); });
    await slow.release(pageOf({ path: '/?is_active=eq.true', headers: { prefer: 'count=exact' } } as unknown as FakeRequest, people[A.id]!));
    await waitFor(() => expect(card(A).names()).toHaveLength(21));
    expect(document.activeElement).toBe(elsewhere);
  });

  it('goes to the last person when nobody new came: somebody left the company from another device', async () => {
    people[A.id] = staff('Trigal', 21);
    await open();
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    people[A.id]![4]!.is_active = false;
    people[A.id]![20]!.is_active = false;
    await pressMore();
    await waitFor(() => expect(card(A).names()).toHaveLength(19));
    expect(focused()).toBe('Trigal 020');
  });

  it('skips who was added here, who is on top since before', async () => {
    people[A.id] = staff('Trigal', 41);
    people[A.id]!.push({ ...people[A.id]![1]!, id: uuid(7_000), user_id: uuid(777), full_name: 'Nora Gil', is_active: false, created_at: '2026-01-01T00:00:00.000Z' });
    await open();
    await card(A).press(add);
    await typeInto(card(A).phone()!, '55512345');
    await press([...card(A).employees().querySelectorAll<HTMLElement>('form button')].find((b) => b.textContent === add)!);
    await waitFor(() => expect(card(A).names()[0]).toBe('Nora Gil'));
    await pressMore();
    await waitFor(() => expect(card(A).names()).toHaveLength(42));
    expect(card(A).button(more())).toBeUndefined();
    expect(focused()).toBe('Trigal 021');
  });
});

describe('the staff that could not be read', () => {
  it('says so, never "No hay empleados", and "Reintentar" brings it', async () => {
    answer = failed;
    await open();
    await waitFor(() => expect(card(A).alerts()).toContain(web('account.company_employees_error')));
    expect(card(A).text()).not.toContain(web('corporate_no_employees'));
    expect(card(A).title()).toBe(web('corporate_employees_section'));
    answer = () => undefined;
    await card(A).press(tr('retry'));
    await waitFor(() => expect(card(A).names()).toHaveLength(3));
    expect(card(A).alerts()).toBe('');
    expect(card(A).title()).toBe(titleOf(3));
  });

  it('the rest of the list: says so, keeps who is there, and the same button brings it', async () => {
    people[A.id] = staff('Trigal', 21);
    await open();
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    answer = failed;
    await card(A).press(more());
    await waitFor(() => expect(card(A).alerts()).toContain(web('account.company_employees_more_error')));
    expect(card(A).names()).toHaveLength(20);
    answer = () => undefined;
    await card(A).press(more());
    await waitFor(() => expect(card(A).names()).toHaveLength(21));
    expect(card(A).alerts()).toBe('');
  });
});

it('who stopped managing the company is told that the rest could not be read, never that nobody else is there', async () => {
  people[A.id] = staff('Trigal', 21);
  await open();
  await waitFor(() => expect(card(A).names()).toHaveLength(20));
  roles[A.id] = 'employee';
  await card(A).press(more());
  await waitFor(() => expect(card(A).alerts()).toContain(web('account.company_employees_more_error')));
  expect(card(A).title()).toBe(titleOf(21));
  expect(card(A).names()).toHaveLength(20);
});

describe('the budget of the company', () => {
  const MONEY = [web('corporate_budget'), web('corporate_remaining'), '50,000', '31,550', '18,450'];

  it('is for its admin: a person who manages A and works in B reads only the one of A', async () => {
    companies = [A, B];
    roles[B.id] = 'employee';
    await open();
    await waitFor(() => expect(card(B).names()).toEqual(['Ana Pérez']));
    expect(card(A).text()).toContain('31,550 / 50,000');
    expect(document.querySelectorAll(`.${styles.meter}`)).toHaveLength(1);
    for (const text of MONEY) expect(card(B).text()).not.toContain(text);
    // What somebody needs to know to ride stays.
    expect(card(B).text()).toContain(web('corporate_per_ride'));
    expect(card(B).text()).toContain('1,250 TriciCoin');
    expect(card(B).text()).toContain(web('corporate_hours'));
    expect(queryAllButtons(web('corporate_edit_policies_btn'))).toHaveLength(1);
  });

  it('an employee is not told that there is no budget either, nor a count of people that is only their own row', async () => {
    roles[A.id] = 'employee';
    companies = [{ ...A, monthly_budget_trc: 0 }];
    await open();
    await waitFor(() => expect(card(A).names()).toEqual(['Ana Pérez']));
    expect(card(A).text()).not.toContain(web('corporate_budget'));
    expect(card(A).text()).not.toContain(web('account.company_no_limit'));
    expect(card(A).title()).toBe(web('corporate_employees_section'));
  });
});

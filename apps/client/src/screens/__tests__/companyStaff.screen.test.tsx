// ============================================================
// Who works in a company, on "Cuenta Corporativa" (TG-444).
//
// The page kept one list and one form for every company of the person: a late
// answer for A showed A's staff under B, and an add sent for A closed B's form.
// A failed read said "No hay empleados registrados", the list stopped at 20
// without a word, and every employee read the company's monthly budget.
//
// The backend is the fake Supabase over HTTP: the services are the real ones.
// ============================================================

import { act } from 'react';
import { Alert } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getByText, press, queryAllButtons, queryAllByText, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
// The payment WebView is a native module.
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
}));

import CorporateProfileScreen from '../../../app/profile/corporate';
import { useAuthStore } from '@/stores/auth.store';

type Role = 'admin' | 'employee';
interface Company { id: string; name: string; monthly_budget_trc: number; [key: string]: unknown }
interface Person { id: string; user_id: string; role: Role; is_active: boolean; created_at: string; full_name: string | null; phone: string }

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANA = { id: uuid(1), phone: '+5355550101' };
const BETO = { id: uuid(2), phone: '+5355550102' };
const NORA = { id: uuid(777), full_name: 'Nora Gil', phone: '+5355512345' };

const company = (n: number, name: string): Company => ({
  id: uuid(900 + n), name, status: 'approved', created_by: ANA.id, is_fleet_owner: false,
  contact_phone: '+5355550122', contact_email: null, tax_id: null, suspended_reason: null, created_at: '2026-11-20T12:00:00Z',
  monthly_budget_trc: 50_000, per_ride_cap_trc: 1_250, current_month_spent: 18_450,
  allowed_service_types: ['moto_standard'], allowed_hours_start: '08:00', allowed_hours_end: '18:00',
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

/** Nora worked in the company and left: the server keeps her row, with the day she first came, before everybody else. */
const formerNora = (): Person => ({ id: uuid(7_000), user_id: NORA.id, role: 'employee', is_active: false, created_at: '2026-01-01T00:00:00.000Z', full_name: NORA.full_name, phone: NORA.phone });

const rider = (key: string, options?: Record<string, unknown>) => tr(key, { ns: 'rider', ...options });
const refused = () => json({ code: 'XX000', message: 'failed' }, { status: 400 });
const query = (req: FakeRequest) => new URL(req.path, 'https://screen-test.invalid').searchParams;
const eq = (req: FakeRequest, column: string) => query(req).get(column)?.replace(/^eq\./, '') ?? '';
/** Whose session the request carries: what the server sees, whoever is on the screen by then. */
const caller = (req: FakeRequest): string => JSON.parse(atob(req.headers['authorization']!.split('.')[1]!)).sub;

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
/** The role of each person in each company: a company they are not in is not theirs. */
let roles: Record<string, Record<string, Role>>;
let companies: Company[];
let people: Record<string, Person[]>;
/** How a read is answered, when it is not just what the server has. */
let staffAnswer: (req: FakeRequest, accountId: string) => Response | Promise<Response> | undefined;
let roleAnswer: (req: FakeRequest, accountId: string) => Response | Promise<Response> | undefined;
let removeAnswer: () => Promise<void> | undefined;
/** Runs once the server wrote somebody who was added, before it answers. */
let addAnswer: () => Promise<void> | undefined;

beforeEach(async () => {
  companies = [A, B];
  roles = { [ANA.id]: { [A.id]: 'admin', [B.id]: 'admin' }, [BETO.id]: {} };
  people = { [A.id]: staff('Trigal', 3), [B.id]: staff('Luz', 2, 300) };
  staffAnswer = () => undefined;
  roleAnswer = () => undefined;
  removeAnswer = () => undefined;
  addAnswer = () => undefined;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, []));
  backend.onPath('/rest/v1/rpc/find_user_by_phone', () => json([NORA]));
  backend.onPath('/rest/v1/rpc/get_corporate_employees', (req) => {
    const accountId = (req.body as { p_account_id: string }).p_account_id;
    if (roles[caller(req)]![accountId] !== 'admin') return json({ code: '42501', message: 'not_corporate_admin' }, { status: 403 });
    return staffAnswer(req, accountId) ?? pageOf(req, people[accountId]!);
  });
  backend.onPath('/rest/v1/corporate_employees', async (req) => {
    const accountId = eq(req, 'corporate_account_id');
    if (req.method === 'POST') {
      const { corporate_account_id: into, user_id } = req.body as { corporate_account_id: string; user_id: string };
      // One row for each person of a company, former ones included.
      if (people[into]!.some((p) => p.user_id === user_id)) return json({ code: '23505', message: 'duplicate key' }, { status: 409 });
      const row = { id: uuid(888), is_active: true, created_at: new Date().toISOString(), ...(req.body as object) };
      people[into]!.push({ ...row, full_name: NORA.full_name, phone: NORA.phone } as unknown as Person);
      await addAnswer();
      return json(row, { status: 201 });
    }
    if (req.method === 'PATCH' && (req.body as { is_active: boolean }).is_active) {
      const back = people[accountId]!.filter((p) => p.user_id === eq(req, 'user_id') && !p.is_active);
      for (const person of back) Object.assign(person, req.body);
      await addAnswer();
      return json(back.map(({ full_name: _name, phone: _phone, ...row }) => row));
    }
    if (req.method === 'PATCH') {
      await removeAnswer();
      const gone = people[accountId]!.filter((p) => p.user_id === eq(req, 'user_id'));
      for (const person of gone) person.is_active = false;
      return json(gone.map(({ id }) => ({ id })));
    }
    const mine = roles[caller(req)]!;
    // What RLS leaves to an employee of the company: their own row, with their own name.
    if (query(req).get('select')?.includes('users!')) {
      const own = people[accountId]!.filter((p) => p.user_id === caller(req)).map((p) => ({ ...p, users: { full_name: p.full_name, phone: p.phone } }));
      return staffAnswer(req, accountId) ?? pageOf(req, own);
    }
    if (accountId) return roleAnswer(req, accountId) ?? restRowsResponse(req, mine[accountId] ? [{ role: mine[accountId] }] : []);
    return json(companies.filter((c) => mine[c.id]).map((c) => ({ corporate_account_id: c.id, corporate_accounts: c })));
  });
  await signIn(ANA);
});

/** Another person signs in on this phone, or the first one does. */
async function signIn(person: { id: string }) {
  await act(async () => {
    await backend.signIn(person);
    useAuthStore.setState({ user: { id: person.id } as never });
  });
}

/** An answer that arrives when the test says. */
function late<T = Response>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { release = resolve; });
  return { promise, release: async (value: T) => { await act(async () => { release(value); }); await flush(); } };
}

const follows = (first: Node, second: Node) => !!(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
const SOMEBODY = /^((Trigal|Luz) \d{3}|Ana Pérez|Beto Díaz|Nora Gil|Quien se fue)$/;
const STAFF = new RegExp(`^${rider('corporate.employees_section')}( \\(\\d+\\))?$`);
const adminButton = () => queryAllButtons(rider('corporate.policies_section'));

/** The part of the page of one company: from its name to the name of the next one. */
function card(of: Company) {
  const title = () => getByText(of.name);
  const within = <T extends HTMLElement>(all: T[]) => {
    const next = companies.map((c) => queryAllByText(c.name)[0]).filter((el) => el && follows(title(), el))
      .sort((a, b) => (follows(a!, b!) ? -1 : 1))[0];
    return all.filter((el) => follows(title(), el) && (!next || follows(el, next)));
  };
  const toggle = () => within(queryAllButtons(STAFF))[0]!;
  return {
    toggle,
    title: () => toggle().textContent,
    names: () => within(queryAllByText(SOMEBODY)).map((el) => el.textContent),
    has: (text: string) => within(queryAllByText(text)).length > 0,
    button: (name: string) => within(queryAllButtons(name))[0],
    open: async () => { await press(toggle()); },
    press: async (name: string) => press(await waitFor(() => {
      const found = within(queryAllButtons(name))[0];
      expect(found, name).toBeDefined();
      return found!;
    })),
    /** Taps the cross of a person, and gives the answers the question offers. */
    askToRemove: async (name: string) => {
      const row = within(queryAllByText(name))[0]!;
      const cross = within(queryAllButtons(rider('corporate.remove_employee_title'))).filter((b) => follows(row, b))[0]!;
      await press(cross);
      const [, message, answers] = vi.mocked(Alert.alert).mock.calls.at(-1)!;
      expect(message).toBe(rider('corporate.remove_employee_confirm', { name }));
      return answers!;
    },
  };
}
const sayYes = async (answers: Awaited<ReturnType<ReturnType<typeof card>['askToRemove']>>) => {
  await act(async () => { void answers.find((a) => a.style === 'destructive')!.onPress!(); });
  await flush();
};
const remove = async (from: Company, name: string) => sayYes(await card(from).askToRemove(name));

const ADD = rider('corporate.add_employee');
const MORE = rider('corporate.employees_more');
const titleOf = (total: number) => rider('corporate.employees_count', { total });
const NOBODY = rider('corporate.no_employees');

/** A sheet that was closed leaves when its animation ends, and jsdom runs none. */
async function endAnimations() {
  await act(async () => {
    document.querySelectorAll('[aria-modal="true"]').forEach((content) => {
      for (let el = content.parentElement; el && el !== document.body; el = el.parentElement) {
        for (const type of ['animationend', 'webkitAnimationEnd']) el.dispatchEvent(new Event(type, { bubbles: true }));
      }
    });
  });
}
/** The sheet to add somebody, if it is open. */
const form = {
  phone: () => document.querySelector<HTMLInputElement>('[aria-modal="true"] input'),
  pickAdmin: () => press(Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"] [role="radio"]'))
    .find((el) => el.textContent === rider('corporate.role_admin'))!),
  send: () => press(Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"] [role="button"], [aria-modal="true"] button'))
    .find((el) => el.textContent === ADD)!),
  close: async () => { await press(document.querySelector<HTMLElement>(`[aria-modal="true"] [aria-label="${tr('close')}"]`)!); await endAnimations(); },
};
/** Who was sent to the server to be added, to which company and as what. */
const sent = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/corporate_employees')).map((r) => r.body);
async function addNora(to: Company) {
  await card(to).press(ADD);
  await typeInto(form.phone()!, '55512345');
  await form.send();
}

async function open(...expanded: Company[]) {
  await renderScreen(CorporateProfileScreen);
  await waitFor(() => { for (const c of companies.filter((x) => roles[ANA.id]![x.id])) getByText(c.name); });
  await flush();
  for (const c of expanded) await card(c).open();
}

describe('a person with two companies', () => {
  it('never sees the staff of A under B, also when A answers last', async () => {
    const first = late();
    staffAnswer = (_req, accountId) => (accountId === A.id ? first.promise : undefined);
    await open(A, B);
    await waitFor(() => expect(card(B).names()).toEqual(['Luz 001', 'Ana Pérez']));
    await first.release(json(people[A.id]));
    expect(card(B).names()).toEqual(['Luz 001', 'Ana Pérez']);
    expect(screenText()).not.toContain('Trigal 001');
  });

  it('keeps the newest answer of A when an older one arrives after it', async () => {
    const first = late();
    const before = json([...people[A.id]!], { headers: { 'Content-Range': '0-2/3' } });
    let asked = 0;
    staffAnswer = () => (++asked === 1 ? first.promise : undefined);
    await open(A);
    await card(A).open(); // closes it
    people[A.id]![0]!.is_active = false;
    await card(A).open();
    await waitFor(() => expect(card(A).names()).toEqual(['Trigal 002', 'Ana Pérez']));
    await first.release(before);
    expect(card(A).names()).toEqual(['Trigal 002', 'Ana Pérez']);
  });

  it('nor does an older failure take away what was read after it', async () => {
    const first = late();
    let asked = 0;
    staffAnswer = () => (++asked === 1 ? first.promise : undefined);
    await open(A);
    await card(A).open(); // closes it
    await card(A).open();
    await waitFor(() => expect(card(A).names()).toHaveLength(3));
    await first.release(refused());
    expect(card(A).names()).toHaveLength(3);
    expect(card(A).has(rider('corporate.employees_error'))).toBe(false);
  });

  it('nor does a "Ver más" of before A was closed bring back somebody who left meanwhile', async () => {
    people[A.id] = staff('Trigal', 30);
    await open(A);
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    const slow = late();
    const before = pageOf({ path: '/?is_active=eq.true&limit=40', headers: { prefer: 'count=exact' } } as unknown as FakeRequest, people[A.id]!);
    let asked = 0;
    staffAnswer = () => (++asked === 1 ? slow.promise : undefined);
    await card(A).press(MORE);
    await card(A).open(); // closes it
    people[A.id]![0]!.is_active = false;
    await card(A).open();
    await waitFor(() => expect(card(A).title()).toBe(titleOf(29)));
    await slow.release(before);
    expect(card(A).names()).not.toContain('Trigal 001');
    expect(card(A).title()).toBe(titleOf(29));
  });

  it('adds to A without touching the list or the form of B, and A has the person when it is opened again', async () => {
    const lookup = late();
    backend.onPath('/rest/v1/rpc/find_user_by_phone', () => lookup.promise.then((r) => r.clone()));
    await open(A);
    await addNora(A);
    await form.close();
    await card(B).open();
    await waitFor(() => expect(card(B).names()).toEqual(['Luz 001', 'Ana Pérez']));
    await card(B).press(ADD);
    expect(form.phone()!.value).toBe('');
    await typeInto(form.phone()!, '53334444');
    await form.pickAdmin();

    await lookup.release(json([NORA]));
    await waitFor(() => expect(people[A.id]!.map((p) => p.full_name)).toContain('Nora Gil'));
    await flush();
    expect(card(B).names()).toEqual(['Luz 001', 'Ana Pérez']);
    expect(form.phone()!.value).toBe('53334444');
    // What was chosen in each form is what each company gets.
    await form.send();
    await waitFor(() => expect(sent()).toMatchObject([
      { corporate_account_id: A.id, role: 'employee' },
      { corporate_account_id: B.id, role: 'admin' },
    ]));
    await waitFor(() => expect(card(B).names()[0]).toBe('Nora Gil'));
    await card(A).open();
    await waitFor(() => expect(card(A).names()[0]).toBe('Nora Gil'));
  });

  it('an add of A that fails while B is open says which company it was', async () => {
    const lookup = late();
    backend.onPath('/rest/v1/rpc/find_user_by_phone', () => lookup.promise);
    await open(A);
    await addNora(A);
    await form.close();
    await card(B).open();
    await lookup.release(json([]));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith(A.name, rider('corporate.employee_not_found')));
  });

  it('removes from A without touching B, also when the answer of A is late', async () => {
    // Trigal 001 works in both.
    people[B.id]!.push({ ...people[A.id]![0]!, id: uuid(5_000), created_at: '2026-12-01T00:00:00.000Z' });
    const answer = late<void>();
    removeAnswer = () => answer.promise;
    await open(A);
    await waitFor(() => expect(card(A).names()).toHaveLength(3));
    await remove(A, 'Trigal 001');
    await card(B).open();
    await waitFor(() => expect(card(B).names()).toEqual(['Trigal 001', 'Luz 001', 'Ana Pérez']));
    await answer.release();
    await waitFor(() => expect(people[A.id]![0]!.is_active).toBe(false));
    await flush();
    expect(card(B).names()).toEqual(['Trigal 001', 'Luz 001', 'Ana Pérez']);
    await card(A).open();
    await waitFor(() => expect(card(A).names()).toEqual(['Trigal 002', 'Ana Pérez']));
  });

  it('a second form of A is not closed by the answer of the first one', async () => {
    const lookup = late();
    backend.onPath('/rest/v1/rpc/find_user_by_phone', () => lookup.promise);
    await open(A);
    await addNora(A);
    await form.close();
    await card(A).press(ADD);
    await typeInto(form.phone()!, '53334444');
    await lookup.release(json([NORA]));
    await waitFor(() => expect(card(A).names()[0]).toBe('Nora Gil'));
    await endAnimations();
    expect(form.phone()?.value).toBe('53334444');
  });
});

describe('another person signs in on this phone', () => {
  beforeEach(() => {
    roles[BETO.id] = { [A.id]: 'employee' };
    people[A.id]!.push({ ...people[A.id]![1]!, id: uuid(8_000), user_id: BETO.id, full_name: 'Beto Díaz' });
  });

  it('and does not get the staff that Ana asked for', async () => {
    const first = late();
    staffAnswer = (req) => (caller(req) === ANA.id ? first.promise : undefined);
    await open(A);
    await signIn(BETO);
    await waitFor(() => expect(screenText()).not.toContain(B.name));
    await first.release(json(people[A.id]));
    expect(screenText()).not.toContain('Trigal 001');
    expect(screenText()).not.toContain('Ana Pérez');
  });

  it('nor her role: he never manages the company, not even while his own role is on its way', async () => {
    const his = late();
    roleAnswer = (req) => (caller(req) === BETO.id ? his.promise : undefined);
    await open();
    await waitFor(() => expect(adminButton()).toHaveLength(2));
    await signIn(BETO);
    await waitFor(() => { getByText(A.name); expect(screenText()).not.toContain(B.name); });
    expect(adminButton()).toHaveLength(0);
    await his.release(json({ role: 'employee' }));
    expect(adminButton()).toHaveLength(0);
  });

  it('nor a role of hers that arrives late', async () => {
    const hers = late();
    // She asked for two companies: each request reads its own answer.
    roleAnswer = (req) => (caller(req) === ANA.id ? hers.promise.then((r) => r.clone()) : undefined);
    await open();
    await signIn(BETO);
    await waitFor(() => { getByText(A.name); expect(screenText()).not.toContain(B.name); });
    await hers.release(json({ role: 'admin' }));
    expect(adminButton()).toHaveLength(0);
  });

  it('nor the phone and the role she was typing, and neither does she when she comes back', async () => {
    await open(A);
    await card(A).press(ADD);
    await typeInto(form.phone()!, '55512345');
    await form.pickAdmin();
    await signIn(BETO);
    await waitFor(() => expect(screenText()).not.toContain(B.name));
    await endAnimations();
    expect(form.phone()).toBeNull();

    await signIn(ANA);
    await waitFor(() => getByText(B.name));
    await endAnimations();
    expect(form.phone()).toBeNull();
    if (!card(A).button(ADD)) await card(A).open();
    await card(A).press(ADD);
    expect(form.phone()!.value).toBe('');
    await typeInto(form.phone()!, '55512345');
    await form.send();
    await waitFor(() => expect(sent()).toMatchObject([{ corporate_account_id: A.id, role: 'employee' }]));
  });

  it('and nothing that Ana left half done is done, or told to him', async () => {
    const lookup = late();
    backend.onPath('/rest/v1/rpc/find_user_by_phone', () => lookup.promise);
    await open(A);
    await waitFor(() => expect(card(A).names()).toContain('Trigal 001'));
    const answers = await card(A).askToRemove('Trigal 001');
    await addNora(A);
    await signIn(BETO);
    await waitFor(() => expect(screenText()).not.toContain(B.name));
    vi.mocked(Alert.alert).mockClear();
    // The question she left open, answered now.
    await sayYes(answers);
    expect(backend.requests.filter((r) => r.method === 'PATCH')).toHaveLength(0);
    await lookup.release(json([]));
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

it('who stopped managing the company is an employee from then on, also when an older answer about their role arrives last', async () => {
  companies = [A];
  await open();
  await waitFor(() => expect(adminButton()).toHaveLength(1));
  const older = late();
  let asked = 0;
  roleAnswer = () => (++asked === 1 ? older.promise : undefined);
  // The app comes back to the front, twice.
  await signIn(ANA);
  await waitFor(() => expect(asked).toBe(1));
  roles[ANA.id]![A.id] = 'employee';
  await signIn(ANA);
  await waitFor(() => expect(adminButton()).toHaveLength(0));
  await older.release(json({ role: 'admin' }));
  expect(adminButton()).toHaveLength(0);
});

it('what one person sent to add somebody is not written by the next one, who manages the company too', async () => {
  roles[BETO.id] = { [A.id]: 'admin' };
  const lookup = late();
  backend.onPath('/rest/v1/rpc/find_user_by_phone', () => lookup.promise);
  await open(A);
  await addNora(A);
  await signIn(BETO);
  await waitFor(() => expect(screenText()).not.toContain(B.name));
  await lookup.release(json([NORA]));
  await flush();
  expect(sent()).toEqual([]);
  expect(people[A.id]!.map((p) => p.full_name)).not.toContain('Nora Gil');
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
    await open(A);
    const all = people[A.id]!.filter((p) => p.is_active).map((p) => p.full_name);
    await waitFor(() => expect(card(A).names()).toEqual(all.slice(0, first)));
    expect(card(A).title()).toBe(titleOf(count));
    for (let shown = first; shown < count;) {
      await card(A).press(MORE);
      shown = Math.min(count, shown + 20);
      await waitFor(() => expect(card(A).names()).toEqual(all.slice(0, shown)));
    }
    expect(card(A).button(MORE)).toBeUndefined();
    expect(card(A).title()).toBe(titleOf(count));
  });

  it('after a removal nobody of the next part is skipped, and the count goes down', async () => {
    people[A.id] = staff('Trigal', 21);
    await open(A);
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    await remove(A, 'Trigal 002');
    await waitFor(() => expect(card(A).title()).toBe(titleOf(20)));
    expect(card(A).names()).not.toContain('Trigal 002');
    await card(A).press(MORE);
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    expect(card(A).names()).toContain('Ana Pérez');
    expect(card(A).names()).not.toContain('Trigal 002');
    expect(card(A).button(MORE)).toBeUndefined();
  });

  it('a longer list asked before a removal does not bring the person back', async () => {
    people[A.id] = staff('Trigal', 30);
    await open(A);
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    const before = pageOf({ path: '/?is_active=eq.true&limit=40', headers: { prefer: 'count=exact' } } as unknown as FakeRequest, people[A.id]!);
    const slow = late();
    let held = false;
    staffAnswer = () => {
      if (held) return undefined;
      held = true;
      return slow.promise;
    };
    await card(A).press(MORE);
    await remove(A, 'Trigal 003');
    await waitFor(() => expect(card(A).names()).not.toContain('Trigal 003'));
    await slow.release(before);
    await waitFor(() => expect(card(A).names()).toHaveLength(29));
    expect(card(A).names()).not.toContain('Trigal 003');
    expect(card(A).title()).toBe(titleOf(29));
  });

  it('is never "No hay empleados" while there are more to bring', async () => {
    people[A.id] = staff('Trigal', 21);
    await open(A);
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    for (const name of card(A).names()) {
      await remove(A, name!);
      await waitFor(() => expect(card(A).names()).not.toContain(name));
    }
    expect(card(A).title()).toBe(titleOf(1));
    expect(screenText()).not.toContain(NOBODY);
    await card(A).press(MORE);
    await waitFor(() => expect(card(A).names()).toEqual(['Ana Pérez']));
  });

  it('somebody who comes back is on top, although the server lists them last, and counts once', async () => {
    people[A.id] = staff('Trigal', 50);
    people[A.id]!.push(formerNora());
    await open(A);
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    await addNora(A);
    await waitFor(() => expect(card(A).names()[0]).toBe('Nora Gil'));
    expect(card(A).title()).toBe(titleOf(51));
    await card(A).press(MORE);
    await waitFor(() => expect(card(A).names()).toHaveLength(42));
    expect(card(A).names()[0]).toBe('Nora Gil');
    await card(A).press(MORE);
    await waitFor(() => expect(card(A).names()).toHaveLength(51));
    expect(card(A).names().filter((name) => name === 'Nora Gil')).toHaveLength(1);
    expect(card(A).button(MORE)).toBeUndefined();
  });

  it('somebody who comes back while the list is still being read is on top too', async () => {
    people[A.id] = [...staff('Trigal', 30), formerNora()];
    const slow = late();
    let asked = 0;
    staffAnswer = () => (++asked === 1 ? slow.promise : undefined);
    await open(A);
    await addNora(A);
    await waitFor(() => expect(card(A).names()).toHaveLength(21));
    expect(card(A).names()[0]).toBe('Nora Gil');
    expect(card(A).title()).toBe(titleOf(31));
  });

  it('counts somebody once when the list was read again before the answer of the add', async () => {
    people[A.id] = [...staff('Trigal', 30), formerNora()];
    const answer = late<void>();
    addAnswer = () => answer.promise;
    await open(A);
    await addNora(A);
    await form.close();
    await card(A).open(); // closes it
    await card(A).open();
    await waitFor(() => expect(card(A).title()).toBe(titleOf(31)));
    await answer.release();
    await waitFor(() => expect(card(A).names()[0]).toBe('Nora Gil'));
    expect(card(A).title()).toBe(titleOf(31));
    expect(card(A).names()).toHaveLength(21);
  });

  it('a removal that is answered after "Ver más" keeps how much of the list was open', async () => {
    people[A.id] = staff('Trigal', 45);
    const answer = late<void>();
    removeAnswer = () => answer.promise;
    await open(A);
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    await remove(A, 'Trigal 003');
    await card(A).press(MORE);
    await waitFor(() => expect(card(A).names()).toHaveLength(40));
    await answer.release();
    await waitFor(() => expect(card(A).title()).toBe(titleOf(44)));
    expect(card(A).names()).toHaveLength(39);
    expect(card(A).names()).not.toContain('Trigal 003');
  });

  it('a person added while the list is still being read is in it', async () => {
    const slow = late();
    const before = json([...people[A.id]!], { headers: { 'Content-Range': '0-2/3' } });
    let asked = 0;
    staffAnswer = () => (++asked === 1 ? slow.promise : undefined);
    await open(A);
    await addNora(A);
    await waitFor(() => expect(card(A).names()).toEqual(['Nora Gil', 'Trigal 001', 'Trigal 002', 'Ana Pérez']));
    await slow.release(before);
    expect(card(A).names()).toContain('Nora Gil');
    expect(card(A).title()).toBe(titleOf(4));
  });
});

describe('the staff that could not be read', () => {
  const FAILED = rider('corporate.employees_error');

  it('says so, never "No hay empleados", and "Reintentar" brings it', async () => {
    staffAnswer = refused;
    await open(A);
    await waitFor(() => expect(card(A).has(FAILED)).toBe(true));
    expect(screenText()).not.toContain(NOBODY);
    expect(card(A).title()).toBe(rider('corporate.employees_section'));
    staffAnswer = () => undefined;
    await card(A).press(tr('retry'));
    await waitFor(() => expect(card(A).names()).toHaveLength(3));
    expect(card(A).has(FAILED)).toBe(false);
    expect(card(A).title()).toBe(titleOf(3));
  });

  it('the rest of the list: says so, keeps who is there, and the same button brings it', async () => {
    people[A.id] = staff('Trigal', 21);
    await open(A);
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    staffAnswer = refused;
    await card(A).press(MORE);
    await waitFor(() => expect(card(A).has(rider('corporate.employees_more_error'))).toBe(true));
    expect(card(A).names()).toHaveLength(20);
    staffAnswer = () => undefined;
    await card(A).press(MORE);
    await waitFor(() => expect(card(A).names()).toHaveLength(21));
    expect(card(A).has(rider('corporate.employees_more_error'))).toBe(false);
  });
});

describe('the role of the person', () => {
  const COMPANY_FAILED = rider('corporate.company_error');

  it('that could not be read: the company says so, never as if they were an employee, and "Reintentar" brings the rest', async () => {
    roleAnswer = refused;
    await open();
    await waitFor(() => expect(card(A).has(COMPANY_FAILED)).toBe(true));
    expect(card(B).has(COMPANY_FAILED)).toBe(true);
    roleAnswer = () => undefined;
    await card(A).press(tr('retry'));
    await waitFor(() => expect(adminButton()).toHaveLength(2));
    expect(queryAllByText(/50,000/)).toHaveLength(2);
    expect(screenText()).not.toContain(COMPANY_FAILED);
    await card(A).open();
    await waitFor(() => expect(card(A).title()).toBe(titleOf(3)));
  });

  it('who is no longer admin gets out of the error with "Reintentar", without the budget', async () => {
    await open();
    await waitFor(() => expect(adminButton()).toHaveLength(2));
    roles[ANA.id]![A.id] = 'employee';
    await card(A).open();
    await waitFor(() => expect(card(A).has(rider('corporate.employees_error'))).toBe(true));
    await card(A).press(tr('retry'));
    await waitFor(() => expect(card(A).names()).toEqual(['Ana Pérez']));
    expect(card(A).button(ADD)).toBeUndefined();
    expect(queryAllByText(/50,000/)).toHaveLength(1);
  });

  it('nor keeps the budget when the role cannot be read after the server refused the list', async () => {
    await open();
    await waitFor(() => expect(adminButton()).toHaveLength(2));
    roles[ANA.id]![A.id] = 'employee';
    await card(A).open();
    await waitFor(() => expect(card(A).has(rider('corporate.employees_error'))).toBe(true));
    roleAnswer = (_req, accountId) => (accountId === A.id ? refused() : undefined);
    await card(A).press(tr('retry'));
    await waitFor(() => expect(card(A).has(COMPANY_FAILED)).toBe(true));
    expect(queryAllByText(/50,000/)).toHaveLength(1);
    expect(adminButton()).toHaveLength(1);
  });

  it('nor stays with a "Ver más" that can only fail', async () => {
    people[A.id] = staff('Trigal', 21);
    await open(A);
    await waitFor(() => expect(card(A).names()).toHaveLength(20));
    roles[ANA.id]![A.id] = 'employee';
    await card(A).press(MORE);
    await waitFor(() => expect(card(A).has(rider('corporate.employees_more_error'))).toBe(true));
    await card(A).press(MORE);
    await waitFor(() => expect(card(A).names()).toEqual(['Ana Pérez']));
    expect(queryAllByText(/50,000/)).toHaveLength(1);
  });

  it('who no longer works in the company is never told that nobody does, and "Reintentar" takes it off the page', async () => {
    roles[ANA.id]![B.id] = 'employee';
    await open();
    await waitFor(() => expect(adminButton()).toHaveLength(1));
    for (const p of people[B.id]!) if (p.user_id === ANA.id) p.is_active = false;
    delete roles[ANA.id]![B.id];
    await card(B).open();
    await waitFor(() => expect(card(B).has(rider('corporate.employees_error'))).toBe(true));
    expect(screenText()).not.toContain(NOBODY);
    await card(B).press(tr('retry'));
    await waitFor(() => expect(screenText()).not.toContain(B.name));
    getByText(A.name);
  });

  it('the form of who stops managing the company does not come back on its own', async () => {
    companies = [A];
    await open(A);
    await card(A).press(ADD);
    await typeInto(form.phone()!, '55512345');
    // The app comes back to the front: they are an employee, and later admin again.
    roles[ANA.id]![A.id] = 'employee';
    await signIn(ANA);
    await waitFor(() => expect(adminButton()).toHaveLength(0));
    roles[ANA.id]![A.id] = 'admin';
    await signIn(ANA);
    await waitFor(() => expect(adminButton()).toHaveLength(1));
    await endAnimations();
    expect(form.phone()).toBeNull();
  });
});

describe('the budget of the company', () => {
  const BUDGET = rider('corporate.budget_remaining');

  it('is for its admin: a person who manages A and works in B reads only the one of A', async () => {
    roles[ANA.id]![B.id] = 'employee';
    await open(B);
    await waitFor(() => expect(card(B).names()).toEqual(['Ana Pérez']));
    expect(card(A).has('31,550 TriciCoin / 50,000 TriciCoin')).toBe(true);
    expect(card(A).has(BUDGET)).toBe(true);
    expect(card(B).has(BUDGET)).toBe(false);
    expect(card(B).has('31,550 TriciCoin / 50,000 TriciCoin')).toBe(false);
    expect(queryAllByText(/50,000/)).toHaveLength(1);
    // What somebody needs to know to ride stays.
    expect(card(B).has('1,250 TriciCoin')).toBe(true);
    expect(card(B).has('Moto')).toBe(true);
    expect(card(B).has('08:00 - 18:00')).toBe(true);
    // Their own row is not how many people work there.
    expect(card(B).title()).toBe(rider('corporate.employees_section'));
    expect(card(B).button(ADD)).toBeUndefined();
  });

  it('is not shown to somebody whose role could not be read', async () => {
    roleAnswer = refused;
    await open();
    await waitFor(() => expect(backend.requests.filter((r) => r.path.includes('select=role')).length).toBeGreaterThanOrEqual(2));
    await flush();
    expect(queryAllByText(/50,000/)).toHaveLength(0);
  });

  it('stays for the admin when a later read of their role fails', async () => {
    await open();
    await waitFor(() => expect(queryAllByText(/50,000/)).toHaveLength(2));
    roleAnswer = refused;
    const before = backend.requests.filter((r) => r.path.includes('select=role')).length;
    // The app comes back to the front, on a bad connection.
    await signIn(ANA);
    await waitFor(() => expect(backend.requests.filter((r) => r.path.includes('select=role')).length).toBeGreaterThan(before));
    await flush();
    expect(queryAllByText(/50,000/)).toHaveLength(2);
    expect(adminButton()).toHaveLength(2);
  });
});

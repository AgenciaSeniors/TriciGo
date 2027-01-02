// ============================================================
// /profile/fleet (TG-18): the fleet of drivers the app has had since TG-73,
// for who uses TriciGo from the web.
//
// The two cases found on 2026-12-21 (comment 14258 of TG-18) are here: another
// account that signs in saw the fleet of the one before, and two presses sent
// two requests, which is two companies.
//
// The backend is the fake Supabase over HTTP: fleetService, corporateService
// and the rules of @tricigo/utils/fleet are the real ones. It can also do what
// it was asked and lose the answer (`lost`).
//
// F01 to F10 are the findings of the cross-review of PR #2229, and R2 and R4 the
// ones of its second and fourth rounds: what the page confirms is what the
// server has. A request, and every change of the owner, are saved whole, once and in order (00885).
// ============================================================

import { act, type AnchorHTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { buildFleetRequest, createFleetRequestSubmission, webLocks } from '@tricigo/api';
import type { DriverFleet, FleetInviteSend, FleetMember, FleetMembership } from '@tricigo/types';
import { cleanupScreens, flush, getButton, getField, inAct, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { changeFleet, submitFleetRequest, type FleetTables } from '@tricigo/screen-test/fleetServer';
import { tr } from '@tricigo/screen-test/i18n';
import { removeWebLocks } from '@tricigo/screen-test/web-locks';

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => navigation, usePathname: () => '/profile/fleet' }));
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));

import FleetPage from '@/app/profile/fleet/page';
import ProfilePage from '@/app/profile/page';
import ProfileGuard from '@/app/profile/ProfileGuard';
import { requestStore } from '@/lib/corporateRequests';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANA = { id: uuid(1), phone: '+5355550101' };
/** Came in with Google: no phone in the account nor in the session. */
const BETO = { id: uuid(2) };
const ACCOUNT = uuid(900);
const FLEET = uuid(800);

interface Account { id: string; name: string; status: 'pending' | 'approved' | 'suspended' | 'rejected'; commission_percent: number | null; suspended_reason: string | null; created_by: string; created_at: string; [key: string]: unknown }

const account = (more: Partial<Account> = {}): Account => ({
  id: ACCOUNT, name: 'TaxiHabana', status: 'approved', commission_percent: 12, suspended_reason: null, created_by: ANA.id, created_at: '2026-12-01T12:00:00Z', ...more,
});
const fleetRow = (more: Partial<DriverFleet> = {}): DriverFleet => ({
  id: FLEET, corporate_account_id: ACCOUNT, name: 'TaxiHabana', city: 'La Habana', vehicle_count_estimate: 12, vehicle_types: ['moto_standard'],
  operating_zones: ['Vedado', 'Miramar'], estimated_rides_per_day_per_vehicle: 8, operating_hours_start: '06:00:00', operating_hours_end: '22:00:00',
  notes: 'Responsable: Ana', created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z', last_change: crypto.randomUUID(), ...more,
});
const driver = (n: number, name: string, more: Partial<FleetMember> = {}): FleetMember => ({
  id: uuid(n), fleet_id: FLEET, driver_id: null, driver_name: name, driver_phone: `+535555${String(n).padStart(4, '0')}`, driver_email: null,
  driver_license_number: null, driver_id_number: null, status: 'pending_review', license_doc_path: null, added_at: '2026-12-01T12:00:00Z',
  reviewed_at: null, reviewed_by: null, rejected_reason: null, signed_up_at: null, ...more,
});
const membership = (n: number, more: Partial<FleetMembership> = {}): FleetMembership => ({
  member_id: uuid(n), fleet_id: uuid(n + 1000), fleet_name: `Flota ${n}`, owner_label: 'Pedro G.', status: 'active', driver_name: 'Ana Pérez', driver_phone: ANA.phone, signed_up_at: null, ...more,
});

const SUBMIT = 'submit_fleet_request';
const CHANGE = 'change_fleet';
const text = (key: string, options?: Record<string, unknown>) => tr(`fleet.${key}`, { ns: 'web', ...options });
const page = (key: string, options?: Record<string, unknown>) => tr(`fleet_page.${key}`, { ns: 'web', ...options });
const sentUnread = () => tr('corporate_request.result_status_unavailable', { ns: 'web' });
const refresh = () => tr('corporate_request.result_refresh', { ns: 'web' });
const failed = () => json({ code: 'XX000', message: 'could not query the database for the schema cache' }, { status: 400 });

let backend: FakeSupabase;
let accounts: Account[];
let fleets: DriverFleet[];
let drivers: FleetMember[];
let sends: FleetInviteSend[];
let memberships: Record<string, FleetMembership[]>;
/** What a request gets instead of its answer: '<method> <table or function>'. */
let instead: Record<string, (req: FakeRequest) => Response | Promise<Response | undefined>>;
/** Answers that never arrive, by request: the server did it, and the page gets a 504. */
let lost: Record<string, number>;
/** The requests the server knows. */
let receipts: FleetTables['receipts'];
/** The tables above, for the two functions of 00885. */
const tables = {
  get companies() { return accounts; }, set companies(rows) { accounts = rows; },
  get fleets() { return fleets; }, set fleets(rows) { fleets = rows; },
  get drivers() { return drivers; }, set drivers(rows) { drivers = rows; },
  get receipts() { return receipts; },
} as unknown as FleetTables;

const arrives = (what: string, answer: Response) => {
  const left = lost[what] ?? 0;
  if (!left) return answer;
  lost[what] = left - 1;
  return json({ message: 'The upstream server is timing out' }, { status: 504 });
};
const query = (req: FakeRequest) => new URL(req.path, 'https://screen-test.invalid').searchParams;
const caller = (req: FakeRequest) => (JSON.parse(Buffer.from(req.headers['authorization']!.split('.')[1]!, 'base64url').toString()) as { sub: string }).sub;
const requests = (method: string, name: string) => backend.requests.filter((r) => r.method === method && new RegExp(`/${name}(\\?|$)`).test(r.path));

const changes = (kind: string) => requests('POST', CHANGE).filter((r) => (r.body as { p_kind: string }).p_kind === kind);

/** The eq. and in.() filters of PostgREST. */
function matching<T extends object>(req: FakeRequest, rows: T[]): T[] {
  return rows.filter((row) => [...query(req)].every(([column, filter]) => {
    if (!(column in row)) return true;
    const value = String((row as Record<string, unknown>)[column]);
    if (filter.startsWith('eq.')) return value === filter.slice(3);
    if (filter.startsWith('in.(')) return filter.slice(4, -1).split(',').map((v) => v.replace(/"/g, '')).includes(value);
    return true;
  }));
}

/** A table as PostgREST serves it. The page writes none: its two functions do (00885). */
function table(name: string, rows: () => object[]) {
  backend.onPath(`/rest/v1/${name}`, async (req) => {
    const other = await instead[`${req.method} ${name}`]?.(req);
    return other ?? (req.method === 'GET' ? restRowsResponse(req, matching(req, rows())) : failed());
  });
}

function rpc(name: string, answer: (req: FakeRequest) => unknown) {
  backend.onPath(`/rest/v1/rpc/${name}`, async (req) => {
    const other = await instead[`POST ${name}`]?.(req);
    if (other) return other;
    const said = answer(req);
    return arrives(`POST ${name}`, said instanceof Response ? said : json(said));
  });
}

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/profile/fleet');
  accounts = [];
  fleets = [];
  drivers = [];
  sends = [];
  memberships = {};
  instead = {};
  lost = {};
  receipts = new Map();
  window.localStorage.clear();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{ phone: query(req).get('id') === `eq.${ANA.id}` ? ANA.phone : null }]));
  table('corporate_accounts', () => accounts);
  table('driver_fleets', () => fleets);
  table('fleet_members', () => drivers);
  table('fleet_invite_sends', () => sends);
  rpc('get_my_fleet_memberships', (req) => memberships[caller(req)] ?? []);
  rpc(SUBMIT, (req) => submitFleetRequest(tables, caller(req), req.body));
  rpc(CHANGE, (req) => changeFleet(tables, caller(req), req.body));
  rpc('leave_fleet', (req) => {
    const left = (req.body as { p_member_id: string }).p_member_id;
    memberships = { ...memberships, [caller(req)]: (memberships[caller(req)] ?? []).filter((m) => m.member_id !== left) };
    return { success: true };
  });
  rpc('resend_fleet_invite', () => ({ success: true }));
  backend.onFunction('storage-upload', () => json({ ok: true }));
  await backend.signIn(ANA);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await i18n.changeLanguage('es');
});

/** An approved fleet of Ana with these drivers. */
function owns(list: FleetMember[] = [], of: Partial<Account> = {}) {
  accounts = [account(of)];
  fleets = [fleetRow()];
  drivers = list;
}

async function open(ready: string) {
  const page = await renderScreen(FleetPage);
  await waitFor(() => expect(screenText()).toContain(ready));
  return page;
}

const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const row = (name: string) => [...document.querySelectorAll('li')].find((li) => li.textContent!.includes(name))!;
const inRow = (name: string, label: string) => [...row(name).querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === label);
const tabComesBack = () => inAct(() => { document.dispatchEvent(new Event('visibilitychange')); });

async function pickPhoto(input: HTMLInputElement, file = new File(['photo'], 'licencia de Luis.png', { type: 'image/png' })) {
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await inAct(() => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await flush();
}

/** The answer of a dialog, in <body>. */
const inDialog = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="alertdialog"] button')].find((b) => b.textContent === label)!;

async function fillRequest() {
  await typeInto(field('fleet-request-name'), ' TaxiHabana ');
  await typeInto(field('fleet-request-city'), 'La Habana');
  await press(getButton(text('vehicle_type.moto_standard')));
  await typeInto(field('fleet-request-zones'), 'Vedado, Miramar');
  await typeInto(field('fleet-request-start'), '06:00');
  await typeInto(field('fleet-driver-0-name'), 'Luis Gómez');
  await typeInto(field('fleet-driver-0-phone'), '5123 4567');
}

const send = () => getButton(text('request_submit'));

describe('/profile/fleet, who sees what', () => {
  it('is in the profile menu', async () => {
    await renderScreen(ProfilePage);
    await waitFor(() => expect(document.querySelector('a[href="/profile/fleet"]')?.textContent).toBe(text('entry_title')));
  });

  it('without a session goes to the login, to come back, and reads nothing of fleets', async () => {
    await backend.client.auth.signOut();
    await renderScreen(() => <ProfileGuard><FleetPage /></ProfileGuard>);
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/login?return=/profile/fleet'));
    expect(screenText()).not.toContain(text('entry_title'));
    expect(backend.requests.filter((r) => /fleet|corporate/.test(r.path))).toEqual([]);
  });

  it('offers the request to who has no fleet, and never says it is loading for ever', async () => {
    await open(text('request_intro'));
    expect(screenText()).toContain(text('request_drivers', { total: 1 }));
    // Ana has a phone: it is the contact, and the form does not ask for it.
    expect(field('fleet-request-phone')).toBeNull();
  });

  it.each([
    ['the owned fleet', 'GET corporate_accounts'],
    ['the fleets one drives for', 'POST get_my_fleet_memberships'],
  ])('a failed read of %s is an error with Reintentar, never "no fleet"', async (_what, request) => {
    instead[request] = failed;
    await open(text('load_error_title'));
    expect(screenText()).not.toContain(text('request_intro'));
    expect(screenText()).not.toMatch(/schema cache/);

    delete instead[request];
    await press(getButton(tr('retry')));
    await waitFor(() => expect(screenText()).toContain(text('request_intro')));
    expect(screenText()).not.toContain(text('load_error_title'));
  });

  it('the owner still sees the fleet when the other read failed', async () => {
    owns([driver(11, 'Luis Gómez')]);
    instead['POST get_my_fleet_memberships'] = failed;
    await open('Luis Gómez');
    expect(screenText()).not.toContain(text('load_error_title'));
  });

  it('keeps the last thing it knew when a later read fails, and says so', async () => {
    owns([driver(11, 'Luis Gómez')]);
    await open('Luis Gómez');
    instead['GET corporate_accounts'] = failed;
    await tabComesBack();
    await waitFor(() => expect(screenText()).toContain(tr('business_shipments.stale', { ns: 'web' })));
    expect(screenText()).toContain('Luis Gómez');
  });

  it('with another account nothing of the one before is left, a late answer included', async () => {
    owns([driver(11, 'Luis Gómez')]);
    await open('Luis Gómez');

    // A read of Ana is on its way when Beto signs in.
    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    instead['GET driver_fleets'] = async () => { await held; return undefined; };
    await tabComesBack();
    await act(() => backend.signIn(BETO));
    await waitFor(() => expect(screenText()).toContain(text('request_intro')));
    expect(screenText()).not.toContain('Luis Gómez');

    await inAct(() => answer());
    await flush();
    expect(screenText()).not.toMatch(/Luis Gómez|TaxiHabana/);
    // Beto has no phone in the account: he is asked for one.
    await waitFor(() => expect(field('fleet-request-phone')).not.toBeNull());
  });

  it('what one account typed is not there for the next one', async () => {
    await open(text('request_intro'));
    await typeInto(field('fleet-request-name'), 'Flota de Ana');
    await act(() => backend.signIn(BETO));
    await waitFor(() => expect(field('fleet-request-phone')).not.toBeNull());
    expect(field('fleet-request-name').value).toBe('');
  });

  it('what one account opened or did is not there for the next one', async () => {
    memberships = { [ANA.id]: [membership(21), membership(22)], [BETO.id]: [membership(31)] };
    await open('Flota 21');
    await press(getButton(text('leave_fleet_for', { name: 'Flota 21' })));
    await press(inDialog(text('leave_fleet')));
    await waitFor(() => expect(screenText()).toContain(text('left_done')));
    await press(getButton(text('start_own_fleet')));
    await waitFor(() => expect(screenText()).toContain(text('request_intro')));

    await act(() => backend.signIn(BETO));
    await waitFor(() => expect(screenText()).toContain('Flota 31'));
    await waitFor(() => expect(queryAllButtons(text('start_own_fleet'))).toHaveLength(1));
    expect(screenText()).not.toContain(text('request_intro'));
  });
});

describe('/profile/fleet, the request', () => {
  it('sends the company, the fleet and its drivers, and then shows it in review', async () => {
    await open(text('request_intro'));
    expect(isDisabled(send())).toBe(true);
    await fillRequest();
    await press(send());
    await waitFor(() => expect(screenText()).toContain(text('status.pending')));

    expect(requests('POST', SUBMIT)[0]!.body).toMatchObject({ p_expected_user_id: ANA.id, p_company: { name: 'TaxiHabana', contact_phone: ANA.phone } });
    expect(fleets).toEqual([expect.objectContaining({
      corporate_account_id: accounts[0]!.id, name: 'TaxiHabana', city: 'La Habana', vehicle_types: ['moto_standard'], operating_zones: ['Vedado', 'Miramar'], operating_hours_start: '06:00',
    })]);
    // In E.164, or the driver who signs up with that number never joins the fleet.
    expect(drivers).toEqual([expect.objectContaining({ fleet_id: fleets[0]!.id, driver_name: 'Luis Gómez', driver_phone: '+5351234567' })]);
    expect(screenText()).toContain(text('owner_in_review'));
    expect(screenText()).toContain('Luis Gómez');
    expect(screenText()).not.toContain(text('request_intro'));
    // The form left with the focus in it.
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('two presses before the page answers are one request', async () => {
    await open(text('request_intro'));
    await fillRequest();
    const form = document.querySelector('form')!;
    await inAct(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await waitFor(() => expect(screenText()).toContain(text('status.pending')));
    expect(requests('POST', SUBMIT)).toHaveLength(1);
    expect(accounts).toHaveLength(1);
  });

  it('a failure keeps what was typed, saves nothing, and the next try sends it, also corrected', async () => {
    instead[`POST ${SUBMIT}`] = failed;
    await open(text('request_intro'));
    await fillRequest();
    await press(send());
    await waitFor(() => expect(screenText()).toContain(text('error_action_failed')));
    expect(screenText()).not.toMatch(/schema cache/);
    expect(field('fleet-driver-0-name').value).toBe('Luis Gómez');
    expect([accounts, fleets, drivers]).toEqual([[], [], []]);

    delete instead[`POST ${SUBMIT}`];
    await typeInto(field('fleet-request-name'), 'TaxiHabana Este');
    await typeInto(field('fleet-driver-0-name'), 'Luis Corregido');
    await press(send());
    await waitFor(() => expect(screenText()).toContain(text('status.pending')));
    expect([...accounts, ...fleets].map((kept) => kept.name)).toEqual(['TaxiHabana Este', 'TaxiHabana Este']);
    expect(drivers.map((d) => d.driver_name)).toEqual(['Luis Corregido']);
  });

  // F06: an empty answer does not say that there is no fleet, and neither does a failed one.
  it.each([
    ['empty', () => json([])],
    ['failed', failed],
  ])('after it was sent, an %s read only offers to read again', async (_what, answer) => {
    await open(text('request_intro'));
    await fillRequest();
    instead['GET corporate_accounts'] = answer;
    await press(send());
    await waitFor(() => expect(screenText()).toContain(sentUnread()));
    expect(screenText()).not.toContain(text('request_intro'));

    for (const again of [() => press(getButton(refresh())), tabComesBack]) {
      const reads = requests('GET', 'corporate_accounts').length;
      await again();
      await waitFor(() => expect(requests('GET', 'corporate_accounts').length).toBeGreaterThan(reads));
      await flush();
      expect(screenText()).toContain(sentUnread());
      expect(document.querySelector('form')).toBeNull();
    }

    delete instead['GET corporate_accounts'];
    await press(getButton(refresh()));
    await waitFor(() => expect(screenText()).toContain(text('owner_in_review')));
    expect(screenText()).not.toContain(sentUnread());
    expect(requests('POST', SUBMIT)).toHaveLength(1);
  });

  it('F02: while it is being sent a read leaves the form as it was, and nothing of it can be changed', async () => {
    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    instead[`POST ${SUBMIT}`] = async () => { await held; return undefined; };
    await open(text('request_intro'));
    await fillRequest();
    await press(getButton(text('add_driver')));
    await typeInto(field('fleet-driver-1-name'), 'Marta Ruiz');
    await typeInto(field('fleet-driver-1-phone'), '63334444');
    const typed = () => [...document.querySelectorAll('input')].map((input) => input.value);
    const before = typed();
    await press(send());
    await tabComesBack();
    await flush();
    expect(typed()).toEqual(before);
    for (const input of document.querySelectorAll<HTMLInputElement>('form input')) expect(input.readOnly, input.id).toBe(true);
    for (const button of [`${text('request_remove_driver')} 1`, text('add_driver'), page('discard')]) expect(isDisabled(getButton(button)), button).toBe(true);

    await inAct(() => answer());
    await waitFor(() => expect(screenText()).toContain(text('owner_in_review')));
    expect(drivers.map((d) => d.driver_name)).toEqual(['Luis Gómez', 'Marta Ruiz']);
  });

  it.each(['fleet-request-name', 'fleet-request-tax', 'fleet-driver-0-name'])('F02: a fleet that takes the person in does not take away what they wrote in %s', async (id) => {
    await open(text('request_intro'));
    await typeInto(field(id), 'TaxiHabana');
    memberships = { [ANA.id]: [membership(21)] };
    await tabComesBack();
    await waitFor(() => expect(screenText()).toContain('Flota 21'));
    expect(field(id).value).toBe('TaxiHabana');
    expect(queryAllButtons(text('start_own_fleet'))).toHaveLength(0);
  });

  it('F02: what was typed goes only when the person discards it, and then the page shows what the server has', async () => {
    lost[`POST ${SUBMIT}`] = 2;
    await open(text('request_intro'));
    expect(queryAllButtons(page('discard'))).toHaveLength(0);
    await fillRequest();
    await press(send());
    await waitFor(() => expect(screenText()).toContain(text('error_action_failed')));
    await tabComesBack();
    await flush();

    await press(getButton(page('discard')));
    await press(inDialog(tr('cancel')));
    expect(field('fleet-driver-0-name').value).toBe('Luis Gómez');
    await press(getButton(page('discard')));
    await press(inDialog(tr('offline_banner.discard')));
    await waitFor(() => expect(row('Luis Gómez')).toBeTruthy());
    expect(document.querySelector('form')).toBeNull();
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('F02: with a fleet sent from another tab it is not sent, and it says how to see that one', async () => {
    await open(text('request_intro'));
    await fillRequest();
    owns([driver(11, 'Raúl Soto')], { status: 'pending', commission_percent: null });
    await tabComesBack();
    await waitFor(() => expect(screenText()).toContain(page('already_owns', { name: 'TaxiHabana' })));
    expect(isDisabled(send())).toBe(true);
    await inAct(() => { document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush();
    expect(requests('POST', SUBMIT)).toHaveLength(0);
    expect(field('fleet-driver-0-name').value).toBe('Luis Gómez');

    await press(getButton(page('discard')));
    await press(inDialog(tr('offline_banner.discard')));
    await waitFor(() => expect(screenText()).toContain('Raúl Soto'));
  });

  it('F03: one answer that is lost is asked for again, and the person notices nothing', async () => {
    lost[`POST ${SUBMIT}`] = 1;
    await open(text('request_intro'));
    await fillRequest();
    await press(send());
    await waitFor(() => expect(screenText()).toContain(text('owner_in_review')));
    expect(requests('POST', SUBMIT)).toHaveLength(2);
    expect([accounts.length, fleets.length, drivers.length]).toEqual([1, 1, 1]);
  });

  it('F03: with both lost, the same request again is the one that arrived', async () => {
    lost[`POST ${SUBMIT}`] = 2;
    await open(text('request_intro'));
    await fillRequest();
    await press(send());
    await waitFor(() => expect(screenText()).toContain(text('error_action_failed')));
    await tabComesBack();
    await flush();
    await press(send());
    await waitFor(() => expect(screenText()).toContain(text('owner_in_review')));
    expect(document.querySelector('form')).toBeNull();
    expect([accounts.length, fleets.length, drivers.length]).toEqual([1, 1, 1]);
  });

  it('F03: and corrected it is not confirmed: what arrived stays, and the page says how to see it', async () => {
    lost[`POST ${SUBMIT}`] = 2;
    await open(text('request_intro'));
    await fillRequest();
    await press(send());
    await waitFor(() => expect(screenText()).toContain(text('error_action_failed')));
    await typeInto(field('fleet-driver-0-name'), 'Luis Corregido');
    await press(send());
    await waitFor(() => expect(screenText()).toContain(text('error_already_sent')));
    await waitFor(() => expect(screenText()).toContain(page('already_owns', { name: 'TaxiHabana' })));
    expect(drivers.map((d) => d.driver_name)).toEqual(['Luis Gómez']);
  });

  it('F03: a reload of the page shows the fleet that arrived', async () => {
    lost[`POST ${SUBMIT}`] = 2;
    const first = await open(text('request_intro'));
    await fillRequest();
    await press(send());
    await waitFor(() => expect(screenText()).toContain(text('error_action_failed')));
    await first.unmount();
    await open(text('owner_in_review'));
    expect(row('Luis Gómez')).toBeTruthy();
  });

  // R4, R1-01: having drivers was taken for having been sent, and this form wrote its city and its driver there.
  it('R4: a form that stayed open writes nothing over a fleet whose owner took its drivers out', async () => {
    await open(text('request_intro'));
    await fillRequest();
    const other = buildFleetRequest({
      ownerUserId: ANA.id, ownerPhone: ANA.phone, fleetName: 'TaxiHabana', taxId: '', city: 'La Habana', responsibleName: '', responsibleEmail: '',
      vehicleTypes: ['moto_standard'], vehicleCount: '', zones: '', hoursStart: '', hoursEnd: '', ridesPerDay: '',
      members: [{ driver_name: 'Marta Ruiz', driver_phone: '63334444' }],
    });
    await act(async () => { await createFleetRequestSubmission(requestStore, webLocks()).submit(other.account, other.fleet); });
    drivers = [];
    fleets = fleets.map((f) => ({ ...f, city: 'Matanzas' }));
    const before = structuredClone([accounts, fleets]);

    await press(send());
    await waitFor(() => expect(screenText()).toContain(text('error_already_sent')));
    expect([accounts, fleets]).toEqual(before);
    expect(drivers).toEqual([]);
  });

  it('F03: nor does a form that was open in another tab when the request was sent', async () => {
    await open(text('request_intro'));
    await fillRequest();
    // This tab has not read anything since: it still offers to send.
    const other = buildFleetRequest({
      ownerUserId: ANA.id, ownerPhone: ANA.phone, fleetName: 'TaxiHabana', taxId: '', city: 'La Habana', responsibleName: '', responsibleEmail: '',
      vehicleTypes: ['moto_standard'], vehicleCount: '', zones: '', hoursStart: '', hoursEnd: '', ridesPerDay: '',
      members: [{ driver_name: 'Marta Ruiz', driver_phone: '63334444' }],
    });
    await act(async () => { await createFleetRequestSubmission(requestStore, webLocks()).submit(other.account, other.fleet); });
    await press(send());
    // R2: the two requests are not mixed. What was typed here stays, and it says what there is.
    await waitFor(() => expect(screenText()).toContain(text('error_already_sent')));
    await waitFor(() => expect(screenText()).toContain(page('already_owns', { name: 'TaxiHabana' })));
    expect(field('fleet-driver-0-name').value).toBe('Luis Gómez');
    expect(accounts).toHaveLength(1);
    expect(fleets).toHaveLength(1);
    expect(fleets[0]).toMatchObject({ operating_zones: [] });
    expect(drivers.map((d) => d.driver_name)).toEqual(['Marta Ruiz']);

    // The first one that was sent whole does not take the id away from the rest.
    expect(window.localStorage.getItem(`tricigo:fleet-request:${ANA.id}`)).toContain('pending');
  });

  it.each([
    ['cannot keep the id', 'storage_failed', () => vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); })],
    ['has something that is not an id', 'storage_corrupt', () => window.localStorage.setItem(`tricigo:fleet-request:${ANA.id}`, 'nonsense')],
    ['cannot hold the other tabs', 'lock_unavailable', () => removeWebLocks()],
  ])('F03: a browser that %s sends nothing and says why', async (_what, key, breakIt) => {
    await open(text('request_intro'));
    await fillRequest();
    breakIt();
    await press(send());
    await waitFor(() => expect(screenText()).toContain(tr(`corporate_request.${key}`, { ns: 'web' })));
    expect(requests('POST', SUBMIT)).toHaveLength(0);
  });

  it('F03: after a rejection, the next one is another request', async () => {
    await open(text('request_intro'));
    await fillRequest();
    await press(send());
    await waitFor(() => expect(screenText()).toContain(text('owner_in_review')));
    accounts = accounts.map((a) => ({ ...a, status: 'rejected' as const, suspended_reason: 'Falta el NIT' }));
    await tabComesBack();
    await waitFor(() => expect(screenText()).toContain(text('rejected_reason', { reason: 'Falta el NIT' })));

    await fillRequest();
    await press(send());
    await waitFor(() => expect(screenText()).toContain(text('owner_in_review')));
    expect(accounts.map((a) => a.status)).toEqual(['pending', 'rejected']);
    expect(fleets).toHaveLength(2);
  });

  it('says under each field what is wrong and goes to the first one', async () => {
    await act(() => backend.signIn(BETO));
    await open(text('request_intro'));
    await waitFor(() => expect(field('fleet-request-phone')).not.toBeNull());
    await fillRequest();
    await typeInto(field('fleet-request-phone'), '1234');
    await typeInto(field('fleet-driver-0-phone'), '7 832 0000');
    await press(send());
    expect(document.activeElement).toBe(field('fleet-request-phone'));
    expect(document.getElementById('fleet-request-phone-error')!.textContent).toBe(text('request_owner_phone_invalid'));
    expect(document.getElementById('fleet-driver-0-phone-error')!.textContent).toBe(text('add_driver_phone_invalid'));
    expect(requests('POST', SUBMIT)).toHaveLength(0);

    await typeInto(field('fleet-driver-0-phone'), '51234567');
    expect(document.getElementById('fleet-driver-0-phone-error')).toBeNull();
  });

  it('is not sent for an account that is not the signed-in one any more', async () => {
    await open(text('request_intro'));
    await fillRequest();
    // Another tab signed in with another account, and this one has not heard of it yet.
    vi.spyOn(backend.client.auth, 'getSession').mockResolvedValue({ data: { session: { user: { id: BETO.id } } }, error: null } as never);
    await press(send());
    await waitFor(() => expect(screenText()).toContain(text('error_action_failed')));
    expect(requests('POST', SUBMIT)).toHaveLength(0);
  });

  it('the error of a driver stays with that driver when another one is taken out', async () => {
    await open(text('request_intro'));
    await fillRequest();
    await press(getButton(text('add_driver')));
    await typeInto(field('fleet-driver-1-name'), 'Marta Ruiz');
    await typeInto(field('fleet-driver-1-phone'), '12');
    await press(send());
    expect(document.getElementById('fleet-driver-1-phone-error')).not.toBeNull();
    await press(getButton(`${text('request_remove_driver')} 1`));
    expect(document.getElementById('fleet-driver-1-phone-error')!.textContent).toBe(text('add_driver_phone_invalid'));
  });

  it('takes several drivers, and one that is taken out leaves the others as they were', async () => {
    await open(text('request_intro'));
    await fillRequest();
    await press(getButton(text('add_driver')));
    expect(document.activeElement).toBe(field('fleet-driver-1-name'));
    await typeInto(field('fleet-driver-1-name'), 'Marta Ruiz');
    await typeInto(field('fleet-driver-1-phone'), '63334444');
    await press(getButton(`${text('request_remove_driver')} 1`));
    expect(field('fleet-driver-0-name')).toBeNull();
    await press(send());
    await waitFor(() => expect(drivers).toHaveLength(1));
    expect(drivers[0]).toMatchObject({ driver_name: 'Marta Ruiz', driver_phone: '+5363334444' });
  });

  it('a rejected request shows the reason and the form to send another one', async () => {
    owns([], { status: 'rejected', commission_percent: null, suspended_reason: 'Falta el NIT de la empresa' });
    await open(text('rejected_reason', { reason: 'Falta el NIT de la empresa' }));
    expect(screenText()).toContain(text('rejected_resubmit'));
    expect(screenText()).toContain(text('request_intro'));
    expect(queryAllButtons(text('add_driver'))).toHaveLength(1);
  });
});

describe('/profile/fleet, the drivers of its owner', () => {
  it('says the state of the fleet and of each driver, with the reason of a rejection', async () => {
    owns([
      driver(11, 'Luis Gómez', { status: 'active', driver_id: uuid(3) }),
      driver(12, 'Marta Ruiz', { status: 'rejected', rejected_reason: 'La licencia está vencida' }),
      driver(13, 'Raúl Soto', { status: 'approved' }),
      driver(14, 'Iris Díaz', { license_doc_path: 'fleet-docs/a/b/c.jpg' }),
    ]);
    await open('Luis Gómez');
    expect(screenText()).toContain(text('status.approved'));
    expect(screenText()).toContain('12%');
    expect(screenText()).toContain(text('members_registered', { active: 1, total: 4 }));
    expect(row('Luis Gómez').textContent).toContain(text('member_status.active'));
    expect(row('Marta Ruiz').textContent).toContain(text('rejected_reason', { reason: 'La licencia está vencida' }));
    expect(inRow('Marta Ruiz', text('action.reinvite_for', { name: 'Marta Ruiz' }))).toBeTruthy();
    expect(inRow('Raúl Soto', text('action.resend_for', { name: 'Raúl Soto' }))).toBeTruthy();
    expect(row('Iris Díaz').textContent).toContain(text('license_attached'));
    expect(inRow('Iris Díaz', text('action.upload_license_for', { name: 'Iris Díaz' }))).toBeTruthy();
    // A reviewed driver takes no other licence.
    expect(inRow('Raúl Soto', text('action.upload_license_for', { name: 'Raúl Soto' }))).toBeUndefined();
  });

  it('a suspended fleet says why, and takes no drivers nor changes', async () => {
    owns([driver(11, 'Luis Gómez')], { status: 'suspended', suspended_reason: 'Documentos vencidos' });
    await open(text('suspended_reason', { reason: 'Documentos vencidos' }));
    expect(queryAllButtons(text('add_driver'))).toHaveLength(0);
    expect(queryAllButtons(text('edit_fleet'))).toHaveLength(0);
  });

  it('with the invitations unread it offers no resend: nothing is claimed about them', async () => {
    owns([driver(13, 'Raúl Soto', { status: 'approved' })]);
    instead['GET fleet_invite_sends'] = failed;
    await open('Raúl Soto');
    expect(inRow('Raúl Soto', text('action.resend_for', { name: 'Raúl Soto' }))).toBeUndefined();
    expect(row('Raúl Soto').textContent).toContain(text('member_status.approved'));
  });

  // F10: PostgREST without the table, as it answers it (404) and as Postgres does.
  it.each(['42P01', 'PGRST205'])('with %s nobody knows what was sent, and it offers no resend either', async (code) => {
    owns([driver(13, 'Raúl Soto', { status: 'approved' })]);
    instead['GET fleet_invite_sends'] = () => json({ code, message: 'relation does not exist' }, { status: 404 });
    await open('Raúl Soto');
    expect(inRow('Raúl Soto', text('action.resend_for', { name: 'Raúl Soto' }))).toBeUndefined();

    // None was sent, and the server says so.
    delete instead['GET fleet_invite_sends'];
    await tabComesBack();
    await waitFor(() => expect(inRow('Raúl Soto', text('action.resend_for', { name: 'Raúl Soto' }))).toBeTruthy());
  });

  it('a fleet without drivers says so', async () => {
    owns();
    await open(text('members_empty'));
  });

  it('invites a driver with the photo of the licence', async () => {
    owns();
    await open(text('members_empty'));
    await press(getButton(text('add_driver')));
    expect(isDisabled(getButton(text('add_driver')))).toBe(true);
    await typeInto(field('fleet-new-driver-name'), 'Luis Gómez');
    await typeInto(field('fleet-new-driver-phone'), '51234567');
    await pickPhoto(document.querySelector('input[type="file"]')!);
    expect(screenText()).toContain(text('add_driver_license_change', { name: 'licencia de Luis.png' }));
    await press(getButton(text('add_driver')));
    await waitFor(() => expect(screenText()).toContain(text('add_driver_done')));

    expect(drivers[0]).toMatchObject({ fleet_id: FLEET, driver_name: 'Luis Gómez', driver_phone: '+5351234567', status: 'pending_review' });
    const sent = backend.calls('storage-upload')[0]!.body as FormData;
    expect(sent.get('bucket')).toBe('driver-documents');
    expect(sent.get('path')).toMatch(new RegExp(`^fleet-docs/${ACCOUNT}/${drivers[0]!.id}/\\d+-license\\.png$`));
    expect(drivers[0]!.license_doc_path).toBe(sent.get('path'));
    await waitFor(() => expect(row('Luis Gómez').textContent).toContain(text('license_attached')));
  });

  it('with the answer lost it is asked for again, and the driver is there once', async () => {
    owns();
    await open(text('members_empty'));
    await fillDriver();
    lost[`POST ${CHANGE}`] = 1;
    await press(getButton(text('add_driver')));
    await waitFor(() => expect(screenText()).toContain(text('add_driver_done')));
    await waitFor(() => expect(row('Luis Gómez')).toBeTruthy());
    expect(drivers).toHaveLength(1);
  });

  it('R2: one that had arrived, corrected and sent again with its photo, is the same driver', async () => {
    owns();
    await open(text('members_empty'));
    await fillDriver();
    lost[`POST ${CHANGE}`] = 2;
    // The list cannot be read either, so nobody sees that it arrived.
    instead['GET fleet_members'] = failed;
    await press(getButton(text('add_driver')));
    await waitFor(() => expect(screenText()).toContain(text('add_driver_failed')));
    delete instead['GET fleet_members'];
    expect(drivers.map((d) => d.driver_phone)).toEqual(['+5351234567']);
    await typeInto(field('fleet-new-driver-phone'), '52223344');
    await pickPhoto(document.querySelector('form input[type="file"]')!);
    await press(getButton(text('add_driver')));
    await waitFor(() => expect(screenText()).toContain(text('add_driver_done')));
    expect(drivers.map((d) => d.driver_phone)).toEqual(['+5352223344']);
    expect(drivers[0]!.license_doc_path).toContain(drivers[0]!.id);
  });

  it.each(['without a photo', 'with a photo'])('with both answers lost, the list tells that the driver was added, and the form closes (%s)', async (photo) => {
    owns();
    await open(text('members_empty'));
    await fillDriver();
    if (photo === 'with a photo') await pickPhoto(document.querySelector('form input[type="file"]')!);
    lost[`POST ${CHANGE}`] = 2;
    await press(getButton(text('add_driver')));
    await waitFor(() => expect(screenText()).toContain(text(photo === 'with a photo' ? 'add_driver_license_failed' : 'add_driver_done')));
    expect(field('fleet-new-driver-name')).toBeNull();
    expect(row('Luis Gómez')).toBeTruthy();
    expect(screenText()).not.toContain(text('add_driver_failed'));
  });

  it('who is written after the list shows the one before is another driver, never in their place', async () => {
    owns();
    await open(text('members_empty'));
    await fillDriver();
    lost[`POST ${CHANGE}`] = 2;
    instead['GET fleet_members'] = failed;
    await press(getButton(text('add_driver')));
    await waitFor(() => expect(screenText()).toContain(text('add_driver_failed')));
    await typeInto(field('fleet-new-driver-name'), 'Marta Ruiz');
    delete instead['GET fleet_members'];
    await tabComesBack();
    await waitFor(() => expect(row('Luis Gómez')).toBeTruthy());
    expect(field('fleet-new-driver-name').value).toBe('Marta Ruiz');
    await typeInto(field('fleet-new-driver-phone'), '63334444');
    await press(getButton(text('add_driver')));
    await waitFor(() => expect(screenText()).toContain(text('add_driver_done')));
    expect(drivers.map((d) => d.driver_name)).toEqual(['Luis Gómez', 'Marta Ruiz']);
  });

  it('R2: a correction that arrives after TriciGo reviewed the driver is said as such', async () => {
    owns();
    await open(text('members_empty'));
    await fillDriver();
    lost[`POST ${CHANGE}`] = 2;
    instead['GET fleet_members'] = failed;
    await press(getButton(text('add_driver')));
    await waitFor(() => expect(screenText()).toContain(text('add_driver_failed')));
    drivers = drivers.map((d) => ({ ...d, status: 'approved' as const }));
    await typeInto(field('fleet-new-driver-name'), 'Luis Corregido');
    await press(getButton(text('add_driver')));
    await waitFor(() => expect(screenText()).toContain(text('error_reviewed')));
    expect(drivers.map((d) => d.driver_name)).toEqual(['Luis Gómez']);
  });

  it('R2: inviting a rejected driver again changes nothing when it fails, and then it can be done', async () => {
    const marta = driver(12, 'Marta Ruiz', { status: 'rejected', rejected_reason: 'La licencia está vencida' });
    owns([marta]);
    await open('Marta Ruiz');
    instead[`POST ${CHANGE}`] = failed;
    const again = () => inRow('Marta Ruiz', text('action.reinvite_for', { name: 'Marta Ruiz' }))!;
    await press(again());
    await waitFor(() => expect(row('Marta Ruiz').textContent).toContain(text('error_action_failed')));
    expect(drivers).toEqual([marta]);

    delete instead[`POST ${CHANGE}`];
    await press(again());
    await waitFor(() => expect(row('Marta Ruiz').textContent).toContain(text('member_status.pending_review')));
    expect(document.querySelectorAll('li')).toHaveLength(1);
  });

  it('with an invitation that had arrived sent again, the list says that the number has a place', async () => {
    owns([driver(12, 'Marta Ruiz', { status: 'rejected' })]);
    await open('Marta Ruiz');
    lost[`POST ${CHANGE}`] = 2;
    // The list cannot be read either: the old row stays, with its button.
    instead['GET fleet_members'] = failed;
    await press(inRow('Marta Ruiz', text('action.reinvite_for', { name: 'Marta Ruiz' }))!);
    await waitFor(() => expect(row('Marta Ruiz').textContent).toContain(text('error_action_failed')));
    delete instead['GET fleet_members'];
    await press(inRow('Marta Ruiz', text('action.reinvite_for', { name: 'Marta Ruiz' }))!);
    await waitFor(() => expect(screenText()).toContain(text('add_driver_exists')));
    expect(row('Marta Ruiz').textContent).toContain(text('member_status.pending_review'));
    expect(drivers).toHaveLength(1);
  });

  it('with the answer of an invitation lost, the list says that the driver is in review', async () => {
    owns([driver(12, 'Marta Ruiz', { status: 'rejected', rejected_reason: 'La licencia está vencida' })]);
    await open('Marta Ruiz');
    lost[`POST ${CHANGE}`] = 1;
    await press(inRow('Marta Ruiz', text('action.reinvite_for', { name: 'Marta Ruiz' }))!);
    await waitFor(() => expect(row('Marta Ruiz').textContent).toContain(text('member_status.pending_review')));
    expect(inRow('Marta Ruiz', text('action.reinvite_for', { name: 'Marta Ruiz' }))).toBeUndefined();
  });

  it('a licence that did not upload leaves the driver in the list, and only the photo is sent again', async () => {
    owns();
    backend.onFunction('storage-upload', () => json({ error: 'upload_failed', reason: 'boom' }, { status: 500 }));
    await open(text('members_empty'));
    await press(getButton(text('add_driver')));
    await typeInto(field('fleet-new-driver-name'), 'Luis Gómez');
    await typeInto(field('fleet-new-driver-phone'), '51234567');
    await pickPhoto(document.querySelector('input[type="file"]')!);
    await press(getButton(text('add_driver')));
    await waitFor(() => expect(screenText()).toContain(text('add_driver_license_failed')));
    await waitFor(() => expect(row('Luis Gómez')).toBeTruthy());

    backend.onFunction('storage-upload', () => json({ ok: true }));
    await pickPhoto(row('Luis Gómez').querySelector('input[type="file"]')!);
    await waitFor(() => expect(row('Luis Gómez').textContent).toContain(text('license_done')));
    expect(row('Luis Gómez').textContent).toContain(text('license_attached'));
    expect(changes('invite')).toHaveLength(1);
  });

  async function fillDriver(name = 'Luis Gómez', phone = '51234567') {
    await press(getButton(text('add_driver')));
    await typeInto(field('fleet-new-driver-name'), name);
    await typeInto(field('fleet-new-driver-phone'), phone);
  }

  it('F07: a file that cannot be read takes the photo before it away, and a photo can be taken out', async () => {
    owns();
    await open(text('members_empty'));
    await fillDriver();
    const input = () => document.querySelector<HTMLInputElement>('form input[type="file"]')!;
    await pickPhoto(input());
    await pickPhoto(input(), new File(['x'], 'nota.txt', { type: 'text/plain' }));
    expect(screenText()).toContain(tr('account.photo_unreadable', { ns: 'web' }));
    expect(screenText()).not.toContain('licencia de Luis.png');
    expect(queryAllButtons(page('remove_photo'))).toHaveLength(0);

    await pickPhoto(input());
    const remove = getButton(page('remove_photo'));
    remove.focus();
    await press(remove);
    expect(screenText()).not.toContain('licencia de Luis.png');
    // The button left with the photo: the focus stays where the photo is picked.
    expect(document.activeElement!.contains(input())).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    await press(getButton(text('add_driver')));
    await waitFor(() => expect(screenText()).toContain(text('add_driver_done')));
    expect(backend.calls('storage-upload')).toHaveLength(0);
  });

  it('F08: taking one driver out does not lose the one that was just added', async () => {
    owns([driver(11, 'Raúl Soto')]);
    await open('Raúl Soto');
    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    await fillDriver();
    instead['GET fleet_members'] = async () => {
      delete instead['GET fleet_members'];
      await held;
      return undefined;
    };
    await press(getButton(text('add_driver')));
    await waitFor(() => expect(drivers).toHaveLength(2));
    await waitFor(() => expect(screenText()).toContain(text('add_driver_done')));
    expect(row('Luis Gómez')).toBeUndefined();

    await press(inRow('Raúl Soto', text('action.remove_for', { name: 'Raúl Soto' }))!);
    await press(inDialog(text('action.remove')));
    await waitFor(() => expect(screenText()).toContain(text('removed_done')));
    await inAct(() => answer());
    await waitFor(() => expect(row('Luis Gómez')).toBeTruthy());
    expect(row('Raúl Soto')).toBeUndefined();
    expect(screenText()).not.toContain(text('members_empty'));
  });

  it('F09: a driver reviewed while the photo went up is said as such, not to upload it from a row that cannot', async () => {
    owns();
    backend.onFunction('storage-upload', () => {
      drivers = drivers.map((d) => ({ ...d, status: 'approved' as const }));
      return json({ error: 'member_reviewed' }, { status: 409 });
    });
    await open(text('members_empty'));
    await fillDriver();
    await pickPhoto(document.querySelector('form input[type="file"]')!);
    await press(getButton(text('add_driver')));
    await waitFor(() => expect(screenText()).toContain(text('error_reviewed')));
    expect(screenText()).not.toContain(text('add_driver_license_failed'));
    await waitFor(() => expect(row('Luis Gómez').textContent).toContain(text('member_status.approved')));
    expect(row('Luis Gómez').querySelector('input[type="file"]')).toBeNull();
    expect(changes('invite')).toHaveLength(1);
  });

  // F04: 00600 answers OK and keeps the licence that was reviewed.
  it.each([
    ['none', null],
    ['another one', 'fleet-docs/a/b/before.jpg'],
  ])('a licence that arrives after the review is not said to be saved, with %s before', async (_what, before) => {
    owns([driver(11, 'Luis Gómez', { license_doc_path: before })]);
    backend.onFunction('storage-upload', () => {
      drivers = drivers.map((d) => ({ ...d, status: 'approved' as const }));
      return json({ ok: true });
    });
    await open('Luis Gómez');
    await pickPhoto(row('Luis Gómez').querySelector('input[type="file"]')!);
    await waitFor(() => expect(row('Luis Gómez').querySelector('[role="alert"]')?.textContent).toBe(text('error_reviewed')));
    expect(screenText()).not.toContain(text('license_done'));
    expect(row('Luis Gómez').textContent).toContain(text('member_status.approved'));
    expect(row('Luis Gómez').querySelector('input[type="file"]')).toBeNull();
    expect(drivers[0]!.license_doc_path).toBe(before);
  });

  it('a file that is not a photo is not sent', async () => {
    owns([driver(11, 'Luis Gómez')]);
    await open('Luis Gómez');
    await pickPhoto(row('Luis Gómez').querySelector('input[type="file"]')!, new File(['x'], 'nota.txt', { type: 'text/plain' }));
    expect(row('Luis Gómez').textContent).toContain(tr('account.photo_unreadable', { ns: 'web' }));
    expect(backend.calls('storage-upload')).toHaveLength(0);
  });

  it('a licence of a driver TriciGo already reviewed says so and reads the list again', async () => {
    owns([driver(11, 'Luis Gómez')]);
    backend.onFunction('storage-upload', () => json({ error: 'member_reviewed' }, { status: 409 }));
    await open('Luis Gómez');
    drivers = [{ ...drivers[0]!, status: 'approved' }];
    await pickPhoto(row('Luis Gómez').querySelector('input[type="file"]')!);
    await waitFor(() => expect(row('Luis Gómez').querySelector('[role="alert"]')?.textContent).toBe(text('error_reviewed')));
    expect(row('Luis Gómez').textContent).toContain(text('member_status.approved'));
    expect(drivers[0]!.license_doc_path).toBeNull();
  });

  it('a phone that is already in the fleet is not invited again', async () => {
    owns([driver(11, 'Luis Gómez', { driver_phone: '+5351234567' })]);
    await open('Luis Gómez');
    await press(getButton(text('add_driver')));
    await typeInto(field('fleet-new-driver-name'), 'Otro Nombre');
    await typeInto(field('fleet-new-driver-phone'), '5123 4567');
    await press(getButton(text('add_driver')));
    await waitFor(() => expect(screenText()).toContain(text('add_driver_exists')));
    expect(field('fleet-new-driver-name').value).toBe('Otro Nombre');
    expect(drivers).toHaveLength(1);
  });

  it('takes a driver out after asking, and keeps the focus in the list', async () => {
    owns([driver(11, 'Luis Gómez', { status: 'active' }), driver(12, 'Marta Ruiz')]);
    await open('Luis Gómez');
    await press(inRow('Luis Gómez', text('action.remove_for', { name: 'Luis Gómez' }))!);
    expect(screenText()).toContain(text('remove_confirm_body_active', { name: 'Luis Gómez' }));
    await press(inDialog(tr('cancel')));
    expect(changes('remove')).toHaveLength(0);

    await press(inRow('Luis Gómez', text('action.remove_for', { name: 'Luis Gómez' }))!);
    await press(inDialog(text('action.remove')));
    await waitFor(() => expect(screenText()).toContain(text('removed_done')));
    expect(row('Luis Gómez')).toBeUndefined();
    expect(drivers.map((d) => d.driver_name)).toEqual(['Marta Ruiz']);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement!.textContent).toContain(text('removed_done'));
  });

  it('a driver the server did not take out is said, never a silent success', async () => {
    owns([driver(11, 'Luis Gómez')]);
    instead[`POST ${CHANGE}`] = () => json({ error: 'gone' });
    await open('Luis Gómez');
    await press(inRow('Luis Gómez', text('action.remove_for', { name: 'Luis Gómez' }))!);
    await press(inDialog(text('action.remove')));
    await waitFor(() => expect(screenText()).toContain(text('error_not_removed')));
    expect(screenText()).not.toContain(text('removed_done'));
  });

  it('sends the invitation again, and says it when it is too soon', async () => {
    owns([driver(13, 'Raúl Soto', { status: 'approved' })]);
    await open('Raúl Soto');
    instead['POST resend_fleet_invite'] = () => json({ error: 'too_soon', retry_at: '2026-12-21T12:00:00Z' });
    await press(inRow('Raúl Soto', text('action.resend_for', { name: 'Raúl Soto' }))!);
    await waitFor(() => expect(row('Raúl Soto').textContent).toContain(text('error_too_soon')));

    delete instead['POST resend_fleet_invite'];
    await press(inRow('Raúl Soto', text('action.resend_for', { name: 'Raúl Soto' }))!);
    await waitFor(() => expect(row('Raúl Soto').textContent).toContain(text('resend_done', { name: 'Raúl Soto' })));
    expect(requests('POST', 'resend_fleet_invite')[1]!.body).toEqual({ p_member_id: uuid(13) });
  });

  it('invites a rejected driver again, who goes back to review', async () => {
    owns([driver(12, 'Marta Ruiz', { status: 'rejected', rejected_reason: 'La licencia está vencida' })]);
    await open('Marta Ruiz');
    await press(inRow('Marta Ruiz', text('action.reinvite_for', { name: 'Marta Ruiz' }))!);
    await waitFor(() => expect(screenText()).toContain(text('reinvite_done', { name: 'Marta Ruiz' })));
    expect(row('Marta Ruiz').textContent).toContain(text('member_status.pending_review'));
    expect(row('Marta Ruiz').textContent).not.toContain('vencida');
  });
});

describe('/profile/fleet, the data of the fleet', () => {
  it('starts from what the fleet has, and saves it', async () => {
    owns();
    await open(text('members_empty'));
    await press(getButton(text('edit_fleet')));
    expect(getField(text('request_zones'))).toHaveProperty('value', 'Vedado, Miramar');
    expect(field('fleet-edit-start').value).toBe('06:00');
    await typeInto(field('fleet-edit-name'), 'TaxiHabana Este');
    await typeInto(field('fleet-edit-count'), '20 motos');
    await press(getButton(text('edit_save')));
    await waitFor(() => expect(screenText()).toContain(text('edit_done')));
    expect(fleets[0]).toMatchObject({ name: 'TaxiHabana Este', vehicle_count_estimate: 20, city: 'La Habana' });
    expect(accounts[0]!.name).toBe('TaxiHabana Este');
    expect(document.querySelector('h2')!.textContent).toBe('TaxiHabana Este');
    expect(field('fleet-edit-name')).toBeNull();
  });

  it('says what is missing and what could not be saved, with what was typed still there', async () => {
    owns();
    await open(text('members_empty'));
    await press(getButton(text('edit_fleet')));
    await typeInto(field('fleet-edit-city'), ' ');
    await press(getButton(text('edit_save')));
    expect(document.getElementById('fleet-edit-city-error')!.textContent).toBe(text('edit_city_required'));
    expect(document.activeElement).toBe(field('fleet-edit-city'));
    expect(changes('details')).toHaveLength(0);

    await typeInto(field('fleet-edit-city'), 'Matanzas');
    instead[`POST ${CHANGE}`] = failed;
    await press(getButton(text('edit_save')));
    await waitFor(() => expect(screenText()).toContain(text('edit_failed')));
    // A read meanwhile does not write over it.
    await tabComesBack();
    await flush();
    expect(field('fleet-edit-city').value).toBe('Matanzas');
  });
});

// F05, and F01 of the second round: the name of the fleet and the one of its company were two writes.
describe('/profile/fleet, a new name is saved in both places or in none', () => {
  const rename = async (to: string) => {
    await typeInto(field('fleet-edit-name'), to);
    await press(getButton(text('edit_save')));
  };
  const names = () => [accounts[0]!.name, fleets[0]!.name];

  it.each(['failed', 'lost'].flatMap((how) => ['TaxiHabana Este', 'TaxiHabana', 'Otro'].map((then) => [how, then] as const)))(
    'with the first try %s, saving «%s» leaves it in both', async (how, then) => {
      owns();
      await open(text('members_empty'));
      await press(getButton(text('edit_fleet')));
      if (how === 'failed') instead[`POST ${CHANGE}`] = failed;
      else lost[`POST ${CHANGE}`] = 2;
      await rename('TaxiHabana Este');
      await waitFor(() => expect(screenText()).toContain(text('edit_failed')));
      expect(screenText()).not.toContain(text('edit_done'));

      delete instead[`POST ${CHANGE}`];
      await rename(then);
      await waitFor(() => expect(screenText()).toContain(text('edit_done')));
      expect(names()).toEqual([then, then]);
    });

  it('with the answer lost, the page shows the fleet as it is now, and the form what was typed', async () => {
    owns();
    await open(text('members_empty'));
    await press(getButton(text('edit_fleet')));
    lost[`POST ${CHANGE}`] = 2;
    await rename('TaxiHabana Este');
    await waitFor(() => expect(screenText()).toContain(text('edit_failed')));
    await waitFor(() => expect(document.querySelector('h2')!.textContent).toBe('TaxiHabana Este'));
    expect(field('fleet-edit-name').value).toBe('TaxiHabana Este');
  });
});

// Fifth round, R1-01, and the same for everything else the owner does.
describe('/profile/fleet, a change that arrives late', () => {
  const inList = (name: string, action: string) => press(inRow(name, text(`action.${action}_for`, { name }))!);
  const takeOut = async (name: string) => {
    await inList(name, 'remove');
    await press(inDialog(text('action.remove')));
  };
  const save = async (id: string, value: string) => {
    await typeInto(field(id), value);
    await press(getButton(text('edit_save')));
  };
  const says = (what: string) => waitFor(() => expect(screenText()).toContain(what));
  const photo = (name: string) => pickPhoto(row('Luis Gómez').querySelector('input[type="file"]')!, new File([name], `${name}.png`, { type: 'image/png' }));

  it.each<[string, FleetMember[], () => Promise<unknown>, () => Promise<unknown>]>([
    ['an invitation, after its correction', [driver(9, 'Raúl Soto')], async () => {
      await press(getButton(text('add_driver')));
      await typeInto(field('fleet-new-driver-name'), 'Luis Gómez');
      await typeInto(field('fleet-new-driver-phone'), '51234567');
      // The list cannot be read either, so the form stays to be corrected.
      instead['GET fleet_members'] = failed;
      await press(getButton(text('add_driver')));
      await says(text('add_driver_failed'));
      delete instead['GET fleet_members'];
    }, async () => {
      await typeInto(field('fleet-new-driver-name'), 'Rosa Díaz');
      await typeInto(field('fleet-new-driver-phone'), '52223333');
      await press(getButton(text('add_driver')));
      await says(text('add_driver_done'));
    }],
    ['an invitation made again, after the driver was taken out', [driver(12, 'Marta Ruiz', { status: 'rejected' })], async () => {
      await inList('Marta Ruiz', 'reinvite');
      await waitFor(() => expect(row('Marta Ruiz').textContent).toContain(text('member_status.pending_review')));
    }, async () => {
      await takeOut('Marta Ruiz');
      await says(text('removed_done'));
    }],
    ['the data of the fleet, after other data', [driver(9, 'Raúl Soto')], async () => {
      await press(getButton(text('edit_fleet')));
      await save('fleet-edit-city', 'Matanzas');
      await says(text('edit_failed'));
    }, async () => {
      await save('fleet-edit-city', 'Cienfuegos');
      await says(text('edit_done'));
    }],
    ['the photo of a licence, after another one', [driver(11, 'Luis Gómez')], async () => {
      await photo('uno');
      await says(text('error_license_failed'));
    }, async () => {
      await photo('dos');
      await says(text('license_done'));
    }],
  ])('%s, changes nothing', async (_what, list, first, then) => {
    owns(list);
    await open(list[0]!.driver_name);
    // The first copy is held up on its way. The service sends it again: that one arrives, and its answer does not.
    let late: unknown;
    instead[`POST ${CHANGE}`] = (req) => {
      late = req.body;
      delete instead[`POST ${CHANGE}`];
      return json({ message: 'The upstream server is timing out' }, { status: 504 });
    };
    lost[`POST ${CHANGE}`] = 1;
    await first();
    expect(requests('POST', CHANGE).map((r) => r.body)).toEqual([late, late]);

    await then();
    const now = structuredClone([accounts, fleets, drivers]);
    expect(changeFleet(tables, ANA.id, late)).toEqual({ error: 'changed', last_change: fleets[0]!.last_change });
    expect([accounts, fleets, drivers]).toEqual(now);
  });

  it('a form that stayed open takes what the phone changed, and keeps what was typed', async () => {
    owns();
    await open(text('members_empty'));
    await press(getButton(text('edit_fleet')));
    fleets = [fleetRow({ city: 'Matanzas' })];
    // Reading it again is not showing it in the form.
    await tabComesBack();
    await flush();
    expect(field('fleet-edit-city').value).toBe('La Habana');
    await save('fleet-edit-name', 'TaxiHabana Este');
    await says(text('error_changed'));
    expect(fleets[0]).toMatchObject({ name: 'TaxiHabana', city: 'Matanzas' });
    // Now the owner sees it.
    await waitFor(() => expect([field('fleet-edit-name').value, field('fleet-edit-city').value]).toEqual(['TaxiHabana Este', 'Matanzas']));
    await press(getButton(text('edit_save')));
    await says(text('edit_done'));
    expect(fleets[0]).toMatchObject({ name: 'TaxiHabana Este', city: 'Matanzas' });
  });

  it('and while the page cannot read it, pressing again writes nothing', async () => {
    owns();
    await open(text('members_empty'));
    await press(getButton(text('edit_fleet')));
    fleets = [fleetRow({ city: 'Matanzas' })];
    instead['GET driver_fleets'] = failed;
    await save('fleet-edit-name', 'TaxiHabana Este');
    for (const times of [1, 2]) {
      await waitFor(() => expect(changes('details')).toHaveLength(times));
      await says(text('error_changed'));
      if (times === 1) await press(getButton(text('edit_save')));
    }
    expect(fleets[0]).toMatchObject({ name: 'TaxiHabana', city: 'Matanzas' });
  });

  it('data that were saved are not put back by a form opened on what the page had before', async () => {
    owns();
    await open(text('members_empty'));
    await press(getButton(text('edit_fleet')));
    instead['GET driver_fleets'] = failed;
    await save('fleet-edit-city', 'Cienfuegos');
    await says(text('edit_done'));
    await press(getButton(text('edit_fleet')));
    expect(field('fleet-edit-city').value).toBe('La Habana');
    delete instead['GET driver_fleets'];
    await save('fleet-edit-name', 'TaxiHabana Este');
    await says(text('error_changed'));
    await waitFor(() => expect(field('fleet-edit-city').value).toBe('Cienfuegos'));
    await press(getButton(text('edit_save')));
    await says(text('edit_done'));
    expect(fleets[0]).toMatchObject({ name: 'TaxiHabana Este', city: 'Cienfuegos' });
  });

  it('a driver the phone changed is not taken out before the owner sees the list as it is', async () => {
    owns([driver(11, 'Luis Gómez')]);
    await open('Luis Gómez');
    drivers = [driver(11, 'Rosa Díaz')];
    fleets = [fleetRow()];
    await takeOut('Luis Gómez');
    await says(text('error_changed'));
    expect(row('Rosa Díaz')).toBeTruthy();
    await takeOut('Rosa Díaz');
    await says(text('removed_done'));
    expect(drivers).toEqual([]);
  });

  it('the photos of two drivers sent at once are both saved', async () => {
    owns([driver(11, 'Luis Gómez'), driver(12, 'Marta Ruiz')]);
    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    backend.onFunction('storage-upload', async () => { await held; return json({ ok: true }); });
    await open('Luis Gómez');
    for (const name of ['Luis Gómez', 'Marta Ruiz']) await pickPhoto(row(name).querySelector('input[type="file"]')!);
    expect(changes('license')).toHaveLength(0);
    await inAct(() => answer());
    await waitFor(() => expect(drivers.map((d) => d.license_doc_path !== null)).toEqual([true, true]));
    await waitFor(() => expect([...document.querySelectorAll('li')].filter((li) => li.textContent!.includes(text('license_done')))).toHaveLength(2));
  });
});

describe('/profile/fleet, an owner with two fleets (F01)', () => {
  const SECOND = { account: uuid(901), fleet: uuid(801) };

  /** Two requests in review: the newest shows. Then TriciGo approves the other one, and that one counts more. */
  function ownsTwo() {
    owns([driver(11, 'Luis Gómez')], { status: 'pending', commission_percent: null });
    accounts.push(account({ id: SECOND.account, name: 'Habana Motos', status: 'pending', commission_percent: null, created_at: '2026-11-01T12:00:00Z' }));
    fleets.push(fleetRow({ id: SECOND.fleet, corporate_account_id: SECOND.account, name: 'Habana Motos', city: 'Matanzas' }));
  }
  const approveTheOther = async () => {
    accounts = accounts.map((a) => (a.id === SECOND.account ? { ...a, status: 'approved' as const } : a));
    await tabComesBack();
    await waitFor(() => expect(document.querySelector('h2')!.textContent).toBe('Habana Motos'));
  };

  it('what was typed for one is never saved in the other', async () => {
    ownsTwo();
    await open('Luis Gómez');
    await press(getButton(text('edit_fleet')));
    await typeInto(field('fleet-edit-name'), 'TaxiHabana Este');
    await approveTheOther();

    expect(field('fleet-edit-name')).toBeNull();
    expect(screenText()).toContain(page('switched', { from: 'TaxiHabana', to: 'Habana Motos' }));
    await press(getButton(text('edit_fleet')));
    expect([field('fleet-edit-name').value, field('fleet-edit-city').value]).toEqual(['Habana Motos', 'Matanzas']);
    await press(getButton(text('edit_save')));
    await waitFor(() => expect(screenText()).toContain(text('edit_done')));
    expect(fleets.map((f) => [f.id, f.name, f.city])).toEqual([[FLEET, 'TaxiHabana', 'La Habana'], [SECOND.fleet, 'Habana Motos', 'Matanzas']]);
  });

  it('a driver written for one is never added to the other', async () => {
    ownsTwo();
    await open('Luis Gómez');
    await press(getButton(text('add_driver')));
    await typeInto(field('fleet-new-driver-name'), 'Marta Ruiz');
    await typeInto(field('fleet-new-driver-phone'), '63334444');
    await approveTheOther();
    expect(field('fleet-new-driver-name')).toBeNull();
    await press(getButton(text('add_driver')));
    expect(field('fleet-new-driver-name').value).toBe('');
    expect(changes('invite')).toHaveLength(0);
  });
});

describe('/profile/fleet, who drives for somebody else', () => {
  it('shows each fleet, leaves one after asking, and can set up a fleet of its own', async () => {
    memberships = { [ANA.id]: [membership(21), membership(22, { status: 'approved', fleet_name: null })] };
    await open('Flota 21');
    expect(screenText()).toContain(text('member_run_by', { owner: 'Pedro G.' }));
    // Without the name of the fleet, its owner says nothing either.
    expect(row(text('member_fleet_generic')).textContent).not.toContain('Pedro');
    expect(screenText()).not.toContain(text('request_intro'));

    await press(getButton(text('leave_fleet_for', { name: 'Flota 21' })));
    await press(inDialog(tr('cancel')));
    expect(requests('POST', 'leave_fleet')).toHaveLength(0);

    await press(getButton(text('leave_fleet_for', { name: 'Flota 21' })));
    await press(inDialog(text('leave_fleet')));
    await waitFor(() => expect(screenText()).toContain(text('left_done')));
    expect(requests('POST', 'leave_fleet')[0]!.body).toEqual({ p_member_id: uuid(21) });
    expect(screenText()).not.toContain('Flota 21');

    await press(getButton(text('start_own_fleet')));
    await waitFor(() => expect(screenText()).toContain(text('request_intro')));
  });

  it('a fleet that could not be left stays, and it says so', async () => {
    memberships = { [ANA.id]: [membership(21)] };
    instead['POST leave_fleet'] = () => json({ error: 'not_found' });
    await open('Flota 21');
    await press(getButton(text('leave_fleet_for', { name: 'Flota 21' })));
    await press(inDialog(text('leave_fleet')));
    await waitFor(() => expect(screenText()).toContain(text('error_leave_failed')));
    expect(screenText()).toContain('Flota 21');
  });

  it('with the answer lost, a fleet that was left goes, and nothing says that it could not be left', async () => {
    memberships = { [ANA.id]: [membership(21), membership(22)] };
    lost['POST leave_fleet'] = 1;
    await open('Flota 21');
    await press(getButton(text('leave_fleet_for', { name: 'Flota 21' })));
    await press(inDialog(text('leave_fleet')));
    await waitFor(() => expect(screenText()).not.toContain('Flota 21'));
    expect(screenText()).toContain('Flota 22');
    expect(screenText()).not.toContain(text('error_leave_failed'));
  });

  it('is in Portuguese when Portuguese is chosen', async () => {
    await i18n.changeLanguage('pt');
    owns([driver(12, 'Marta Ruiz', { status: 'rejected', rejected_reason: 'x' })]);
    await open('Frota de motoristas');
    await waitFor(() => expect(screenText()).toContain('Marta Ruiz'));
    expect(screenText()).not.toMatch(/Flota|Conductores|Rechazado|Agregar|Editar datos/);
  });
});

// ============================================================
// People come into a pilot business with an invitation (TG-444, 00842), on
// /profile/corporate: its admin invites a number, the person says yes or no.
//
// The backend is the fake Supabase over HTTP: the services are the real ones.
// ============================================================

import { act, type AnchorHTMLAttributes } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatPhoneForDisplay } from '@tricigo/utils';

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
const web = (key: string, options?: Record<string, unknown>) => tr(key, { ns: 'web', ...options });
const say = (key: string, options?: Record<string, unknown>) => web(`business_people.${key}`, options);

interface Company { id: string; name: string; [key: string]: unknown }
const company = (n: number, name: string): Company => ({
  id: uuid(900 + n), name, status: 'approved', created_by: ANA.id, is_fleet_owner: false,
  contact_phone: '+5355550122', contact_email: null, tax_id: null, suspended_reason: null, created_at: '2026-11-20T12:00:00Z',
  monthly_budget_trc: 0, per_ride_cap_trc: 0, current_month_spent: 0, allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
});
const A = company(1, 'Pizzería El Trigal');
const B = company(2, 'Farmacia La Luz');

interface Invitation { id: string; phone: string; role: string; status: string; created_at: string; expires_at: string }
const invitation = (n: number, over: Partial<Invitation> = {}): Invitation => ({
  id: uuid(2_000 + n), phone: `+535555${String(n).padStart(4, '0')}`, role: 'employee', status: 'pending',
  created_at: '2026-12-20T15:00:00Z', expires_at: '2026-12-27T15:00:00Z', ...over,
});
const shownPhone = (one: Invitation) => formatPhoneForDisplay(one.phone)!;

const refusal = (detail: string) => json({ code: 'P0001', message: 'La frase del servidor.', details: detail }, { status: 400 });

let backend: FakeSupabase;
let companies: Company[];
let pilots: string[];
/** The invitations of each company, and the ones for who is signed in. */
let sent: Record<string, Invitation[]>;
let mine: { id: string; business_name: string; invited_by: string | null; role: string; expires_at: string }[];
let staff: string[];

const args = (req: FakeRequest) => (req.method === 'GET'
  ? Object.fromEntries(new URL(req.path, 'https://screen-test.invalid').searchParams)
  : req.body) as Record<string, string>;
const asked = (name: string) => backend.requests.filter((req) => req.path.startsWith(`/rest/v1/rpc/${name}`));
const rpc = (name: string, answer: (req: FakeRequest) => Response | Promise<Response>) => backend.onPath(`/rest/v1/rpc/${name}`, answer);

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Element.prototype.scrollIntoView = vi.fn();
  navigation.params = new URLSearchParams();
  companies = [A];
  pilots = [A.id];
  sent = { [A.id]: [], [B.id]: [] };
  mine = [];
  staff = ['Ana Pérez'];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, []));
  backend.onPath('/rest/v1/corporate_employees', (req) => restRowsResponse(req, req.path.includes('corporate_account_id=eq.')
    ? [{ role: 'admin' }]
    : companies.map((c) => ({ corporate_account_id: c.id, corporate_accounts: c }))));
  rpc('get_corporate_balance', () => json([{ available: 1_000, held: 0 }]));
  rpc('get_corporate_employees', () => json(staff.map((full_name, i) => ({
    id: uuid(3_000 + i), user_id: uuid(1 + i * 7), role: 'admin', is_active: true, created_at: '2026-11-20T12:00:00Z', full_name, phone: ANA.phone,
  })), { headers: { 'Content-Range': `0-${staff.length - 1}/${staff.length}` } }));
  rpc('is_pilot_business', (req) => json(pilots.includes(args(req).p_account_id!)));
  rpc('get_business_invitations', (req) => json(sent[args(req).p_account_id!]));
  rpc('get_my_business_invitations', () => json(mine));
  rpc('create_business_invitation', (req) => {
    const { p_account_id, p_phone, p_role } = args(req);
    const one = invitation(1, { phone: `+53${p_phone!.replace(/\D/g, '').slice(-8)}`, role: p_role! });
    sent[p_account_id!] = [one, ...sent[p_account_id!]!];
    return json(one);
  });
  rpc('revoke_business_invitation', (req) => {
    for (const id of Object.keys(sent)) sent[id] = sent[id]!.filter((one) => one.id !== args(req).p_invitation_id);
    return new Response(null, { status: 204 });
  });
  rpc('answer_business_invitation', (req) => {
    const accept = (req.body as { p_accept: boolean }).p_accept;
    mine = mine.filter((one) => one.id !== args(req).p_invitation_id);
    if (accept) companies = [...companies, B];
    return json({ status: accept ? 'accepted' : 'declined', corporate_account_id: B.id });
  });
  await backend.signIn(ANA);
});

async function open(until: string) {
  await renderScreen(CorporatePage);
  await waitFor(() => expect(screenText()).toContain(until));
  await flush();
}

/** The part of the page of one company. */
function card(of: Company) {
  const root = document.getElementById(`company-${of.id}`)!.closest<HTMLElement>(`.${styles.company}`)!;
  const group = () => [...root.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === say('title'));
  const button = (name: string) => [...root.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name);
  return {
    group,
    rows: () => [...(group()?.querySelectorAll<HTMLElement>('ul[role="list"] > li') ?? [])],
    row: (one: Invitation) => [...group()!.querySelectorAll<HTMLElement>('li')].find((li) => li.textContent!.includes(shownPhone(one))),
    field: () => document.getElementById(`invite-${of.id}`) as HTMLInputElement | null,
    said: () => group()?.querySelector('[role="status"], [role="alert"]')?.textContent,
    button,
    press: async (name: string) => press(await waitFor(() => { const b = button(name); expect(b, name).toBeDefined(); return b!; })),
  };
}
const invite = async (of: Company, phone: string) => {
  await card(of).press(say('invite'));
  await typeInto(card(of).field()!, phone);
  await card(of).press(say('send'));
};
const answerDialog = async (yes: boolean) => {
  const dialog = await waitFor(() => { const el = document.querySelector('[role="alertdialog"]'); expect(el).not.toBeNull(); return el!; });
  await press(dialog.querySelectorAll<HTMLElement>('button')[yes ? 1 : 0]!);
};
/** An answer that arrives when the test says. */
function late() {
  let release!: (value: Response) => void;
  const promise = new Promise<Response>((resolve) => { release = resolve; });
  return { promise, release: (value: Response) => act(async () => { release(value); }) };
}

describe('the admin of a pilot business', () => {
  it('invites a number, and gets the text to tell the person', async () => {
    await open(A.name);
    await waitFor(() => expect(card(A).button(say('invite'))).toBeDefined());
    // Nobody is added directly there.
    expect(card(A).button(web('corporate_add_employee'))).toBeUndefined();
    expect(card(A).group()!.textContent).toContain(say('how'));

    await invite(A, '5555 0001');
    await waitFor(() => expect(card(A).rows()).toHaveLength(1));
    expect(asked('create_business_invitation').map((req) => req.body)).toEqual([{ p_account_id: A.id, p_phone: '5555 0001', p_role: 'employee' }]);
    const one = invitation(1, { phone: '+5355550001' });
    const row = card(A).row(one)!;
    expect(row.textContent).toContain(say('pending'));
    expect(row.textContent).toContain(say('until', { role: web('corporate_role_employee'), date: '27 de diciembre' }));
    expect(card(A).said()).toBe(say('sent', { phone: shownPhone(one) }));
    const chat = new URL(row.querySelector('a')!.href);
    expect(chat.pathname).toBe('/5355550001');
    expect(chat.searchParams.get('text')).toBe(say('message', { business: A.name, link: 'https://tricigo.com/profile/corporate' }));
    // The form left with the focus: the new row has it.
    expect(document.activeElement).toBe(row);
  });

  it('is told at the field about a number that cannot get a code, without asking the server', async () => {
    await open(A.name);
    await invite(A, '78301234');
    await waitFor(() => expect(document.getElementById(`invite-${A.id}-error`)?.textContent).toBe(say('error.phone')));
    expect(asked('create_business_invitation')).toHaveLength(0);
    expect(card(A).field()!.value).toBe('78301234');
  });

  it.each([
    { detail: 'corporate_already_member', key: 'error.member', field: true },
    { detail: 'corporate_invitation_pending', key: 'error.pending', field: true },
    { detail: 'corporate_invitation_phone_limit', key: 'error.phone_limit', field: true },
    { detail: 'corporate_invitation_day_limit', key: 'error.day_limit', field: false },
    { detail: 'corporate_not_admin', key: 'error.not_admin', field: false },
    { detail: 'something_else', key: 'error.generic', field: false },
  ])('$detail is said in the words of the page, and the number stays', async ({ detail, key, field }) => {
    rpc('create_business_invitation', () => refusal(detail));
    await open(A.name);
    await invite(A, '55550001');
    await waitFor(() => expect(card(A).group()!.textContent).toContain(say(key)));
    expect(!!document.getElementById(`invite-${A.id}-error`)).toBe(field);
    expect(screenText()).not.toContain('La frase del servidor.');
    expect(card(A).field()!.value).toBe('55550001');
  });

  it('sends one invitation for two presses', async () => {
    const slow = late();
    rpc('create_business_invitation', () => slow.promise);
    await open(A.name);
    await invite(A, '55550001');
    await card(A).press(say('sending'));
    await slow.release(json(invitation(1)));
    await waitFor(() => expect(card(A).rows()).toHaveLength(1));
    expect(asked('create_business_invitation')).toHaveLength(1);
  });

  it('takes one back, after a question', async () => {
    const one = invitation(1);
    sent[A.id] = [one, invitation(2)];
    await open(A.name);
    const cancel = say('cancel', { phone: shownPhone(one) });
    await card(A).press(cancel);
    await answerDialog(false);
    expect(asked('revoke_business_invitation')).toHaveLength(0);
    await card(A).press(cancel);
    await answerDialog(true);
    await waitFor(() => expect(card(A).rows()).toHaveLength(1));
    expect(asked('revoke_business_invitation').map((req) => req.body)).toEqual([{ p_invitation_id: one.id }]);
    // Taking one back is not somebody coming in.
    expect(asked('get_corporate_employees')).toHaveLength(1);
  });

  it('hears that the person said yes meanwhile, and sees them in the staff', async () => {
    const one = invitation(1);
    sent[A.id] = [one];
    rpc('revoke_business_invitation', () => refusal('corporate_invitation_accepted'));
    await open(A.name);
    staff = ['Nora Gil', 'Ana Pérez'];
    sent[A.id] = [];
    await card(A).press(say('cancel', { phone: shownPhone(one) }));
    await answerDialog(true);
    await waitFor(() => expect(card(A).said()).toBe(say('error.accepted')));
    await waitFor(() => expect(screenText()).toContain('Nora Gil'));
    expect(card(A).rows()).toHaveLength(0);
  });

  it('coming back to the page, finds in the staff who said yes', async () => {
    sent[A.id] = [invitation(1)];
    await open(A.name);
    await waitFor(() => expect(card(A).rows()).toHaveLength(1));
    staff = ['Nora Gil', 'Ana Pérez'];
    sent[A.id] = [];
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(screenText()).toContain('Nora Gil'));
    expect(card(A).rows()).toHaveLength(0);
  });

  it('sees who said no and which are over, and clears them without a question', async () => {
    const no = invitation(1, { status: 'declined' });
    const over = invitation(2, { status: 'expired', role: 'admin' });
    sent[A.id] = [no, over];
    await open(A.name);
    await waitFor(() => expect(card(A).rows()).toHaveLength(2));
    expect(card(A).row(no)!.textContent).toContain(say('declined'));
    expect(card(A).row(over)!.textContent).toContain(say('expired'));
    expect(card(A).row(over)!.textContent).toContain(web('corporate_role_admin'));
    expect(card(A).group()!.querySelector('a')).toBeNull();
    await card(A).press(say('clear', { phone: shownPhone(no) }));
    await waitFor(() => expect(card(A).rows()).toHaveLength(1));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('shows twenty at once and the rest when asked', async () => {
    sent[A.id] = Array.from({ length: 21 }, (_, i) => invitation(i + 1));
    await open(A.name);
    await waitFor(() => expect(card(A).rows()).toHaveLength(20));
    await card(A).press(say('more'));
    expect(card(A).rows()).toHaveLength(21);
    expect(card(A).button(say('more'))).toBeUndefined();
  });

  it('a list that could not be read says so, and is read again', async () => {
    rpc('get_business_invitations', () => json({ code: 'XX000', message: 'failed' }, { status: 400 }));
    await open(A.name);
    await waitFor(() => expect(card(A).group()!.textContent).toContain(say('load_error')));
    expect(card(A).button(say('invite'))).toBeUndefined();
    rpc('get_business_invitations', () => json([invitation(1)]));
    await card(A).press(web('retry', { ns: 'common' }));
    await waitFor(() => expect(card(A).rows()).toHaveLength(1));
  });

  it('with two businesses, what is typed or answered for one is not in the other', async () => {
    companies = [A, B];
    pilots = [A.id, B.id];
    await open(B.name);
    const slow = late();
    rpc('create_business_invitation', () => slow.promise);
    await invite(A, '55550001');
    await card(B).press(say('invite'));
    expect(card(B).field()!.value).toBe('');
    await slow.release(json(invitation(1)));
    await waitFor(() => expect(card(A).rows()).toHaveLength(1));
    expect(card(B).rows()).toHaveLength(0);
    expect(card(B).said()).toBeUndefined();
    expect(card(B).field()!.value).toBe('');
  });
});

describe('an ordinary company', () => {
  it.each([
    { name: 'outside the pilot', answer: () => json(false) },
    { name: 'on a server without the pilot', answer: () => json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 }) },
    { name: 'when that cannot be known', answer: () => json({ code: 'XX000', message: 'failed' }, { status: 400 }) },
  ])('adds its people as always, $name', async ({ answer }) => {
    rpc('is_pilot_business', answer);
    await open(A.name);
    await waitFor(() => expect(card(A).button(web('corporate_add_employee'))).toBeDefined());
    expect(card(A).group()).toBeUndefined();
    expect(asked('get_business_invitations')).toHaveLength(0);
  });
});

describe('an invited person', () => {
  const one = { id: uuid(5_001), business_name: B.name, invited_by: 'Luz M.', role: 'employee', expires_at: '2026-12-27T15:00:00Z' };
  const from = () => say('mine_from', { name: one.invited_by, business: one.business_name });
  const button = (key: 'accept' | 'decline') => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === say(`${key}_label`, { business: one.business_name }));
  const answers = () => asked('answer_business_invitation').map((req) => req.body);
  beforeEach(() => { mine = [one]; companies = []; });

  it('says yes, and the business is on the page', async () => {
    await open(from());
    // How to ask for a company of one's own comes after, not above it.
    const intro = web('corporate_form.intro');
    await waitFor(() => expect(screenText()).toContain(intro));
    expect(screenText().split(intro)).toHaveLength(2);
    expect(screenText().indexOf(intro)).toBeGreaterThan(screenText().indexOf(from()));
    expect(screenText()).toContain(say('mine_employee'));
    expect(screenText()).toContain(say('mine_shares'));
    expect(screenText()).toContain(say('mine_until', { date: '27 de diciembre' }));
    await press(button('accept')!);
    await waitFor(() => expect(document.getElementById(`company-${B.id}`)).not.toBeNull());
    expect(answers()).toEqual([{ p_invitation_id: one.id, p_accept: true }]);
    expect(screenText()).toContain(say('accepted', { business: B.name }));
    expect(screenText()).not.toContain(from());
  });

  it('says no, and joins nothing', async () => {
    await open(from());
    await press(button('decline')!);
    await waitFor(() => expect(screenText()).toContain(say('answered_no', { business: B.name })));
    expect(answers()).toEqual([{ p_invitation_id: one.id, p_accept: false }]);
    expect(screenText()).not.toContain(from());
    expect(document.getElementById(`company-${B.id}`)).toBeNull();
  });

  it('knows what an administrator can see before saying yes', async () => {
    mine = [{ ...one, role: 'admin', invited_by: null }];
    await open(say('mine_business', { business: B.name }));
    expect(screenText()).toContain(say('mine_admin'));
  });

  it.each([
    { detail: 'corporate_invitation_canceled', key: 'error.canceled', stays: false },
    { detail: 'corporate_invitation_expired', key: 'error.expired', stays: false },
    { detail: 'corporate_invitation_not_found', key: 'error.not_yours', stays: false },
    { detail: 'corporate_invitation_closed', key: 'error.closed', stays: true },
    { detail: 'anything', key: 'error.generic', stays: true },
  ])('$detail: hears why', async ({ detail, key, stays }) => {
    rpc('answer_business_invitation', () => refusal(detail));
    await open(from());
    await press(button('accept')!);
    await waitFor(() => expect(screenText()).toContain(say(key)));
    expect(screenText().includes(from())).toBe(stays);
  });

  it('answers once, whatever is pressed after', async () => {
    const slow = late();
    rpc('answer_business_invitation', () => slow.promise);
    await open(from());
    await press(button('accept')!);
    await press(button('accept')!);
    await press(button('decline')!);
    await slow.release(json({ status: 'accepted', corporate_account_id: B.id }));
    await flush();
    expect(answers()).toEqual([{ p_invitation_id: one.id, p_accept: true }]);
  });

  it('a limit changed while the list with the new business is on its way stays changed', async () => {
    const mineToo = { ...A, monthly_budget_trc: 5_000 };
    companies = [mineToo];
    await open(from());
    const slow = late();
    let held = false;
    backend.onPath('/rest/v1/corporate_employees', (req) => {
      if (req.path.includes('corporate_account_id=eq.')) return restRowsResponse(req, [{ role: 'admin' }]);
      // The first list was read by the server before the change.
      if (!held) { held = true; return slow.promise; }
      return restRowsResponse(req, companies.map((c) => ({ corporate_account_id: c.id, corporate_accounts: c })));
    });
    backend.onPath('/rest/v1/corporate_accounts', (req) => {
      if (req.method !== 'PATCH') return restRowsResponse(req, []);
      companies = companies.map((c) => (c.id === A.id ? { ...c, ...(req.body as object) } : c));
      return json([{ monthly_budget_trc: 900, per_ride_cap_trc: 0 }]);
    });
    await press(button('accept')!);
    await waitFor(() => expect(held).toBe(true));
    await press(card(A).button(web('corporate_edit_policies_btn'))!);
    await typeInto(document.getElementById(`budget-${A.id}`) as HTMLInputElement, '900');
    await press(document.getElementById(`rules-${A.id}`)!);
    await waitFor(() => expect(document.getElementById(`budget-${A.id}`)).toBeNull());
    await slow.release(json([{ corporate_account_id: A.id, corporate_accounts: mineToo }, { corporate_account_id: B.id, corporate_accounts: B }]));
    await waitFor(() => expect(document.getElementById(`company-${B.id}`)).not.toBeNull());
    await press(card(A).button(web('corporate_edit_policies_btn'))!);
    expect((document.getElementById(`budget-${A.id}`) as HTMLInputElement).value).toBe('900');
  });

  it('is the only one who sees it: not the next person on the same browser', async () => {
    await open(from());
    mine = [];
    await act(async () => { await backend.signIn(BETO); });
    await waitFor(() => expect(screenText()).not.toContain(from()));
  });

  it('sees nothing on a server that does not have invitations', async () => {
    rpc('get_my_business_invitations', () => json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 }));
    await open(web('corporate_title'));
    await flush();
    expect(screenText()).not.toContain(say('mine'));
    expect(screenText()).not.toContain(say('load_error'));
  });
});

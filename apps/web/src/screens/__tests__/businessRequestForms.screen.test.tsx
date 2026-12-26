// ============================================================
// The two web forms that ask for a company account (TG-134):
// /empresas/registro and the form /profile/corporate shows to someone with
// no company.
//
// - F77: both sent the request with "abc" as the contact phone. The phone now
//   goes through the validator the login, the trusted contacts and the fleet
//   request use (isValidCubanPhone): a wrong one keeps "Enviar solicitud"
//   off and says why under the field, and a good one is sent in E.164
//   (normalizeCubanPhone), the form users.phone and the server lookups use.
// - TG-234: when storing the request details failed after the company was
//   registered, both forms re-enabled "Enviar solicitud" and a retry
//   registered a second company. The request is now one server call
//   (submit_corporate_client_request, 00791) that rolls back as a whole.
// - TG-234 review: a server without 00791 made the forms register the company
//   and then PATCH its details (two writes again); any error now ends the
//   attempt with what was typed kept. The draft belongs to the account that
//   opened the form: after a switch of account or a logout nothing is sent.
//   The comment has a limit that always fits the server's 8000-character cap.
// - D19: both offered to pay with "Tarjeta". No ride is paid by card: a
//   company ride is charged to the company's prepaid wallet
//   (payment_method = 'corporate', 00625), and a card only recharges that
//   wallet through NETOPIA.
// ============================================================

import { act, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton,
  getField,
  isDisabled,
  press,
  queryAllButtons,
  renderScreen,
  screenText,
  typeInto,
  waitFor,
} from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => '/',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import EmpresasRegistroPage from '@/app/empresas/registro/page';
import CorporatePage from '@/app/profile/corporate/page';

const USER = { id: '22222222-2222-4222-8222-222222222222' };
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333';
// Both pages draw the same form (TG-17).
const NAME_FIELD = 'Ej: Hotel Habana Libre';
const COMMENTS_FIELD = 'Cualquier info que nos ayude a entender tu caso';
const PHONE_FIELD = '+53 5XXXXXXX o 6XXXXXXX';
const SEND = 'Enviar solicitud';
const PHONE_INVALID = tr('corporate_request.phone_invalid', { ns: 'web' });
const SESSION_CHANGED = tr('corporate_request.session_changed', { ns: 'web' });
const COMMENT_TOO_LONG = tr('corporate_request.comment_too_long', { ns: 'web', max: 1000 });
const OTHER_USER = { id: '44444444-4444-4444-8444-444444444444' };
const RPC_PATH = '/rest/v1/rpc/submit_corporate_client_request';

interface FormUnderTest {
  title: string;
  render(): Promise<unknown>;
}

const FORMS: FormUnderTest[] = [
  { title: '/empresas/registro', render: () => renderScreen(EmpresasRegistroPage) },
  { title: '/profile/corporate', render: () => renderScreen(CorporatePage) },
];

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  // No company and no request yet: /profile/corporate shows its form.
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/register_corporate_account', () =>
    json({ id: ACCOUNT_ID, name: 'Hotel Prueba', status: 'pending', created_by: USER.id }),
  );
  backend.onPath('/rest/v1/rpc/submit_corporate_client_request', () =>
    json({ id: ACCOUNT_ID, name: 'Hotel Prueba', status: 'pending', created_by: USER.id }),
  );
  await backend.signIn(USER);
});

/** Opens the form and fills every required field but the phone. */
async function openFilledForm(form: FormUnderTest) {
  await form.render();
  const name = await waitFor(() => getField(NAME_FIELD));
  await typeInto(name, 'Hotel Prueba');
  await press(getButton('Turismo'));
  await press(getButton('1 – 10'));
  return getField(PHONE_FIELD);
}

const CREATE_PATHS = ['/rest/v1/rpc/submit_corporate_client_request', '/rest/v1/rpc/register_corporate_account'];

/** Calls that create a company: the 00791 request RPC, or 00601 on its own. */
function registerCalls() {
  return backend.requests.filter((r) => CREATE_PATHS.some((p) => r.path.startsWith(p)));
}

function detailWrites() {
  return backend.requests.filter((r) => r.path.startsWith('/rest/v1/corporate_accounts') && r.method === 'PATCH');
}

/**
 * A server that commits a company only when the create call answers 2xx, as
 * Postgres does with a function that raises (the whole call rolls back). The
 * first details write fails: as a separate PATCH (the old protocol) or as
 * the details step inside submit_corporate_client_request.
 */
function serveDetailsFailureOnce() {
  const state = { committed: 0, failures: 0 };
  const detailsFailed = () =>
    json({ code: 'P0001', message: 'No pudimos guardar tu solicitud. Vuelve a intentarlo.', details: 'corporate_request_details_not_saved', hint: null }, { status: 400 });
  const account = (n: number) =>
    json({ id: `${ACCOUNT_ID.slice(0, -1)}${n}`, name: 'Hotel Prueba', status: 'pending', created_by: USER.id });
  backend.onPath('/rest/v1/rpc/register_corporate_account', () => {
    state.committed += 1;
    return account(state.committed);
  });
  backend.onPath('/rest/v1/corporate_accounts', (req) => {
    if (req.method !== 'PATCH') return emptyRestResponse(req);
    if (state.failures === 0) {
      state.failures += 1;
      return detailsFailed();
    }
    return new Response(null, { status: 204 });
  });
  backend.onPath('/rest/v1/rpc/submit_corporate_client_request', () => {
    if (state.failures === 0) {
      state.failures += 1;
      return detailsFailed();
    }
    state.committed += 1;
    return account(state.committed);
  });
  return state;
}

describe.each(FORMS)('company request form at $title', (form) => {
  it('keeps "Enviar solicitud" off for "abc" and says why under the phone', async () => {
    const phone = await openFilledForm(form);
    await typeInto(phone, 'abc');

    expect(isDisabled(getButton(SEND))).toBe(true);
    expect(screenText()).toContain(PHONE_INVALID);
    // Under the field: the error is the element right after the input.
    expect(phone.nextElementSibling?.textContent).toBe(PHONE_INVALID);
    expect(phone.getAttribute('aria-invalid')).toBe('true');

    await press(getButton(SEND));
    expect(registerCalls()).toHaveLength(0);
  });

  it('does not count a landline or a number one digit short as a mobile', async () => {
    const phone = await openFilledForm(form);
    for (const wrong of ['7 832 4511', '5123456']) {
      await typeInto(phone, wrong);
      expect(isDisabled(getButton(SEND))).toBe(true);
      expect(screenText()).toContain(PHONE_INVALID);
    }
  });

  it('enables the button for a Cuban mobile and sends it in E.164', async () => {
    const phone = await openFilledForm(form);
    await typeInto(phone, 'abc');
    await typeInto(phone, '5 123 4567');

    expect(screenText()).not.toContain(PHONE_INVALID);
    expect(phone.getAttribute('aria-invalid')).not.toBe('true');
    const send = getButton(SEND);
    expect(isDisabled(send)).toBe(false);

    await press(send);
    await waitFor(() => expect(registerCalls()).toHaveLength(1));
    expect((registerCalls()[0]!.body as Record<string, unknown>).p_contact_phone).toBe('+5351234567');
  });

  it('accepts the new 6 prefix written with +53', async () => {
    const phone = await openFilledForm(form);
    await typeInto(phone, '+53 6312 3456');
    expect(isDisabled(getButton(SEND))).toBe(false);

    await press(getButton(SEND));
    await waitFor(() => expect(registerCalls()).toHaveLength(1));
    expect((registerCalls()[0]!.body as Record<string, unknown>).p_contact_phone).toBe('+5363123456');
  });

  it('shows no error on an empty phone, and the button stays off until it is filled in', async () => {
    await openFilledForm(form);
    expect(screenText()).not.toContain(PHONE_INVALID);
    expect(isDisabled(getButton(SEND))).toBe(true);
  });

  it('a retry after the details failed registers the company once (TG-234)', async () => {
    const server = serveDetailsFailureOnce();
    const phone = await openFilledForm(form);
    await typeInto(phone, '5 123 4567');

    await press(getButton(SEND));
    await waitFor(() => expect(server.failures).toBe(1));
    await waitFor(() => expect(isDisabled(getButton(SEND))).toBe(false));
    // Nothing of the failed request was committed.
    expect(server.committed).toBe(0);

    await press(getButton(SEND));
    await waitFor(() => expect(registerCalls()).toHaveLength(2));
    await waitFor(() => expect(server.committed).toBeGreaterThan(0));

    expect(server.committed).toBe(1);
    expect(detailWrites()).toHaveLength(0);
    // Both attempts sent the same request.
    expect(registerCalls()[1]!.body).toEqual(registerCalls()[0]!.body);
  });

  it('a normal request is one server call that registers the company and its details', async () => {
    const phone = await openFilledForm(form);
    await typeInto(phone, '5 123 4567');

    await press(getButton(SEND));
    await waitFor(() => expect(registerCalls()).toHaveLength(1));

    expect(registerCalls()[0]!.path).toMatch(/^\/rest\/v1\/rpc\/submit_corporate_client_request/);
    expect(registerCalls()[0]!.body).toMatchObject({ p_name: 'Hotel Prueba', p_contact_phone: '+5351234567' });
    expect((registerCalls()[0]!.body as { p_request: Record<string, unknown> }).p_request).toMatchObject({ sector: expect.any(String) });
    expect(detailWrites()).toHaveLength(0);
  });

  it('a server without 00791 gets one call per press, no second write, and keeps what was typed', async () => {
    backend.onPath(RPC_PATH, () =>
      json({ code: 'PGRST202', message: 'Could not find the function public.submit_corporate_client_request in the schema cache', details: null, hint: null }, { status: 404 }),
    );
    const phone = await openFilledForm(form);
    await typeInto(phone, '5 123 4567');

    await press(getButton(SEND));
    await waitFor(() => expect(isDisabled(getButton(SEND))).toBe(false));
    await press(getButton(SEND));
    await waitFor(() => expect(registerCalls()).toHaveLength(2));
    await waitFor(() => expect(isDisabled(getButton(SEND))).toBe(false));

    expect(registerCalls().every((r) => r.path.startsWith(RPC_PATH))).toBe(true);
    expect(detailWrites()).toHaveLength(0);
    expect((getField(NAME_FIELD) as HTMLInputElement).value).toBe('Hotel Prueba');
    expect((getField(PHONE_FIELD) as HTMLInputElement).value).toBe('5 123 4567');
  });

  it.each([
    ['22007', { status: 400, code: '22007', message: 'invalid input syntax for type time: "could not find the function"' }],
    ['P0001', { status: 400, code: 'P0001', message: 'Could not find the function public.x in the schema cache' }],
  ])('a %s that mentions "could not find the function" is one call and nothing else', async (_label, err) => {
    backend.onPath(RPC_PATH, () => json({ code: err.code, message: err.message, details: null, hint: null }, { status: err.status }));
    const phone = await openFilledForm(form);
    await typeInto(phone, '5 123 4567');

    await press(getButton(SEND));
    await waitFor(() => expect(isDisabled(getButton(SEND))).toBe(false));

    expect(registerCalls()).toHaveLength(1);
    expect(detailWrites()).toHaveLength(0);
  });

  it('a transport error that mentions "could not find the function" is one call and nothing else', async () => {
    backend.onPath(RPC_PATH, () => {
      throw new TypeError('could not find the function');
    });
    const phone = await openFilledForm(form);
    await typeInto(phone, '5 123 4567');

    await press(getButton(SEND));
    await waitFor(() => expect(isDisabled(getButton(SEND))).toBe(false));

    expect(registerCalls()).toHaveLength(1);
    expect(detailWrites()).toHaveLength(0);
  });

  // #2063, R1: the next person read the tax number, the phone and the e-mail of the one before.
  it.each([
    ['another account signs in', 'draft_other_account', () => backend.signIn(OTHER_USER)],
    ['the account signs out', 'draft_signed_out', () => backend.client.auth.signOut({ scope: 'local' })],
  ])('when %s, nothing of the draft is on the page, and it comes back with its account', async (_when, key, change) => {
    // What the owner reads: how to get it back, not to reload and lose it.
    const said = tr(`corporate_request.${key}`, { ns: 'web' });
    const phone = await openFilledForm(form);
    await typeInto(phone, '5 123 4567');
    const typed = () => [...document.querySelectorAll<HTMLInputElement>('input, textarea')].map((el) => el.value).filter(Boolean);
    expect(typed()).toEqual(expect.arrayContaining(['Hotel Prueba', '5 123 4567']));

    await act(async () => { await change(); });
    await waitFor(() => expect(screenText()).toContain(said));
    expect(screenText()).not.toContain(tr('corporate_request.page_session_changed', { ns: 'web' }));
    expect(document.querySelector('form')).toBeNull();
    expect(typed()).toEqual([]);
    expect(document.body.innerHTML).not.toMatch(/Hotel Prueba|123 4567/);
    expect(registerCalls()).toHaveLength(0);

    await act(async () => { await backend.signIn(USER); });
    await waitFor(() => expect(getField(NAME_FIELD).value).toBe('Hotel Prueba'));
    expect(getField(PHONE_FIELD).value).toBe('5 123 4567');
    expect(screenText()).not.toContain(said);
  });

  it('a session that ended before the page knew it does not send the draft either', async () => {
    const phone = await openFilledForm(form);
    await typeInto(phone, '5 123 4567');
    vi.spyOn(backend.client.auth, 'getSession').mockResolvedValue({ data: { session: null }, error: null });

    await press(getButton(SEND));
    await waitFor(() => expect(screenText()).toContain(SESSION_CHANGED));
    expect(registerCalls()).toHaveLength(0);
    expect(detailWrites()).toHaveLength(0);
  });

  it('sends the draft owner as the expected user', async () => {
    const phone = await openFilledForm(form);
    await typeInto(phone, '5 123 4567');

    await press(getButton(SEND));
    await waitFor(() => expect(registerCalls()).toHaveLength(1));
    expect(registerCalls()[0]!.body).toMatchObject({ p_expected_user_id: USER.id });
  });

  it('takes a comment at the limit and says why one over is refused, under the field', async () => {
    const phone = await openFilledForm(form);
    await typeInto(phone, '5 123 4567');
    const comments = getField(COMMENTS_FIELD);

    await typeInto(comments, 'a'.repeat(1001));
    expect(isDisabled(getButton(SEND))).toBe(true);
    expect(comments.nextElementSibling?.textContent).toBe(COMMENT_TOO_LONG);

    await typeInto(comments, 'a'.repeat(1000));
    expect(screenText()).not.toContain(COMMENT_TOO_LONG);
    await press(getButton(SEND));
    await waitFor(() => expect(registerCalls()).toHaveLength(1));
  });

  it('keeps whole rides per month, whatever is typed, and sends the number', async () => {
    const phone = await openFilledForm(form);
    await typeInto(phone, '55512345');
    const rides = getField(tr('company_signup.rides_placeholder', { ns: 'web' })) as HTMLInputElement;
    for (const [typed, kept] of [['1.500', '1500'], ['-3', '3'], ['unos', '']] as const) {
      await typeInto(rides, typed);
      expect(rides.value).toBe(kept);
      expect(isDisabled(getButton(SEND))).toBe(false);
    }
    // Codex on #2032: a pasted 1000000 was sent as 100000.
    const tooMany = tr('corporate_request.rides_too_many', { ns: 'web', max: '999,999' });
    await typeInto(rides, '1000000');
    expect(rides.value).toBe('1000000');
    expect(document.getElementById('rides-error')?.textContent).toBe(tooMany);
    expect(isDisabled(getButton(SEND))).toBe(true);
    await typeInto(rides, '999999');
    expect(document.getElementById('rides-error')).toBeNull();
    expect(isDisabled(getButton(SEND))).toBe(false);
    await typeInto(rides, '0');
    await press(getButton(SEND));
    await waitFor(() => expect(registerCalls()).toHaveLength(1));
    expect(registerCalls()[0]!.body).toHaveProperty('p_request.estimated_rides_per_month', 0);
  });

  it('does not offer to pay with "Tarjeta"', async () => {
    await openFilledForm(form);
    expect(queryAllButtons('Tarjeta')).toHaveLength(0);
    expect(screenText()).not.toContain('Tarjeta');
    // The other choices are still there (see the PR's open question).
    expect(queryAllButtons('Efectivo')).toHaveLength(1);
  });
});

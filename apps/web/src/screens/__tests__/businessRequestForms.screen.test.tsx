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
// - D19: both offered to pay with "Tarjeta". No ride is paid by card: a
//   company ride is charged to the company's prepaid wallet
//   (payment_method = 'corporate', 00625), and a card only recharges that
//   wallet through NETOPIA.
// ============================================================

import type { ReactNode } from 'react';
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
const PHONE_FIELD = '+53 5XXXXXXX o 6XXXXXXX';
const SEND = 'Enviar solicitud';
const PHONE_INVALID = tr('corporate_request.phone_invalid', { ns: 'web' });

interface FormUnderTest {
  title: string;
  render(): Promise<unknown>;
  /** Placeholder of the company name field. */
  nameField: string;
}

const FORMS: FormUnderTest[] = [
  { title: '/empresas/registro', render: () => renderScreen(EmpresasRegistroPage), nameField: 'Ej: Hotel Habana Libre' },
  { title: '/profile/corporate', render: () => renderScreen(CorporatePage), nameField: 'Ej: Hotel Palmares S.A.' },
];

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  // No company and no request yet: /profile/corporate shows its form.
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/register_corporate_account', () =>
    json({ id: ACCOUNT_ID, name: 'Hotel Prueba', status: 'pending', created_by: USER.id }),
  );
  await backend.signIn(USER);
});

/** Opens the form and fills every required field but the phone. */
async function openFilledForm(form: FormUnderTest) {
  await form.render();
  const name = await waitFor(() => getField(form.nameField));
  await typeInto(name, 'Hotel Prueba');
  await press(getButton('Turismo'));
  await press(getButton('1 – 10'));
  return getField(PHONE_FIELD);
}

function registerCalls() {
  return backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/register_corporate_account'));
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

  it('does not offer to pay with "Tarjeta"', async () => {
    await openFilledForm(form);
    expect(queryAllButtons('Tarjeta')).toHaveLength(0);
    expect(screenText()).not.toContain('Tarjeta');
    // The other choices are still there (see the PR's open question).
    expect(queryAllButtons('Efectivo')).toHaveLength(1);
  });
});

// ============================================================
// The rider app's company request form (TG-134), the native twin of the two
// web forms #1401 fixed.
//
// - It sent the request with "abc" as the contact phone. The phone now goes
//   through the validator the web forms use (isValidCubanPhone): a wrong one
//   keeps "Enviar solicitud" off and says why under the field, and a good one
//   is sent in E.164 (normalizeCubanPhone).
// - It offered to pay with "Tarjeta". No ride is paid by card: a company ride
//   is charged to the company's prepaid wallet (payment_method = 'corporate',
//   00625).
// ============================================================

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
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

import CorporateRequestForm from '@/components/CorporateRequestForm';
import { useAuthStore } from '@/stores/auth.store';

const USER = '00000000-0000-4000-8000-00000000c134';
const ACCOUNT_ID = '00000000-0000-4000-8000-00000000a134';
const PHONE_FIELD = '+53 5XXXXXXX o 6XXXXXXX';
const SEND = 'Enviar solicitud';
const PHONE_INVALID = tr('corporate.request_phone_invalid', { ns: 'rider' });

let backend: FakeSupabase;
const onSubmitted = vi.fn();

beforeEach(async () => {
  backend = installFakeSupabase();
  await backend.signIn({ id: USER });
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/register_corporate_account', () =>
    json({ id: ACCOUNT_ID, name: 'Hotel Prueba', status: 'pending', created_by: USER }),
  );
  useAuthStore.setState({ user: { id: USER } as never });
});

/** Opens the form and fills every required field but the phone. */
async function openFilledForm() {
  await renderScreen(CorporateRequestForm, { onSubmitted });
  await typeInto(getField('Ej: Hotel Palmares S.A.'), 'Hotel Prueba');
  await press(chip('Turismo'));
  await press(chip('1 – 10'));
  return getField(PHONE_FIELD);
}

/** The form's choices are chips with role="radio". */
function chips(label: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>('[role="radio"]')).filter(
    (el) => el.textContent?.trim() === label,
  );
}

function chip(label: string): HTMLElement {
  const hits = chips(label);
  if (hits.length !== 1) throw new Error(`Expected one choice named ${label}, found ${hits.length}`);
  return hits[0]!;
}

function registerCalls() {
  return backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/register_corporate_account'));
}

describe('rider app company request form', { timeout: 30_000 }, () => {
  it('keeps "Enviar solicitud" off for "abc" and says why', async () => {
    const phone = await openFilledForm();
    await typeInto(phone, 'abc');

    expect(isDisabled(getButton(SEND))).toBe(true);
    expect(screenText()).toContain(PHONE_INVALID);

    await press(getButton(SEND));
    expect(registerCalls()).toHaveLength(0);
  });

  it('does not count a landline or a number one digit short as a mobile', async () => {
    const phone = await openFilledForm();
    for (const wrong of ['7 832 4511', '5123456']) {
      await typeInto(phone, wrong);
      expect(isDisabled(getButton(SEND))).toBe(true);
      expect(screenText()).toContain(PHONE_INVALID);
    }
  });

  it('enables the button for a Cuban mobile and sends it in E.164', async () => {
    const phone = await openFilledForm();
    await typeInto(phone, 'abc');
    await typeInto(phone, '5 123 4567');

    expect(screenText()).not.toContain(PHONE_INVALID);
    const send = getButton(SEND);
    expect(isDisabled(send)).toBe(false);

    await press(send);
    await waitFor(() => expect(registerCalls()).toHaveLength(1));
    expect((registerCalls()[0]!.body as Record<string, unknown>).p_contact_phone).toBe('+5351234567');
    await waitFor(() => expect(onSubmitted).toHaveBeenCalled());
  });

  it('accepts the 6 prefix written with +53', async () => {
    const phone = await openFilledForm();
    await typeInto(phone, '+53 6312 3456');
    expect(isDisabled(getButton(SEND))).toBe(false);

    await press(getButton(SEND));
    await waitFor(() => expect(registerCalls()).toHaveLength(1));
    expect((registerCalls()[0]!.body as Record<string, unknown>).p_contact_phone).toBe('+5363123456');
  });

  it('shows no error on an empty phone, and the button stays off until it is filled in', async () => {
    await openFilledForm();
    expect(screenText()).not.toContain(PHONE_INVALID);
    expect(isDisabled(getButton(SEND))).toBe(true);
  });

  it('does not offer to pay with "Tarjeta"', async () => {
    await openFilledForm();
    expect(chips('Tarjeta')).toHaveLength(0);
    expect(queryAllButtons('Tarjeta')).toHaveLength(0);
    expect(screenText()).not.toContain('Tarjeta');
    // The other choices are still there (open question in #1401).
    expect(chips('Efectivo')).toHaveLength(1);
    expect(chips('TriciCoin')).toHaveLength(1);
    expect(chips('Mixto')).toHaveLength(1);
  });
});

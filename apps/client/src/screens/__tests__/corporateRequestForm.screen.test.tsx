// ============================================================
// The app's company request form (TG-234 review).
// - B1/B2: a server without submit_corporate_client_request_keyed (00793), or any
//   error whatever its text, is one call per press: nothing registers the
//   company and then writes its details apart, and what was typed stays.
// - B3: the draft belongs to the account that filled it. After a switch of
//   account or a logout it is not sent.
// - R3: the comment has a limit that always fits the server's cap.
// ============================================================

import { Alert } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

import CorporateRequestForm from '@/components/CorporateRequestForm';
import { useAuthStore } from '@/stores/auth.store';

const USER = '00000000-0000-4000-8000-00000000d001';
const OTHER = '00000000-0000-4000-8000-00000000d002';
const RPC_PATH = '/rest/v1/rpc/submit_corporate_client_request_keyed';
const SEND = tr('corporate.form_submit', { ns: 'rider' });
const SESSION_CHANGED = tr('corporate.form_session_changed', { ns: 'rider' });
const COMMENT_TOO_LONG = tr('corporate.form_comment_too_long', { ns: 'rider', max: 1000 });
const NAME_FIELD = 'Ej: Hotel Palmares S.A.';
const PHONE_FIELD = '+53 5XXXXXXX o 6XXXXXXX';
const COMMENTS_FIELD = tr('corporate.form_comments_placeholder', { ns: 'rider' });

let backend: FakeSupabase;
let onSubmitted: ReturnType<typeof vi.fn<() => void>>;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath(RPC_PATH, () => json({ id: 'acc-1', status: 'pending', created_by: USER }));
  await backend.signIn({ id: USER });
  useAuthStore.setState({ user: { id: USER } as never });
  onSubmitted = vi.fn<() => void>();
});

function rpcCalls() {
  return backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/'));
}
function patches() {
  return backend.requests.filter((r) => r.method !== 'GET' && !r.path.startsWith('/rest/v1/rpc/') && r.path.startsWith('/rest/v1/'));
}

/** The sector and size choices are radios, not buttons. */
function getChoice(label: string): HTMLElement {
  const found = Array.from(document.querySelectorAll<HTMLElement>('[role="radio"]')).filter((el) => el.textContent === label);
  if (found.length !== 1) throw new Error(`Expected one choice named ${label}, found ${found.length}`);
  return found[0]!;
}

async function openFilledForm() {
  await renderScreen(() => <CorporateRequestForm onSubmitted={onSubmitted} />);
  await typeInto(getField(NAME_FIELD), 'Hotel Prueba');
  await press(getChoice('Turismo'));
  await press(getChoice('1 – 10'));
  await typeInto(getField(PHONE_FIELD), '+5351234567');
}

async function switchTo(id: string | null) {
  if (id) await backend.signIn({ id });
  else await backend.client.auth.signOut();
  await act(async () => {
    useAuthStore.setState({ user: id ? ({ id } as never) : null });
  });
}

describe('app company request form', { timeout: 30_000 }, () => {
  it('sends once, with the account that filled it as the expected user', async () => {
    await openFilledForm();
    await press(getButton(SEND));
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));
    expect(rpcCalls()).toHaveLength(1);
    expect(rpcCalls()[0]!.body).toMatchObject({ p_expected_user_id: USER });
  });

  it('a server without 00793: two presses, two calls, no second write, data kept', async () => {
    backend.onPath(RPC_PATH, () =>
      json({ code: 'PGRST202', message: 'Could not find the function public.submit_corporate_client_request_keyed in the schema cache', details: null, hint: null }, { status: 404 }),
    );
    await openFilledForm();
    await press(getButton(SEND));
    await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isDisabled(getButton(SEND))).toBe(false));
    await press(getButton(SEND));
    await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(2));

    expect(rpcCalls().map((r) => r.path.split('?')[0])).toEqual([RPC_PATH, RPC_PATH]);
    expect(patches()).toHaveLength(0);
    expect(onSubmitted).not.toHaveBeenCalled();
    expect((getField(NAME_FIELD) as HTMLInputElement).value).toBe('Hotel Prueba');
  });

  it.each([
    ['22007', '22007', 'invalid input syntax for type time: "could not find the function"'],
    ['P0001', 'P0001', 'Could not find the function public.x in the schema cache'],
  ])('a %s that mentions "could not find the function" is one call', async (_l, code, message) => {
    backend.onPath(RPC_PATH, () => json({ code, message, details: null, hint: null }, { status: 400 }));
    await openFilledForm();
    await press(getButton(SEND));
    await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1));
    expect(rpcCalls()).toHaveLength(1);
    expect(patches()).toHaveLength(0);
  });

  it('a transport error that mentions "could not find the function" is one call', async () => {
    backend.onPath(RPC_PATH, () => {
      throw new TypeError('could not find the function');
    });
    await openFilledForm();
    await press(getButton(SEND));
    await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1));
    expect(rpcCalls()).toHaveLength(1);
    expect(patches()).toHaveLength(0);
  });

  it.each([
    ['another account signs in', OTHER],
    ['the person logs out', null],
  ])('when %s, the draft is not sent', async (_l, next) => {
    await openFilledForm();
    await switchTo(next);
    await press(getButton(SEND));
    await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledWith(expect.any(String), SESSION_CHANGED));
    expect(rpcCalls()).toHaveLength(0);
    expect(onSubmitted).not.toHaveBeenCalled();
  });

  it('takes a comment at the limit and says why one over is refused', async () => {
    await openFilledForm();
    await typeInto(getField(COMMENTS_FIELD), 'a'.repeat(1001));
    expect(screenText()).toContain(COMMENT_TOO_LONG);
    expect(isDisabled(getButton(SEND))).toBe(true);

    await typeInto(getField(COMMENTS_FIELD), 'a'.repeat(1000));
    expect(screenText()).not.toContain(COMMENT_TOO_LONG);
    await press(getButton(SEND));
    await waitFor(() => expect(rpcCalls()).toHaveLength(1));
  });
});

// TG-134: the native twin of the web forms #1401 fixed.
// - It sent the request with "abc" as the contact phone. The phone now goes
//   through the validator the web forms use (isValidCubanPhone): a wrong one
//   keeps "Enviar solicitud" off and says why under the field, and a good one
//   is sent in E.164 (normalizeCubanPhone).
// - It offered to pay with "Tarjeta". No company ride is paid by card: it is
//   charged to the company's prepaid wallet (00625).
it('says the limit of monthly rides instead of sending another number', async () => {
  // Codex on #2032: a pasted 1000000 was sent as 100000.
  const tooMany = tr('corporate.form_rides_too_many', { ns: 'rider', max: '999,999' });
  await openFilledForm();
  const rides = getField(tr('corporate.form_estimated_rides_placeholder', { ns: 'rider' })) as HTMLInputElement;
  await typeInto(rides, '1000000');
  expect(rides.value).toBe('1000000');
  expect(screenText()).toContain(tooMany);
  expect(isDisabled(getButton(SEND))).toBe(true);
  await typeInto(rides, '999999');
  expect(screenText()).not.toContain(tooMany);
  expect(isDisabled(getButton(SEND))).toBe(false);
}, 30_000);

describe('app company request form, phone and payment (TG-134)', { timeout: 30_000 }, () => {
  const PHONE_INVALID = tr('corporate.request_phone_invalid', { ns: 'rider' });

  function choices(label: string): HTMLElement[] {
    return Array.from(document.querySelectorAll<HTMLElement>('[role="radio"]')).filter((el) => el.textContent === label);
  }

  async function openFormWithoutPhone() {
    await renderScreen(() => <CorporateRequestForm onSubmitted={onSubmitted} />);
    await typeInto(getField(NAME_FIELD), 'Hotel Prueba');
    await press(getChoice('Turismo'));
    await press(getChoice('1 – 10'));
    return getField(PHONE_FIELD);
  }

  function sentPhone() {
    return (rpcCalls()[0]!.body as Record<string, unknown>).p_contact_phone;
  }

  it('keeps "Enviar solicitud" off for "abc" and says why', async () => {
    const phone = await openFormWithoutPhone();
    await typeInto(phone, 'abc');

    expect(isDisabled(getButton(SEND))).toBe(true);
    expect(screenText()).toContain(PHONE_INVALID);
    await press(getButton(SEND));
    expect(rpcCalls()).toHaveLength(0);
  });

  it('does not count a landline or a number one digit short as a mobile', async () => {
    const phone = await openFormWithoutPhone();
    for (const wrong of ['7 832 4511', '5123456']) {
      await typeInto(phone, wrong);
      expect(isDisabled(getButton(SEND))).toBe(true);
      expect(screenText()).toContain(PHONE_INVALID);
    }
  });

  it('enables the button for a Cuban mobile and sends it in E.164', async () => {
    const phone = await openFormWithoutPhone();
    await typeInto(phone, 'abc');
    await typeInto(phone, '5 123 4567');

    expect(screenText()).not.toContain(PHONE_INVALID);
    expect(isDisabled(getButton(SEND))).toBe(false);
    await press(getButton(SEND));
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));
    expect(sentPhone()).toBe('+5351234567');
  });

  it('accepts the 6 prefix written with +53', async () => {
    const phone = await openFormWithoutPhone();
    await typeInto(phone, '+53 6312 3456');
    await press(getButton(SEND));
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));
    expect(sentPhone()).toBe('+5363123456');
  });

  it('shows no error on an empty phone, and the button stays off until it is filled in', async () => {
    await openFormWithoutPhone();
    expect(screenText()).not.toContain(PHONE_INVALID);
    expect(isDisabled(getButton(SEND))).toBe(true);
  });

  it('does not offer to pay with "Tarjeta"', async () => {
    await openFormWithoutPhone();
    expect(choices('Tarjeta')).toHaveLength(0);
    expect(screenText()).not.toContain('Tarjeta');
    expect(choices(tr('payment.cash', { ns: 'rider' }))).toHaveLength(1);
    expect(choices(tr('payment.tricicoin', { ns: 'rider' }))).toHaveLength(1);
    expect(choices(tr('payment.mixed', { ns: 'rider' }))).toHaveLength(1);
  });
});

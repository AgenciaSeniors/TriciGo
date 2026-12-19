// TG-273: a company request whose response is lost after the server committed
// must not create a second company. The form sends one stable request id per
// logical submission (00793) and recovers a committed one on remount.
import { act } from 'react';
import { Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { expect, it, vi } from 'vitest';
import {
  companyApplicant,
  companyKeyedRequestPath,
  companyRequestServer,
  type CompanyRequestServerOptions,
} from '@tricigo/screen-test/corporateRequest';
import { getButton, getField, isDisabled, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import CorporateRequestForm from '@/components/CorporateRequestForm';
import { useAuthStore } from '@/stores/auth.store';

const name = 'Ej: Hotel Palmares S.A.';
const send = () => getButton(tr('rider:corporate.form_submit'));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function fill() {
  await typeInto(getField(name), 'Empresa de prueba');
  for (const label of ['Turismo', '1 – 10']) {
    const choice = Array.from(document.querySelectorAll<HTMLElement>('[role="radio"]'))
      .find(el => el.textContent === label);
    if (!choice) throw new Error('Missing choice ' + label);
    await press(choice);
  }
  await typeInto(getField('+53 5XXXXXXX o 6XXXXXXX'), '+5350000273');
}

async function open(loss: 'before' | 'after' | 'none', options?: CompanyRequestServerOptions) {
  const server = await companyRequestServer(loss, options);
  useAuthStore.setState({ user: { id: companyApplicant } as never });
  const submitted = vi.fn();
  const screen = await renderScreen(() => <CorporateRequestForm onSubmitted={submitted} />);
  await fill();
  return { ...server, submitted, screen };
}

async function interrupted(loss: 'before' | 'after') {
  const server = await open(loss);
  await press(send());
  await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1));
  expect(server.submitted).not.toHaveBeenCalled();
  expect(isDisabled(send())).toBe(false);
  expect(getField(name).value).toBe('Empresa de prueba');
  expect(server.submissions()).toHaveLength(1);
  expect(server.writes()).toEqual(server.submissions());
  expect(server.submissions()[0]!.body).toMatchObject({ p_expected_user_id: companyApplicant });
  expect(server.committed).toHaveLength(loss === 'before' ? 0 : 1);
  return server;
}

it('retries once after a pre-commit interruption and reports one confirmed account', async () => {
  const server = await interrupted('before');
  await press(send());
  await waitFor(() => expect(server.submitted).toHaveBeenCalledTimes(1));
  expect(server.committed).toHaveLength(1);
  expect(server.submissions()).toHaveLength(2);
  expect(server.writes()).toEqual(server.submissions());
  expect(server.submissions()[1]!.body).toEqual(server.submissions()[0]!.body);
});

it('does not send an interrupted draft for a different signed-in applicant', async () => {
  const server = await interrupted('after');
  const other = '00000000-0000-4000-8000-000000000274';
  await server.backend.signIn({ id: other });
  await act(async () => { useAuthStore.setState({ user: { id: other } as never }); });
  await press(send());
  await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenLastCalledWith(
    expect.any(String), tr('rider:corporate.form_session_changed'),
  ));
  expect(server.writes()).toHaveLength(1);
  expect(server.committed).toHaveLength(1);
  expect(server.submitted).not.toHaveBeenCalled();
});

it('keeps one account when the first response is lost after commit', async () => {
  const server = await interrupted('after');
  await press(send());
  await waitFor(() => expect(server.submitted).toHaveBeenCalledTimes(1));
  expect(server.committed).toHaveLength(1);
  expect(server.submissions()).toHaveLength(2);
  const [key] = server.requestKeys();
  expect(key).toMatch(UUID_RE);
  expect(server.requestKeys()).toEqual([key, key]);
  expect(server.submissions()[1]!.body).toEqual(server.submissions()[0]!.body);
  expect(server.submissions().every(req => req.path.startsWith(companyKeyedRequestPath))).toBe(true);
  expect(server.writes()).toEqual(server.submissions());
  expect(server.committed).toHaveLength(1);
});

it('sends one request when Submit is tapped twice', async () => {
  const server = await open('none');
  await act(async () => {
    send().click();
    send().click();
  });
  await waitFor(() => expect(server.submitted).toHaveBeenCalledTimes(1));
  expect(server.submissions()).toHaveLength(1);
  expect(server.committed).toHaveLength(1);
});

it('recovers a committed request on remount instead of offering it again', async () => {
  const server = await interrupted('after');
  await server.screen.unmount();
  const submitted = vi.fn();
  await renderScreen(() => <CorporateRequestForm onSubmitted={submitted} />);
  await waitFor(() => expect(submitted).toHaveBeenCalledTimes(1));
  expect(server.lookups()).toHaveLength(1);
  expect(server.lookups()[0]!.body).toEqual({ p_request_id: server.requestKeys()[0] });
  expect(server.submissions()).toHaveLength(1);
  expect(server.committed).toHaveLength(1);
  expect(await AsyncStorage.getItem(`tricigo:corporate-request:${companyApplicant}`)).toBeNull();
});

it('shows the received request when the fields changed after a lost response', async () => {
  const server = await interrupted('after');
  await typeInto(getField(name), 'Otra empresa');
  await press(send());
  await waitFor(() => expect(server.submitted).toHaveBeenCalledTimes(1));
  expect(server.requestKeys()).toEqual([server.requestKeys()[0], server.requestKeys()[0]]);
  expect(server.lookups()).toHaveLength(1);
  expect(server.committed).toHaveLength(1);
});

it('does not send when the request id cannot be stored', async () => {
  const server = await open('none');
  vi.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk full'));
  await press(send());
  await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenLastCalledWith(
    expect.any(String), tr('rider:corporate.form_storage_failed'),
  ));
  expect(server.submissions()).toHaveLength(0);
  expect(server.submitted).not.toHaveBeenCalled();
  expect(getField(name).value).toBe('Empresa de prueba');
});

it('keeps the draft and never falls back to the unkeyed function when the keyed one is missing', async () => {
  const server = await open('none', { keyedUnavailable: true });
  await press(send());
  await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1));
  expect(server.submissions()).toHaveLength(1);
  expect(server.submissions()[0]!.path.startsWith(companyKeyedRequestPath)).toBe(true);
  expect(server.committed).toHaveLength(0);
  expect(server.submitted).not.toHaveBeenCalled();
  expect(getField(name).value).toBe('Empresa de prueba');
  expect(await AsyncStorage.getItem(`tricigo:corporate-request:${companyApplicant}`)).not.toBeNull();
});

it('starts a new request id after a request was confirmed', async () => {
  const server = await open('none');
  await press(send());
  await waitFor(() => expect(server.submitted).toHaveBeenCalledTimes(1));
  await server.screen.unmount();
  const again = vi.fn();
  await renderScreen(() => <CorporateRequestForm onSubmitted={again} />);
  await fill();
  await press(send());
  await waitFor(() => expect(again).toHaveBeenCalledTimes(1));
  const [first, second] = server.requestKeys();
  expect(first).toMatch(UUID_RE);
  expect(second).toMatch(UUID_RE);
  expect(second).not.toBe(first);
  expect(server.committed).toHaveLength(2);
});

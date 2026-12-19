import { act } from 'react';
import { Alert } from 'react-native';
import { expect, it, vi } from 'vitest';
import { companyApplicant, companyRequestServer } from '@tricigo/screen-test/corporateRequest';
import { getButton, getField, isDisabled, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import CorporateRequestForm from '@/components/CorporateRequestForm';
import { useAuthStore } from '@/stores/auth.store';

const name = 'Ej: Hotel Palmares S.A.';
const send = () => getButton(tr('rider:corporate.form_submit'));

async function interrupted(loss: 'before' | 'after') {
  const server = await companyRequestServer(loss);
  useAuthStore.setState({ user: { id: companyApplicant } as never });
  const submitted = vi.fn();
  await renderScreen(() => <CorporateRequestForm onSubmitted={submitted} />);
  await typeInto(getField(name), 'Empresa de prueba');
  for (const label of ['Turismo', '1 – 10']) {
    const choice = Array.from(document.querySelectorAll<HTMLElement>('[role="radio"]'))
      .find(el => el.textContent === label);
    if (!choice) throw new Error('Missing choice ' + label);
    await press(choice);
  }
  await typeInto(getField('+53 5XXXXXXX o 6XXXXXXX'), '+5350000273');
  await press(send());
  await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1));
  expect(submitted).not.toHaveBeenCalled();
  expect(isDisabled(send())).toBe(false);
  expect(getField(name).value).toBe('Empresa de prueba');
  expect(server.submissions()).toHaveLength(1);
  expect(server.writes()).toEqual(server.submissions());
  expect(server.submissions()[0]!.body).toMatchObject({ p_expected_user_id: companyApplicant });
  expect(server.committed).toHaveLength(loss === 'before' ? 0 : 1);
  return { ...server, submitted };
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

// Enable permanently with the idempotent server contract. See the TG-273 plan.
it.runIf(process.env.TG273_REPLAY === '1')('keeps one account when the first response is lost after commit', async () => {
  const server = await interrupted('after');
  await press(send());
  await waitFor(() => expect(server.submitted).toHaveBeenCalledTimes(1));
  expect(server.submissions()).toHaveLength(2);
  expect(server.submissions()[1]!.body).toEqual(server.submissions()[0]!.body);
  expect(server.writes()).toEqual(server.submissions());
  expect(server.committed).toHaveLength(1);
});

// TG-273: a company request whose response is lost after the server committed
// must not create a second company. The form sends one stable request id per
// logical submission (00793) and recovers a committed one on remount.
import { act } from 'react';
import { Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { describe, expect, it, vi } from 'vitest';
import {
  companyApplicant,
  companyKeyedRequestPath,
  companyRequestServer,
  gate,
  type CompanyRequestServerOptions,
} from '@tricigo/screen-test/corporateRequest';
import { getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
// The payment WebView of the profile screen is a native module.
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
}));
import CorporateRequestForm from '@/components/CorporateRequestForm';
import CorporateProfileScreen from '../../../app/profile/corporate';
import { corporateRequests } from '@/lib/corporateRequests';
import { useAuthStore } from '@/stores/auth.store';

const name = 'Ej: Hotel Palmares S.A.';
const send = () => getButton(tr('rider:corporate.form_submit'));
const storageKey = `tricigo:corporate-request:${companyApplicant}`;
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
  expect(submitted).toHaveBeenCalledWith(expect.objectContaining({
    kind: 'recovered', accountId: server.committed[0], status: 'pending', name: 'Empresa de prueba',
  }));
  expect(server.lookups()).toHaveLength(1);
  expect(server.lookups()[0]!.body).toEqual({ p_request_id: server.requestKeys()[0] });
  expect(server.submissions()).toHaveLength(1);
  expect(server.committed).toHaveLength(1);
  // The form does not drop the pointer: the screen that shows the request does.
  expect(await AsyncStorage.getItem(storageKey)).not.toBeNull();
});

it('shows the received request when the fields changed after a lost response', async () => {
  const server = await interrupted('after');
  await typeInto(getField(name), 'Otra empresa');
  await press(send());
  await waitFor(() => expect(server.submitted).toHaveBeenCalledTimes(1));
  // B5 of the review: the outcome is the request the server kept, not the new name.
  expect(server.submitted).toHaveBeenCalledWith(expect.objectContaining({ kind: 'conflict', name: 'Empresa de prueba' }));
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
  // The screen showed it and dropped the pointer.
  await corporateRequests.confirm(companyApplicant, server.submitted.mock.calls[0]![0]);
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

// B3 of the review: an answer that arrives after the form was left.
it('keeps the pointer when the answer arrives after the form was left, and recovers it', async () => {
  const server = await open('none');
  const held = gate();
  server.holds.submit = held;
  await press(send());
  await waitFor(() => expect(server.backend.requests.filter(r => r.path.startsWith(companyKeyedRequestPath))).toHaveLength(1));
  const key = await AsyncStorage.getItem(storageKey);
  expect(key).not.toBeNull();
  await server.screen.unmount();
  held.open();
  await waitFor(() => expect(server.committed).toHaveLength(1));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(server.submitted).not.toHaveBeenCalled();
  expect(await AsyncStorage.getItem(storageKey)).toBe(key);
  server.holds.submit = null;
  const again = vi.fn();
  await renderScreen(() => <CorporateRequestForm onSubmitted={again} />);
  await waitFor(() => expect(again).toHaveBeenCalledWith(expect.objectContaining({ kind: 'recovered', accountId: server.committed[0] })));
  expect(server.committed).toHaveLength(1);
});

// B6 of the review: a stored record that cannot be read blocks the send.
it('does not send, and keeps the record, when the stored request cannot be read', async () => {
  const server = await companyRequestServer('none');
  const broken = JSON.stringify({ id: 'not-a-uuid', status: 'pending' });
  await AsyncStorage.setItem(storageKey, broken);
  useAuthStore.setState({ user: { id: companyApplicant } as never });
  await renderScreen(() => <CorporateRequestForm onSubmitted={vi.fn()} />);
  await waitFor(() => expect(screenText()).toContain(tr('rider:corporate.form_storage_corrupt')));
  await fill();
  expect(isDisabled(send())).toBe(true);
  expect(server.submissions()).toHaveLength(0);
  expect(server.lookups()).toHaveLength(0);
  expect(await AsyncStorage.getItem(storageKey)).toBe(broken);
});

// B4 of the review: the profile screen keeps the confirmation when the status read fails.
describe('profile screen after the status read fails', { timeout: 30_000 }, () => {
  async function openProfile(loss: 'after' | 'none') {
    const server = await companyRequestServer(loss);
    useAuthStore.setState({ user: { id: companyApplicant } as never });
    const screen = await renderScreen(CorporateProfileScreen);
    await waitFor(() => getField(name));
    await fill();
    return { ...server, screen };
  }

  it('keeps the confirmation after a replay, and drops the pointer only when the status shows it', async () => {
    const server = await openProfile('after');
    await press(send());
    await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    await press(send());
    await waitFor(() => expect(screenText()).toContain(tr('rider:corporate.result_status_unavailable')));
    expect(document.querySelector(`input[placeholder="${name}"]`)).toBeNull();
    expect(screenText()).toContain(tr('rider:corporate.result_name', { name: 'Empresa de prueba' }));
    expect(await AsyncStorage.getItem(storageKey)).not.toBeNull();
    await press(getButton(tr('rider:corporate.result_refresh')));
    await waitFor(() => expect(screenText()).toContain(tr('rider:corporate.result_title_pending')));
    expect(document.querySelector(`input[placeholder="${name}"]`)).toBeNull();
    expect(await AsyncStorage.getItem(storageKey)).not.toBeNull();
    server.statusReads.mode = 'rows';
    await press(getButton(tr('rider:corporate.result_refresh')));
    await waitFor(() => expect(screenText()).toContain(tr('rider:corporate.request_pending_title')));
    for (let i = 0; i < 100 && (await AsyncStorage.getItem(storageKey)) !== null; i++) {
      await waitFor(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(await AsyncStorage.getItem(storageKey)).toBeNull();
    expect(server.committed).toHaveLength(1);
    expect(server.submissions()).toHaveLength(2);
  });

  it('keeps the confirmation of a recovered request', async () => {
    const server = await openProfile('after');
    await press(send());
    await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1));
    await server.screen.unmount();
    await renderScreen(CorporateProfileScreen);
    await waitFor(() => expect(screenText()).toContain(tr('rider:corporate.result_recovered_note')));
    expect(document.querySelector(`input[placeholder="${name}"]`)).toBeNull();
    expect(await AsyncStorage.getItem(storageKey)).not.toBeNull();
    expect(server.committed).toHaveLength(1);
  });
});

// Round 2, B3: an answer that arrives after another account signed in, with
// the form still mounted. It is never shown to, or confirmed for, the new
// account, and the first account's pointer stays for it to recover.
describe('session change while a company request is in flight', { timeout: 30_000 }, () => {
  const other = '00000000-0000-4000-8000-000000000274';

  async function switchTo(server: Awaited<ReturnType<typeof companyRequestServer>>, id: string) {
    await act(async () => {
      await server.backend.signIn({ id });
      useAuthStore.setState({ user: { id } as never });
    });
  }

  it('the form gives no success callback for the new account and keeps the pointer', async () => {
    const server = await open('none');
    const held = gate();
    server.holds.submit = held;
    await press(send());
    await waitFor(() => expect(server.backend.requests.filter(r => r.path.startsWith(companyKeyedRequestPath))).toHaveLength(1));
    const key = await AsyncStorage.getItem(storageKey);
    expect(key).not.toBeNull();
    await switchTo(server, other);
    held.open();
    await waitFor(() => expect(server.committed).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    await waitFor(() => undefined);
    expect(server.submitted).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(storageKey)).toBe(key);
  });

  it('the profile screen shows no confirmation of the first account after the switch', async () => {
    const server = await companyRequestServer('none');
    useAuthStore.setState({ user: { id: companyApplicant } as never });
    await renderScreen(CorporateProfileScreen);
    await waitFor(() => getField(name));
    await fill();
    const held = gate();
    server.holds.submit = held;
    await press(send());
    await waitFor(() => expect(server.backend.requests.filter(r => r.path.startsWith(companyKeyedRequestPath))).toHaveLength(1));
    const key = await AsyncStorage.getItem(storageKey);
    await switchTo(server, other);
    held.open();
    await waitFor(() => expect(server.committed).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    await waitFor(() => undefined);
    expect(screenText()).not.toContain(tr('rider:corporate.result_title_pending'));
    expect(screenText()).not.toContain(tr('rider:corporate.result_name', { name: 'Empresa de prueba' }));
    expect(await AsyncStorage.getItem(storageKey)).toBe(key);
  });

  it('hides a confirmation already visible when another account signs in', async () => {
    const server = await companyRequestServer('after');
    useAuthStore.setState({ user: { id: companyApplicant } as never });
    await renderScreen(CorporateProfileScreen);
    await waitFor(() => getField(name));
    await fill();
    await press(send());
    await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    await press(send());
    await waitFor(() => expect(screenText()).toContain(tr('rider:corporate.result_name', { name: 'Empresa de prueba' })));
    const key = await AsyncStorage.getItem(storageKey);
    expect(key).not.toBeNull();
    await switchTo(server, other);
    await waitFor(() => expect(screenText()).not.toContain(tr('rider:corporate.result_name', { name: 'Empresa de prueba' })));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await AsyncStorage.getItem(storageKey)).toBe(key);
  });
});

// Round 2, B4: the status read says approved while the account list is still
// empty. The confirmation stays (approved), the pointer stays, no new form,
// and every retry keeps one account.
describe.each(['replay', 'recover'] as const)('profile screen, approved before the list has it (%s)', (path) => {
  it('keeps the confirmation and the pointer, never a new form', { timeout: 30_000 }, async () => {
    const server = await companyRequestServer('after');
    useAuthStore.setState({ user: { id: companyApplicant } as never });
    const first = await renderScreen(CorporateProfileScreen);
    await waitFor(() => getField(name));
    await fill();
    await press(send());
    await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isDisabled(send())).toBe(false));
    if (path === 'replay') {
      await press(send());
    } else {
      await first.unmount();
      await renderScreen(CorporateProfileScreen);
    }
    await waitFor(() => expect(screenText()).toContain(tr('rider:corporate.result_status_unavailable')));
    server.setStatus(server.committed[0]!, 'approved');
    server.statusReads.mode = 'rows';
    for (let i = 0; i < 2; i++) {
      await press(getButton(tr('rider:corporate.result_refresh')));
      await waitFor(() => expect(screenText()).toContain(tr('rider:corporate.result_title_approved')));
      await new Promise((resolve) => setTimeout(resolve, 50));
      await waitFor(() => undefined);
      expect(document.querySelector(`input[placeholder="${name}"]`)).toBeNull();
      expect(await AsyncStorage.getItem(storageKey)).not.toBeNull();
    }
    expect(server.committed).toHaveLength(1);
  });
});

// Round 3, B1: A's request is approved while the account list is still empty,
// and the profile screen stays mounted through a switch of account or a sign
// out. A's approval and company name disappear, A's pointer stays, and A sees
// its own request again when it signs in.
describe.each(['other account', 'signed out'] as const)('profile screen, approved for A, then %s', (change) => {
  const other = '00000000-0000-4000-8000-000000000274';
  it('hides the approval and the company name, keeps the key, and A recovers it', { timeout: 30_000 }, async () => {
    const server = await companyRequestServer('after');
    useAuthStore.setState({ user: { id: companyApplicant } as never });
    const first = await renderScreen(CorporateProfileScreen);
    await waitFor(() => getField(name));
    await fill();
    await press(send());
    await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1));
    await first.unmount();
    server.setStatus(server.committed[0]!, 'approved');
    server.statusReads.mode = 'rows';
    await renderScreen(CorporateProfileScreen);
    await waitFor(() => expect(screenText()).toContain(tr('rider:corporate.result_title_approved')));
    expect(screenText()).toContain(tr('rider:corporate.result_name', { name: 'Empresa de prueba' }));
    const key = await AsyncStorage.getItem(storageKey);
    expect(key).not.toBeNull();
    await act(async () => {
      if (change === 'other account') {
        await server.backend.signIn({ id: other });
        useAuthStore.setState({ user: { id: other } as never });
      } else {
        await server.backend.client.auth.signOut({ scope: 'local' });
        useAuthStore.setState({ user: null });
      }
    });
    await waitFor(() => expect(screenText()).not.toContain(tr('rider:corporate.result_title_approved')));
    await new Promise((resolve) => setTimeout(resolve, 50));
    await waitFor(() => undefined);
    expect(screenText()).not.toContain(tr('rider:corporate.result_title_approved'));
    expect(screenText()).not.toContain('Empresa de prueba');
    expect(await AsyncStorage.getItem(storageKey)).toBe(key);
    await act(async () => {
      await server.backend.signIn({ id: companyApplicant });
      useAuthStore.setState({ user: { id: companyApplicant } as never });
    });
    await waitFor(() => expect(screenText()).toContain(tr('rider:corporate.result_title_approved')));
    expect(screenText()).toContain(tr('rider:corporate.result_name', { name: 'Empresa de prueba' }));
    expect(await AsyncStorage.getItem(storageKey)).toBe(key);
    expect(server.committed).toHaveLength(1);
  });
});

it('TG251 warns when only the contact changed', async () => {
  const server = await open('after');
  const field = getField('Nombre del responsable');
  await typeInto(field, '  QA A  ');
  expect(field.value).toBe('  QA A  ');
  await press(send());
  await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1));
  await typeInto(field, 'QA B');
  expect(field.value).toBe('QA B');
  await press(send());
  await waitFor(() => expect(server.submitted).toHaveBeenCalledTimes(1));
  expect(server.committed).toHaveLength(1);
  expect(server.submissions().map(req => (req.body as { p_request: { contact_name: string } }).p_request.contact_name))
    .toEqual(['QA A', 'QA B']);
  expect(server.requestKeys()).toEqual([server.requestKeys()[0], server.requestKeys()[0]]);
  expect(server.submitted.mock.calls[0]?.[0].kind).toBe('conflict');
});

it('TG251 sends the new contact after an interruption before commit and omits blanks', async () => {
  const server = await open('before');
  const field = getField('Nombre del responsable');
  await typeInto(field, '   ');
  await press(send());
  await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1));
  expect(server.committed).toHaveLength(0);
  expect(server.submissions()[0]!.body).not.toHaveProperty('p_request.contact_name');
  await typeInto(field, '  Ángela  ');
  await press(send());
  await waitFor(() => expect(server.submitted).toHaveBeenCalledTimes(1));
  expect(server.submissions()[1]!.body).toHaveProperty('p_request.contact_name', 'Ángela');
  expect(server.submitted.mock.calls[0]?.[0].kind).toBe('accepted');
  expect(server.committed).toHaveLength(1);
});

it('TG251 sends the monthly rides as a whole number', async () => {
  const server = await open('none');
  const field = getField('Ej: 200');
  await typeInto(field, '1.500');
  expect(field.value).toBe('1500');
  await press(send());
  await waitFor(() => expect(server.submitted).toHaveBeenCalledTimes(1));
  expect(server.submissions()[0]!.body).toHaveProperty('p_request.estimated_rides_per_month', 1500);
});

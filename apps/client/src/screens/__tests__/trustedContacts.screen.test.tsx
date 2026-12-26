import { act } from 'react';
import { Alert } from 'react-native';
import Toast from 'react-native-toast-message';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import TrustedContactsScreen from '../../../app/profile/trusted-contacts';

const rider: User = {
  id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Pasajera Prueba',
  phone: null, is_active: true, level: 'bronce', email: null, avatar_url: null,
  preferred_language: 'es', total_rides: 0, total_spent: 0, cancellation_count: 0,
  last_cancellation_at: null, sms_notifications_enabled: false,
  created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z',
};
const path = '/rest/v1/trusted_contacts';
const contact = (n: number, sharing = false) => ({
  id: 'contact-' + n, name: 'Contacto ' + n, phone: '+1202555010' + n,
  user_id: rider.id, auto_share: sharing, is_emergency: true, relationship: '',
});
const failed = () => json({ message: 'offline' }, { status: 500 });
let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  useAuthStore.getState().setUser(rider);
});

function writes() {
  return backend.requests.filter(req => req.method !== 'GET' && req.method !== 'HEAD')
    .map(req => {
      const url = new URL(req.path, 'https://example.invalid');
      return [req.method, url.pathname, url.searchParams.get('id'), req.body];
    });
}

function sharingSwitch(n: number) {
  const label = tr('trusted_contacts.auto_share') + ', Contacto ' + n;
  const input = document.querySelector<HTMLInputElement>(`input[role="switch"][aria-label="${label}"]`);
  if (!input) throw new Error('Missing switch for ' + label);
  return input;
}

async function open() {
  await renderScreen(TrustedContactsScreen);
  await waitFor(() => sharingSwitch(2), 1200);
}

describe('rider trusted contacts (TG-13)', () => {
  it.each([false, true])('changes only the second contact from auto_share=%s', async initial => {
    backend.onPath(path, req => req.method === 'PATCH'
      ? json(contact(2, !initial))
      : json([contact(1, initial), contact(2, initial)]));
    await open();
    expect(sharingSwitch(2).checked).toBe(initial);
    await press(sharingSwitch(2));
    await waitFor(() => expect(sharingSwitch(2).checked).toBe(!initial), 1200);
    expect(sharingSwitch(1).checked).toBe(initial);
    expect(writes()).toEqual([['PATCH', path, 'eq.contact-2', { auto_share: !initial }]]);
  });

  it('warns when disabling sharing fails and still shows the saved setting', async () => {
    backend.onPath(path, req => req.method === 'GET' ? json([contact(2, true)]) : failed());
    await open();
    await press(sharingSwitch(2));
    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })), 1200);
    expect(sharingSwitch(2).checked).toBe(true);
    expect(writes()).toEqual([['PATCH', path, 'eq.contact-2', { auto_share: false }]]);
  });

  async function askToDelete() {
    await press(getButton(`${tr('delete')}, Contacto 2`));
    const [, message, actions] = vi.mocked(Alert.alert).mock.calls.at(-1)!;
    expect(message).toBe(tr('trusted_contacts.delete_confirm', { name: 'Contacto 2' }));
    return actions!;
  }

  it.each(['toggle', 'delete'])('TG171 keeps a confirmed %s when an older focus read settles', async action => {
    const old = [contact(1, false), contact(2, false)];
    backend.onPath(path, () => json(old));
    await open();
    const reads: ((value: Response) => void)[] = [];
    backend.onPath(path, req => {
      if (req.method === 'PATCH') return json(contact(2, true));
      if (req.method === 'DELETE') return new Response(null, { status: 204 });
      return new Promise<Response>(resolve => { reads.push(resolve); });
    });
    await act(async () => { refocusScreens(); });
    await waitFor(() => expect(reads).toHaveLength(1));
    if (action === 'toggle') await press(sharingSwitch(2));
    else {
      const confirm = (await askToDelete()).find(option => option.style === 'destructive');
      await act(async () => { await confirm!.onPress!(); });
    }
    // TG-481: the read the change cut short is asked again.
    await waitFor(() => expect(reads).toHaveLength(2));
    await act(async () => { reads[0]!(json(old)); });
    expect(writes()).toHaveLength(1);
    if (action === 'toggle') expect(sharingSwitch(2).checked).toBe(true);
    else expect(screenText()).not.toContain('Contacto 2');
  });

  it('requires confirmation, then frees one slot at the five-contact limit', async () => {
    backend.onPath(path, req => req.method === 'DELETE'
      ? new Response(null, { status: 204 })
      : json([1, 2, 3, 4, 5].map(n => contact(n))));
    await open();
    const add = '＋ ' + tr('trusted_contacts.add_contact');
    expect(screenText()).toContain(tr('trusted_contacts.max_reached'));
    expect(queryAllButtons(add)).toHaveLength(0);
    const cancel = (await askToDelete()).find(action => action.style === 'cancel');
    expect(cancel).toBeDefined();
    await act(async () => { await cancel?.onPress?.(); });
    expect(writes()).toEqual([]);
    expect(queryAllButtons(new RegExp(`^${tr('delete')}, `))).toHaveLength(5);
    const confirm = (await askToDelete()).find(action => action.style === 'destructive');
    await act(async () => { await confirm!.onPress!(); });
    expect(writes()).toEqual([['DELETE', path, 'eq.contact-2', null]]);
    expect(screenText()).not.toContain('Contacto 2');
    expect(queryAllButtons(new RegExp(`^${tr('delete')}, `))).toHaveLength(4);
    expect(screenText()).not.toContain(tr('trusted_contacts.max_reached'));
    expect(getButton(add)).toBeDefined();
  });

  it('keeps the row and warns the rider when deletion fails', async () => {
    backend.onPath(path, req => req.method === 'GET' ? json([contact(1), contact(2)]) : failed());
    await open();
    const confirm = (await askToDelete()).find(action => action.style === 'destructive');
    await act(async () => { await confirm!.onPress!(); });
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    expect(writes()).toEqual([['DELETE', path, 'eq.contact-2', null]]);
    expect(screenText()).toContain('Contacto 2');
  });

  it('retries a failed load without treating it as an empty list', async () => {
    backend.onPath(path, failed);
    await renderScreen(TrustedContactsScreen);
    const retry = await waitFor(() => getButton(tr('retry')), 1200);
    expect(screenText()).not.toContain(tr('trusted_contacts.no_contacts_desc'));
    backend.onPath(path, () => json([contact(2, true)]));
    await press(retry);
    await waitFor(() => expect(sharingSwitch(2).checked).toBe(true), 1200);
    expect(queryAllButtons(tr('retry'))).toHaveLength(0);
    expect(writes()).toEqual([]);
  });

  it('refreshes the sharing preference when the rider returns', async () => {
    backend.onPath(path, () => json([contact(2, false)]));
    await open();
    expect(sharingSwitch(2).checked).toBe(false);
    backend.onPath(path, () => json([contact(2, true)]));
    await act(async () => { refocusScreens(); });
    await waitFor(() => expect(sharingSwitch(2).checked).toBe(true), 1200);
    expect(writes()).toEqual([]);
  });
});

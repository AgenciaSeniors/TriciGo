// ============================================================
// TG-481: the trusted contacts on screen are always the ones of the account signed in.
//
// A contact deleted right after another was added dropped the read that brought the new one, and
// nobody asked again: it was saved, and not on screen. What an account was saving, or was asked to
// confirm, belongs to that account: with another one signed in it says and does nothing.
// ============================================================

import { act } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, Platform, type AlertButton } from 'react-native';
import Toast from 'react-native-toast-message';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { getSupabaseClient } from '@tricigo/api';
import { signedInUserId, useAuthStore } from '@/stores/auth.store';
import TrustedContactsScreen from '../../../app/profile/trusted-contacts';

// On a phone the module asks for expo-secure-store with a require, which no stub reaches.
(Platform as { OS: string }).OS = 'web';
const { useAuthInit } = await import('@/hooks/useAuth');
(Platform as { OS: string }).OS = 'android';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const PATH = '/rest/v1/trusted_contacts';
const PHONE = '+53 5XXXXXXX o 6XXXXXXX';

const contact = (owner: string, name: string, emergency = false) => ({
  id: name, user_id: owner, name, phone: '+5350000002', relationship: '', auto_share: true, is_emergency: emergency, created_at: '2026-12-10T15:00:00Z',
});
type Row = ReturnType<typeof contact>;

let backend: FakeSupabase;
let stored: Row[];
/** The requests of this method wait here until the test lets them go. */
let held: { method: string; go: () => Promise<void> }[];
let holding: string | null;
let failing: string | null;

/** Whoever the token says, as the server reads it: RLS gives each account only its own rows. */
const caller = (req: FakeRequest) =>
  (JSON.parse(atob(req.headers.authorization!.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as { sub: string }).sub;

function answer(req: FakeRequest, who: string): Response {
  const url = new URL(req.path, 'https://example.invalid').searchParams;
  if (req.method === failing) return json({ code: 'XX000', message: 'boom', details: null, hint: null }, { status: 500 });
  if (req.method === 'HEAD') return emptyRestResponse(req);
  if (req.method === 'GET') return json(stored.filter((c) => c.user_id === who && url.get('user_id') === `eq.${c.user_id}`));
  if (req.method === 'POST') {
    const row = { ...contact(who, 'x'), ...(req.body as object), id: 'new' };
    stored = [...stored, row].sort((a, b) => Number(b.is_emergency) - Number(a.is_emergency));
    return json(row, { status: 201 });
  }
  const id = url.get('id')!.slice('eq.'.length);
  const mine = (c: Row) => c.user_id === who && c.id === id;
  if (req.method === 'DELETE') { stored = stored.filter((c) => !mine(c)); return new Response(null, { status: 204 }); }
  if (req.method === 'PATCH') { stored = stored.map((c) => (mine(c) ? { ...c, ...(req.body as object) } : c)); return json(stored.find(mine)); }
  return emptyRestResponse(req);
}

beforeEach(async () => {
  vi.mocked(Alert.alert).mockClear();
  stored = [contact(A, 'Ana'), contact(A, 'Beto'), contact(B, 'Luz')];
  held = []; holding = null; failing = null;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath(PATH, (req) => {
    const who = caller(req);
    if (req.method !== holding) return answer(req, who);
    return new Promise<Response>((resolve) => {
      held.push({ method: req.method, go: async () => { await act(async () => { resolve(answer(req, who)); }); await flush(); } });
    });
  });
  useAuthStore.setState({ sessionUserId: undefined });
  await signIn(A);
});

async function signIn(id: string) {
  await backend.signIn({ id });
  await act(async () => { useAuthStore.getState().setUser({ id, full_name: 'Prueba', role: 'customer', level: 'bronce', is_active: true } as never); });
}
async function open() {
  await renderScreen(TrustedContactsScreen);
  await waitFor(() => expect(screenText()).toContain('Beto'));
}
const sent = (method: string) => backend.requests.filter((r) => r.path.startsWith(PATH) && r.method === method);
const waitHeld = () => waitFor(() => expect(held.length).toBeGreaterThan(0));
/** Lets every held request go, oldest first, with the ones its answers start. */
async function answerAll() { for (let i = 0; i < held.length; i += 1) await held[i]!.go(); }

async function save(name: string, emergency = false) {
  await press(getButton(`＋ ${tr('trusted_contacts.add_contact')}`));
  await typeInto(getField('Juan Pérez'), name);
  await typeInto(getField(PHONE), '+53 5 000 0003');
  if (emergency) await press(document.querySelector<HTMLInputElement>(`input[role="switch"][aria-label="${tr('trusted_contacts.is_emergency')}"]`)!);
  await press(getButton(tr('save')));
}
/** Taps the bin of a contact and gives back the red button of the question. */
async function askToDelete(name: string) {
  const row = stored.filter((c) => c.user_id === A).findIndex((c) => c.name === name);
  await press(queryAllButtons(tr('delete'))[row]!);
  const buttons = vi.mocked(Alert.alert).mock.calls.at(-1)![2] as AlertButton[];
  const confirm = buttons.find((b) => b.style === 'destructive')!;
  // The answer can be held: the tap ends before the write does.
  return () => act(async () => { void confirm.onPress!(); });
}
const share = (name: string) =>
  document.querySelector<HTMLInputElement>(`input[role="switch"][aria-label="${tr('trusted_contacts.auto_share')}, ${name}"]`)!;

describe('another account signs in on this phone', () => {
  it('takes the contacts of the one before off the screen, before the new list arrives', async () => {
    await open();
    holding = 'GET';
    await signIn(B);
    await waitHeld();
    expect(screenText()).not.toContain('Ana');
    expect(screenText()).not.toContain('Beto');
    await answerAll();
    expect(screenText()).toContain('Luz');
  });

  it('keeps them off when the new list cannot be read', async () => {
    await open();
    failing = 'GET';
    await signIn(B);
    await waitFor(() => expect(queryAllButtons(tr('retry'))).toHaveLength(1));
    failing = null; holding = 'GET';
    await press(queryAllButtons(tr('retry'))[0]!);
    await waitHeld();
    expect(screenText()).not.toContain('Ana');
    expect(screenText()).not.toContain('Beto');
  });

  it.each([['saved', false], ['refused', true]])('a contact of the one before %s late changes nothing and says nothing', async (_, refused) => {
    await open();
    holding = 'POST';
    await save('Nuevo');
    await waitHeld();
    await signIn(B);
    await waitFor(() => expect(screenText()).toContain('Luz'));
    const reads = sent('GET').length;
    if (refused) failing = 'POST';
    await held[0]!.go();
    expect(screenText()).toContain('Luz');
    expect(screenText()).not.toContain('Nuevo');
    expect(sent('GET')).toHaveLength(reads);
    expect(Toast.show).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('does not keep what the one before was writing', async () => {
    await open();
    await press(getButton(`＋ ${tr('trusted_contacts.add_contact')}`));
    await typeInto(getField('Juan Pérez'), 'Nuevo');
    await signIn(B);
    await waitFor(() => expect(screenText()).toContain('Luz'));
    await press(getButton(`＋ ${tr('trusted_contacts.add_contact')}`));
    expect((getField('Juan Pérez') as HTMLInputElement).value).toBe('');
  });

  it.each(['PATCH', 'DELETE'])('a %s of the one before that fails late says nothing', async (method) => {
    await open();
    holding = method;
    if (method === 'PATCH') await press(share('Ana'));
    else await (await askToDelete('Beto'))();
    await waitHeld();
    await signIn(B);
    await waitFor(() => expect(screenText()).toContain('Luz'));
    failing = method;
    await held[0]!.go();
    expect(Toast.show).not.toHaveBeenCalled();
    expect(screenText()).toContain('Luz');
  });

  it('a question the one before left open deletes nothing', async () => {
    await open();
    const confirm = await askToDelete('Beto');
    await signIn(B);
    await confirm();
    await flush();
    expect(sent('DELETE')).toHaveLength(0);
  });
});

describe('two changes in a row', () => {
  it.each(['delete', 'switch'])('a %s right after a contact is added keeps the new contact', async (change) => {
    await open();
    holding = 'GET';
    await save('Nuevo');
    await waitFor(() => expect(stored.some((c) => c.name === 'Nuevo')).toBe(true));
    await flush();
    if (change === 'delete') await (await askToDelete('Beto'))();
    else await press(share('Ana'));
    await flush();
    await answerAll();
    expect(screenText()).toContain('Nuevo');
    if (change === 'delete') expect(screenText()).not.toContain('Beto');
    else expect(share('Ana').checked).toBe(false);
  });

  it('a contact added while the list is read for the first time does not hide the rest', async () => {
    holding = 'GET';
    await renderScreen(TrustedContactsScreen);
    await waitHeld();
    await save('Nuevo');
    await waitFor(() => expect(stored.some((c) => c.name === 'Nuevo')).toBe(true));
    await flush();
    await answerAll();
    for (const name of ['Ana', 'Beto', 'Nuevo']) expect(screenText().split(name)).toHaveLength(2);
  });

  it('a new emergency contact goes first, where the server lists it', async () => {
    await open();
    await save('Nuevo', true);
    await waitFor(() => expect(screenText()).toContain('Nuevo'));
    expect(screenText().indexOf('Nuevo')).toBeLessThan(screenText().indexOf('Ana'));
  });
});

// The session changes before the row of the new account arrives: until then the store still has the
// user of the one before. This is the app's real listener; the helpers above change both at once.
describe('while the row of the account that just signed in is still on its way', () => {
  function App() { useAuthInit(); return <TrustedContactsScreen />; }
  /** The reads of this account's row wait here, then answer or fail. */
  let rows: ((ok: boolean) => void)[];
  let slow: string[];

  beforeEach(async () => {
    rows = []; slow = [B];
    const row = (id: string) => ({ id, full_name: 'Prueba', role: 'customer', level: 'bronce', is_active: true });
    backend.onPath('/rest/v1/users', (req) => {
      const who = caller(req);
      if (!slow.includes(who)) return restRowsResponse(req, [row(who)]);
      return new Promise<Response>((resolve) => rows.push((ok) =>
        resolve(ok ? restRowsResponse(req, [row(who)]) : json({ code: 'XX000', message: 'boom', details: null, hint: null }, { status: 500 }))));
    });
    await renderScreen(App);
    await waitFor(() => expect(screenText()).toContain('Beto'), 3000);
  });

  async function bSignsIn() {
    await act(async () => { await backend.signIn({ id: B }); });
    await waitFor(() => expect(rows.length).toBeGreaterThan(0), 3000);
    expect(useAuthStore.getState().user?.id).toBe(A);
  }
  const answerRows = (ok: boolean) => act(async () => { for (const go of rows.splice(0)) go(ok); });
  function expectNothingOfA() {
    for (const name of ['Ana', 'Beto', 'Nuevo']) expect(screenText()).not.toContain(name);
    expect(Toast.show).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  }

  it('its list, and what it was writing, are gone', async () => {
    await press(getButton(`＋ ${tr('trusted_contacts.add_contact')}`));
    await typeInto(getField('Juan Pérez'), 'Nuevo');
    await bSignsIn();
    expectNothingOfA();
    expect(document.querySelector('[placeholder="Juan Pérez"]')).toBeNull();
    await answerRows(true);
    await waitFor(() => expect(screenText()).toContain('Luz'), 3000);
    expectNothingOfA();
  });

  it.each([['saved', false], ['refused', true]])('a contact it was saving, %s now, says nothing', async (_, refused) => {
    holding = 'POST';
    await save('Nuevo');
    await waitHeld();
    await bSignsIn();
    if (refused) failing = 'POST';
    await held[0]!.go();
    expectNothingOfA();
    failing = null;
    await answerRows(true);
    await waitFor(() => expect(screenText()).toContain('Luz'), 3000);
    expectNothingOfA();
  });

  it('a question it left open deletes nothing', async () => {
    const confirm = await askToDelete('Beto');
    vi.mocked(Alert.alert).mockClear();
    await bSignsIn();
    await confirm();
    await flush();
    expect(sent('DELETE')).toHaveLength(0);
    expectNothingOfA();
  });

  it('with that row not read, the account before does not come back', async () => {
    await bSignsIn();
    await answerRows(false);
    await flush();
    expectNothingOfA();
    expect(useAuthStore.getState().user?.id).not.toBe(A);
  });

  it('the row of the account before, answered after the new one, does not bring it back', async () => {
    slow = [A];
    await act(async () => { await backend.signIn({ id: A }); });
    await waitFor(() => expect(rows.length).toBeGreaterThan(0), 3000);
    await act(async () => { await backend.signIn({ id: B }); });
    await waitFor(() => expect(screenText()).toContain('Luz'), 3000);
    await answerRows(true);
    await flush();
    expect(useAuthStore.getState().user?.id).toBe(B);
    expect(screenText()).toContain('Luz');
    expectNothingOfA();
  });

  it('signing out with that row on its way leaves nobody signed in when it arrives', async () => {
    await bSignsIn();
    await act(async () => { await getSupabaseClient().auth.signOut({ scope: 'local' }); });
    await answerRows(true);
    await flush();
    expect(useAuthStore.getState()).toMatchObject({ user: null, isAuthenticated: false });
  });

  it('that row failing after a third account signed in does not send it to the login', async () => {
    const C = '33333333-3333-4333-8333-333333333333';
    slow = [B, C];
    await bSignsIn();
    const [ofB] = rows.splice(0);
    await act(async () => { await backend.signIn({ id: C }); });
    await waitFor(() => expect(rows.length).toBeGreaterThan(0), 3000);
    await act(async () => { ofB!(false); });
    await flush();
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expectNothingOfA();
    await answerRows(true);
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(C), 3000);
  });

  // The restore from the phone's own copy reads it, and what happens meanwhile is newer (TG-481).
  describe('and that read failed, with the copy of the phone still to answer', () => {
    /** Reads of the saved account wait here; it is A's, written when A signed in. */
    let copy: (() => void)[];
    beforeEach(async () => {
      copy = [];
      const saved = JSON.stringify({ id: A, full_name: 'Prueba', role: 'customer', level: 'bronce', is_active: true });
      vi.spyOn(AsyncStorage, 'getItem').mockImplementation((key: string) =>
        key === 'tricigo_client_user_cache_v1' ? new Promise((resolve) => copy.push(() => resolve(saved))) : Promise.resolve(null));
      await bSignsIn();
      await answerRows(false);
      await waitFor(() => expect(copy.length).toBeGreaterThan(0), 3000);
    });
    afterEach(() => { vi.mocked(AsyncStorage.getItem).mockRestore(); });
    const answerCopy = async () => { await act(async () => { for (const go of copy.splice(0)) go(); }); await flush(); };

    it('the same account that loads meanwhile stays signed in', async () => {
      await act(async () => { await backend.signIn({ id: B }); });
      await waitFor(() => expect(rows.length).toBeGreaterThan(0), 3000);
      await answerRows(true);
      await waitFor(() => expect(screenText()).toContain('Luz'), 3000);
      await answerCopy();
      expect(useAuthStore.getState()).toMatchObject({ user: { id: B }, isAuthenticated: true });
      expect(screenText()).toContain('Luz');
    });

    it('a third account that signs in meanwhile stays signed in', async () => {
      const C = '33333333-3333-4333-8333-333333333333';
      await act(async () => { await backend.signIn({ id: C }); });
      await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(C), 3000);
      await answerCopy();
      expect(useAuthStore.getState()).toMatchObject({ user: { id: C }, isAuthenticated: true });
    });

    it('signing out meanwhile leaves nobody signed in', async () => {
      await act(async () => { await getSupabaseClient().auth.signOut({ scope: 'local' }); });
      await waitFor(() => expect(useAuthStore.getState().user).toBeNull(), 3000);
      await answerCopy();
      expect(useAuthStore.getState()).toMatchObject({ user: null, sessionUserId: null, isAuthenticated: false });
      // And between the sign-out and that, the account that was on screen is already nobody's.
      expect(signedInUserId({ user: { id: A } as never, sessionUserId: null })).toBeUndefined();
      expectNothingOfA();
    });
  });
});

it('signing out while the app starts leaves nobody signed in when the account arrives', async () => {
  function App() { useAuthInit(); return null; }
  useAuthStore.getState().reset();
  let arrive: (() => void) | undefined;
  backend.onPath('/rest/v1/users', (req) => new Promise<Response>((resolve) => {
    arrive = () => resolve(restRowsResponse(req, [{ id: A, full_name: 'Prueba', role: 'customer', level: 'bronce', is_active: true }]));
  }));
  await renderScreen(App);
  await waitFor(() => expect(arrive).toBeDefined(), 3000);
  await act(async () => { await getSupabaseClient().auth.signOut({ scope: 'local' }); });
  await act(async () => { arrive!(); });
  await flush();
  expect(useAuthStore.getState()).toMatchObject({ user: null, isAuthenticated: false });
});

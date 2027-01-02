// TG-296: a push to one person goes only to a user picked from the current results.
// Editing or clearing the search drops the pick; late or failed searches never touch newer state.
// adminService.getUsers and notificationService.sendAdminPush are local spies: no push is ever sent.
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminService, notificationService } from '@tricigo/api';
import type { User } from '@tricigo/types';
import { canOpenPanelPath, panelCan } from '@tricigo/utils/adminPanelAccess';
import { flush, getButton, getField, getSelect, isDisabled, press, renderScreen, screenText, selectOption, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import NotificationsPage from '@/app/notifications/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const panel = vi.hoisted(() => ({ role: 'admin' as string | null, loading: false }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => panel }));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));

const SEARCH = 'Buscar por nombre, teléfono o email…';
const SELECTED = 'Usuario seleccionado';
const person = (id: string, full_name: string, phone: string) => ({ id, full_name, phone } as unknown as User);
const ALFA = person('aaaaaaaa-0000-4000-8000-000000000001', 'Alfa Uno', '+5350000001');
const ALFA_TWIN = person('aaaaaaaa-0000-4000-8000-000000000002', 'Alfa Uno', '+5350000002');
const BETA = person('bbbbbbbb-0000-4000-8000-000000000001', 'Beta Dos', '+5350000003');

let backend: FakeSupabase;
let send: ReturnType<typeof vi.spyOn>;
let search: ReturnType<typeof vi.spyOn>;
type Pending = { query: string; resolve: (users: User[]) => void; reject: (err: unknown) => void };
let pending: Pending[];
let instant: Record<string, User[]> | null;

const open = () => renderScreen(() => <AdminToastProvider><NotificationsPage /></AdminToastProvider>);
const searchField = () => getField(SEARCH) as HTMLInputElement;
const sendButton = () => getButton('Enviar push');
const resultRows = () => Array.from(document.querySelectorAll('button')).filter(b => b.querySelector('.font-mono') && /\+53/.test(b.textContent ?? ''));
const rowFor = (phone: string) => resultRows().find(b => b.textContent?.includes(phone));
const answer = async (query: string, users: User[]) => { pending.find(p => p.query === query)!.resolve(users); await flush(); };
const fail = async (query: string) => { pending.find(p => p.query === query)!.reject(new Error('down')); await flush(); };

async function startDraft() {
  await open();
  await press(getButton('Nuevo aviso'));
  if (panel.role !== 'operator') await selectOption(getSelect('Audiencia'), 'user');
  await typeInto(getField('Lo que aparece en la notificación'), 'Hola');
  await typeInto(getField('Mensaje que va a leer el usuario'), 'Mensaje');
}

async function pickAlfa() {
  instant = { Alfa: [ALFA] };
  await typeInto(searchField(), 'Alfa');
  await waitFor(() => expect(rowFor(ALFA.phone!)).toBeTruthy());
  await press(rowFor(ALFA.phone!)!);
  expect(screenText()).toContain(SELECTED);
  expect(isDisabled(sendButton())).toBe(false);
}

function expectNoRecipient() {
  expect(screenText()).not.toContain(SELECTED);
  expect(isDisabled(sendButton())).toBe(true);
}

beforeEach(async () => {
  panel.role = 'admin'; panel.loading = false;
  pending = []; instant = null;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', request => restRowsResponse(request, []));
  await backend.signIn({ id: 'admin-fixture' });
  send = vi.spyOn(notificationService, 'sendAdminPush').mockResolvedValue({ successCount: 1, errorCount: 0 } as never);
  search = vi.spyOn(adminService, 'getUsers').mockImplementation((_page, _size, filters) => {
    const query = filters?.search ?? '';
    if (instant && instant[query]) return Promise.resolve(instant[query]!);
    return new Promise<User[]>((resolve, reject) => { pending.push({ query, resolve, reject }); });
  });
});

afterEach(() => { send.mockRestore(); search.mockRestore(); });

describe.each(['admin', 'super_admin', 'operator'])('recipient of a push to one person as %s', role => {
  beforeEach(() => { panel.role = role; });

  it('drops the pick when the search is edited, and only a new pick sends', async () => {
    await startDraft();
    await pickAlfa();
    instant = { Beta: [BETA] };
    await typeInto(searchField(), 'Beta');
    expectNoRecipient();
    await press(sendButton());
    expect(send).not.toHaveBeenCalled();
    await waitFor(() => expect(rowFor(BETA.phone!)).toBeTruthy());
    expectNoRecipient();
    await press(rowFor(BETA.phone!)!);
    expect(screenText()).toContain(SELECTED);
    await press(sendButton());
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]![0]).toEqual({ userId: BETA.id });
    expect(send.mock.calls[0]![1]).toEqual({ title: 'Hola', body: 'Mensaje' });
  });

  it('drops the pick when the search is cleared and keeps the draft', async () => {
    await startDraft();
    await pickAlfa();
    await typeInto(searchField(), '');
    expectNoRecipient();
    expect((getField('Lo que aparece en la notificación') as HTMLInputElement).value).toBe('Hola');
    expect((getField('Mensaje que va a leer el usuario') as HTMLTextAreaElement).value).toBe('Mensaje');
    await press(sendButton());
    expect(send).not.toHaveBeenCalled();
  });

  it('never restores a pick by re-typing the same label, even with two people of that name', async () => {
    await startDraft();
    await pickAlfa();
    instant = { 'Alfa Un': [ALFA, ALFA_TWIN], 'Alfa Uno': [ALFA, ALFA_TWIN] };
    await typeInto(searchField(), 'Alfa Un');
    expectNoRecipient();
    await typeInto(searchField(), 'Alfa Uno');
    await waitFor(() => expect(resultRows()).toHaveLength(2));
    expectNoRecipient();
    await press(rowFor(ALFA_TWIN.phone!)!);
    await press(sendButton());
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]![0]).toEqual({ userId: ALFA_TWIN.id });
  });

  it('keeps the newer list when a slow search answers after a fast one', async () => {
    await startDraft();
    await typeInto(searchField(), 'Alfa');
    await typeInto(searchField(), 'Beta');
    await answer('Beta', [BETA]);
    await answer('Alfa', [ALFA]);
    expect(rowFor(BETA.phone!)).toBeTruthy();
    expect(rowFor(ALFA.phone!)).toBeUndefined();
    expectNoRecipient();
  });

  it('leaves no stale row when the newest search fails after an older one succeeded', async () => {
    await startDraft();
    await typeInto(searchField(), 'Alfa');
    await typeInto(searchField(), 'Beta');
    await answer('Alfa', [ALFA]);
    expect(rowFor(ALFA.phone!)).toBeUndefined();
    await fail('Beta');
    expect(resultRows()).toHaveLength(0);
    expectNoRecipient();
  });

  it('ignores an older search that answers or fails after a pick', async () => {
    await startDraft();
    await typeInto(searchField(), 'Al');
    instant = { Alfa: [ALFA] };
    await typeInto(searchField(), 'Alfa');
    await waitFor(() => expect(rowFor(ALFA.phone!)).toBeTruthy());
    await press(rowFor(ALFA.phone!)!);
    await answer('Al', [BETA]);
    expect(resultRows()).toHaveLength(0);
    expect(screenText()).toContain(SELECTED);
    expect(searchField().value).toBe('Alfa Uno');
  });

  it('starts empty after cancel and reopen, even if a search answers late', async () => {
    await startDraft();
    await pickAlfa();
    await typeInto(searchField(), 'Beta');
    await press(getButton('Cancelar'));
    await press(getButton('Nuevo aviso'));
    if (role !== 'operator') await selectOption(getSelect('Audiencia'), 'user');
    await answer('Beta', [BETA]);
    expect(resultRows()).toHaveLength(0);
    expect(searchField().value).toBe('');
    await typeInto(getField('Lo que aparece en la notificación'), 'Hola');
    await typeInto(getField('Mensaje que va a leer el usuario'), 'Mensaje');
    expectNoRecipient();
  });
});

describe('audiences', () => {
  it('keeps the operator to one person, with no group audiences', async () => {
    panel.role = 'operator';
    await open();
    await press(getButton('Nuevo aviso'));
    const audience = getSelect('Audiencia') as HTMLSelectElement;
    expect(Array.from(audience.options).map(o => o.value)).toEqual(['user']);
    expect(searchField()).toBeTruthy();
  });

  it('clears results and the pick when the admin switches audience both ways', async () => {
    await startDraft();
    instant = { Alfa: [ALFA] };
    await typeInto(searchField(), 'Alfa');
    await waitFor(() => expect(rowFor(ALFA.phone!)).toBeTruthy());
    await selectOption(getSelect('Audiencia'), 'all');
    await selectOption(getSelect('Audiencia'), 'user');
    expect(resultRows()).toHaveLength(0);
    expect(searchField().value).toBe('');
    await typeInto(searchField(), 'Beta');
    await selectOption(getSelect('Audiencia'), 'drivers');
    await selectOption(getSelect('Audiencia'), 'user');
    await answer('Beta', [BETA]);
    expect(resultRows()).toHaveLength(0);
    expectNoRecipient();
  });

  it('still asks to confirm a group send and never sends without confirming', async () => {
    await open();
    await press(getButton('Nuevo aviso'));
    await selectOption(getSelect('Audiencia'), 'drivers');
    await typeInto(getField('Lo que aparece en la notificación'), 'Hola');
    await typeInto(getField('Mensaje que va a leer el usuario'), 'Mensaje');
    await press(sendButton());
    await waitFor(() => expect(screenText()).toContain('Enviar a: Conductores'));
    expect(send).not.toHaveBeenCalled();
  });

  it('gives marketing no access to the page or to pushes', () => {
    expect(canOpenPanelPath('marketing', '/notifications')).toBe(false);
    expect(panelCan('marketing', 'push.one')).toBe(false);
    expect(panelCan('marketing', 'push.broadcast')).toBe(false);
  });
});

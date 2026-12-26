// ============================================================
// Cuenta Corporativa: removing an employee (TG-492).
// Their rides without a driver are canceled with it, and the ones with a driver
// go on, paid by the company: the question says how many of each before anything
// happens, and with numbers that changed meanwhile it asks again.
// ============================================================

import { act } from 'react';
import { Alert } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
// The payment WebView is a native module.
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
}));

import { i18n } from '@tricigo/i18n';
import CorporateProfileScreen from '../../../app/profile/corporate';
import { useAuthStore } from '@/stores/auth.store';

const ANA = '00000000-0000-4000-8000-00000000c001';
const LUIS = '00000000-0000-4000-8000-00000000c002';
const COMPANY = {
  id: '00000000-0000-4000-8000-00000000c0a1', name: 'Empresa de prueba', status: 'approved', created_by: ANA,
  monthly_budget_trc: 0, per_ride_cap_trc: 0, current_month_spent: 0,
  allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
};
/** The text in the language of the test. */
const rider = (key: string) => String(i18n.t(key, { ns: 'rider' }));
const REMOVE = 'corporate.remove_employee_title';
const missing = () => json({ code: 'PGRST202', message: 'Could not find the function in the schema cache' }, { status: 404 });

let backend: FakeSupabase;
/** What the server answers for the person's rides, and to the removal. */
let open: () => Response | Promise<Response>;
let removal: () => Response;
let luisIsIn: boolean;

const calls = (fn: string) => backend.requests.filter((r) => r.path.startsWith(`/rest/v1/rpc/${fn}`));
const patches = () => backend.requests.filter((r) => r.method === 'PATCH' && r.path.startsWith('/rest/v1/corporate_employees'));
const asked = () => vi.mocked(Alert.alert).mock.calls;
type AlertButton = { text?: string; style?: string; onPress?: () => unknown };
const lastButtons = () => asked().at(-1)![2] as AlertButton[];
const yes = () => act(async () => { await lastButtons().find((b) => b.style === 'destructive')!.onPress!(); });

beforeEach(async () => {
  await i18n.changeLanguage('es');
  open = () => json({ to_cancel: 1, to_pay: 2 });
  removal = () => { luisIsIn = false; return json({ removed: true, to_cancel: 1, to_pay: 2 }); };
  luisIsIn = true;
  backend = installFakeSupabase();
  await backend.signIn({ id: ANA });
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/corporate_employees', (req) => {
    if (req.method === 'PATCH') { luisIsIn = false; return json([{ id: 'e2' }]); }
    return restRowsResponse(req, [{ role: 'admin', corporate_account_id: COMPANY.id, corporate_accounts: COMPANY }]);
  });
  backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [COMPANY]));
  backend.onPath('/rest/v1/rpc/get_corporate_employees', () => json([
    { id: 'e1', corporate_account_id: COMPANY.id, user_id: ANA, role: 'admin', is_active: true, full_name: 'Ana Pérez', phone: '+5355550101', created_at: '2026-11-01T10:00:00Z' },
    ...(luisIsIn ? [{ id: 'e2', corporate_account_id: COMPANY.id, user_id: LUIS, role: 'employee', is_active: true, full_name: 'Luis Díaz', phone: '+5355550133', created_at: '2026-11-02T10:00:00Z' }] : []),
  ]));
  backend.onPath('/rest/v1/rpc/corporate_open_rides', () => open());
  backend.onPath('/rest/v1/rpc/remove_corporate_employee', () => removal());
  useAuthStore.setState({ user: { id: ANA } as never });
});

/** The list of employees, open, and the × of Luis: the only one there is. */
async function openEmployees() {
  await renderScreen(CorporateProfileScreen);
  await press(await waitFor(() => getButton(rider('corporate.employees_section'))));
  return waitFor(() => getButton(rider(REMOVE)));
}

describe('client Cuenta Corporativa, removing an employee', { timeout: 30_000 }, () => {
  it('says how many rides are canceled and how many are still paid, before removing anybody', async () => {
    await press(await openEmployees());
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(asked()[0]![1]).toBe([
      '¿Quitar a Luis Díaz?',
      'Tiene 1 viaje sin conductor: se cancela, y le avisamos que puede pedirlo por su cuenta.',
      'Tiene 2 viajes con conductor: siguen, y los paga la empresa.',
    ].join('\n\n'));
    expect(lastButtons().map((b) => b.text)).toEqual(['Cancelar', 'Quitar']);
    expect(calls('corporate_open_rides')[0]!.body).toEqual({ p_account_id: COMPANY.id, p_user_id: LUIS });
    expect(calls('remove_corporate_employee')).toHaveLength(0);

    await yes();
    expect(calls('remove_corporate_employee')[0]!.body).toEqual({ p_account_id: COMPANY.id, p_user_id: LUIS, p_expected_cancel: 1, p_expected_pay: 2 });
    expect(patches()).toHaveLength(0);
    await waitFor(() => expect(queryAllButtons(rider(REMOVE))).toHaveLength(0));
  });

  it('asks again with the numbers of now when a driver took one meanwhile', async () => {
    const accept = removal;
    removal = () => json({ error: 'rides_changed', to_cancel: 0, to_pay: 3 });
    await press(await openEmployees());
    await waitFor(() => expect(asked()).toHaveLength(1));
    await yes();
    await waitFor(() => expect(asked()).toHaveLength(2));
    expect(asked()[1]![1]).toBe([
      '¿Quitar a Luis Díaz?',
      'Sus viajes cambiaron mientras decidías. Ahora queda así:',
      'Tiene 3 viajes con conductor: siguen, y los paga la empresa.',
    ].join('\n\n'));
    expect(luisIsIn).toBe(true);

    removal = accept;
    await yes();
    expect(calls('remove_corporate_employee').at(-1)!.body).toMatchObject({ p_expected_cancel: 0, p_expected_pay: 3 });
    await waitFor(() => expect(queryAllButtons(rider(REMOVE))).toHaveLength(0));
  });

  it('removes nobody without the numbers: a failed read says so and asks nothing', async () => {
    open = () => json({ code: '42501', message: 'Solo un administrador de la empresa puede ver sus viajes.', details: 'not_corporate_admin' }, { status: 403 });
    await press(await openEmployees());
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(asked()[0]![0]).toBe('Error');
    expect(asked()[0]![2]).toBeUndefined();
    expect(calls('remove_corporate_employee')).toHaveLength(0);
    // And the button works again.
    open = () => json({ to_cancel: 0, to_pay: 0 });
    await press(getButton(rider(REMOVE)));
    await waitFor(() => expect(asked()).toHaveLength(2));
    expect(asked()[1]![1]).toContain('No tiene viajes en curso ni programados con la empresa.');
  });

  it('reads once: while the numbers are on their way the button waits', async () => {
    let answer!: () => void;
    open = () => new Promise<Response>((resolve) => { answer = () => resolve(json({ to_cancel: 0, to_pay: 0 })); });
    const remove = await openEmployees();
    await press(remove);
    await waitFor(() => expect(isDisabled(getButton(rider(REMOVE)))).toBe(true));
    await press(getButton(rider(REMOVE)));
    expect(calls('corporate_open_rides')).toHaveLength(1);
    await act(async () => { answer(); });
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(isDisabled(getButton(rider(REMOVE)))).toBe(false);
  });

  it('on a server without the rule it asks and removes as before, and promises nothing of the rides', async () => {
    open = missing;
    removal = missing;
    await press(await openEmployees());
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(asked()[0]![1]).toBe('¿Quitar a Luis Díaz?');
    await yes();
    expect(calls('remove_corporate_employee')).toHaveLength(0);
    expect(patches()).toHaveLength(1);
    expect(patches()[0]!.body).toEqual({ is_active: false });
  });

  it.each([
    ['en', ['Remove Luis Díaz?', 'They have 1 ride without a driver: it is canceled, and we tell them they can request it on their own.', 'They have 2 rides with a driver: they go on, and the company pays for them.']],
    ['pt', ['Remover Luis Díaz?', 'Tem 1 viagem sem motorista: ela é cancelada, e avisamos que pode pedi-la por conta própria.', 'Tem 2 viagens com motorista: elas continuam, e a empresa paga.']],
  ])('says it in %s', async (language, lines) => {
    await i18n.changeLanguage(language);
    await press(await openEmployees());
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(asked()[0]![1]).toBe(lines.join('\n\n'));
  });
});

// It said "employee" and "admin", as the database keeps them, in every language.
it.each(['es', 'en', 'pt'])('the list names the role of each person in %s', { timeout: 30_000 }, async (language) => {
  await i18n.changeLanguage(language);
  await openEmployees();
  const labels = Array.from(document.querySelectorAll('[aria-label]'), (node) => node.getAttribute('aria-label'));
  expect(labels).toEqual(expect.arrayContaining([rider('corporate.role_admin'), rider('corporate.role_employee')]));
  expect(labels).not.toContain('admin');
  expect(labels).not.toContain('employee');
});

// TG-145 C: the Team tab, real-email search, ride search by either party, the ride filters and
// the suspect distance warning, through the real pages, services, paging hook and table.
import UsersPage from '@/app/users/page';
import RidesPage from '@/app/rides/page';
import type { ComponentProps, ComponentType } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { advance, flush, getButton, getField, press, renderScreen, screenText, selectOption, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { at, countResponse, id, params } from './pagingFixture';

const nav = vi.hoisted(() => ({ role: 'operator', router: { push: vi.fn() } }));
const csv = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[][] }));
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => window.location.pathname,
}));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: nav.role, loading: false }) }));
vi.mock('@/lib/exportCsv', () => ({ exportToCsv: (rows: Record<string, unknown>[]) => { csv.rows.push(rows); } }));

let backend: FakeSupabase;
beforeEach(async () => {
  nav.role = 'operator';
  csv.rows = [];
  window.history.replaceState(null, '', '/');
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: '00000000-0000-4000-8000-000000000001' });
});
afterEach(() => { vi.useRealTimers(); });

const render = (Page: ComponentType) => renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
const summary = () => document.querySelector('[aria-live="polite"][data-tabular]')?.textContent;
const selectWith = (value: string) => Array.from(document.querySelectorAll('select'))
  .find(s => Array.from(s.options).some(o => o.value === value))!;
const openFilters = async () => {
  const toggle = document.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  if (toggle.getAttribute('aria-expanded') !== 'true') await press(toggle);
};
const quoted = (text: string) => '"%' + text.replace(/[%_\\]/g, '\\$&').replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '%"';

type Row = Record<string, unknown>;
/** Answers a list read with rows chosen by the test from the decoded query: HEAD counts, GET pages. */
function table(path: string, pick: (q: URLSearchParams) => Row[] | Response) {
  const calls: FakeRequest[] = [];
  backend.onPath('/rest/v1/' + path, req => {
    calls.push(req);
    const q = params(req);
    const rows = pick(q);
    if (rows instanceof Response) return rows;
    if (req.method === 'HEAD') return countResponse(rows.length);
    const offset = Number(q.get('offset') ?? 0);
    return json(rows.slice(offset, offset + Number(q.get('limit') ?? rows.length)));
  });
  return { calls, gets: () => calls.filter(c => c.method === 'GET').map(params), heads: () => calls.filter(c => c.method === 'HEAD') };
}

const roles = ['customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator'];
const users = roles.map((role, i) => ({ id: id(i), full_name: 'Persona ' + role, role, is_active: role !== 'operator', created_at: at, email: null, phone: null }));

it('U1 lists the four panel roles under Equipo, with the role-independent filters', async () => {
  const api = table('users', q => {
    let rows = users.slice();
    const role = q.get('role');
    if (role === 'in.(admin,super_admin,marketing,operator)') rows = rows.filter(r => ['admin', 'super_admin', 'marketing', 'operator'].includes(r.role));
    else if (role?.startsWith('eq.')) rows = rows.filter(r => r.role === role.slice(3));
    else if (role) throw new Error('unexpected role filter ' + role);
    if (q.get('is_active')) rows = rows.filter(r => String(r.is_active) === q.get('is_active')!.slice(3));
    return rows;
  });
  await render(UsersPage);
  expect(summary()).toBe('1 a 6 de 6');
  await press(getButton(tr('admin:users.filter_team')));
  expect(api.gets().at(-1)!.get('role')).toBe('in.(admin,super_admin,marketing,operator)');
  expect(api.heads().at(-1)!.headers.prefer).toContain('count=exact');
  await waitFor(() => expect(summary()).toBe('1 a 4 de 4'));
  expect(document.querySelectorAll('tbody tr')).toHaveLength(4);
  await openFilters();
  await selectOption(selectWith('false'), 'false');
  await waitFor(() => expect(summary()).toBe('1 a 1 de 1'));
  expect(document.querySelector('tbody')!.textContent).toContain('Persona operator');
  for (const tab of ['filter_customer', 'filter_driver']) {
    await press(getButton(tr('admin:users.' + tab)));
    expect(api.gets().at(-1)!.get('role')).toMatch(/^eq\./);
  }
  expect(screenText()).not.toContain('Administradores');
});

it('U2 U3 finds a real email, never a placeholder, and shows no placeholder anywhere', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const term = '  N15+QA@EXAMPLE.INVALID  ';
  const v = quoted(term.trim());
  const guard = '"^[[:space:]]*phone_[0-9]+@tricigo[.]app[[:space:]]*$"';
  const expected = `(full_name.ilike.${v},phone.ilike.${v},and(email.ilike.${v},email.not.imatch.${guard}))`;
  const found = [
    { id: '12345678-0000-4000-8000-000000000001', full_name: '', phone: null, email: ' PHONE_55550100@TRICIGO.APP ', role: 'customer', is_active: true, created_at: at },
    { id: id(9), full_name: 'Ana Real', phone: '+5355550199', email: 'n15+qa@example.invalid', role: 'marketing', is_active: true, created_at: at },
  ];
  const api = table('users', q => (q.get('or') ? (q.get('or') === expected ? found : json([], { status: 400 })) : users));
  await render(UsersPage);
  await typeInto(getField(tr('admin:users.search_placeholder')), term);
  await advance(299);
  expect(api.gets().some(q => q.has('or'))).toBe(false);
  await advance(1);
  vi.useRealTimers();
  await waitFor(() => expect(summary()).toBe('1 a 2 de 2'));
  expect(api.gets().at(-1)!.get('or')).toBe(expected);
  expect(api.heads().map(r => params(r).get('or'))).toContain(expected);
  const body = document.body.innerHTML;
  expect(body.toLowerCase()).not.toContain('tricigo.app');
  expect(screenText()).toContain('12345678…');
  expect(screenText()).toContain('n15+qa@example.invalid');
  await press(getButton(tr('admin:users.export_csv')));
  expect(csv.rows[0]!.map(r => r.email)).toEqual([null, 'n15+qa@example.invalid']);
});

const ride = (n: number, extra: Row = {}) => ({
  id: id(n) + '0000-0000-4000-8000-000000000000'.slice(4), pickup_address: 'Calle ' + n, dropoff_address: 'Destino',
  status: 'completed', service_type: 'moto_standard', ride_mode: 'passenger', payment_method: 'cash',
  estimated_fare_cup: 1000, final_fare_cup: 1000, created_at: at, customer_id: 'c', driver_id: null,
  actual_distance_m: null, actual_duration_s: null, estimated_distance_m: 3000, ...extra,
});

it('R1 searches both parties through the search view with one quoted OR, and returns no party fields', async () => {
  const term = 'Luz';
  const v = quoted(term);
  const or = `(pickup_address.ilike.${v},dropoff_address.ilike.${v},passenger_name.ilike.${v},driver_name.ilike.${v},passenger_phone.ilike.${v},driver_phone.ilike.${v})`;
  const plain = table('panel_rides', () => [ride(1), ride(2), ride(3)]);
  const search = table('panel_ride_search', q => (q.get('or') === or ? [ride(1), ride(3)] : json([], { status: 400 })));
  await render(RidesPage);
  await typeInto(getField(tr('admin:rides.search_address_placeholder')), term);
  await waitFor(() => expect(summary()).toBe('1 a 2 de 2'));
  const get = search.gets().at(-1)!;
  expect(get.get('select')!.split(',')).toContain('actual_duration_s');
  for (const field of ['passenger_name', 'passenger_phone', 'driver_name', 'driver_phone']) expect(get.get('select')!.split(',')).not.toContain(field);
  expect(params(search.heads().at(-1)!).get('select')).toBe('id');
  expect(plain.gets().every(q => !q.has('or'))).toBe(true);
});

it('R2 a bare code also searches phones; #code reads only the code range', async () => {
  const search = table('panel_ride_search', () => [ride(1)]);
  const plain = table('panel_rides', () => [ride(1), ride(2)]);
  await render(RidesPage);
  await typeInto(getField(tr('admin:rides.search_address_placeholder')), '55550100');
  await waitFor(() => expect(search.gets()).toHaveLength(1));
  expect(search.gets()[0]!.get('or')).toContain('and(id.gte.55550100-0000-0000-0000-000000000000,id.lte.55550100-ffff-ffff-ffff-ffffffffffff)');
  expect(search.gets()[0]!.get('or')).toContain('passenger_phone.ilike."%55550100%"');
  await typeInto(getField(tr('admin:rides.search_address_placeholder')), ' #F1A2B3C4 ');
  await waitFor(() => expect(plain.gets().at(-1)!.getAll('id')).toEqual(['gte.f1a2b3c4-0000-0000-0000-000000000000', 'lte.f1a2b3c4-ffff-ffff-ffff-ffffffffffff']));
  expect(plain.gets().at(-1)!.has('or')).toBe(false);
});

it('R3 derives the service and payment options, groups Tarjeta and keeps Mensajería apart from the mode', async () => {
  const plain = table('panel_rides', () => [ride(1)]);
  await render(RidesPage);
  await openFilters();
  const service = selectWith('mensajeria');
  expect(Array.from(service.options).map(o => o.value)).toEqual(['', 'triciclo_basico', 'triciclo_premium', 'triciclo_cargo', 'moto_deportiva', 'moto_standard', 'auto_standard', 'auto_confort', 'mensajeria', 'bicicleta_envio']);
  expect(Array.from(service.options).find(o => o.value === 'bicicleta_envio')?.textContent).toBe(tr('admin:rides.type_bicicleta'));
  const payment = selectWith('cash');
  const cards = Array.from(payment.options).filter(o => o.textContent === tr('admin:rides.payment_tropipay'));
  expect(cards.map(o => o.value)).toEqual(['tropipay,stripe']);
  expect(Array.from(payment.options).map(o => o.value)).toEqual(['', 'cash', 'tricicoin', 'mixed', 'corporate', 'tropipay,stripe']);
  await selectOption(selectWith('cargo'), 'cargo');
  await selectOption(service, 'mensajeria');
  let q = plain.gets().at(-1)!;
  expect(q.getAll('or')).toEqual(['(ride_mode.eq.cargo,service_type.eq.mensajeria)']);
  expect(q.has('ride_mode')).toBe(false);
  expect(selectWith('cargo').value).toBe('');
  await selectOption(payment, 'tropipay,stripe');
  q = plain.gets().at(-1)!;
  expect(q.get('payment_method')).toBe('in.(tropipay,stripe)');
  const search = table('panel_ride_search', () => []);
  await typeInto(getField(tr('admin:rides.search_address_placeholder')), 'Sol');
  await waitFor(() => expect(search.gets()).toHaveLength(1));
  expect(search.gets()[0]!.getAll('or')).toHaveLength(2);
  expect(params(search.heads()[0]!).getAll('or')).toHaveLength(2);
  await selectOption(selectWith('passenger'), 'passenger');
  expect(service.value).toBe('');
  expect(search.gets().at(-1)!.get('ride_mode')).toBe('eq.passenger');
  await selectOption(payment, '');
  expect(search.gets().at(-1)!.has('payment_method')).toBe(false);
});

it('R5 falls back to address and code while the view is missing, with a notice and no total; 403 never falls back', async () => {
  let missing = true;
  const plain = table('panel_rides', () => [ride(1)]);
  table('panel_ride_search', () => (missing
    ? json({ code: 'PGRST205', message: "Could not find the table 'public.panel_ride_search' in the schema cache" }, { status: 404 })
    : [ride(1), ride(2)]));
  await render(RidesPage);
  await typeInto(getField(tr('admin:rides.search_address_placeholder')), 'Hotel');
  await waitFor(() => expect(screenText()).toContain(tr('admin:rides.search_limited')));
  expect(plain.gets().at(-1)!.get('or')).toBe(`(pickup_address.ilike.${quoted('Hotel')},dropoff_address.ilike.${quoted('Hotel')})`);
  expect(summary()).toBe('1 a 1');
  missing = false;
  await press(getButton(tr('admin:rides.filter_completed')));
  await waitFor(() => expect(summary()).toBe('1 a 2 de 2'));
  expect(screenText()).not.toContain(tr('admin:rides.search_limited'));
});

it('R5 a permission error stays an error and never reads the fallback', async () => {
  const plain = table('panel_rides', () => [ride(1)]);
  table('panel_ride_search', () => json({ code: '42501', message: 'permission denied for view panel_ride_search' }, { status: 403 }));
  await render(RidesPage);
  await typeInto(getField(tr('admin:rides.search_address_placeholder')), 'Hotel');
  await waitFor(() => expect(document.querySelector('tbody')).toBeNull());
  await flush();
  expect(plain.gets().some(q => q.has('or'))).toBe(false);
  expect(screenText()).not.toContain(tr('admin:rides.search_limited'));
});

it('D1 warns only on a completed ride above 180 km/h on average', async () => {
  table('panel_rides', () => [
    ride(1, { actual_distance_m: 15001, actual_duration_s: 300 }),
    ride(2, { actual_distance_m: 15000, actual_duration_s: 300 }),
    ride(3, { actual_distance_m: 4000, actual_duration_s: 600 }),
    ride(4, { actual_distance_m: 15001, actual_duration_s: 0 }),
    ride(5, { actual_distance_m: 15001, actual_duration_s: null }),
    ride(6, { actual_distance_m: 15001, actual_duration_s: 300, status: 'in_progress' }),
    ride(7, { estimated_distance_m: 30000 }),
  ]);
  await render(RidesPage);
  await waitFor(() => expect(document.querySelectorAll('tbody tr')).toHaveLength(7));
  const rows = Array.from(document.querySelectorAll('tbody tr'));
  const warned = rows.map(r => r.querySelector('[data-testid="distance-warning"]') != null);
  expect(warned).toEqual([true, false, false, false, false, false, false]);
  expect(rows[0]!.textContent).toContain('15.0 km');
  expect(rows[0]!.textContent).toContain(tr('admin:rides.distance_warning'));
  expect(rows[0]!.textContent).toContain(tr('admin:rides.distance_reason'));
  // The medium-width copy lives in the route cell; the cards show the distance column once.
  expect(rows[0]!.querySelectorAll('[data-testid="distance-warning-route"]')).toHaveLength(1);
  const cards = Array.from(document.querySelectorAll('ul li'));
  expect(cards.filter(c => c.querySelector('[data-testid="distance-warning"]')).length).toBe(1);
});

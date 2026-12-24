import PricingPage from '@/app/settings/pricing/page';
import UsersPage from '@/app/users/page';
import DriversPage from '@/app/drivers/page';
import RidesPage from '@/app/rides/page';
import type { ComponentProps, ComponentType } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { advance, flush, getButton, getSelect, isDisabled, press, renderScreen, screenText, selectOption, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { at, countResponse, deferred, id, params, serve } from './pagingFixture';

const nav = vi.hoisted(() => ({ role: 'marketing', router: { push: vi.fn() } }));
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => window.location.pathname,
}));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: nav.role, loading: false }) }));

let backend: FakeSupabase;
beforeEach(async () => {
  nav.role = 'marketing';
  window.history.replaceState(null, '', '/');
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: '00000000-0000-4000-8000-000000000001' });
});
const render = (Page: ComponentType) => renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
const next = () => getButton(/^(Página )?siguiente$/i);
const size = () => getSelect('Por página');
const rows = () => document.querySelectorAll('tbody tr');
const summary = (value: string) => expect(document.querySelector('[aria-live="polite"][data-tabular]')?.textContent).toBe(value);

const rides = Array.from({ length: 61 }, (_, i) => ({
  id: id(i), pickup_address: 'Origin ' + id(i), dropoff_address: 'Destination',
  status: 'completed', service_type: 'triciclo_basico', ride_mode: 'passenger',
  payment_method: 'cash', estimated_fare_cup: i === 39 ? 960 : i === 30 ? 2000 : 1000 - i, final_fare_cup: 3000 + i, created_at: at,
}));

it('sorts globally by estimate with id ties even when final fare differs', async () => {
  const api = serve(backend, 'panel_rides', rides.slice(0, 41));
  await render(RidesPage);
  summary('1 a 20 de 41');
  expect(api.heads()[0]?.headers.prefer).toContain('count=exact');
  expect(api.lastPage().get('limit')).toBe('21');
  // The column keeps its name; the hint says what it is sorted by (TG-429).
  expect(getButton('Tarifa').title).toBe('Ordenar por tarifa estimada');
  await press(getButton('Tarifa'));
  expect(api.lastPage().get('order')).toBe('estimated_fare_cup.asc.nullslast,id.asc');
  expect(rows()[0]?.textContent).toContain('Origin 0039');
  expect(rows()[1]?.textContent).toContain('Origin 0040');
  await press(next());
  expect(rows()[0]?.textContent).toContain('Origin 0019');
  summary('21 a 40 de 41');
  await press(getButton('Tarifa'));
  expect(api.lastPage().get('offset')).toBe('0');
  expect(rows()[0]?.textContent).toContain('Origin 0030');
});

it('shows rows and resizes from page two while HEAD is pending', async () => {
  const slow = deferred();
  const api = serve(backend, 'panel_rides', rides, req => req.method === 'HEAD' ? slow.promise : undefined);
  await render(RidesPage);
  summary('1 a 20');
  await press(next());
  summary('21 a 40');
  await selectOption(size(), '50');
  expect(api.lastPage().get('offset')).toBe('0');
  expect(api.lastPage().get('limit')).toBe('51');
  expect(rows()).toHaveLength(50);
  slow.release(countResponse(61));
  await waitFor(() => summary('1 a 50 de 61'));
});

it.each([[20, 21, true], [35, 20, false]] as const)('discards stale total %i and retries only once', async (total, length, more) => {
  const api = serve(backend, 'panel_rides', rides.slice(0, length), req => req.method === 'HEAD' ? countResponse(total) : undefined);
  await render(RidesPage);
  expect(api.heads()).toHaveLength(2);
  summary('1 a 20');
  expect(isDisabled(next())).toBe(!more);
});

it('ignores late rows and totals after a filter change', async () => {
  const slow = deferred();
  const old = deferred();
  serve(backend, 'panel_rides', rides, req => {
    if (!params(req).has('status')) return req.method === 'HEAD' ? old.promise : slow.promise;
    return undefined;
  });
  await render(RidesPage);
  await press(getButton('Completados'));
  summary('1 a 20 de 61');
  slow.release(json([]));
  old.release(countResponse(0));
  await flush();
  await waitFor(() => expect(rows()).toHaveLength(20));
  summary('1 a 20 de 61');
});

it('merges an early HEAD with delayed rows', async () => {
  const slow = deferred();
  serve(backend, 'panel_rides', rides, req => req.method === 'GET' ? slow.promise : undefined);
  await render(RidesPage);
  slow.release(json(rides.slice(0, 21)));
  await waitFor(() => summary('1 a 20 de 61'));
});

const people = Array.from({ length: 51 }, (_, i) => ({
  id: id(i), full_name: 'Person ' + id(51 - i), role: 'customer', is_active: true, created_at: at,
  status: i < 25 ? 'under_review' : 'approved', rating_avg: 5 - i / 100,
  is_online: true, last_heartbeat_at: i < 22 ? new Date().toISOString() : '2020-01-01T00:00:00Z',
}));

it.each([
  [UsersPage, 'users', 'Nombre', 'full_name'],
  [DriversPage, 'panel_driver_profiles', /^Calificación/, 'rating_avg'],
] as const)('sorts and resizes %s using global results', async (Page, table, label, key) => {
  const api = serve(backend, table, people);
  await render(Page);
  await press(next());
  await press(getButton(label));
  expect(api.lastPage().get('order')).toBe(key + '.asc.nullslast,id.asc');
  expect(api.lastPage().get('select')).toBe('*');
  expect(rows()[0]?.textContent).toContain('Person 0001');
  summary('1 a 20 de 51');
  await selectOption(size(), '50');
  expect(api.lastPage().get('limit')).toBe('51');
  expect(rows()).toHaveLength(50);
});

it('counts all matching drivers, excluding stale signals and intersecting status', async () => {
  window.history.replaceState(null, '', '/drivers?status=under_review');
  const api = serve(backend, 'panel_driver_profiles', people);
  await render(DriversPage);
  expect(screenText()).toContain('25 por aprobar');
  expect(screenText()).toContain('22 en línea');
  summary('1 a 20 de 25');
  expect(api.heads().some(req => params(req).get('is_online') === 'eq.true' && params(req).has('status'))).toBe(true);
  await selectOption(document.querySelector('select')!, 'approved');
  expect(screenText()).toContain('0 por aprobar');
  summary('1 a 20 de 26');
});

const rules = Array.from({ length: 51 }, (_, i) => ({
  id: id(i), service_type: i < 50 ? 'auto_standard' : 'triciclo_basico',
  base_fare_cup: 100, per_km_rate_cup: 10, per_minute_rate_cup: 1, min_fare_cup: 20, is_active: true,
}));

it.each([0, 20, 21, null])('uses lookahead at the pricing boundary with count %s', async count => {
  const api = serve(backend, 'pricing_rules', rules.slice(0, count ?? 20), req =>
    count === null && req.method === 'HEAD' ? new Response(null, { status: 403 }) : undefined);
  nav.role = 'super_admin';
  await render(PricingPage);
  expect(api.lastPage().get('limit')).toBe('21');
  expect(isDisabled(next())).toBe(count !== 21);
  summary(count === 0 ? 'Sin resultados' : count === null ? '1 a 20' : '1 a 20 de ' + count);
});

it('filters pricing before paging, resetting the offset and retaining the size', async () => {
  const api = serve(backend, 'pricing_rules', rules);
  await render(PricingPage);
  await selectOption(size(), '50');
  expect(api.lastPage().get('limit')).toBe('51');
  await press(next());
  summary('51 a 51 de 51');
  await press(getButton('Triciclo'));
  const requests = api.calls.filter(r => params(r).get('service_type') === 'eq.triciclo_basico');
  expect(requests.map(r => r.method).sort()).toEqual(['GET', 'HEAD']);
  expect(params(requests.find(r => r.method === 'GET')!).get('offset')).toBe('0');
  summary('1 a 1 de 1');
});

it('expires the count at eight seconds even when the transport ignores abort', async () => {
  vi.useFakeTimers();
  try {
    const slow = deferred();
    const api = serve(backend, 'panel_rides', rides, req => req.method === 'HEAD' ? slow.promise : undefined);
    await render(RidesPage);
    await advance(8000);
    slow.release(countResponse(61));
    await advance(1);
    expect(api.heads()).toHaveLength(1);
    summary('1 a 20');
    expect(isDisabled(next())).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it('uses the one corrected count without replacing the rows', async () => {
  let calls = 0;
  const api = serve(backend, 'panel_rides', rides, req =>
    req.method === 'HEAD' ? countResponse(++calls === 1 ? 20 : 61) : undefined);
  await render(RidesPage);
  summary('1 a 20 de 61');
  expect(api.heads()).toHaveLength(2);
  expect(api.calls.filter(r => r.method === 'GET')).toHaveLength(1);
  expect(isDisabled(next())).toBe(false);
});

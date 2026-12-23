// TG-15 §5. Enter dates through the panel, independent of the home shortcut.
import RidesPage from '@/app/rides/page';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, getSelect, press, renderScreen, screenText, selectOption, typeInto } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { countResponse, deferred, params, serve } from './pagingFixture';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'operator', loading: false }) }));
vi.mock('@/lib/supabase-server', () => ({ createBrowserClient: () => backend.client }));

let backend: FakeSupabase;
beforeEach(() => {
  backend = installFakeSupabase();
  serve(backend, 'cities', [
    { id: 'south', name: 'South', is_active: true },
    { id: 'retired', name: 'Retired', is_active: false },
    { id: 'north', name: 'North', is_active: true },
  ]);
});
afterEach(() => {
  for (const req of backend.requests) {
    expect(req.method).toMatch(/^(GET|HEAD)$/);
    expect(req.path).toMatch(/^\/rest\/v1\/(cities|panel_rides)\?/);
  }
});

const day = '2026-12-31';
const start = '2026-12-31T04:00:00.000Z';
const end = '2027-01-01T04:00:00.000Z';
const justBefore = (iso: string) => new Date(Date.parse(iso) - 1).toISOString();
const ride = (id: string, created_at = start, city_id = 'north', status = 'completed') => ({
  id, created_at, city_id, status, pickup_address: 'Origin ' + id, dropoff_address: 'Destination',
  service_type: 'moto_standard', ride_mode: 'passenger', payment_method: 'cash',
  estimated_fare_cup: 1000, final_fare_cup: 1000, estimated_distance_m: 3000,
  customer_id: 'sample', driver_id: null, actual_distance_m: null, actual_duration_s: null,
});
const city = () => getSelect(tr('admin:rides.filter_by_city_aria'));
const date = (field: 'desde' | 'hasta') =>
  getByText(tr('admin:rides.filter_' + field)).closest('label')!.querySelector('input')!;
const summary = () => document.querySelector('[aria-live="polite"][data-tabular]')?.textContent;
async function openList() {
  await renderScreen(RidesPage);
  const toggle = document.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  if (toggle.getAttribute('aria-expanded') !== 'true') await press(toggle);
}

function expectRows(...ids: string[]) {
  // Each ride has a link in its table row and another in its phone card: count the cards'.
  const links = Array.from(document.querySelectorAll('ul a[href^="/rides/"]'), a => a.getAttribute('href'));
  expect(links).toEqual(ids.map(id => '/rides/' + id));
  const rows = document.querySelectorAll('tbody tr');
  expect(rows).toHaveLength(ids.length);
  ids.forEach((id, i) => expect(rows[i]!.textContent).toContain('Origin ' + id));
  expect(summary()).toBe(`1 a ${ids.length} de ${ids.length}`);
}

function expectFilters(api: ReturnType<typeof serve>, dates: string[], cityId: string | null = null, status: string | null = null) {
  for (const query of [api.lastPage(), params(api.heads().at(-1)!)]) {
    expect(query.getAll('created_at')).toEqual(dates);
    expect(query.get('city_id')).toBe(cityId);
    expect(query.get('status')).toBe(status);
  }
}

// UTC fixtures are explicit so the test does not reproduce the service's calendar logic.
it.each([
  ['2026-03-08', '2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z'],
  [day, start, end],
  ['2027-11-07', '2027-11-07T04:00:00.000Z', '2027-11-08T05:00:00.000Z'],
] as const)('counts and displays only rides on Havana day %s', async (localDay, first, next) => {
  const api = serve(backend, 'panel_rides', [
    ride('before', justBefore(first)), ride('first', first),
    ride('last', justBefore(next)), ride('next', next),
  ]);
  await openList();
  await typeInto(date('desde'), localDay);
  await typeInto(date('hasta'), localDay);
  expectFilters(api, ['gte.' + first, 'lt.' + next]);
  expectRows('last', 'first');
});

it('keeps each open end independent even when the city directory is unavailable', async () => {
  backend.onPath('/rest/v1/cities', () => json({ message: 'Unavailable' }, { status: 400 }));
  const api = serve(backend, 'panel_rides', [ride('older', justBefore(start)), ride('year-end'), ride('new-year', end)]);
  await openList();
  expect(city().options).toHaveLength(1);
  await typeInto(date('hasta'), day);
  expectFilters(api, ['lt.' + end]);
  expectRows('year-end', 'older');
  await typeInto(date('hasta'), '');
  await typeInto(date('desde'), day);
  expectFilters(api, ['gte.' + start]);
  expectRows('new-year', 'year-end');
});

it('starts on page one when narrowing a multi-day status list to an active city', async () => {
  const api = serve(backend, 'panel_rides', [
    ...Array.from({ length: 20 }, (_, i) => ride('north-' + i)),
    ride('south', end, 'south'), ride('canceled', start, 'south', 'canceled'),
    ride('older', justBefore(start), 'south'), ride('later', '2027-01-02T04:00:00.000Z', 'south'),
  ]);
  await openList();
  expect(Array.from(city().options, o => o.value)).toEqual(['', 'north', 'south']);
  await typeInto(date('desde'), day);
  await typeInto(date('hasta'), '2027-01-01');
  await press(getButton(tr('admin:rides.filter_completed')));
  await press(getButton(tr('admin:pagination.next_page')));
  expect(summary()).toBe('21 a 21 de 21');
  await selectOption(city(), 'south');
  expect(Number(api.lastPage().get('offset'))).toBe(0);
  expectFilters(api, ['gte.' + start, 'lt.2027-01-02T04:00:00.000Z'], 'eq.south', 'eq.completed');
  expectRows('south');
});

it.each(['clear_all', 'empty_filtered_action'])('clears city, status and dates with %s', async action => {
  const api = serve(backend, 'panel_rides', [
    ride('north'), ride('older', justBefore(start), 'south'), ride('canceled', start, 'south', 'canceled'),
  ]);
  await openList();
  await typeInto(date('desde'), day);
  await typeInto(date('hasta'), day);
  await selectOption(city(), 'south');
  await press(getButton(tr('admin:rides.filter_completed')));
  expect(screenText()).toContain(tr('admin:rides.empty_filtered_title'));
  expect(summary()).toBe(tr('admin:pagination.empty'));
  await press(getButton(tr('admin:rides.' + action)));
  expectFilters(api, []);
  expect(city().value).toBe('');
  expect(date('desde').value).toBe('');
  expect(date('hasta').value).toBe('');
  expectRows('canceled', 'north', 'older');
});

it('ignores late rows and counts from the previous city while keeping the date', async () => {
  const rows = deferred();
  const total = deferred();
  const api = serve(backend, 'panel_rides', [ride('north'), ride('second'), ride('south', start, 'south')], req => {
    if (params(req).get('city_id') === 'eq.north') return req.method === 'HEAD' ? total.promise : rows.promise;
  });
  await openList();
  await typeInto(date('hasta'), day);
  await selectOption(city(), 'north');
  expectFilters(api, ['lt.' + end], 'eq.north');
  await selectOption(city(), 'south');
  expectRows('south');
  rows.release(json([ride('north'), ride('second')]));
  await flush();
  expectRows('south');
  total.release(countResponse(2));
  await flush();
  expectRows('south');
});

it('retries the same city and date after a row failure', async () => {
  let fail = true;
  const api = serve(backend, 'panel_rides', [ride('north'), ride('south', start, 'south')], req => {
    if (fail && req.method === 'GET' && params(req).has('city_id')) {
      return json({ message: 'Unavailable' }, { status: 400 });
    }
  });
  await openList();
  await typeInto(date('desde'), day);
  await selectOption(city(), 'north');
  expect(screenText()).toContain(tr('admin:common.load_error'));
  expect(screenText()).not.toContain(tr('admin:rides.empty_filtered_title'));
  fail = false;
  await press(getButton(tr('admin:common.retry')));
  expectFilters(api, ['gte.' + start], 'eq.north');
  expectRows('north');
});

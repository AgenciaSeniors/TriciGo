// TG-222. A list read that fails says so; the pagination footer must not call it empty or count it.
import RidesPage from '@/app/rides/page';
import UsersPage from '@/app/users/page';
import SegmentsPage from '@/app/segments/page';
import type { ComponentProps, ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, getSelect, isDisabled, press, queryAllButtons, renderScreen, screenText, selectOption, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { at, countResponse, deferred, id, params, serve } from './pagingFixture';

const nav = vi.hoisted(() => ({ role: 'operator', router: { push: vi.fn() } }));
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => window.location.pathname,
}));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/supabase-server', () => ({ createBrowserClient: () => backend.client }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: nav.role, loading: false }) }));

let backend: FakeSupabase;
beforeEach(async () => {
  nav.role = 'operator';
  window.history.replaceState(null, '', '/');
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: '00000000-0000-4000-8000-000000000001' });
});

const admin = (key: string) => tr('admin:' + key);
const render = (Page: ComponentType) => renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
const summary = () => document.querySelector('[aria-live="polite"][data-tabular]')?.textContent;
const footer = () => document.querySelector('[aria-live="polite"][data-tabular]')!.closest('div.border-t')!;
/** The "2 / 3" page position beside the buttons, derived from the total. */
const pagePosition = () => /\d+\s*\/\s*\d+/.test(footer().textContent ?? '');
const previous = () => getButton(admin('pagination.previous_page'));
const next = () => getButton(admin('pagination.next_page'));
const rows = () => document.querySelectorAll('tbody tr');
const unavailable = () => json({ message: 'Unavailable' }, { status: 400 });

/** The failure is shown, a retry is offered, and the footer neither says «Sin resultados» nor counts. */
function expectFailedRead(emptyTexts: string[]) {
  expect(screenText()).toContain(admin('common.load_error'));
  expect(queryAllButtons(admin('common.retry'))).toHaveLength(1);
  for (const text of emptyTexts) expect(screenText()).not.toContain(text);
  expect(summary()).toBe('');
  expect(pagePosition()).toBe(false);
  expect(rows()).toHaveLength(0);
}

describe('/rides', () => {
  const ride = (n: number) => ({
    id: id(n), created_at: at, status: 'completed', pickup_address: 'Origin ' + id(n), dropoff_address: 'Destination',
    service_type: 'moto_standard', ride_mode: 'passenger', payment_method: 'cash',
    estimated_fare_cup: 1000, final_fare_cup: 1000, estimated_distance_m: 3000,
    customer_id: 'sample', driver_id: null, actual_distance_m: null, actual_duration_s: null,
  });
  const rides = Array.from({ length: 25 }, (_, i) => ride(i));
  const emptyTexts = () => [admin('pagination.empty'), admin('rides.empty_zero_title'), admin('rides.empty_filtered_title')];
  const getRows = (req: FakeRequest) => req.method === 'GET' && params(req).get('limit') !== '1000';

  it('does not announce an empty list when the page fails and the count succeeds, and recovers on retry', async () => {
    let fail = true;
    const api = serve(backend, 'panel_rides', rides.slice(0, 1), req => fail && getRows(req) ? unavailable() : undefined);
    await render(RidesPage);
    await waitFor(() => expect(screenText()).toContain(admin('common.load_error')));
    // The count did answer: the page is what failed.
    expect(api.heads().length).toBeGreaterThan(0);
    expectFailedRead(emptyTexts());

    fail = false;
    await press(getButton(admin('common.retry')));
    await waitFor(() => expect(summary()).toBe('1 a 1 de 1'));
    expect(rows()).toHaveLength(1);
    expect(screenText()).not.toContain(admin('common.load_error'));
  });

  it.each(['operator', 'marketing', 'admin', 'super_admin'])(
    'ignores a late count after a failed filtered read and retries the same city and day for %s',
    async role => {
      nav.role = role;
      const start = '2026-12-31T04:00:00.000Z';
      serve(backend, 'cities', [{ id: 'north', name: 'North', is_active: true }]);
      const late = deferred();
      let fail = true;
      const api = serve(backend, 'panel_rides', [
        { ...ride(1), city_id: 'north', created_at: start },
        { ...ride(2), city_id: 'south', created_at: start },
      ], req => {
        if (!fail || params(req).get('city_id') !== 'eq.north') return;
        if (req.method === 'HEAD') return late.promise;
        if (getRows(req)) return unavailable();
      });
      await render(RidesPage);
      const toggle = document.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
      if (toggle.getAttribute('aria-expanded') !== 'true') await press(toggle);
      const since = getByText(admin('rides.filter_desde')).closest('label')!.querySelector('input')!;
      await typeInto(since, '2026-12-31');
      await selectOption(getSelect(admin('rides.filter_by_city_aria')), 'north');
      await waitFor(() => expect(screenText()).toContain(admin('common.load_error')));
      expect(params(api.heads().at(-1)!).get('city_id')).toBe('eq.north');
      late.release(countResponse(1));
      await flush();
      expectFailedRead(emptyTexts());

      fail = false;
      await press(getButton(admin('common.retry')));
      await waitFor(() => expect(summary()).toBe('1 a 1 de 1'));
      for (const query of [api.lastPage(), params(api.heads().at(-1)!)]) {
        expect(query.get('city_id')).toBe('eq.north');
        expect(query.get('created_at')).toBe('gte.' + start);
      }
      expect(rows()).toHaveLength(1);
      expect(rows()[0]!.textContent).toContain('Origin ' + id(1));
      expect(screenText()).not.toContain(admin('common.load_error'));
    },
  );

  it('still announces «Sin resultados» after a successful empty read', async () => {
    serve(backend, 'panel_rides', []);
    await render(RidesPage);
    await waitFor(() => expect(summary()).toBe(admin('pagination.empty')));
    expect(screenText()).toContain(admin('rides.empty_zero_title'));
    expect(screenText()).not.toContain(admin('common.load_error'));
  });

  it('keeps «Anterior» after a later page fails and pages normally after a successful retry', async () => {
    let fail = true;
    serve(backend, 'panel_rides', rides, req => fail && getRows(req) && params(req).get('offset') === '20' ? unavailable() : undefined);
    await render(RidesPage);
    await waitFor(() => expect(summary()).toBe('1 a 20 de 25'));

    await press(next());
    await waitFor(() => expect(screenText()).toContain(admin('common.load_error')));
    expectFailedRead(emptyTexts());
    expect(isDisabled(previous())).toBe(false);
    expect(isDisabled(next())).toBe(true);

    await press(previous());
    await waitFor(() => expect(summary()).toBe('1 a 20 de 25'));
    expect(rows()).toHaveLength(20);
    expect(screenText()).not.toContain(admin('common.load_error'));

    await press(next());
    await waitFor(() => expect(screenText()).toContain(admin('common.load_error')));
    expect(summary()).toBe('');

    fail = false;
    await press(getButton(admin('common.retry')));
    await waitFor(() => expect(summary()).toBe('21 a 25 de 25'));
    expect(rows()).toHaveLength(5);
    await press(previous());
    await waitFor(() => expect(summary()).toBe('1 a 20 de 25'));
    await press(next());
    await waitFor(() => expect(summary()).toBe('21 a 25 de 25'));
  });
});

describe('/users', () => {
  const people = Array.from({ length: 3 }, (_, i) => ({
    id: id(i), full_name: 'Person ' + id(i), role: 'customer', is_active: true, created_at: at,
  }));
  const emptyTexts = () => [admin('pagination.empty'), admin('users.empty_zero_title'), admin('users.empty_filtered_title')];

  it('does not announce an empty list when the page fails, and recovers on retry', async () => {
    let fail = true;
    serve(backend, 'users', people, req => fail && req.method === 'GET' ? unavailable() : undefined);
    await render(UsersPage);
    await waitFor(() => expect(screenText()).toContain(admin('common.load_error')));
    expectFailedRead(emptyTexts());

    fail = false;
    await press(getButton(admin('common.retry')));
    await waitFor(() => expect(summary()).toBe('1 a 3 de 3'));
    expect(rows()).toHaveLength(3);
  });

  it('still announces «Sin resultados» after a successful empty read', async () => {
    serve(backend, 'users', []);
    await render(UsersPage);
    await waitFor(() => expect(summary()).toBe(admin('pagination.empty')));
    expect(screenText()).not.toContain(admin('common.load_error'));
  });
});

describe('/segments (a list paged by its total, without usePanelList)', () => {
  const users = '/rest/v1/rpc/admin_segment_users';
  const segmentRows = (offset: number, total: number) => Array.from(
    { length: Math.max(0, Math.min(20, total - offset)) },
    (_, i) => ({ id: id(offset + i), full_name: 'Passenger ' + id(offset + i), total_count: total, rides_count: 0 }),
  );
  const offsetOf = (req: FakeRequest) => (req.body as { p_offset?: number } | null)?.p_offset ?? 0;
  const emptyTexts = () => [admin('pagination.empty'), admin('segments.empty_title')];
  const viewUsers = async () => {
    await waitFor(() => expect(queryAllButtons(admin('segments.view_users')).length).toBeGreaterThan(0), 2500);
    await press(queryAllButtons(admin('segments.view_users'))[0]!);
  };

  beforeEach(() => {
    nav.role = 'admin';
    backend.onPath('/rest/v1/cities', () => json([]));
    backend.onPath('/rest/v1/rpc/admin_segment_counts', () => json({ never_rode: 25 }));
  });

  it('does not announce an empty list or a page position when the first page fails', async () => {
    let fail = true;
    backend.onPath(users, req => fail ? unavailable() : json(segmentRows(offsetOf(req), 25)));
    await render(SegmentsPage);
    await viewUsers();
    await waitFor(() => expect(screenText()).toContain(admin('common.load_error')), 2500);
    expectFailedRead(emptyTexts());

    fail = false;
    await press(getButton(admin('common.retry')));
    await waitFor(() => expect(summary()).toBe('1 a 20 de 25'), 2500);
    expect(pagePosition()).toBe(true);
  });

  it('keeps «Anterior» after a later page fails', async () => {
    backend.onPath(users, req => offsetOf(req) === 20 ? unavailable() : json(segmentRows(offsetOf(req), 25)));
    await render(SegmentsPage);
    await viewUsers();
    await waitFor(() => expect(summary()).toBe('1 a 20 de 25'), 2500);
    await press(next());
    await waitFor(() => expect(screenText()).toContain(admin('common.load_error')), 2500);
    expectFailedRead(emptyTexts());
    expect(isDisabled(previous())).toBe(false);
    await press(previous());
    await waitFor(() => expect(summary()).toBe('1 a 20 de 25'), 2500);
  });

  it('still announces «Sin resultados» after a successful empty read', async () => {
    backend.onPath(users, () => json([]));
    await render(SegmentsPage);
    await viewUsers();
    await waitFor(() => expect(summary()).toBe(admin('pagination.empty')), 2500);
    expect(screenText()).toContain(admin('segments.empty_title'));
    expect(screenText()).not.toContain(admin('common.load_error'));
  });
});

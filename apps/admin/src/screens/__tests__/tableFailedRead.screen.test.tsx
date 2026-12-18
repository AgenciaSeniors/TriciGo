// TG-222. A list read that fails says so; the pagination footer must not call it empty or count it.
import RidesPage from '@/app/rides/page';
import UsersPage from '@/app/users/page';
import SegmentsPage from '@/app/segments/page';
import DriversPage from '@/app/drivers/page';
import IncompleteDriversPage from '@/app/incomplete-drivers/page';
import PricingPage from '@/app/settings/pricing/page';
import ReceiptsPage from '@/app/wallet/receipts/page';
import { REQUIRED_DRIVER_DOCS } from '@tricigo/utils';
import type { ComponentProps, ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { at, id, params, serve } from './pagingFixture';

const nav = vi.hoisted(() => ({ role: 'operator', router: { push: vi.fn() } }));
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => window.location.pathname,
}));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: nav.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: '00000000-0000-4000-8000-000000000001' }) }));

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

// Pages that build their own footer around DataTablePagination, or show their failure outside DataTable's
// `error` (incomplete-drivers uses its `empty` panel). Each must leave the footer quiet while the read
// is failed, including after the banner is dismissed: dismissing hides the message, the rows are
// still unknown (TG-216).
describe('pages that do not pass their failure to DataTable', () => {
  /** Nothing in the footer says the list is empty or counts it; a page with no footer passes too. */
  function expectQuietFooter() {
    const live = document.querySelector('[aria-live="polite"][data-tabular]');
    if (live) {
      expect(live.textContent).toBe('');
      expect(pagePosition()).toBe(false);
    }
    expect(screenText()).not.toContain(admin('pagination.empty'));
  }
  const dismiss = () => getButton('Dismiss error');

  it('/drivers hides its footer while the read is failed (TG-216), also after dismissing', async () => {
    const people = [{ id: id(0), status: 'approved', is_online: false, created_at: at, users: null, vehicles: [] }];
    let fail = true;
    serve(backend, 'panel_driver_profiles', people, req => fail && req.method === 'GET' ? unavailable() : undefined);
    await render(DriversPage);
    await waitFor(() => expect(screenText()).toContain(admin('drivers.load_error')));
    expectQuietFooter();
    await press(dismiss());
    expectQuietFooter();
    fail = false;
    // After dismissing, the table and the compact cards each offer the retry.
    await press(queryAllButtons(admin('common.retry'))[0]!);
    await waitFor(() => expect(summary()).toBe('1 a 1 de 1'));
  });

  it('/incomplete-drivers leaves the footer quiet when the list RPC fails, and counts again after retry', async () => {
    const list = '/rest/v1/rpc/admin_incomplete_driver_signups';
    const signup = {
      driver_profile_id: 'profile-a', user_id: 'user-a', full_name: 'Sample signup', phone: null,
      signed_up_at: at, last_sign_in_at: null, has_push: false,
      docs_uploaded: 0, missing_docs: REQUIRED_DRIVER_DOCS, rejected_docs: [],
      contact_count: 0, last_contact_at: null, last_contact_by: null,
      last_contact_channel: null, last_contact_note: null,
    };
    backend.onPath(list, () => json({ code: 'PGRST000', message: 'Unavailable' }, { status: 400 }));
    await render(IncompleteDriversPage);
    await waitFor(() => expect(screenText()).toContain(admin('incomplete_drivers.error_title')));
    expectQuietFooter();
    backend.onPath(list, () => json([signup]));
    await press(getButton(admin('incomplete_drivers.retry')));
    await waitFor(() => expect(summary()).toBe('1 a 1 de 1'));
  });

  it('/settings/pricing leaves the footer quiet while the read is failed, also after dismissing', async () => {
    nav.role = 'super_admin';
    const rules = Array.from({ length: 2 }, (_, i) => ({
      id: id(i), service_type: 'auto_standard', base_fare_cup: 100, per_km_rate_cup: 10,
      per_minute_rate_cup: 1, min_fare_cup: 20, is_active: true,
    }));
    let fail = true;
    serve(backend, 'pricing_rules', rules, req => fail && req.method === 'GET' ? unavailable() : undefined);
    await render(PricingPage);
    await waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
    expectQuietFooter();
    await press(dismiss());
    expectQuietFooter();
    fail = false;
    await press(getButton(admin('pricing.filter_all')));
    await waitFor(() => expect(summary()).toBe('1 a 2 de 2'));
  });

  it('/wallet/receipts leaves the footer quiet while the read is failed, also after dismissing', async () => {
    const receipts = Array.from({ length: 2 }, (_, i) => ({
      id: id(i), receipt_no: 'Receipt' + id(i), user_id: id(i), user: null, created_at: at,
      usd_charged: '1.01', tc_credited: '0.20', pdf_storage_path: null,
    }));
    let fail = true;
    serve(backend, 'wallet_receipts', receipts, req => fail && req.method === 'GET' && params(req).get('limit') !== '1000' ? unavailable() : undefined);
    await render(ReceiptsPage);
    await waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
    expectQuietFooter();
    await press(dismiss());
    expectQuietFooter();
    fail = false;
    await press(getButton('Buscar'));
    await waitFor(() => expect(summary()).toBe('1 a 2 de 2'));
  });
});

// ============================================================
// TG-143: the panel's business numbers leave out test accounts and say so; its lists mark test
// rows with «Prueba»; and before migration 00777 every page says what it can and cannot do
// (never a zero, never an unfiltered number labelled as filtered).
// ============================================================

import type { ComponentType, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { resetTestAccountsProbe } from '@tricigo/api';

vi.setConfig({ testTimeout: 60_000 });
const PATIENCE_MS = 20_000;

const nav = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  path: '/',
}));
vi.mock('next/navigation', () => ({ useRouter: () => nav.router, usePathname: () => nav.path }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => ({ children }: { children?: ReactNode }) => <div>{children}</div> }));
const panel = vi.hoisted(() => ({ role: 'admin' as string }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('@/lib/dashboardMetrics', async () => {
  const { adminService } = await import('@tricigo/api/services/admin');
  return { getDashboardMetricsShared: () => adminService.getDashboardMetrics() };
});
const supa = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase-server', () => ({ createBrowserClient: () => supa.client }));
const csv = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], headers: [] as string[] }));
vi.mock('@/lib/exportCsv', () => ({
  exportToCsv: (rows: Record<string, unknown>[], columns: { key: string; label: string }[]) => {
    csv.rows = rows;
    csv.headers = columns.map((c) => c.label);
  },
}));

import HomePage from '@/app/page';
import RidesPage from '@/app/rides/page';
import DriversPage from '@/app/drivers/page';
import ReviewsPage from '@/app/reviews/page';
import FunnelPage from '@/app/funnel/page';
import ReportsPage from '@/app/reports/page';
import ReceiptsPage from '@/app/wallet/receipts/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const METRICS = {
  active_rides: 4, searching_rides: 1, total_rides_today: 3, completed_today: 2, canceled_today: 1,
  online_with_signal: 1, online_drivers: 1, commission_today: 450, total_revenue_today: 450,
  drivers_to_review: 0, pending_verifications: 0, unfinished_signups: 0,
  open_incidents: 0, pending_businesses: 0, open_tickets: 0, pending_poi_submissions: 0,
};

const base = {
  status: 'completed', service_type: 'triciclo_basico', payment_method: 'cash', ride_mode: 'passenger',
  estimated_fare_cup: 1000, final_fare_cup: 1000, created_at: '2026-12-18T14:00:00.000Z', customer_id: 'c', driver_id: 'd',
};
const RIDES = [
  { ...base, id: 'aaaaaaaa-0000-4000-8000-000000000001', pickup_address: 'Real a test', dropoff_address: 'B', customer_is_test: false, driver_is_test: true },
  { ...base, id: 'aaaaaaaa-0000-4000-8000-000000000002', pickup_address: 'Test a test', dropoff_address: 'B', customer_is_test: true, driver_is_test: true },
  { ...base, id: 'aaaaaaaa-0000-4000-8000-000000000003', pickup_address: 'Real a real', dropoff_address: 'B', customer_is_test: false, driver_is_test: false },
];
const MARKS = ['customer_is_test', 'driver_is_test', 'is_test'];

let backend: FakeSupabase;
/** false: the schema before 00777 (panel views without the marks). */
let applied: boolean;
/** false: panel_ride_search before 00784 (00777 applied, the search view still without the marks). */
let searchMarks: boolean;
let tables: Record<string, Record<string, unknown>[]>;

/** What PostgREST answers when a select or a filter names a column the view does not have. */
const missingColumn = (column: string) =>
  json({ code: '42703', message: `column panel_rides.${column} does not exist`, details: null, hint: null }, { status: 400 });

const query = (req: FakeRequest) => new URL(req.path, 'https://x.invalid').searchParams;
const tableOf = (req: FakeRequest) => req.path.replace(/^\/rest\/v1\//, '').split('?')[0]!;
/** Every request to a table, decoded. */
const readsOf = (table: string) => backend.requests.filter((r) => tableOf(r) === table).map((r) => decodeURIComponent(r.path));

function answer(req: FakeRequest): Response {
  const name = tableOf(req);
  if (name.startsWith('rpc/')) {
    if (name === 'rpc/get_admin_dashboard_metrics') return json([METRICS]);
    return json([]);
  }
  const q = query(req);
  const names = [...q.entries()].map(([k, v]) => `${k}=${v}`).join('&');
  if (!searchMarks && name === 'panel_ride_search') {
    const missing = MARKS.find((m) => names.includes(m));
    if (missing) return json({ code: '42703', message: `column panel_ride_search.${missing} does not exist`, details: null, hint: null }, { status: 400 });
  }
  if (!applied && (name === 'panel_rides' || name === 'panel_driver_profiles')) {
    const missing = MARKS.find((m) => names.includes(m));
    if (missing) return missingColumn(missing);
  }
  let rows = (tables[name] ?? []).slice();
  for (const [key, filter] of q) {
    if (filter.startsWith('eq.') && !key.includes('.')) rows = rows.filter((r) => String(r[key]) === filter.slice(3));
    if (filter.startsWith('in.')) rows = rows.filter((r) => filter.slice(4, -1).split(',').includes(String(r[key])));
  }
  if (!applied && name === 'panel_rides') {
    rows = rows.map(({ customer_is_test: _c, driver_is_test: _d, ...r }) => r);
  }
  const headers = { 'Content-Range': `0-${Math.max(0, rows.length - 1)}/${rows.length}` };
  if (req.method === 'HEAD') return new Response(null, { headers });
  return json(rows, { headers });
}

beforeEach(() => {
  backend = installFakeSupabase();
  supa.client = backend.client;
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: async () => 'ok' };
  vi.spyOn(backend.client, 'channel').mockImplementation(() => channel as never);
  vi.spyOn(backend.client, 'removeChannel').mockImplementation(async () => 'ok');
  panel.role = 'admin';
  nav.path = '/';
  applied = true;
  searchMarks = true;
  tables = { panel_rides: RIDES, panel_ride_search: RIDES };
  csv.rows = []; csv.headers = [];
  resetTestAccountsProbe();
  backend.onPath('/functions/v1/health-check', () => json({ ok: true }));
  backend.onPath('/rest/v1/', answer);
});

afterEach(() => window.history.replaceState(null, '', '/'));

async function show(Page: ComponentType, url = '/'): Promise<void> {
  window.history.replaceState(null, '', url);
  await renderScreen(() => (
    <AdminToastProvider>
      <Page />
    </AdminToastProvider>
  ));
}

const chips = () => document.querySelectorAll('[data-testid="test-chip"]').length;
const rowChip = (text: string) => {
  const cell = Array.from(document.querySelectorAll('tr, a')).find((el) => el.textContent?.includes(text));
  return cell?.querySelector('[data-testid="test-chip"]') != null;
};

describe('/rides', () => {
  it('marks rows of test accounts with «Prueba», and not the real ones', async () => {
    await show(RidesPage, '/rides');
    await waitFor(() => expect(screenText()).toContain('Real a real'), PATIENCE_MS);
    expect(rowChip('Real a test')).toBe(true);
    expect(rowChip('Test a test')).toBe(true);
    expect(rowChip('Real a real')).toBe(false);
    expect(tr('test_accounts.chip', { ns: 'admin' })).toBe('Prueba');
  });

  it('?tests=hide asks for customer_is_test=eq.false', async () => {
    await show(RidesPage, '/rides?tests=hide');
    await waitFor(() => expect(readsOf('panel_rides').some((p) => p.includes('customer_is_test=eq.false') && !p.includes('limit=0'))).toBe(true), PATIENCE_MS);
  });

  it('before 00777, ?tests=hide shows the notice and a link without tests, and no rows', async () => {
    applied = false;
    await show(RidesPage, '/rides?day=today&tests=hide');
    await waitFor(() => expect(screenText()).toContain(tr('test_accounts.filter_unavailable', { ns: 'admin' })), PATIENCE_MS);
    const link = Array.from(document.querySelectorAll('a')).find((a) => a.textContent === tr('test_accounts.filter_unavailable_link', { ns: 'admin' }));
    expect(link?.getAttribute('href')).toBe('/rides?day=today');
    expect(screenText()).not.toContain('Real a real');
  });

  it('before 00777, without the filter it lists every row and marks none', async () => {
    applied = false;
    await show(RidesPage, '/rides');
    await waitFor(() => expect(screenText()).toContain('Real a real'), PATIENCE_MS);
    expect(screenText()).toContain('Test a test');
    expect(chips()).toBe(0);
  });
});

describe('/rides search (panel_ride_search, 00784)', () => {
  const search = async (url: string) => {
    await show(RidesPage, url);
    await typeInto(getField(tr('admin:rides.search_address_placeholder')), 'Real');
  };
  const searchReads = () => readsOf('panel_ride_search').filter((p) => p.includes('or=('));

  it('search results with a test account show «Prueba», and not the real ones', async () => {
    await search('/rides');
    await waitFor(() => expect(searchReads().length).toBeGreaterThan(0), PATIENCE_MS);
    await waitFor(() => expect(screenText()).toContain('Real a real'), PATIENCE_MS);
    expect(rowChip('Test a test')).toBe(true);
    expect(rowChip('Real a test')).toBe(true);
    expect(rowChip('Real a real')).toBe(false);
  });

  it('?tests=hide sends customer_is_test=eq.false to panel_ride_search', async () => {
    await search('/rides?tests=hide');
    await waitFor(() => expect(searchReads().some((p) => p.includes('customer_is_test=eq.false'))).toBe(true), PATIENCE_MS);
    await waitFor(() => expect(screenText()).toContain('Real a real'), PATIENCE_MS);
    expect(screenText()).not.toContain('Test a test');
  });

  it('before 00784, a search with ?tests=hide shows the notice, not the rows', async () => {
    searchMarks = false;
    await search('/rides?tests=hide');
    await waitFor(() => expect(screenText()).toContain(tr('test_accounts.filter_unavailable', { ns: 'admin' })), PATIENCE_MS);
    expect(screenText()).not.toContain('Test a test');
  });

  it('before 00784, a search without the filter lists the rows without marks', async () => {
    searchMarks = false;
    tables.panel_ride_search = RIDES.map(({ customer_is_test: _c, driver_is_test: _d, ...r }) => r);
    await search('/rides');
    // The first read names the marks and fails; the second reads without them.
    await waitFor(() => expect(searchReads().some((p) => !p.includes('customer_is_test'))).toBe(true), PATIENCE_MS);
    await waitFor(() => expect(chips()).toBe(0), PATIENCE_MS);
    expect(screenText()).toContain('Test a test');
    expect(screenText()).not.toContain(tr('test_accounts.filter_unavailable', { ns: 'admin' }));
  });
});

const driverBase = {
  user_id: 'u', is_online: false, total_rides_completed: 0, total_rides: 0, status: 'approved', rating_avg: 5,
  acceptance_rate: null, total_rides_offered: null, city_id: null, zone_id: null, municipality: null, province: null,
  created_at: '2026-12-18T14:00:00.000Z', approved_at: null, suspended_at: null, suspended_reason: null, is_on_break: false,
  auto_accept_enabled: null, last_heartbeat_at: '2026-12-18T14:00:00.000Z', auto_offline_at: null, terms_accepted_at: null,
  phone: '+5355550000', email: null, vehicle_type: 'triciclo', plate_number: 'P1', vehicle_make: null, vehicle_model: null,
  vehicle_color: null, vehicle_year: null,
};
const DRIVERS = [
  { ...driverBase, id: 'dddddddd-0000-4000-8000-000000000001', full_name: 'Chofer Prueba', is_test: true },
  { ...driverBase, id: 'dddddddd-0000-4000-8000-000000000002', full_name: 'Chofer Real', is_test: false },
];
/** The mobile card list of /drivers (md:hidden): jsdom renders it next to the desktop table. */
const mobileList = () => document.querySelector('[data-testid="drivers-mobile-list"]') as HTMLElement;
const mobileCard = (text: string) =>
  Array.from(mobileList().querySelectorAll('a')).find((a) => a.textContent?.includes(text));

describe('/drivers', () => {
  beforeEach(() => { nav.path = '/drivers'; tables.panel_driver_profiles = DRIVERS; });

  it('the mobile cards mark test drivers with «Prueba», and not the real ones', async () => {
    await show(DriversPage, '/drivers');
    await waitFor(() => expect(mobileCard('Chofer Real')).toBeDefined(), PATIENCE_MS);
    expect(mobileCard('Chofer Prueba')?.querySelector('[data-testid="test-chip"]')).not.toBeNull();
    expect(mobileCard('Chofer Real')?.querySelector('[data-testid="test-chip"]')).toBeNull();
  });

  it('before 00777, ?tests=hide shows the notice and the link in the mobile list, not the empty state', async () => {
    applied = false;
    await show(DriversPage, '/drivers?connection=online&tests=hide');
    await waitFor(() => expect(mobileList().textContent).toContain(tr('test_accounts.filter_unavailable', { ns: 'admin' })), PATIENCE_MS);
    const link = Array.from(mobileList().querySelectorAll('a'))
      .find((a) => a.textContent === tr('test_accounts.filter_unavailable_link', { ns: 'admin' }));
    expect(link?.getAttribute('href')).toBe('/drivers?connection=online');
    expect(mobileList().textContent).not.toContain(tr('drivers.no_drivers', { ns: 'admin' }));
    expect(mobileList().textContent).not.toContain('Chofer Real');
  });
});

describe('the panel home', () => {
  it('reads recent rides from panel_rides with the chip; business links hide tests; says so', async () => {
    await show(HomePage);
    await waitFor(() => expect(screenText()).toContain('Real a real'), PATIENCE_MS);
    expect(readsOf('panel_rides').length).toBeGreaterThan(0);
    expect(readsOf('rides')).toHaveLength(0);
    expect(rowChip('Test a test')).toBe(true);
    const hrefs = Array.from(document.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    for (const h of ['/drivers?connection=online&tests=hide', '/rides?day=today&tests=hide',
      '/rides?day=today&status=completed&tests=hide', '/rides?day=today&status=canceled&tests=hide']) {
      expect(hrefs).toContain(h);
    }
    expect(hrefs).toContain('/live-map');
    await waitFor(() => expect(screenText()).toContain(tr('test_accounts.excluded', { ns: 'admin' })), PATIENCE_MS);
  });

  it('before 00777 the home says its numbers include test accounts', async () => {
    applied = false;
    await show(HomePage);
    await waitFor(() => expect(screenText()).toContain(tr('test_accounts.included', { ns: 'admin' })), PATIENCE_MS);
    expect(screenText()).not.toContain(tr('test_accounts.excluded', { ns: 'admin' }));
  });
});

describe('/reviews', () => {
  it('the three stats leave out reviews with a test account; the average is of the real ones', async () => {
    tables.reviews = [
      { id: 'r1', rating: 3, created_at: '2026-12-18T14:00:00Z', reviewer_id: 'a', reviewee_id: 'b', is_visible: true,
        reviewer: { full_name: 'Real', is_test: false }, reviewee: { full_name: 'Real', is_test: false } },
    ];
    await show(ReviewsPage, '/reviews');
    await waitFor(() => expect(screenText()).toContain('3.0'), PATIENCE_MS);
    const stats = readsOf('reviews').filter((p) => p.includes('!inner(is_test)'));
    expect(stats).toHaveLength(3);
    for (const p of stats) {
      expect(p).toContain('reviewer.is_test=eq.false');
      expect(p).toContain('reviewee.is_test=eq.false');
    }
    expect(screenText()).toContain(tr('test_accounts.excluded', { ns: 'admin' }));
  });

  it('marks a review where one side is a test account', async () => {
    tables.reviews = [
      { id: 'r2', rating: 5, created_at: '2026-12-18T14:00:00Z', reviewer_id: 'a', reviewee_id: 'b', is_visible: true,
        reviewer: { full_name: 'Tester', is_test: true }, reviewee: { full_name: 'Real', is_test: false } },
    ];
    await show(ReviewsPage, '/reviews');
    await waitFor(() => expect(screenText()).toContain('Tester'), PATIENCE_MS);
    // The table and its phone cards both draw the row.
    expect(chips()).toBeGreaterThan(0);
  });
});

describe('/funnel', () => {
  it('every count asks for customer_is_test=eq.false and the page says so', async () => {
    await show(FunnelPage, '/funnel');
    await waitFor(() => expect(screenText()).toContain(tr('test_accounts.excluded', { ns: 'admin' })), PATIENCE_MS);
    const counts = readsOf('panel_rides').filter((p) => !p.includes('limit=0'));
    expect(counts.length).toBeGreaterThanOrEqual(8);
    for (const p of counts) expect(p).toContain('customer_is_test=eq.false');
  });

  it('before 00777 it shows the notice and no step count', async () => {
    applied = false;
    await show(FunnelPage, '/funnel');
    await waitFor(() => expect(screenText()).toContain(tr('test_accounts.unavailable', { ns: 'admin' })), PATIENCE_MS);
    expect(document.querySelectorAll('[data-funnel-step]')).toHaveLength(0);
  });
});

describe('/reports', () => {
  it('the CSV marks R1→TD, T1→TD, R1→RD as Sí, Sí, No, and the read selects both marks', async () => {
    await show(ReportsPage, '/reports');
    await waitFor(() => expect(getButton(tr('reports.export_csv', { ns: 'admin' }))).toBeTruthy(), PATIENCE_MS);
    await waitFor(() => expect(screenText()).toContain(tr('test_accounts.excluded', { ns: 'admin' })), PATIENCE_MS);
    await press(getButton(tr('reports.export_csv', { ns: 'admin' })));
    expect(csv.headers).toContain(tr('test_accounts.csv_column', { ns: 'admin' }));
    const byId = Object.fromEntries(csv.rows.map((r) => [r.id, r.test_mark]));
    expect([byId[RIDES[0]!.id], byId[RIDES[1]!.id], byId[RIDES[2]!.id]]).toEqual(['Sí', 'Sí', 'No']);
    expect(readsOf('panel_rides').some((p) => p.includes('customer_is_test') && p.includes('driver_is_test'))).toBe(true);
  });

  it('before 00777 the CSV says «sin dato» and the page says the charts include tests', async () => {
    applied = false;
    await show(ReportsPage, '/reports');
    await waitFor(() => expect(screenText()).toContain(tr('test_accounts.included', { ns: 'admin' })), PATIENCE_MS);
    await press(getButton(tr('reports.export_csv', { ns: 'admin' })));
    expect(csv.rows.length).toBe(3);
    for (const r of csv.rows) expect(r.test_mark).toBe('sin dato');
  });
});

describe('/wallet/receipts', () => {
  it('marks a test receipt, and the sums leave test accounts out', async () => {
    tables.wallet_receipts = [
      { id: 'w1', receipt_no: 'R-1', user_id: 'u1', usd_charged: '10.00', fee_usd: '0', net_usd: '10', tc_credited: '100.00',
        exchange_rate: '1', cup_equivalent: '1', created_at: '2026-12-18T14:00:00Z', user: { full_name: 'Tester', email: null, phone: null, is_test: true } },
    ];
    await show(ReceiptsPage, '/wallet/receipts');
    await waitFor(() => expect(screenText()).toContain('Tester'), PATIENCE_MS);
    expect(chips()).toBe(1);
    const sums = readsOf('wallet_receipts').filter((p) => p.includes('!inner(is_test)'));
    expect(sums.length).toBeGreaterThan(0);
    for (const p of sums) expect(p).toContain('user.is_test=eq.false');
    expect(screenText()).toContain(tr('test_accounts.excluded', { ns: 'admin' }));
  });
});

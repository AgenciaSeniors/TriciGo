// ============================================================
// The home and the bell count what really waits (TG-137): the approval queue is who sent the
// request, "online" needs a signal, and each number links to the list that explains it, which
// opens with the same filter.
// ============================================================

import type { ComponentType, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, selectOption, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

// The first render of a panel page takes seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });
const PATIENCE_MS = 20_000;

const nav = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  path: '/',
}));
vi.mock('next/navigation', () => ({ useRouter: () => nav.router, usePathname: () => nav.path }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href} data-next-link="">{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => ({ children }: { children?: ReactNode }) => <div>{children}</div> }));
const panel = vi.hoisted(() => ({ role: 'admin' as string }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
// The shared request keeps an answer for 20 s, which would carry one test's counts to the next.
vi.mock('@/lib/dashboardMetrics', async () => {
  const { adminService } = await import('@tricigo/api/services/admin');
  return { getDashboardMetricsShared: () => adminService.getDashboardMetrics() };
});

import BusinessesPage from '@/app/businesses/page';
import DisputesPage from '@/app/disputes/page';
import DriversPage from '@/app/drivers/page';
import IncidentsPage from '@/app/incidents/page';
import LiveMapPage from '@/app/live-map/page';
import HomePage from '@/app/page';
import ReportsPage from '@/app/reports/page';
import RidesPage from '@/app/rides/page';
import { NotificationBell } from '@/components/layout/NotificationBell';
import { countResponse, serve } from './pagingFixture';
import { AdminToastProvider } from '@/components/ui/AdminToast';

/** Every count is different, so a number on the page names the column it came from. */
const METRICS = {
  active_rides: 21, searching_rides: 3, total_rides_today: 38, completed_today: 11, canceled_today: 24,
  online_with_signal: 9, online_drivers: 9, commission_today: 235, total_revenue_today: 235,
  drivers_to_review: 5, pending_verifications: 5, unfinished_signups: 824,
  open_incidents: 2, pending_businesses: 14, open_tickets: 6, pending_poi_submissions: 7,
};
/** What the function answered before 00737. */
const OLD_METRICS = {
  active_rides: 21, total_rides_today: 38, online_drivers: 14, total_revenue_today: 1565,
  pending_verifications: 829, open_incidents: 2, searching_rides: 3,
};

let backend: FakeSupabase;
let rpcs: Record<string, unknown>;
let rows: Record<string, unknown[]>;
/** The open disputes: a HEAD count on the view (null: the read fails). */
let openDisputes: number | null;

beforeEach(() => {
  backend = installFakeSupabase();
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: async () => 'ok' };
  vi.spyOn(backend.client, 'channel').mockImplementation(() => channel as never);
  vi.spyOn(backend.client, 'removeChannel').mockImplementation(async () => 'ok');
  panel.role = 'admin';
  nav.path = '/';
  rpcs = { get_admin_dashboard_metrics: [METRICS], ops_vehicles_to_review: 4, admin_open_business_parcels: [{ state: 'support', return_status: null }] };
  rows = {};
  openDisputes = 8;
  backend.onPath('/rest/v1/', (req) => {
    const name = req.path.replace(/^\/rest\/v1\//, '').split('?')[0]!;
    if (name === 'panel_ride_disputes' && req.method === 'HEAD') {
      if (openDisputes === null) return new Response(null, { status: 500 });
      return countResponse(req.path.includes('status=eq.open') ? openDisputes : 999);
    }
    if (name.startsWith('rpc/')) return json(rpcs[name.slice(4)] ?? []);
    return restRowsResponse(req, rows[name] ?? []);
  });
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

function link(href: string): HTMLAnchorElement | null {
  return Array.from(document.querySelectorAll('a')).find((a) => a.getAttribute('href') === href) ?? null;
}

const linkText = (href: string) => link(href)?.textContent ?? '';

/**
 * The decoded queries of every read of a table. A list first asks without the filter of its link,
 * and the two requests may leave in any order (the page ignores the older one).
 */
function readsOf(table: string): string {
  return backend.requests
    .filter((r) => r.method === 'GET' && r.path.split('?')[0] === `/rest/v1/${table}`)
    .map((r) => decodeURIComponent(r.path))
    .join(' ');
}

// TG-143: the business counts leave out test accounts, so their links hide them too (tests=hide).
describe('the panel home', () => {
  it('links each count to the list that explains it', async () => {
    await show(HomePage);
    await waitFor(() => expect(linkText('/rides?day=today&tests=hide')).toContain('38'), PATIENCE_MS);
    expect(linkText('/live-map')).toContain('21');
    expect(linkText('/live-map')).toContain('3 buscando conductor');
    expect(linkText('/drivers?connection=online&tests=hide')).toContain('9');
    expect(linkText('/rides?day=today&status=completed&tests=hide')).toContain('11');
    expect(linkText('/rides?day=today&status=canceled&tests=hide')).toContain('24');
    expect(linkText('/earnings')).toContain('235');
    expect(linkText('/incidents?status=open')).toContain('2');
    expect(linkText('/support')).toContain('6');
    expect(linkText('/businesses?status=pending')).toContain('14');
    expect(linkText('/pois/submissions')).toContain('7');
    expect(linkText('/vehicle-review')).toContain('4');
    expect(linkText('/disputes?status=open')).toContain('8');
    expect(linkText('/undelivered-parcels')).toContain('1');
  });

  // TG-496: a failed count is not "no dispute is open".
  it('shows a dash for the disputes when their count cannot be read', async () => {
    openDisputes = null;
    await show(HomePage);
    await waitFor(() => expect(linkText('/incidents?status=open')).toContain('2'), PATIENCE_MS);
    expect(linkText('/disputes?status=open')).toMatch(/Disputas.*—/);
    expect(linkText('/disputes?status=open')).not.toMatch(/\d/);
  });

  it('lists who sent the request, and keeps the unfinished sign-ups apart', async () => {
    backend.onPath('/rest/v1/driver_profiles', (req) =>
      json(decodeURIComponent(req.path).includes('status=eq.under_review')
        ? [{ id: 'd1', status: 'under_review', users: { full_name: 'Yoel Prueba', phone: '+5350000001' } }]
        : [{ id: 'd2', status: 'pending_verification', users: { full_name: '', phone: '+5350000002' } }]));
    await show(HomePage);
    await waitFor(() => expect(screenText()).toContain('Yoel Prueba'), PATIENCE_MS);
    expect(screenText()).not.toContain('+5350000002');
    const queueLinks = Array.from(document.querySelectorAll('a[href="/drivers?status=under_review"]')).map((a) => a.textContent);
    expect(queueLinks).toEqual([expect.stringContaining('5'), 'Ver cola']);
    expect(linkText('/drivers?status=pending_verification')).toBe('Registros sin terminar: 824');
  });

  it('has no invented curve, percentage, map or system actions', async () => {
    await show(HomePage);
    await waitFor(() => expect(linkText('/rides?day=today&tests=hide')).toContain('38'), PATIENCE_MS);
    for (const gone of ['%', 'Movimiento en vivo', 'pulso en vivo', 'Acciones del sistema']) {
      expect(screenText()).not.toContain(gone);
    }
    // The sparkline of KpiCard, drawn with preserveAspectRatio="none" (the icons are not).
    expect(document.querySelector('svg[preserveAspectRatio="none"]')).toBeNull();
    expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/admin_actions'))).toBe(false);
  });

  it('shows a dash, never the old numbers, until 00737 is applied', async () => {
    rpcs.get_admin_dashboard_metrics = [OLD_METRICS];
    await show(HomePage);
    await waitFor(() => expect(linkText('/rides?day=today&tests=hide')).toContain('38'), PATIENCE_MS);
    for (const href of ['/drivers?connection=online&tests=hide', '/earnings', '/rides?day=today&status=completed&tests=hide', '/support']) {
      expect(linkText(href)).toContain('—');
    }
    for (const wrong of ['829', '1565', '1,565', '1.565']) expect(screenText()).not.toContain(wrong);
    expect(linkText('/drivers?connection=online&tests=hide')).not.toContain('14');
  });

  it('does not say the queue is empty when it could not be read', async () => {
    backend.onPath('/rest/v1/driver_profiles', () => json({ message: 'boom' }, { status: 500 }));
    await show(HomePage);
    await waitFor(() => expect(screenText()).toContain('No pudimos cargar la cola.'), PATIENCE_MS);
    expect(screenText()).not.toContain('Nadie espera aprobación');
    expect(linkText('/rides?day=today&tests=hide')).toContain('38');
  });

  it('gives the operator no commission and no places', async () => {
    panel.role = 'operator';
    rpcs.get_admin_dashboard_metrics = [{ ...METRICS, commission_today: null, total_revenue_today: 0 }];
    await show(HomePage);
    await waitFor(() => expect(linkText('/support')).toContain('6'), PATIENCE_MS);
    expect(link('/earnings')).toBeNull();
    expect(link('/pois/submissions')).toBeNull();
  });
});

describe('the bell', () => {
  it('adds up the queues and links each one', async () => {
    await show(NotificationBell);
    await press(getButton('Novedades'));
    // 2 incidents + 8 disputes + 5 drivers + 4 vehicles + 6 tickets + 14 businesses + 7 places.
    await waitFor(() => expect(screenText()).toContain('47'), PATIENCE_MS);
    expect(linkText('/disputes?status=open')).toBe('Disputas abiertasNadie las tomó todavía8');
    expect(linkText('/drivers?status=under_review')).toBe('Conductores por aprobarEsperan aprobación5');
    expect(linkText('/vehicle-review')).toBe('Vehículos por revisarEsperan revisión o confirmar la chapa4');
    expect(linkText('/support')).toContain('6');
    expect(linkText('/businesses?status=pending')).toContain('14');
    expect(linkText('/pois/submissions')).toContain('7');
    expect(linkText('/incidents?status=open')).toContain('2');
  });

  it('leaves out what the operator cannot open, also from the total', async () => {
    panel.role = 'operator';
    await show(NotificationBell);
    await press(getButton('Novedades'));
    // The operator reviews vehicles (00745), so they count for him.
    await waitFor(() => expect(screenText()).toContain('40'), PATIENCE_MS);
    expect(link('/pois/submissions')).toBeNull();
    expect(linkText('/vehicle-review')).toContain('4');
  });

  it('gives marketing no vehicle queue (the server answers null and the page is not theirs)', async () => {
    panel.role = 'marketing';
    rpcs.ops_vehicles_to_review = null;
    await show(NotificationBell);
    await press(getButton('Novedades'));
    await waitFor(() => expect(backend.requests.some((r) => r.path.includes('ops_vehicles_to_review'))).toBe(true), PATIENCE_MS);
    expect(link('/vehicle-review')).toBeNull();
    // Marketing opens Disputas to read, so they count for it.
    expect(linkText('/disputes?status=open')).toContain('8');
  });

  const EMPTY = Object.fromEntries(Object.keys(METRICS).map((key) => [key, 0]));
  it('says there is nothing new only when every queue was read', async () => {
    rpcs.get_admin_dashboard_metrics = [EMPTY];
    rpcs.ops_vehicles_to_review = 0;
    openDisputes = 0;
    rpcs.admin_open_business_parcels = [];
    await show(NotificationBell);
    await press(getButton('Novedades'));
    await waitFor(() => expect(screenText()).toContain('Sin novedades'), PATIENCE_MS);
  });

  it('does not say it while the vehicle queue cannot be read (00745 not applied)', async () => {
    rpcs.get_admin_dashboard_metrics = [EMPTY];
    openDisputes = 0;
    delete rpcs.ops_vehicles_to_review;
    await show(NotificationBell);
    await press(getButton('Novedades'));
    await waitFor(() => expect(backend.requests.some((r) => r.path.includes('ops_vehicles_to_review'))).toBe(true), PATIENCE_MS);
    expect(screenText()).not.toContain('Sin novedades');
  });

  it('does not say it while the disputes cannot be counted', async () => {
    rpcs.get_admin_dashboard_metrics = [EMPTY];
    rpcs.ops_vehicles_to_review = 0;
    openDisputes = null;
    await show(NotificationBell);
    await press(getButton('Novedades'));
    await waitFor(() => expect(backend.requests.some((r) => r.path.includes('panel_ride_disputes'))).toBe(true), PATIENCE_MS);
    expect(screenText()).not.toContain('Sin novedades');
  });

  it('does not say it while 00737 is not applied', async () => {
    rpcs.get_admin_dashboard_metrics = [{ ...OLD_METRICS, open_incidents: 0 }];
    await show(NotificationBell);
    await press(getButton('Novedades'));
    await waitFor(() => expect(backend.requests.length).toBeGreaterThan(1), PATIENCE_MS);
    expect(screenText()).not.toContain('Sin novedades');
  });

  it('loads the list again when it is the page already open', async () => {
    nav.path = '/drivers';
    await show(NotificationBell);
    await press(getButton('Novedades'));
    await waitFor(() => expect(link('/support')).not.toBeNull(), PATIENCE_MS);
    expect(link('/drivers?status=under_review')!.hasAttribute('data-next-link')).toBe(false);
    expect(link('/support')!.hasAttribute('data-next-link')).toBe(true);
  });
});

describe('the lists open with the filter of the link', () => {
  it('/drivers?connection=online asks for a recent signal', async () => {
    const before = Date.now();
    await show(DriversPage, '/drivers?connection=online');
    await waitFor(() => expect(readsOf('panel_driver_profiles')).toContain('is_online=eq.true'), PATIENCE_MS);
    const since = /last_heartbeat_at=gte\.([^& ]+)/.exec(readsOf('panel_driver_profiles'))?.[1];
    expect(Math.abs(Date.parse(since!) - (before - 3 * 60_000))).toBeLessThan(30_000);
  });

  it('/drivers?status=under_review, and an unfinished sign-up is called that', async () => {
    serve(backend, 'panel_driver_profiles', [
      { id: 'd1', status: 'pending_verification', is_online: false, full_name: 'Ana Prueba', created_at: '2026-12-08T15:00:00Z' },
      { id: 'd2', status: 'approved', is_online: true, last_heartbeat_at: new Date().toISOString(), full_name: 'Beto', created_at: '2026-12-08T15:00:00Z' },
      { id: 'd3', status: 'approved', is_online: true, last_heartbeat_at: new Date(Date.now() - 11 * 60_000).toISOString(), full_name: 'Caro', created_at: '2026-12-08T15:00:00Z' },
      { id: 'd4', status: 'under_review', is_online: false, full_name: 'Sample', created_at: '2026-12-08T15:00:00Z' },
    ]);
    await show(DriversPage, '/drivers?status=under_review');
    await waitFor(() => expect(readsOf('panel_driver_profiles')).toContain('status=eq.under_review'), PATIENCE_MS);
    await waitFor(() => expect(screenText()).toContain('1 por aprobar'), PATIENCE_MS);
    expect(screenText()).toContain('0 en línea');
    expect(screenText()).not.toContain('Ana Prueba');
    await selectOption(document.querySelector('select')!, 'all');
    await waitFor(() => expect(screenText()).toContain('Ana Prueba'), PATIENCE_MS);
    const badges = Array.from(document.querySelectorAll('tbody span')).map((s) => s.textContent);
    expect(badges).toContain('Registro sin terminar');
    expect(screenText()).toContain('1 en línea');
    expect(screenText()).toContain('1 por aprobar');
  });

  it('/rides?day=today&status=canceled', async () => {
    await show(RidesPage, '/rides?day=today&status=canceled');
    await waitFor(() => expect(readsOf('panel_rides')).toContain('status=eq.canceled'), PATIENCE_MS);
    const read = readsOf('panel_rides');
    const start = Date.parse(/created_at=gte\.([^& ]+)/.exec(read)![1]!);
    const end = Date.parse(/created_at=lt\.([^& ]+)/.exec(read)![1]!);
    expect(start).toBeLessThanOrEqual(Date.now());
    expect(end).toBeGreaterThan(Date.now());
  });

  it('/incidents?status=open', async () => {
    await show(IncidentsPage, '/incidents?status=open');
    await waitFor(() => expect(readsOf('incident_reports')).toContain('status=eq.open'), PATIENCE_MS);
  });

  it('/disputes?status=open, the filter of the count', async () => {
    await show(DisputesPage, '/disputes?status=open');
    await waitFor(() => expect(readsOf('ride_disputes')).toContain('status=eq.open'), PATIENCE_MS);
  });

  it('/businesses?status=pending', async () => {
    await show(BusinessesPage, '/businesses?status=pending');
    await waitFor(() => expect(readsOf('corporate_accounts')).toContain('status=eq.pending'), PATIENCE_MS);
  });

  it('ignores a filter value the list does not have', async () => {
    await show(IncidentsPage, '/incidents?status=nope');
    await waitFor(() => expect(readsOf('incident_reports')).not.toBe(''), PATIENCE_MS);
    expect(readsOf('incident_reports')).not.toContain('status=');
  });
});

describe('online means with a signal', () => {
  it('/live-map keeps a driver with no signal apart', async () => {
    const driver = { status: 'approved', is_online: true, is_on_break: false, lat: 23.1, lng: -82.3, current_ride_id: null, current_ride_status: null };
    rpcs.admin_get_online_fleet = [
      { ...driver, driver_id: 'd1', full_name: 'Con señal', last_heartbeat_at: new Date().toISOString() },
      { ...driver, driver_id: 'd2', full_name: 'Callado', last_heartbeat_at: new Date(Date.now() - 11 * 60_000).toISOString() },
    ];
    await show(LiveMapPage);
    await waitFor(() => expect(screenText()).toContain('Conductores en línea (1)'), PATIENCE_MS);
    expect(screenText()).toContain('Disponible: 1');
    expect(screenText()).toContain('Sin señal: 1');
  });

  it('/reports keeps operational cards on Home', async () => {
    serve(backend, 'panel_rides', []);
    await show(ReportsPage);
    await waitFor(() => expect(screenText()).toContain('Tendencia de ingresos'), PATIENCE_MS);
    for (const label of ['Comisión hoy', 'Conductores por aprobar', 'Pedidos hoy', 'Viajes activos', 'Conductores en línea']) expect(screenText()).not.toContain(label);
    expect(backend.requests.some(r => r.path.includes('get_admin_dashboard_metrics'))).toBe(false);
  });

  it('/reports never fetches the Home dashboard for marketing', async () => {
    panel.role = 'marketing';
    serve(backend, 'panel_rides', []);
    await show(ReportsPage);
    await waitFor(() => expect(screenText()).toContain('Tendencia de ingresos'), PATIENCE_MS);
    expect(screenText()).not.toContain('Comisión hoy');
    expect(backend.requests.some(r => r.path.includes('get_admin_dashboard_metrics'))).toBe(false);
  });
});

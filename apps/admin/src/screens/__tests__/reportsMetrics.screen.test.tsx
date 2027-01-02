import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor, selectOption, getSelect } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { i18n } from '@tricigo/i18n';
import ReportsPage from '@/app/reports/page';
import { serve, params, deferred } from './pagingFixture';

vi.setConfig({ testTimeout: 60_000 });
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
const panel = vi.hoisted(() => ({ role: 'admin' as string | null, loading: false }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => panel }));
const csv = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], headers: [] as string[] }));
vi.mock('@/lib/exportCsv', () => ({ exportToCsv: (rows: Record<string, unknown>[], columns: { label: string }[]) => {
  csv.rows = rows;
  csv.headers = columns.map(c => c.label);
} }));

let backend: FakeSupabase;
let walletFails: boolean;
let reportFails: boolean;
const rides = [
  { id: 'a', created_at: '2026-12-15T12:00:00.000Z', status: 'completed', service_type: 'auto_confort', payment_method: 'mixed', final_fare_cup: 400, estimated_fare_cup: 390, pickup_address: 'Origin', dropoff_address: 'Destination' },
  { id: 'b', created_at: '2026-12-14T12:00:00.000Z', status: 'completed', service_type: 'auto_confort', payment_method: 'mixed', final_fare_cup: 200, estimated_fare_cup: 190, pickup_address: 'Origin', dropoff_address: 'Destination' },
  { id: 'c', created_at: '2026-12-13T12:00:00.000Z', status: 'canceled', service_type: 'moto', payment_method: 'cash', final_fare_cup: 800, estimated_fare_cup: 190, pickup_address: 'Origin', dropoff_address: 'Destination' },
  { id: 'outside', created_at: '2026-11-15T03:59:59.999Z', status: 'completed', service_type: 'moto', payment_method: 'cash', final_fare_cup: 900, estimated_fare_cup: 890, pickup_address: 'Origin', dropoff_address: 'Destination' },
];

beforeEach(() => {
  const started = performance.now();
  vi.spyOn(Date, 'now').mockImplementation(() => Date.parse('2026-12-15T15:00:00Z') + Math.floor(performance.now() - started));
  backend = installFakeSupabase();
  panel.role = 'admin'; panel.loading = false;
  walletFails = false;
  reportFails = false;
  csv.rows = []; csv.headers = [];
  backend.onPath('/functions/v1/health-check', () => json({ ok: true }));
  backend.onPath('/rest/v1/', req => {
    if (req.path.includes('/get_admin_wallet_stats')) return walletFails ? json({ message: 'wallet unavailable' }, { status: 500 }) : json([{ total_in_circulation: 90, pending_redemptions_count: 1, pending_redemptions_amount: 10 }]);
    if (req.path.includes('/get_rides_by_day')) return json([{ day: '2026-12-14', revenue: 200, total: 1, completed: 1, canceled: 0 }, { day: '2026-12-15', revenue: 400, total: 1, completed: 1, canceled: 0 }]);
    if (req.path.includes('/get_rides_by_service_type')) return json([{ service_type: 'auto_confort', count: 2, revenue: 600 }]);
    if (req.path.includes('/get_rides_by_payment_method')) return json([{ payment_method: 'mixed', count: 2, revenue: 600 }]);
    if (req.path.includes('/get_peak_hours')) return json([{ hour: 8, avg_rides: 2 }]);
    if (req.path.includes('/get_admin_dashboard_metrics')) return json([{ active_rides: 21, online_with_signal: 9, commission_today: 235, drivers_to_review: 5, total_rides_today: 38 }]);
    if (req.path.includes('/get_driver_utilization')) return json([{ online: 9, busy: 4, idle: 5, offline: 7 }]);
    if (req.path.includes('/get_product_failures')) return json({ placesNotFound: [], pushReach: { ridersReachable: 8, ridersActive: 9, driversReachable: 9, driversActive: 10 }, pushOutcomes: [], appVersions: [], failedPayments: [] });
    if (req.path.includes('/admin_rides_by_province')) return json({ rides: [], drivers: [] });
    if (req.path.includes('/admin_launch_pulse')) return json({ generated_at: '2026-12-15T15:00:00Z', weeks: [], now: { users: 10, users_with_push: 3, drivers_approved: 4, drivers_approved_with_push: 1 } });
    return json([]);
  });
  serve(backend, 'panel_rides', rides, (req) => reportFails && req.method === 'GET' ? json({ message: 'report unavailable' }, { status: 500 }) : undefined);
});

afterEach(async () => { await i18n.changeLanguage('es'); });

function plot(name: string) { return document.querySelector<HTMLElement>(`[data-report-plot="${name}"]`); }
function reportRequests() { return backend.requests.filter(r => r.method === 'GET' && r.path.startsWith('/rest/v1/panel_rides')); }

describe('coherent reports', () => {
  it('waits for a resolved role before any metrics read', async () => {
    panel.role = null; panel.loading = true;
    await renderScreen(ReportsPage);
    expect(backend.requests).toHaveLength(0);
    expect(plot('daily')).toBeNull();
  });

  it('distinguishes an empty cohort from a measured all-zero series', async () => {
    serve(backend, 'panel_rides', []);
    const view = await renderScreen(ReportsPage);
    await waitFor(() => expect(plot('daily')).not.toBeNull());
    expect(plot('forecast')).toBeNull();
    expect(screenText()).toContain('No hay pedidos para calcular la previsión.');
    expect(screenText()).not.toContain('Predicción próximos 7 días: 0 CUP');
    await view.unmount();
    serve(backend, 'panel_rides', [rides[2]!]);
    await renderScreen(ReportsPage);
    await waitFor(() => expect(plot('forecast')).not.toBeNull());
    expect(plot('forecast')!.querySelectorAll('[data-report-bar]')).toHaveLength(7);
    for (const bar of plot('forecast')!.querySelectorAll<HTMLElement>('[data-report-bar]')) expect(bar.style.height).toBe('0%');
  });

  it('isolates a failed push snapshot and retries it without reloading charts', async () => {
    backend.onPath('/rest/v1/rpc/admin_launch_pulse', () => json({ message: 'push unavailable' }, { status: 500 }));
    await renderScreen(ReportsPage);
    await waitFor(() => expect(screenText()).toContain('push unavailable'));
    expect(plot('daily')).not.toBeNull();
    const readsBefore = reportRequests().length;
    backend.onPath('/rest/v1/rpc/admin_launch_pulse', () => json({ now: { users: 10, users_with_push: 3, drivers_approved: 4, drivers_approved_with_push: 1 }, weeks: [] }));
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain('30%'));
    expect(screenText()).not.toContain('push unavailable');
    expect(reportRequests()).toHaveLength(readsBefore);
  });

  it.each([
    { language: 'en', periodLabel: 'Choose the period', reach: 'Current device registration' },
    { language: 'pt', periodLabel: 'Escolha o período', reach: 'Registro atual de dispositivos' },
  ])('renders report scope and controls in $language', async ({ language, periodLabel, reach }) => {
    await i18n.changeLanguage(language);
    await renderScreen(ReportsPage);
    await waitFor(() => expect(plot('daily')).not.toBeNull());
    expect(getSelect(periodLabel).value).toBe('30');
    expect(screenText()).toContain(reach);
    expect(screenText()).not.toContain('Ventana móvil');
    expect(screenText()).not.toMatch(/reports\.|metrics\.|product_failures\./);
  });

  it('keeps functioning charts when the wallet snapshot fails and does not repeat Home', async () => {
    walletFails = true;
    await renderScreen(ReportsPage);
    await waitFor(() => expect(screenText()).toContain('wallet unavailable'));
    expect(plot('daily')).not.toBeNull();
    expect(screenText()).toContain('Confort');
    expect(screenText()).toContain('Mixto');
    for (const gone of ['Comisión hoy', 'Conductores por aprobar', 'Pedidos hoy', 'Viajes activos', 'Total en línea']) expect(screenText()).not.toContain(gone);
    expect(backend.requests.some(r => r.path.includes('/get_admin_dashboard_metrics') || r.path.includes('/get_top_drivers') || r.path.startsWith('/rest/v1/cities'))).toBe(false);
  });

  it('renders the three real bar layouts with full-height wrappers, proportional positives and true zero', async () => {
    await renderScreen(ReportsPage);
    await waitFor(() => expect(plot('daily')).not.toBeNull());
    for (const name of ['daily', 'forecast', 'hours']) {
      const bars = plot(name)!.querySelectorAll<HTMLElement>('[data-report-bar]');
      expect(bars.length).toBeGreaterThan(0);
      for (const bar of bars) {
        expect(bar.parentElement!.classList.contains('h-full')).toBe(true);
        expect(bar.parentElement!.classList.contains('items-end')).toBe(true);
      }
    }
    const daily = Array.from(plot('daily')!.querySelectorAll<HTMLElement>('[data-report-bar]'));
    expect(daily.find(el => el.dataset.value === '400')!.style.height).toBe('100%');
    expect(daily.find(el => el.dataset.value === '200')!.style.height).toBe('50%');
    expect(daily.find(el => el.dataset.value === '0')!.style.height).toBe('0%');
    const future = plot('forecast')!.querySelectorAll('[data-report-bar]');
    expect(future.length).toBe(7);
    for (const bar of future) expect(bar.getAttribute('aria-label')).not.toMatch(/2026-12-(14|15):/);
    expect(plot('hours')!.querySelectorAll('[data-report-bar]').length).toBe(24);
    expect(plot('hours')!.textContent).toBe('0h6h12h18h23h');
    expect(plot('hours')!.querySelector('[aria-label^="8:00"]')).not.toBeNull();
  });

  it('uses one period for charts, diagnostics and CSV and shows current device registration', async () => {
    await renderScreen(ReportsPage);
    await waitFor(() => expect(plot('daily')).not.toBeNull());
    expect(document.querySelectorAll('[aria-label="Elige el período"]').length).toBe(1);
    await selectOption(getSelect('Elige el período'), '7');
    await waitFor(() => expect(reportRequests().some(r => params(r).getAll('created_at').includes('gte.2026-12-09T04:00:00.000Z'))).toBe(true));
    expect(params(reportRequests().at(-1)!).getAll('created_at')).toContain('lt.2026-12-16T04:00:00.000Z');
    const failureReads = backend.requests.filter(r => r.path.includes('/get_product_failures'));
    expect(failureReads.at(-1)!.body).toEqual({ p_days: 7 });
    expect(screenText()).toContain('30%');
    expect(screenText()).toContain('25%');
    await press(getButton('Exportar CSV'));
    expect(csv.rows.map(r => r.id)).toEqual(['a', 'b', 'c']);
    expect(csv.rows[0]!.final_fare_cup).toBe(400);
    expect(csv.headers).toContain('Tarifa final CUP');
    expect(csv.headers.join(' ')).not.toContain('TRC');
    const pulseRequests = backend.requests.filter(r => r.path.includes('/admin_launch_pulse'));
    expect(pulseRequests).toHaveLength(1);
    expect(pulseRequests[0]!.body).toEqual({ p_weeks: 1 });
  });

  it('discloses the cap without partial plots or CSV', async () => {
    serve(backend, 'panel_rides', [], req => req.method === 'HEAD'
      ? new Response(null, { headers: { 'Content-Range': '*/5001' } })
      : json([], { headers: { 'Content-Range': '*/5001' } }));
    await renderScreen(ReportsPage);
    await waitFor(() => expect(screenText()).toMatch(/5[.,]?000/));
    expect(plot('daily')).toBeNull();
    expect((getButton('Exportar CSV') as HTMLButtonElement).disabled).toBe(true);
  });

  it('retries a failed cohort without forecasting a failure', async () => {
    reportFails = true;
    await renderScreen(ReportsPage);
    await waitFor(() => expect(screenText()).toContain('report unavailable'));
    expect(plot('forecast')).toBeNull();
    reportFails = false;
    await press(getButton('Reintentar'));
    await waitFor(() => expect(plot('daily')).not.toBeNull());
    expect(screenText()).not.toContain('report unavailable');
  });

  it('ignores a slow response for the previous selection', async () => {
    const slow = deferred();
    serve(backend, 'panel_rides', rides, req => req.method === 'GET' && params(req).getAll('created_at').some(p => p.startsWith('gte.2026-11-16')) ? slow.promise : undefined);
    await renderScreen(ReportsPage);
    await selectOption(getSelect('Elige el período'), '7');
    await waitFor(() => expect(plot('daily')).not.toBeNull());
    slow.release(json([{ ...rides[0], final_fare_cup: 999999 }], { headers: { 'Content-Range': '*/1' } }));
    await waitFor(() => expect(plot('daily')!.querySelectorAll('[data-report-bar]').length).toBe(7));
    expect(screenText()).not.toContain('999999');
    expect(getSelect('Elige el período').value).toBe('7');
  });

  // TG-470: the section that shows TriciCoin was called «Finanzas / Créditos».
  it.each([['es', 'Finanzas'], ['en', 'Finance'], ['pt', 'Finanças']])('names the wallet section TriciCoin in %s, with money and with none', async (language, finance) => {
    await i18n.changeLanguage(language);
    const heading = () => [...document.querySelectorAll('h2, h3')].find(h => h.textContent!.startsWith(finance))!;
    const values = () => [...heading().closest('section')!.querySelectorAll('dd')].map(dd => dd.textContent);
    const view = await renderScreen(ReportsPage);
    await waitFor(() => expect(values()).toEqual(['90 TriciCoin', '1', '10 TriciCoin']));
    expect(heading().textContent).toBe(`${finance} / TriciCoin`);
    await view.unmount();
    backend.onPath('/rest/v1/rpc/get_admin_wallet_stats', () => json([{ total_in_circulation: 0, pending_redemptions_count: 0, pending_redemptions_amount: 0 }]));
    await renderScreen(ReportsPage);
    await waitFor(() => expect(values()).toEqual(['0 TriciCoin', '0', '0 TriciCoin']));
    expect(heading().closest('section')!.textContent).not.toMatch(/cr[eé]dit/i);
  });
});

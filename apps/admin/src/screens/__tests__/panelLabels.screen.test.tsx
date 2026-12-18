// ============================================================
// Panel pages that printed the value stored in the database (TG-144): each page
// is rendered over rows that carry the codes, has to show their labels and must
// not show any of the codes. `some_future_code` stands for a value nobody has
// named yet, which reads "Otro".
// ============================================================

import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

// The whole panel is imported here: on a loaded machine the first render of a page takes seconds.
vi.setConfig({ testTimeout: 60_000 });
const PATIENCE_MS = 20_000;

const ID = '33333333-3333-4333-8333-333333333333';
const USER = '11111111-1111-4111-8111-111111111111';
const AT = '2026-12-08T15:00:00Z';

const nav = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: { id: '33333333-3333-4333-8333-333333333333' },
  search: new URLSearchParams(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  useParams: () => nav.params,
  useSearchParams: () => nav.search,
  usePathname: () => '/',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
// Maps are loaded with next/dynamic. They stay out, but what a page puts inside a marker is drawn.
vi.mock('next/dynamic', () => ({ default: () => ({ children }: { children?: ReactNode }) => <div>{children}</div> }));

const panel = vi.hoisted(() => ({
  role: 'super_admin' as string,
  csv: [] as Record<string, unknown>[][],
  csvHeaders: [] as string[][],
}));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('@/lib/exportCsv', () => ({
  exportToCsv: (rows: Record<string, unknown>[], columns: { key: string; label: string }[]) => {
    panel.csv.push(rows.map((r) => Object.fromEntries(columns.map((c) => [c.key, r[c.key]]))));
    panel.csvHeaders.push(columns.map((column) => column.label));
  },
}));

import AuditPage from '@/app/audit/page';
import BusinessPage from '@/app/businesses/[id]/page';
import CampaignsPage from '@/app/campaigns/page';
import CancellationCasePage from '@/app/cancellations/[id]/page';
import CancellationsPage from '@/app/cancellations/page';
import DisputesPage from '@/app/disputes/page';
import DriverPage from '@/app/drivers/[id]/page';
import DriversPage from '@/app/drivers/page';
import FraudPage from '@/app/fraud/page';
import IncidentPage from '@/app/incidents/[id]/page';
import IncidentsPage from '@/app/incidents/page';
import LiveMapPage from '@/app/live-map/page';
import LostFoundPage from '@/app/lost-found/page';
import NotificationsPage from '@/app/notifications/page';
import HomePage from '@/app/page';
import PartnersPage from '@/app/partners/page';
import PoisPage from '@/app/pois/page';
import SubmissionsPage from '@/app/pois/submissions/page';
import QuestsPage from '@/app/quests/page';
import ReportsPage from '@/app/reports/page';
import ReviewsPage from '@/app/reviews/page';
import AssistPage from '@/app/rides/[id]/assist/page';
import RidePage from '@/app/rides/[id]/page';
import RidesPage from '@/app/rides/page';
import ExperimentsPage from '@/app/settings/experiments/page';
import PlatformConfigPage from '@/app/settings/platform-config/page';
import PricingPage from '@/app/settings/pricing/page';
import WeatherPage from '@/app/settings/weather/page';
import SupportPage from '@/app/support/page';
import UserPage from '@/app/users/[id]/page';
import UsersPage from '@/app/users/page';
import ValidationPage from '@/app/validation/page';
import WalletPage from '@/app/wallet/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { serve } from './pagingFixture';

const person = { id: USER, full_name: 'Ana Prueba', phone: '+5350000000', email: null, role: 'super_admin', level: 'oro', is_active: true, created_at: AT };
const ride = {
  id: ID, customer_id: USER, driver_id: null, status: 'completed', service_type: 'moto_standard', ride_mode: 'passenger',
  payment_method: 'mixed', pickup_address: 'Capitolio', dropoff_address: 'Hotel Nacional', estimated_fare_cup: 1250,
  final_fare_cup: 1250, final_fare_trc: 1250, estimated_distance_m: 2600, actual_distance_m: null, created_at: AT, canceled_at: AT,
  dispatch_round: 1, cancellation_reason: null, cancellation_reason_code: null, driver_gps_status: 'unavailable',
  pickup_location: { coordinates: [-82.36, 23.13] }, customer: person,
};
const driver = {
  id: ID, user_id: USER, status: 'under_review', users: { ...person, wallet_accounts: [] }, province: 'la_habana',
  municipality: 'arroyo_naranjo', rating_avg: 4.5, total_rides_completed: 3, created_at: AT, full_name: 'Ana Prueba',
  phone: '+5350000000', vehicle_type: 'confort', plate_number: 'P123', vehicles: [{ id: ID, type: 'confort', plate_number: 'P123' }],
};

/** What the tables answer, for every page. */
function tables(): Record<string, unknown[]> {
  return {
    users: [person],
    rides: [ride],
    panel_rides: [ride, { ...ride, id: USER, status: 'some_future_code', service_type: 'some_future_code', payment_method: 'some_future_code' }],
    ride_transitions: [{ id: ID, ride_id: ID, from_status: 'searching', to_status: 'driver_en_route', reason: null, created_at: AT }],
    driver_profiles: [driver],
    panel_driver_profiles: [driver],
    driver_score_events: [
      { id: ID, event_type: 'cancel_by_driver', delta: -5, created_at: AT },
      { id: USER, event_type: 'some_future_code', delta: 0, created_at: AT },
    ],
    selfie_checks: [{ id: ID, status: 'passed', requested_at: AT, face_match_score: 0.9, liveness_passed: true }],
    driver_churn_risk: [{ churn_risk_score: 80, risk_level: 'high', days_since_last_ride: 12, earnings_this_week: 0 }],
    reviews: [{ id: ID, ride_id: ID, reviewer_id: USER, reviewee_id: USER, rating: 5, comment: 'Bien', is_visible: true, created_at: AT }],
    review_tags: [
      { review_id: ID, review_tag_definitions: { tag_key: 'clean_vehicle' } },
      { review_id: ID, review_tag_definitions: { tag_key: 'some_future_code' } },
    ],
    admin_actions: [
      { id: ID, admin_id: USER, action: 'update_platform_config', target_type: 'platform_config', target_id: null, reason: null, created_at: AT },
      { id: USER, admin_id: USER, action: 'some_future_code', target_type: 'some_future_code', target_id: null, reason: null, created_at: AT },
    ],
    partner_places: [],
    promotions: [{ id: ID, code: 'BIENVENIDA', type: 'percentage_discount', is_active: true }],
    campaigns: [{ id: ID, name: 'Regreso', segment_type: 'some_future_code', channel: 'push', status: 'sent', sent_count: 1, title: 'Hola', body: 'Hola', created_at: AT }],
    cities: [],
    notifications: [{ id: ID, user_id: USER, type: 'ride_matching', title: 'Aviso', body: 'Texto', data: null, read: false, created_at: AT }],
    notification_log: [{ id: ID, title: 'Aviso', body: 'Texto', target_type: 'some_future_code', sent_count: 1, created_at: AT }],
    fraud_alerts: [{ id: ID, user_id: USER, alert_type: 'some_future_code', severity: 'high', details: { transfers_last_hour: 7 }, resolved: false, created_at: AT }],
    cancellation_reviews: [{ id: ID, driver_id: ID, customer_id: USER, signal_type: 'pair', risk_score: 70, signals: {}, ride_ids: [ID], status: 'sanctioned', verdict: null, sanction_type: 'reputation', admin_notes: null, reviewed_at: AT, created_at: AT }],
    platform_config: [
      { key: 'active_payment_provider', value: 'netopia' },
      { key: 'netopia_fee_type', value: 'fixed' },
      { key: 'shared_ride_discount_per_seat_pct', value: 7 },
      { key: 'weather_surge_multiplier', value: 1 },
      { key: 'weather_last_check', value: JSON.stringify({ condition: 'clear', description: 'few clouds', temp: 27, checked_at: AT }) },
    ],
    corporate_accounts: [{ id: ID, name: 'Hotel Prueba', status: 'approved', contact_phone: '+5350000000', tax_id: '123', monthly_budget_trc: 0, per_ride_cap_trc: 0, current_month_spent: 0, allowed_service_types: ['auto_confort', 'some_future_code'], commission_percent: 10, created_by: USER, created_at: AT }],
    incident_reports: [{ id: ID, type: 'safety_concern', severity: 'high', status: 'open', ride_id: null, reported_by: USER, against_user_id: null, description: 'Texto', created_at: AT }],
    pricing_rules: [{ id: ID, service_type: 'triciclo_basico', zone_id: null, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: 1, is_active: true }],
    pricing_experiments: [{ id: ID, name: 'Prueba', status: 'draft', service_type: 'auto_standard', variant_a_name: 'A', variant_a_multiplier: 1, variant_b_name: 'B', variant_b_multiplier: 1, variant_a_rides: 0, variant_b_rides: 0 }],
    support_tickets: [{ id: ID, user_id: USER, category: 'some_future_code', priority: 'some_future_code', status: 'open', subject: 'Ayuda', created_at: AT, updated_at: AT }],
    ride_disputes: [{ id: ID, ride_id: ID, opened_by: USER, reason: 'some_future_code', status: 'open', priority: 'normal', description: 'Texto', created_at: AT }],
    driver_quests: [{ id: ID, title_es: 'Reto', quest_type: 'some_future_code', target_value: 1, reward_cup: 1, is_active: true, start_date: AT, end_date: '2099-01-01T00:00:00Z' }],
    lost_items: [{ id: ID, ride_id: ID, category: 'some_future_code', status: 'reported', description: 'Texto', created_at: AT }],
    ledger_transactions: [{ id: ID, type: 'some_future_code', status: 'posted', description: 'Texto', created_at: AT, ledger_entries: [] }],
  };
}

const rpcs: Record<string, unknown> = {
  get_admin_dashboard_metrics: { active_rides: 0, total_rides_today: 0, online_drivers: 0, total_revenue_today: 0, pending_verifications: 0, open_incidents: 0 },
  admin_list_pois: [{ id: 1, name: 'Servicentro', tricigo_category: 'gas_station', municipality: 'arroyo_naranjo', province: 'la_habana', source: 'overture', latitude: 23, longitude: -82, is_admin: false, is_active: true, updated_at: AT, total_count: 1 }],
  list_poi_submissions: [{ id: ID, name: 'Servicentro', tricigo_category: 'gas_station', lat: 23, lng: -82, status: 'duplicate', submitter_role: 'client', created_at: AT }],
  admin_list_partner_places: [{ id: ID, name: 'Panadería', category: 'cafe', municipality: 'arroyo_naranjo', province: 'la_habana', latitude: 23, longitude: -82, discount_percent: 10, rides_count: 0, discount_given_cup: 0, is_active: true, created_at: AT }],
  get_auto_accept_rate: [{ profit_level: 'great', total: 1, accepted: 1, rejected: 0, accept_rate: 100 }, { profit_level: 'some_future_code', total: 1, accepted: 1, rejected: 0, accept_rate: 100 }],
  get_corporate_employees: [{ id: ID, user_id: USER, role: 'admin', is_active: true, full_name: 'Ana Prueba', phone: '+5350000000' }],
  get_corporate_balance: 0,
  get_rides_by_service_type: [{ service_type: 'auto_confort', count: 2, revenue: 1 }],
  get_rides_by_payment_method: [{ payment_method: 'mixed', count: 2, revenue: 1 }],
  admin_ride_fare_raises: { enabled: false, raises: [], rejections: [] },
  admin_ride_assist_context: { ride: { ...ride, rider: person }, offers: [], proposal: null, owner: null, viewers: [] },
};

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  // No websocket: a page only has to be able to open and close its channel.
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: async () => 'ok' };
  vi.spyOn(backend.client, 'channel').mockImplementation(() => channel as never);
  vi.spyOn(backend.client, 'removeChannel').mockImplementation(async () => 'ok');
  panel.role = 'super_admin';
  panel.csv = [];
  panel.csvHeaders = [];
  const rows = tables();
  backend.onPath('/rest/v1/', (req) => {
    const name = req.path.replace(/^\/rest\/v1\//, '').split('?')[0]!;
    if (name.startsWith('rpc/')) return json(rpcs[name.slice(4)] ?? []);
    return restRowsResponse(req, rows[name] ?? []);
  });
});

async function show(Page: ComponentType): Promise<void> {
  await renderScreen(() => (
    <AdminToastProvider>
      <Page />
    </AdminToastProvider>
  ));
}

/** Text on the page, options of its selects included. */
async function expectLabels(shown: string[], codes: string[]): Promise<void> {
  await waitFor(() => {
    for (const text of shown) expect(screenText()).toContain(text);
  }, PATIENCE_MS);
  for (const code of [...codes, 'some_future_code', 'some future code']) expect(screenText()).not.toContain(code);
}

type Case = [route: string, page: ComponentType, shown: string[], codes: string[]];

const CASES: Case[] = [
  ['/rides', RidesPage, ['Completado', 'Moto', 'Mixto', 'Otro'], ['moto_standard', 'mixed']],
  ['/rides/[id]', RidePage, ['Completado', 'Moto', 'Mixto', 'En camino'], ['moto_standard', 'mixed', 'driver_en_route']],
  ['/rides/[id]/assist', AssistPage, ['estado: Completado'], ['completed']],
  ['/reviews', ReviewsPage, ['Vehículo limpio', 'Otro'], ['clean_vehicle']],
  ['/pois', PoisPage, ['Gasolinera', 'Arroyo Naranjo', 'Overture Maps'], ['gas_station', 'arroyo_naranjo', 'sync']],
  ['/pois/submissions', SubmissionsPage, ['Gasolinera', 'Pasajero', 'Duplicado'], ['gas_station', 'client', 'duplicate']],
  ['/partners', PartnersPage, ['Arroyo Naranjo'], ['arroyo_naranjo']],
  ['/campaigns', CampaignsPage, ['Regreso', 'Otro'], []],
  ['/notifications', NotificationsPage, ['Búsqueda de conductor', 'Otro'], ['ride_matching']],
  ['/validation', ValidationPage, ['Muy buena', 'Otro'], ['great', 'override']],
  ['/audit', AuditPage, ['Cambió ajuste de plataforma', 'Ajuste de plataforma', 'Otro'], ['update platform config', 'platform_config']],
  ['/', HomePage, ['Completado', 'Ana Prueba'], []],
  ['/fraud', FraudPage, ['Transferencias en la última hora: 7', 'Alta', 'Otro'], ['transfers_last_hour', '{']],
  ['/cancellations', CancellationsPage, ['Sancionado'], ['sanctioned']],
  ['/cancellations/[id]', CancellationCasePage, ['GPS: sin señal', 'Sancionado', 'Reputación bajada'], ['unavailable', 'sanctioned']],
  ['/settings/platform-config', PlatformConfigPage, [
    'Proveedor de pagos activo', 'Con qué proveedor se cobran', 'Tipo de cargo de NETOPIA',
    'Descuento por asiento libre en viajes compartidos', 'Descuento por asiento libre cuando el pasajero comparte el viaje',
  ], ['platform_config.', 'shared ride discount per seat pct']],
  ['/settings/weather', WeatherPage, ['Pocas nubes'], ['few clouds']],
  ['/settings/pricing', PricingPage, ['Triciclo'], ['triciclo_basico']],
  ['/settings/experiments', ExperimentsPage, ['Borrador', 'Servicio: Auto'], ['DRAFT', 'auto_standard']],
  ['/drivers', DriversPage, ['Confort', 'En revisión'], ['confort']],
  ['/drivers/[id]', DriverPage, ['Canceló un viaje', 'Arroyo Naranjo', 'La Habana', 'Aprobada', 'ALTO'], ['cancel by driver', 'arroyo_naranjo', 'passed', 'Liveness', 'Match']],
  ['/businesses/[id]', BusinessPage, ['Administrador', 'Confort, Otro', 'Aprobada'], ['auto_confort', 'RIF', 'default', 'Aprobadas']],
  ['/reports', ReportsPage, ['Confort', 'Mixto'], ['auto_confort', 'mixed']],
  ['/incidents', IncidentsPage, ['Problema de seguridad'], ['safety concern']],
  ['/incidents/[id]', IncidentPage, ['Problema de seguridad'], ['safety concern']],
  ['/live-map', LiveMapPage, ['Moto'], ['moto_standard']],
  ['/support', SupportPage, ['Otro'], []],
  ['/disputes', DisputesPage, ['Otro'], []],
  ['/quests', QuestsPage, ['Otro'], []],
  ['/lost-found', LostFoundPage, ['Otro'], []],
  ['/users', UsersPage, ['Superadministrador'], ['super_admin']],
  ['/users/[id]', UserPage, ['Superadministrador'], ['super_admin']],
];

describe('panel pages show labels, not stored codes', () => {
  it.each(CASES)('%s', async (_route, Page, shown, codes) => {
    if (_route === '/reports') serve(backend, 'panel_rides', [{ ...ride, service_type: 'auto_confort' }]);
    await show(Page);
    await expectLabels(shown, codes);
  });

  it('/cancellations/[id] says nothing about a GPS that works', async () => {
    const rows = [{ ...ride, driver_gps_status: 'healthy' }];
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, rows));
    await show(CancellationCasePage);
    await waitFor(() => expect(screenText()).toContain(`#${ID.slice(0, 8)}`), PATIENCE_MS);
    expect(screenText()).not.toContain('GPS');
  });

  it('/drivers/[id] for marketing', async () => {
    panel.role = 'marketing';
    await show(DriverPage);
    await expectLabels(['Arroyo Naranjo, La Habana', 'Canceló un viaje', 'En revisión'], ['cancel by driver', 'arroyo_naranjo', 'under review']);
  });

  it('/rides exports labels to the CSV', async () => {
    await show(RidesPage);
    await waitFor(() => expect(screenText()).toContain('Mixto'), PATIENCE_MS);
    await press(getButton('Exportar CSV'));
    expect(panel.csv[0]!.map((r) => [r.status, r.service_type, r.payment_method])).toEqual([
      ['Completado', 'Moto', 'Mixto'],
      ['Otro', 'Otro', 'Otro'],
    ]);
  });

  it('/campaigns names the type of each promotion in the form', async () => {
    await show(CampaignsPage);
    await waitFor(() => expect(screenText()).toContain('Regreso'), PATIENCE_MS);
    await press(queryAllButtons(/nueva campaña/i)[0]!);
    await expectLabels(['BIENVENIDA · Descuento en porcentaje'], ['percentage_discount']);
  });

  it('/pois edits a place by name and saves the stored slug back', async () => {
    await show(PoisPage);
    await waitFor(() => expect(screenText()).toContain('Arroyo Naranjo'), PATIENCE_MS);
    await press(queryAllButtons('Editar')[0]!);
    const inputs = Array.from(document.querySelectorAll('input')).map((i) => i.value);
    expect(inputs).toContain('Arroyo Naranjo');
    expect(inputs).toContain('La Habana');
    await press(getButton('Guardar'));
    const saved = backend.requests.find((r) => r.path.startsWith('/rest/v1/rpc/admin_update_poi'));
    expect(JSON.stringify(saved?.body)).toContain('arroyo_naranjo');
  });

  it('/wallet names an unknown ledger movement "Otro"', async () => {
    await show(WalletPage);
    await press(getButton(/libro mayor/i));
    await expectLabels(['Otro'], []);
  });

  it('/wallet exports the ledger labels and keeps an unknown movement code', async () => {
    const rows = [
      { id: ID, type: 'ride_payment', status: 'posted', description: 'Viaje de prueba', created_at: AT, ledger_entries: [] },
      { id: USER, type: 'commission', status: 'posted', description: 'Comisión de prueba', created_at: AT, ledger_entries: [] },
      { id: '44444444-4444-4444-8444-444444444444', type: 'some_future_code', status: 'posted', description: 'Movimiento de prueba', created_at: AT, ledger_entries: [] },
    ];
    backend.onPath('/rest/v1/ledger_transactions', (req) => restRowsResponse(req, rows));
    await show(WalletPage);
    await press(getButton(/libro mayor/i));
    await expectLabels(['Pago de viaje', 'Comisión', 'Otro'], ['ride_payment', 'commission']);
    await press(getButton('Exportar CSV'));
    expect(panel.csvHeaders[0]).toEqual(['Descripción', 'Tipo', 'Monto', 'Referencia', 'Fecha']);
    expect(panel.csv[0]?.map((row) => row.type)).toEqual(['Pago de viaje', 'Comisión', 'some_future_code']);
  });

  it('/wallet exports pending recharges with a Spanish status and headers', async () => {
    const row = { id: ID, user_id: USER, status: 'pending', amount: 250, created_at: AT, users: person };
    backend.onPath('/rest/v1/wallet_recharge_requests', (req) => restRowsResponse(req, [row]));
    await show(WalletPage);
    await waitFor(() => expect(screenText()).toContain(person.full_name), PATIENCE_MS);
    await press(getButton('Exportar CSV'));
    expect(panel.csvHeaders[0]).toEqual(['Usuario', 'Monto', 'Estado', 'Creado']);
    expect(panel.csv[0]).toEqual([{ user_name: person.full_name, amount: 250, status: 'Pendiente', created_at: AT }]);
  });
});

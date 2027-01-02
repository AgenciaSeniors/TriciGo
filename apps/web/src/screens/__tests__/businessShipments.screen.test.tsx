// ============================================================
// The shipments of a business in /negocios (TG-446, S12): the list with its
// filters and pages, the file, one shipment and what can be done with it, and
// asking for it again.
//
// The backend is the fake Supabase over HTTP. Its functions page, filter and
// answer as 00872 does; who may read what is proved on Postgres there.
// ============================================================

import { act, type AnchorHTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18next from 'i18next';
import { cleanupScreens, flush, getButton, getByText, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, selectOption, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatTRC } from '@tricigo/utils';

const navigation = vi.hoisted(() => ({ router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => navigation.router, useSearchParams: () => new URLSearchParams(), usePathname: () => '/negocios' }));
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));
vi.mock('next/dynamic', async () => {
  const { default: PointMap } = await import('@/app/profile/saved-locations/SavedLocationsMap');
  return { default: () => PointMap };
});
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
vi.mock('mapbox-gl', async () => (await import('./support/fakeMapbox')).mapboxModule);

import BusinessShipmentsPage from '@/app/negocios/page';
import { finishStyle, onMap, resetMapbox } from './support/fakeMapbox';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANA = { id: uuid(1), phone: '+5355550101' };
const t = (key: string, options?: Record<string, unknown>) => tr(`business_shipments.${key}`, { ns: 'web', ...options });
const one = (key: string, options?: Record<string, unknown>) => tr(`business_shipment.${key}`, { ns: 'web', ...options });

const AZUL = { id: uuid(901), name: 'Taller Azul', status: 'approved', role: 'admin', can_book: true };
const FLOR = { id: uuid(902), name: 'Floristería Sur', status: 'approved', role: 'admin', can_book: true };
const PLACE = { id: uuid(4_001), corporate_account_id: AZUL.id, name: 'Almacén', address: 'Calle 1 e/ A y B, Plaza de la Revolución, La Habana', lat: 23.14, lng: -82.383, instructions: null };
const RIGO = uuid(21);

type Shipment = Record<string, unknown> & { ride_id: string; business_id: string; status: string; state: string; requested_at: string; requested_by: string; pickup_id: string };
function shipment(n: number, change: Partial<Shipment> = {}): Shipment {
  const status = change.status ?? 'completed';
  return {
    ride_id: uuid(7_000 + n), business_id: AZUL.id, requested_at: new Date(Date.UTC(2026, 11, 30, 14) - n * 60_000).toISOString(), status,
    state: status === 'completed' || status === 'canceled' ? status : 'active', requested_by: ANA.id, requested_by_name: 'Ana Prueba', requester_left: false, followed_by: ANA.id, followed_by_name: 'Ana Prueba',
    pickup_id: PLACE.id, pickup_name: PLACE.name, service_type: 'moto_standard', dropoff_address: 'Calle 23 #100, Vedado, La Habana', recipient_name: `Cliente ${n}`, fare_cup: 1_350,
    charged_cup: 1_200, extra_cup: 150, completed_at: '2026-12-30T15:00:00Z', canceled_at: null, cancellation_reason: null, can_cancel: false,
    pickup_address: PLACE.address, dropoff_notes: 'Piso 2', recipient_phone: '+5355550199', description: 'Caja de prueba', category: 'fragil', weight_kg: 2.5, length_cm: 13, width_cm: null, height_cm: null,
    instructions: 'No doblar', dropoff_lat: 23.1352, dropoff_lng: -82.3597, search_ends_at: null, driver: { name: 'Jorge V.', phone: null, vehicle_make: 'Suzuki', vehicle_model: 'GN', vehicle_color: 'rojo', vehicle_plate: 'P000001' },
    delivery_code: null, pickup_photo_url: null, delivery_photo_url: null, share_token: null, can_hand_over: false, ...change,
  };
}
const onItsWay = (n: number, change: Partial<Shipment> = {}) => shipment(n, {
  status: 'accepted', completed_at: null, charged_cup: null, extra_cup: null, can_cancel: true, delivery_code: '4821', share_token: 'ab'.repeat(12),
  driver: { name: 'Jorge V.', phone: '+5355550142', vehicle_make: 'Suzuki', vehicle_model: 'GN', vehicle_color: 'rojo', vehicle_plate: 'P000001' }, ...change,
});

/** A parcel that was picked up and could not be delivered, as get_business_parcel answers it. */
const parcelOf = (n: number, change: Record<string, unknown> = {}) => ({
  ride_id: uuid(7_000 + n), kind: 'delivery', outbound_ride_id: null as string | null, state: 'waiting', reason: 'nobody_there', note: null, instructions: null, reported_at: '2026-12-30T15:00:00Z',
  state_since: '2026-12-30T15:00:00Z', wait_left_s: 1_265 as number | null, failed_contacts: 2, return: null as null | Record<string, unknown> & { ride_id: string | null }, ...change,
});
const withDriver = (n: number, change: Partial<Shipment> = {}) => onItsWay(n, { status: 'in_progress', can_cancel: false, ...change });
const moved = (change: Record<string, unknown> = {}) => ({ status: 'moved', basis: 'shop', authorized_at: '2026-12-30T15:10:00Z', ride_id: uuid(7_002), fare_cup: 1_700, covered_cup: 1_200, code: '7733', failure: null, ...change });
const NO_DEBT = { owed_cup: 0, committed_cup: 0, limit_cup: 5_000, blocked: false, lines: [] };
const DEBT = { owed_cup: 5_200, committed_cup: 0, limit_cup: 5_000, blocked: true, lines: [{ ride_id: uuid(7_001), kind: 'wait', amount_cup: 1_000, paid_cup: 300, created_at: '2026-12-29T15:00:00Z' }, { ride_id: uuid(7_002), kind: 'return', amount_cup: 4_500, paid_cup: 0, created_at: '2026-12-30T15:00:00Z' }] };
const p = (key: string, options?: Record<string, unknown>) => tr(`business_parcel.${key}`, { ns: 'web', ...options });
const d = (key: string, options?: Record<string, unknown>) => tr(`business_debt.${key}`, { ns: 'web', ...options });

let backend: FakeSupabase;
let businesses: (typeof AZUL)[];
let all: Shipment[];
let refusal: string | null;
/** While it is a list, each page waits there for the test to let it go. */
let held: (() => void)[] | null;
let parcels: Map<string, ReturnType<typeof parcelOf>>;
let returnQuote: Record<string, number>;
let debt: Record<string, unknown>;
let files: { name: string; bytes: Uint8Array }[];

const bodies = (fn: string) => backend.requests.filter((req) => req.path.startsWith(`/rest/v1/rpc/${fn}`) && !req.path.startsWith(`/rest/v1/rpc/${fn}s`)).map((req) => req.body as Record<string, unknown>);
const pages = () => backend.requests.filter((req) => req.path.startsWith('/rest/v1/rpc/get_business_shipments')).map((req) => req.body as Record<string, unknown>);
const refused = (details: string, hint: string | null = null) => json({ code: 'P0001', message: 'Frase del servidor.', details, hint }, { status: 400 });

beforeEach(async () => {
  vi.useRealTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Element.prototype.scrollIntoView = vi.fn();
  resetMapbox();
  localStorage.clear();
  sessionStorage.clear();
  await i18next.changeLanguage('es');
  businesses = [AZUL];
  all = [shipment(1)];
  refusal = null;
  held = null;
  parcels = new Map();
  returnQuote = { fare_cup: 1_700, surge_multiplier: 1, available_cup: 9_000, covered_cup: 1_700, uncovered_cup: 0, owed_cup: 0, committed_cup: 0, limit_cup: 5_000, missing_cup: 0 };
  debt = NO_DEBT;
  files = [];
  const blobs = new Map<string, Blob>();
  URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => { blobs.set(`blob:${blobs.size}`, blob as Blob); return `blob:${blobs.size - 1}`; });
  URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
    const file = { name: this.download, bytes: new Uint8Array() };
    files.push(file);
    const reader = new FileReader();
    reader.onload = () => { file.bytes = new Uint8Array(reader.result as ArrayBuffer); };
    reader.readAsArrayBuffer(blobs.get(this.href)!);
  };

  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/get_business_parcel', (req) => json(parcels.get((req.body as { p_ride_id: string }).p_ride_id) ?? null));
  backend.onPath('/rest/v1/rpc/get_business_parcel_states', (req) => json((req.body as { p_ride_ids: string[] }).p_ride_ids.flatMap((id) => {
    const found = parcels.get(id);
    return found ? [{ ride_id: id, kind: found.kind, state: found.state, outbound_ride_id: found.outbound_ride_id, return_ride_id: found.return?.ride_id ?? null }] : [];
  })));
  backend.onPath('/rest/v1/rpc/get_business_return_quote', () => json(returnQuote));
  backend.onPath('/rest/v1/rpc/get_business_pending', () => json(debt));
  backend.onPath('/rest/v1/rpc/get_my_businesses', () => json(businesses));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([{ main_street: 'Reina', cross_streets: ['Águila', 'Ángeles'], municipality: 'Centro Habana' }]));
  backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () => json([{ vehicle_type: 'moto', max_weight_kg: 20, max_length_cm: 100, max_width_cm: 100, max_height_cm: 100, accepted_categories: ['fragil'], available_count: 3 }]));
  backend.onPath('/rest/v1/business_pickups', () => json([PLACE]));
  backend.onPath('/rest/v1/rpc/get_corporate_employees', () => json([
    { id: uuid(31), user_id: ANA.id, full_name: 'Ana Prueba', phone: ANA.phone, role: 'admin', is_active: true, created_at: '2026-12-01T00:00:00Z' },
    { id: uuid(32), user_id: RIGO, full_name: 'Rigo Prueba', phone: '+5355550121', role: 'employee', is_active: true, created_at: '2026-12-01T00:00:00Z' },
    { id: uuid(33), user_id: uuid(22), full_name: 'Sara Prueba', phone: '+5355550122', role: 'employee', is_active: true, created_at: '2026-12-01T00:00:00Z' },
    { id: uuid(34), user_id: uuid(23), full_name: 'Tomás Prueba', phone: '+5355550123', role: 'employee', is_active: false, created_at: '2026-12-01T00:00:00Z' },
  ], { headers: { 'content-range': '0-3/4' } }));
  backend.onPath('/rest/v1/corporate_employees', () => json([{ user_id: RIGO }]));
  backend.onFunction('quote-business-delivery', () => json({ quote_id: 'quote-new', fare_cup: 1_900, surge_multiplier: 1, distance_m: 6_400, duration_s: 700, expires_at: '2020-01-01T00:00:00Z', enough_funds: true }));
  const find = (body: unknown) => all.find((row) => row.ride_id === (body as { p_ride_id: string }).p_ride_id);
  backend.onPath('/rest/v1/rpc/get_business_shipment', (req) => { const row = find(req.body); return row ? json(row) : refused('business_shipment_not_found'); });
  backend.onPath('/rest/v1/rpc/get_business_shipments', async (req) => {
    const body = req.body as Record<string, string | null>;
    if (held) await new Promise<void>((go) => { held!.push(go); });
    if (refusal) return refused(refusal);
    const admin = businesses.find((b) => b.id === body.p_account_id)?.role === 'admin';
    const day = (iso: string) => new Date(Date.parse(iso) - 4 * 3_600_000).toISOString().slice(0, 10);
    const key = (row: Shipment) => `${row.requested_at} ${row.ride_id}`;
    return json(all.filter((row) => row.business_id === body.p_account_id && (admin || row.requested_by === ANA.id)
      && (!body.p_from || day(row.requested_at) >= body.p_from) && (!body.p_to || day(row.requested_at) <= body.p_to)
      && (!body.p_state || row.state === body.p_state) && (!body.p_employee_id || row.requested_by === body.p_employee_id) && (!body.p_pickup_id || row.pickup_id === body.p_pickup_id)
      && (!body.p_before || key(row) < `${body.p_before} ${body.p_before_ride}`))
      .sort((a, b) => (key(a) < key(b) ? 1 : -1)).slice(0, Math.min(Number(body.p_limit), 200)).map((row) => (admin ? row : { ...row, charged_cup: null, extra_cup: null })));
  });
  backend.onPath('/rest/v1/rpc/hand_over_business_shipment', (req) => {
    const row = find(req.body)!;
    Object.assign(row, { followed_by: (req.body as { p_user_id: string }).p_user_id, followed_by_name: 'Rigo Prueba' });
    return refusal ? refused(refusal) : json({ followed_by: row.followed_by });
  });
  backend.onPath('/rest/v1/rpc/manage_business_link', (req) => {
    const row = find(req.body)!;
    const { p_action: action } = req.body as { p_action: string };
    if (action === 'revoke') row.share_token = null;
    if (action === 'renew') row.share_token = 'cd'.repeat(12);
    return json({ result: ({ revoke: 'revoked', renew: 'renewed', send: 'too_many' } as Record<string, string>)[action], share_token: row.share_token });
  });
  backend.onPath('/rest/v1/rpc/cancel_business_shipment', (req) => {
    const row = find(req.body)!;
    if (row.status !== (req.body as { p_expected_status: string }).p_expected_status) return refused('business_shipment_changed', row.status);
    Object.assign(row, { status: 'canceled', state: 'canceled', can_cancel: false, canceled_at: '2026-12-30T15:00:00Z', cancellation_reason: 'business_canceled', share_token: null });
    return json({ status: 'canceled', changed: true });
  });
  await backend.signIn(ANA);
});

const rowsShown = () => [...document.querySelectorAll(`ul[aria-label="${t('title')}"] > li`)];
const select = (key: string) => (getByText(t(key)) as HTMLLabelElement).control as HTMLSelectElement;
async function openList() {
  await renderScreen(BusinessShipmentsPage);
  await waitFor(() => expect(queryAllButtons(t('list'))).toHaveLength(1), 8_000);
  await press(getButton(t('list')));
  await waitFor(() => expect(screenText()).toMatch(new RegExp(`Cliente|${t('empty')}|${t('failed')}`)), 8_000);
  // Closed, they leave the shipments at the top of a phone.
  expect(getField(t('from')).closest('[hidden]')).not.toBeNull();
  await press(getButton(t('filters')));
  expect(getField(t('from')).closest('[hidden]')).toBeNull();
  await flush();
}
async function openOne(name: string) {
  await press(getByText(name).closest('button')!);
  await waitFor(() => expect(screenText()).toContain(t('back')), 8_000);
  await flush();
}
/** The answer to the question of the page, that is outside of it. */
const answer = async (label: string) => {
  const button = await waitFor(() => {
    const found = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find((b) => b.textContent === label);
    expect(found).toBeDefined();
    return found!;
  }, 8_000);
  await press(button);
  await flush();
};
const table = async () => {
  await waitFor(() => expect(files[0]?.bytes.length).toBeGreaterThan(0), 8_000);
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(files[0]!.bytes);
};

describe('the list', { timeout: 30_000 }, () => {
  it('brings a page each time, from where the last one ended, without repeating one', async () => {
    // Three in the same minute: the id breaks the tie.
    all = Array.from({ length: 120 }, (_, n) => shipment(n, { requested_at: new Date(Date.UTC(2026, 11, 30, 14) - Math.floor(n / 3) * 60_000).toISOString() }));
    await openList();
    expect(rowsShown()).toHaveLength(50);
    await press(getButton(t('more')));
    await waitFor(() => expect(rowsShown()).toHaveLength(100), 8_000);
    expect(document.activeElement).toBe(rowsShown()[50]);
    await press(getButton(t('more')));
    await waitFor(() => expect(rowsShown()).toHaveLength(120), 8_000);
    expect(new Set(rowsShown().map((row) => row.textContent)).size).toBe(120);
    expect(queryAllButtons(t('more'))).toEqual([]);
  });

  it('the server filters, by days of Cuba, and another filter starts at the first page', async () => {
    all = [...Array.from({ length: 70 }, (_, n) => shipment(n)), onItsWay(500, { recipient_name: 'Cliente en camino', requested_by: RIGO })];
    await openList();
    await press(getButton(t('more')));
    await waitFor(() => expect(rowsShown()).toHaveLength(71), 8_000);
    await selectOption(select('state'), 'active');
    await waitFor(() => expect(rowsShown()).toHaveLength(1), 8_000);
    await typeInto(getField(t('from')), '2026-12-30');
    await typeInto(getField(t('to')), '2026-12-31');
    await selectOption(select('branch'), PLACE.id);
    await selectOption(select('employee'), RIGO);
    await flush();
    expect(pages().at(-1)).toEqual({
      p_account_id: AZUL.id, p_from: '2026-12-30', p_to: '2026-12-31', p_employee_id: RIGO, p_state: 'active', p_pickup_id: PLACE.id, p_before: null, p_before_ride: null, p_limit: 50,
    });
    await selectOption(select('state'), 'canceled');
    await waitFor(() => expect(screenText()).toContain(t('no_match')), 8_000);
    await press(getButton(t('clear')));
    await waitFor(() => expect(rowsShown()).toHaveLength(50), 8_000);
    expect(getField(t('from')).value).toBe('');
  });

  it('with the dates the other way round it says so and asks nothing', async () => {
    await openList();
    await typeInto(getField(t('from')), '2026-12-31');
    await flush();
    const before = pages().length;
    await typeInto(getField(t('to')), '2026-12-30');
    await flush();
    expect(screenText()).toContain(t('inverted'));
    expect(rowsShown()).toEqual([]);
    expect(pages()).toHaveLength(before);
  });

  it('an admin can look for who left; an employee reads neither the staff nor what was charged', async () => {
    await openList();
    expect([...select('employee').options].map((o) => o.textContent)).toEqual([t('anybody'), 'Ana Prueba', 'Rigo Prueba', 'Sara Prueba', t('former', { name: 'Tomás Prueba' })]);
    expect(screenText()).toContain(formatTRC(1_200));
  });

  it('for an employee', async () => {
    businesses = [{ ...AZUL, role: 'employee' }];
    await openList();
    expect(screenText()).not.toContain(t('employee'));
    expect(screenText()).toContain(formatTRC(1_350));
    expect(screenText()).not.toContain(formatTRC(1_200));
    expect(backend.requests.some((req) => req.path.includes('get_corporate_employees'))).toBe(false);
  });

  it('a list that could not be read is not an empty one', async () => {
    refusal = 'something_else';
    await openList();
    expect(screenText()).not.toContain(t('empty'));
    refusal = null;
    await press(getButton(tr('retry', { ns: 'common' })));
    await waitFor(() => expect(rowsShown()).toHaveLength(1), 8_000);
  });

  it('with another business everything of the first is gone, and its late answer has nowhere to go', async () => {
    businesses = [AZUL, FLOR];
    all = [shipment(1), shipment(2, { business_id: FLOR.id, recipient_name: 'Vecina de Flor' })];
    await renderScreen(BusinessShipmentsPage);
    await waitFor(() => expect(queryAllButtons(t('list'))).toHaveLength(1), 8_000);
    await press(getButton(t('list')));
    held = [];
    const business = (getByText(one('business')) as HTMLLabelElement).control as HTMLSelectElement;
    await selectOption(business, AZUL.id);
    await waitFor(() => expect(held).toHaveLength(1), 8_000);
    await selectOption(business, FLOR.id);
    await waitFor(() => expect(held).toHaveLength(2), 8_000);
    await act(async () => { held![1]!(); });
    await waitFor(() => expect(screenText()).toContain('Vecina de Flor'), 8_000);
    await act(async () => { held![0]!(); });
    await flush();
    expect(screenText()).not.toContain('Cliente 1');
  });

  it('taken out of the one they picked, the list is the one of the business they have left', async () => {
    businesses = [AZUL, FLOR];
    all = [shipment(1), shipment(2, { business_id: FLOR.id, recipient_name: 'Vecina de Flor' })];
    await renderScreen(BusinessShipmentsPage);
    await waitFor(() => expect(queryAllButtons(t('list'))).toHaveLength(1), 8_000);
    await press(getButton(t('list')));
    await selectOption((getByText(one('business')) as HTMLLabelElement).control as HTMLSelectElement, AZUL.id);
    await waitFor(() => expect(screenText()).toContain('Cliente 1'), 8_000);
    businesses = [FLOR];
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).toContain('Vecina de Flor'), 8_000);
    expect(screenText()).not.toContain('Cliente 1');
  });

  it('what was written for a new one is still there after a look at the list', async () => {
    await renderScreen(BusinessShipmentsPage);
    await waitFor(() => expect(screenText()).toContain(one('step_parcel')), 8_000);
    await typeInto(getField(one('recipient')), 'Rosa Prueba');
    await press(getButton(t('list')));
    await waitFor(() => expect(rowsShown()).toHaveLength(1), 8_000);
    await press(getButton(t('new')));
    expect(getField(one('recipient')).value).toBe('Rosa Prueba');
  });
});

describe('the file', { timeout: 30_000 }, () => {
  it('has every shipment of the filter, for Excel in Spanish, and nothing in it runs', async () => {
    all = [...Array.from({ length: 230 }, (_, n) => shipment(n)), shipment(900, { recipient_name: '=HYPERLINK("https://x.invalid")', requested_at: '2026-12-29T02:30:00Z' }),
      shipment(901, { status: 'canceled', canceled_at: '2026-12-28T15:00:00Z', completed_at: null, charged_cup: 0, cancellation_reason: 'business_search_expired', requested_at: '2026-12-28T14:00:00Z' })];
    await openList();
    await press(getButton(t('save')));
    const text = await table();
    expect(files).toHaveLength(1);
    expect(files[0]!.name).toMatch(/^envios-\d{4}-\d\d-\d\d\.csv$/);
    expect(text.startsWith('\uFEFF')).toBe(true);
    const lines = text.slice(1).split('\r\n');
    expect(lines).toHaveLength(1 + 232 + 1);
    expect(lines[0]).toBe(['reference', 'requested_at', 'state', 'requested_by', 'followed_by', 'branch', 'destination', 'recipient', 'price', 'charged', 'extra', 'ended_at', 'reason'].map((key) => t(key) + (['price', 'charged', 'extra'].includes(key) ? ' (TriciCoin)' : '')).join(';'));
    expect(lines[1]).toBe('#00000000;2026-12-30 10:00;Entregado;Ana Prueba;;Almacén;"Calle 23 #100, Vedado, La Habana";Cliente 0;1350;1200;150;2026-12-30 11:00;');
    // The night before, in Cuba.
    expect(lines[231]).toContain(';2026-12-28 22:30;');
    expect(lines[231]).toContain(`"'=HYPERLINK(""https://x.invalid"")"`);
    expect(lines[232]).toContain(tr('cancel_reason.business_search_expired', { ns: 'common' }));
  });

  it('one that was canceled by who asked for it was canceled by no passenger, in the file and on the page', async () => {
    all = [shipment(1, { status: 'canceled', state: 'canceled', canceled_at: '2026-12-30T15:00:00Z', completed_at: null, charged_cup: null, cancellation_reason: 'rider_canceled' })];
    await openList();
    await press(getButton(t('save')));
    expect(await table()).toContain(t('canceled_by_requester'));
    await openOne('Cliente 1');
    expect(screenText()).toContain(t('canceled_by_requester'));
    expect(screenText()).not.toContain(tr('cancel_reason.rider_canceled', { ns: 'common' }));
  });

  it('goes with the filter of the page', async () => {
    all = [shipment(1), onItsWay(2)];
    await openList();
    await selectOption(select('state'), 'active');
    await waitFor(() => expect(rowsShown()).toHaveLength(1), 8_000);
    await press(getButton(t('save')));
    expect((await table()).split('\r\n')).toHaveLength(3);
    expect(pages().at(-1)).toMatchObject({ p_state: 'active', p_limit: 200 });
  });

  it('of an employee has no column of what was charged', async () => {
    businesses = [{ ...AZUL, role: 'employee' }];
    await openList();
    await press(getButton(t('save')));
    const text = await table();
    for (const key of ['charged', 'extra']) expect(text).not.toContain(t(key));
    expect(text).not.toContain('1200');
  });

  it('is not written for somebody who left meanwhile, and the business goes from the page', async () => {
    await openList();
    refusal = 'not_business_member';
    businesses = [];
    await press(getButton(t('save')));
    await waitFor(() => expect(screenText()).toContain(one('none')), 8_000);
    expect(files).toEqual([]);
    expect(screenText()).not.toContain('Cliente 1');
  });

  it('of the first business is not saved with the second on the page', async () => {
    businesses = [AZUL, FLOR];
    await renderScreen(BusinessShipmentsPage);
    await waitFor(() => expect(queryAllButtons(t('list'))).toHaveLength(1), 8_000);
    await press(getButton(t('list')));
    const business = (getByText(one('business')) as HTMLLabelElement).control as HTMLSelectElement;
    await selectOption(business, AZUL.id);
    await waitFor(() => expect(rowsShown()).toHaveLength(1), 8_000);
    held = [];
    await press(getButton(t('save')));
    await waitFor(() => expect(held).toHaveLength(1), 8_000);
    await selectOption(business, FLOR.id);
    await act(async () => { held!.forEach((go) => go()); });
    await flush();
    expect(files).toEqual([]);
  });
});

describe('one shipment', { timeout: 30_000 }, () => {
  it('says everything of it, and goes back to its row', async () => {
    await openList();
    await openOne('Cliente 1');
    expect(document.activeElement?.textContent).toBe(t('one', { reference: '#00000000' }));
    for (const text of ['Calle 23 #100', 'Piso 2', '5555 0199', 'Caja de prueba', 'No doblar', '2.5', 'Jorge V.', 'P000001', formatTRC(1_200), formatTRC(1_350)]) expect(screenText()).toContain(text);
    expect(queryAllButtons(t('cancel'))).toEqual([]);
    expect(screenText()).not.toContain(t('link'));
    await press(getButton(t('back')));
    await waitFor(() => expect(document.activeElement?.textContent).toContain('Cliente 1'), 8_000);
  });

  it('one that is not theirs to read any more goes from the page', async () => {
    await openList();
    await openOne('Cliente 1');
    all = [];
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(screenText()).toContain(t('empty')), 8_000);
    expect(screenText()).not.toContain('Caja de prueba');
  });

  it('its link is taken back after asking, made again, and sent', async () => {
    all = [onItsWay(1)];
    await openList();
    await openOne('Cliente 1');
    await press(getButton(t('revoke')));
    expect(bodies('manage_business_link')).toEqual([]);
    await answer(t('revoke'));
    await waitFor(() => expect(screenText()).toContain(t('link_revoked')), 8_000);
    expect(queryAllButtons(t('send'))).toEqual([]);
    await press(getButton(t('renew')));
    await waitFor(() => expect(screenText()).toContain(t('link_renewed')), 8_000);
    await press(getButton(t('send')));
    await waitFor(() => expect(screenText()).toContain(t('link_too_many')), 8_000);
    expect(bodies('manage_business_link').map((body) => body.p_action)).toEqual(['revoke', 'renew', 'send']);
  });

  it('is handed over to somebody who may follow it', async () => {
    all = [onItsWay(1, { requested_by: uuid(23), requested_by_name: 'Tomás Prueba', requester_left: true, can_hand_over: true })];
    await openList();
    await openOne('Cliente 1');
    const person = await waitFor(() => { const found = select('hand_over_to'); expect(found.options.length).toBe(2); return found; }, 8_000);
    // Not Sara, without the permission; nor Ana, who follows it now.
    expect([...person.options].map((o) => o.textContent)).toEqual([t('select_person'), 'Rigo Prueba']);
    expect(isDisabled(getButton(t('hand_over_now')))).toBe(true);
    await selectOption(person, RIGO);
    await press(getButton(t('hand_over_now')));
    await waitFor(() => expect(screenText()).toContain(t('handed_over')), 8_000);
    expect(bodies('hand_over_business_shipment')).toEqual([{ p_ride_id: all[0]!.ride_id, p_user_id: RIGO }]);
    refusal = 'business_booking_not_allowed';
    await selectOption(select('hand_over_to'), ANA.id);
    await press(getButton(t('hand_over_now')));
    await waitFor(() => expect(screenText()).toContain(t('cannot_follow')), 8_000);
  });

  it('is canceled as it was on the page: after a yes, and never if it moved on', async () => {
    all = [onItsWay(1)];
    backend.onPath('/rest/v1/rpc/preview_cancellation_rating_impact', () => json({ rating_penalized: true, is_grace: false, cancel_count_24h: 2, rating_value: 3, stars_before: 5, stars_after: 4.5 }));
    await openList();
    await openOne('Cliente 1');
    await press(getButton(t('cancel')));
    await waitFor(() => expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(t('cancel_stars')), 8_000);
    await answer(t('cancel_no'));
    expect(bodies('cancel_business_shipment')).toEqual([]);
    all[0]!.status = 'driver_en_route';
    await press(getButton(t('cancel')));
    await answer(t('cancel_yes'));
    await waitFor(() => expect(screenText()).toContain(one('error.changed')), 8_000);
    expect(all[0]!.state).toBe('active');
    await press(getButton(t('cancel')));
    await answer(t('cancel_yes'));
    await waitFor(() => expect(screenText()).toContain(t('canceled_now')), 8_000);
    expect(bodies('cancel_business_shipment').map((body) => body.p_expected_status)).toEqual(['accepted', 'driver_en_route']);
    expect(screenText()).toContain(tr('cancel_reason.business_canceled', { ns: 'common' }));
    expect(queryAllButtons(t('cancel'))).toEqual([]);
  });

  it('asked for again, it is a draft: its destination is looked at on the map, its price is new, and nothing is asked for before a yes', async () => {
    await openList();
    await openOne('Cliente 1');
    await press(getButton(t('repeat')));
    await waitFor(() => expect(screenText()).toContain(t('repeating')), 8_000);
    await press(getButton(one('to_destination')));
    expect(screenText()).toContain(t('repeated_point'));
    expect(screenText()).toContain('Calle 23 #100');
    expect(backend.calls('quote-business-delivery')).toEqual([]);
    await press(getButton(one('to_price')));
    await waitFor(() => expect(screenText()).toContain(one('confirm', { price: formatTRC(1_900) })), 8_000);
    expect(backend.calls('quote-business-delivery')[0]!.body).toMatchObject({ dropoff: { lat: 23.1352, lng: -82.3597 } });
    expect(bodies('book_business_delivery')).toEqual([]);
  });

  it('without the point of before, its destination is chosen, its price is new, and nothing is asked for before a yes', async () => {
    all = [shipment(1, { dropoff_lat: null, dropoff_lng: null })];
    await openList();
    await openOne('Cliente 1');
    await press(getButton(t('repeat')));
    await waitFor(() => expect(screenText()).toContain(t('repeating')), 8_000);
    expect(document.activeElement?.textContent).toBe(one('step_parcel'));
    expect(getField(one('recipient')).value).toBe('Cliente 1');
    expect(getField(one('weight')).value).toBe('2.5');
    await press(getButton(one('to_destination')));
    expect(screenText()).toContain(t('repeated_address', { address: 'Calle 23 #100, Vedado, La Habana' }));
    // The address of before is no point: it does not go on by itself.
    await press(getButton(one('to_price')));
    expect(screenText()).toContain(one('invalid_address'));
    await press(getButton(tr('business_places.pick', { ns: 'web' })));
    await finishStyle();
    await onMap('click', { lngLat: { lat: 23.1302, lng: -82.3702 } });
    await waitFor(() => expect(screenText()).toContain('Reina e/ Águila y Ángeles'), 8_000);
    await press(getButton(one('to_price')));
    await waitFor(() => expect(screenText()).toContain(one('confirm', { price: formatTRC(1_900) })), 8_000);
    expect(screenText()).not.toContain(formatTRC(1_350));
    expect(bodies('book_business_delivery')).toEqual([]);
  });

  it('once it was asked for, the next one starts empty', async () => {
    const booked = { id: uuid(7_950), customer_id: ANA.id, corporate_account_id: AZUL.id, ride_mode: 'cargo', status: 'searching', created_at: new Date().toISOString(), estimated_fare_cup: 1_900, pickup_address: '', dropoff_address: '' };
    backend.onPath('/rest/v1/rpc/book_business_delivery', () => json({ ride_id: booked.id, status: 'searching', fare_cup: 1_900, repeated: false }));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, req.path.includes('id=eq.') && !req.path.includes('customer_id=eq.') ? [booked] : []));
    await openList();
    await openOne('Cliente 1');
    await press(getButton(t('repeat')));
    await waitFor(() => expect(screenText()).toContain(t('repeating')), 8_000);
    await press(getButton(one('to_destination')));
    await press(getButton(one('to_price')));
    await waitFor(() => expect(screenText()).toContain(one('confirm', { price: formatTRC(1_900) })), 8_000);
    await press(document.getElementById('shipment-confirm')!);
    await waitFor(() => expect(screenText()).toContain(one('follow')), 8_000);
    // On its way: the others wait, although the list was read before.
    await press(getButton(t('list')));
    await waitFor(() => expect(rowsShown()).toHaveLength(1), 8_000);
    await openOne('Cliente 1');
    expect(screenText()).toContain(t('repeat_later'));
    booked.status = 'completed';
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(queryAllButtons(t('repeat'))).toHaveLength(1), 8_000);
    await press(getButton(t('new')));
    await press(getButton(one('another')));
    await waitFor(() => expect(getField(one('recipient')).value).toBe(''), 8_000);
    expect(screenText()).not.toContain(t('repeating'));
  });

  it('asks before it takes the place of one that is half written', async () => {
    await renderScreen(BusinessShipmentsPage);
    await waitFor(() => expect(screenText()).toContain(one('step_parcel')), 8_000);
    await typeInto(getField(one('recipient')), 'Rosa Prueba');
    await press(getButton(t('list')));
    await waitFor(() => expect(rowsShown()).toHaveLength(1), 8_000);
    await openOne('Cliente 1');
    await press(getButton(t('repeat')));
    await answer(tr('cancel', { ns: 'common' }));
    expect(getField(one('recipient')).value).toBe('Rosa Prueba');
    await press(getButton(t('repeat')));
    await answer(t('replace'));
    await waitFor(() => expect(getField(one('recipient')).value).toBe('Cliente 1'), 8_000);
  });

  it.each(['the notes of its destination', 'the point of its destination', 'its vehicle'])('a draft where only %s changed is not replaced without asking', async (what) => {
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () => json(['moto', 'auto'].map((vehicle_type) => ({
      vehicle_type, max_weight_kg: 20, max_length_cm: 100, max_width_cm: 100, max_height_cm: 100, accepted_categories: ['fragil'], available_count: 3,
    }))));
    const chosen = () => document.querySelector('.delivery-vehicle[aria-pressed="true"]')?.textContent;
    let vehicle: string | undefined;
    await openList();
    await openOne('Cliente 1');
    await press(getButton(t('repeat')));
    await waitFor(() => expect(screenText()).toContain(t('repeating')), 8_000);
    await press(getButton(one('to_destination')));
    if (what === 'the notes of its destination') {
      await typeInto(getField(one('notes')), 'Timbre de arriba');
    } else if (what === 'the point of its destination') {
      await press(getButton(tr('business_places.pick', { ns: 'web' })));
      await finishStyle();
      await onMap('click', { lngLat: { lat: 23.1302, lng: -82.3702 } });
    } else {
      await press(getButton(one('to_price')));
      await waitFor(() => expect(screenText()).toContain(one('confirm', { price: formatTRC(1_900) })), 8_000);
      const first = chosen();
      await press(document.querySelector<HTMLElement>('.delivery-vehicle[aria-pressed="false"]:not(:disabled)')!);
      await waitFor(() => expect(screenText()).toContain(one('confirm', { price: formatTRC(1_900) })), 8_000);
      vehicle = chosen();
      expect(vehicle).not.toBe(first);
    }
    await press(getButton(t('list')));
    await waitFor(() => expect(rowsShown()).toHaveLength(1), 8_000);
    await openOne('Cliente 1');
    await press(getButton(t('repeat')));
    expect(screenText()).toContain(t('replace_ask'));
    await answer(tr('cancel', { ns: 'common' }));
    await press(getButton(t('new')));
    if (what === 'the notes of its destination') expect(getField(one('notes')).value).toBe('Timbre de arriba');
    else if (what === 'its vehicle') expect(chosen()).toBe(vehicle);
    else expect(screenText()).toContain('Reina e/ Águila y Ángeles');
  });

  it('one that was left without asking for it, in a page that was loaded again, is not replaced without asking', async () => {
    backend.onPath('/rest/v1/rpc/book_business_delivery', () => { throw new TypeError('Failed to fetch'); });
    backend.onPath('/rest/v1/rpc/settle_business_request', () => json({ result: 'closed' }));
    await openList();
    await openOne('Cliente 1');
    await press(getButton(t('repeat')));
    await waitFor(() => expect(screenText()).toContain(t('repeating')), 8_000);
    await press(getButton(one('to_destination')));
    await press(getButton(one('to_price')));
    await waitFor(() => expect(screenText()).toContain(one('confirm', { price: formatTRC(1_900) })), 8_000);
    await press(document.getElementById('shipment-confirm')!);
    await waitFor(() => expect(screenText()).toContain(one('unanswered')), 8_000);
    await cleanupScreens();
    await renderScreen(BusinessShipmentsPage);
    await waitFor(() => expect(screenText()).toContain(one('unanswered')), 8_000);
    await press(getButton(one('leave')));
    await waitFor(() => expect(screenText()).toContain(one('step_confirm')), 8_000);
    await press(getButton(t('list')));
    await waitFor(() => expect(rowsShown()).toHaveLength(1), 8_000);
    await openOne('Cliente 1');
    await press(getButton(t('repeat')));
    expect(screenText()).toContain(t('replace_ask'));
  });

  it('a cancellation whose answer is lost says that it was done', async () => {
    all = [onItsWay(1, { requested_by: RIGO })];
    backend.onPath('/rest/v1/rpc/cancel_business_shipment', () => {
      Object.assign(all[0]!, { status: 'canceled', state: 'canceled', can_cancel: false, canceled_at: '2026-12-30T15:00:00Z', cancellation_reason: 'business_canceled' });
      throw new TypeError('Failed to fetch');
    });
    await openList();
    await openOne('Cliente 1');
    await press(getButton(t('cancel')));
    await answer(t('cancel_yes'));
    await waitFor(() => expect(screenText()).toContain(t('canceled_now')), 8_000);
    expect(screenText()).not.toContain(one('error.network'));
    expect(document.activeElement?.textContent).toContain('#00000000');
    // Nothing was charged for it.
    expect(screenText()).not.toContain(formatTRC(1_350));
  });

  it('with one without an answer nobody asks for it again, and what was written for it is not replaced without asking', async () => {
    const other = { id: uuid(7_960), customer_id: ANA.id, corporate_account_id: AZUL.id, ride_mode: 'cargo', status: 'searching', created_at: new Date().toISOString(), estimated_fare_cup: 900, pickup_address: '', dropoff_address: '' };
    let there = false;
    const nobody = () => { throw new TypeError('Failed to fetch'); };
    backend.onPath('/rest/v1/rpc/book_business_delivery', nobody);
    backend.onPath('/rest/v1/rpc/settle_business_request', nobody);
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, there && (req.path.includes('id=eq.') && !req.path.includes('customer_id=eq.') || other.status === 'searching') ? [other] : []));
    await openList();
    await openOne('Cliente 1');
    await press(getButton(t('repeat')));
    await waitFor(() => expect(screenText()).toContain(t('repeating')), 8_000);
    await press(getButton(one('to_destination')));
    await press(getButton(one('to_price')));
    await waitFor(() => expect(screenText()).toContain(one('confirm', { price: formatTRC(1_900) })), 8_000);
    await press(document.getElementById('shipment-confirm')!);
    await waitFor(() => expect(screenText()).toContain(one('unanswered')), 8_000);
    await cleanupScreens();
    // Another tab has one on its way, and it ends.
    there = true;
    await renderScreen(BusinessShipmentsPage);
    await waitFor(() => expect(screenText()).toContain(tr('active_ride_banner.status_searching', { ns: 'web' })), 8_000);
    await press(getButton(t('list')));
    await waitFor(() => expect(rowsShown()).toHaveLength(1), 8_000);
    await openOne('Cliente 1');
    other.status = 'completed';
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await flush();
    expect(queryAllButtons(t('repeat'))).toEqual([]);
    expect(JSON.stringify(sessionStorage)).toContain('tricigo_business_request');
    // The server says that there is none.
    backend.onPath('/rest/v1/rpc/settle_business_request', () => json({ result: 'closed' }));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(queryAllButtons(t('repeat'))).toHaveLength(1), 8_000);
    await press(getButton(t('repeat')));
    await answer(t('replace'));
    await waitFor(() => expect(screenText()).toContain(t('repeating')), 8_000);
    expect(sessionStorage.length).toBe(0);
  });

  it('who may not ask for shipments comes to the list', async () => {
    businesses = [{ ...AZUL, role: 'employee', can_book: false }];
    await renderScreen(BusinessShipmentsPage);
    await waitFor(() => expect(rowsShown()).toHaveLength(1), 8_000);
    await openOne('Cliente 1');
    expect(queryAllButtons(t('repeat'))).toEqual([]);
  });

  it('with another one on its way it has to wait', async () => {
    backend.onPath('/rest/v1/rides', (req) => json(req.path.includes('searching') ? [{ id: uuid(7_900), customer_id: ANA.id, corporate_account_id: AZUL.id, ride_mode: 'cargo', status: 'searching', created_at: new Date().toISOString(), estimated_fare_cup: 900, pickup_address: '', dropoff_address: '' }] : []));
    await openList();
    await openOne('Cliente 1');
    expect(screenText()).toContain(t('repeat_later'));
    expect(queryAllButtons(t('repeat'))).toEqual([]);
  });
});

describe('a parcel that could not be delivered', { timeout: 30_000 }, () => {
  it('the list and the file never call it delivered', async () => {
    all = [shipment(1), shipment(2), shipment(3, { pickup_id: null as never, pickup_name: null, fare_cup: 400 })];
    parcels = new Map([[uuid(7_001), parcelOf(1, { state: 'returned', return: moved() })], [uuid(7_003), parcelOf(3, { kind: 'return', state: 'returned', reason: null, outbound_ride_id: uuid(7_001) })]]);
    await openList();
    const row = (n: number) => getByText(`Cliente ${n}`).closest('li')!.textContent;
    expect(row(1)).toContain(p('returned'));
    expect(row(2)).toContain(one('delivered'));
    // Of a return the list has what was reserved, and not its price.
    expect(row(3)).not.toContain('TriciCoin');
    await press(getButton(t('save')));
    const lines = (await table()).split('\r\n');
    expect(lines[1]).toContain(`;${p('returned')};`);
    expect(lines[2]).toContain(`;${one('delivered')};`);
    expect(lines[3]).not.toContain('400');
  });

  it('when the parcels cannot be read, it does not say that they were delivered, and there is no file', async () => {
    backend.onPath('/rest/v1/rpc/get_business_parcel_states', () => json({ code: 'XX000', message: 'x' }, { status: 500 }));
    await openList();
    expect(rowsShown()[0]!.textContent).toContain(p('finished'));
    expect(rowsShown()[0]!.textContent).not.toContain(one('delivered'));
    await press(getButton(t('save')));
    await waitFor(() => expect(screenText()).toContain(t('not_saved')), 8_000);
    expect(files).toEqual([]);
  });

  it('before the server has any of this, a shipment goes as always and the list does not guess', async () => {
    const missing = () => json({ code: 'PGRST202', message: 'no function' }, { status: 404 });
    for (const fn of ['get_business_parcel', 'get_business_parcel_states', 'get_business_pending']) backend.onPath(`/rest/v1/rpc/${fn}`, missing);
    await openList();
    expect(rowsShown()[0]!.textContent).toContain(p('finished'));
    await openOne('Cliente 1');
    await waitFor(() => expect(screenText()).toContain(one('delivered')), 8_000);
    expect(screenText()).not.toContain(p('title'));
    expect(screenText()).not.toContain(p('failed'));
  });

  it('says what happened and how long there is, and brings it back at the price that was confirmed', async () => {
    all = [withDriver(1)];
    parcels = new Map([[uuid(7_001), parcelOf(1)]]);
    backend.onPath('/rest/v1/rpc/authorize_business_return', () => {
      parcels.set(uuid(7_001), parcelOf(1, { return: { ...moved(), status: 'authorized', ride_id: null, code: null } }));
      return json({ return_id: 'r1', status: 'authorized', fare_cup: 1_700, covered_cup: 1_700, return_ride_id: null, repeated: false });
    });
    await openList();
    await openOne('Cliente 1');
    await waitFor(() => expect(screenText()).toContain(p('waiting_text', { minutes: 22 })), 8_000);
    for (const text of [p('waiting'), p('reason_nobody_there'), p('calls', { calls: 2 }), formatTRC(1_700)]) expect(screenText()).toContain(text);
    await press(getButton(p('ask')));
    await answer(p('ask_no'));
    expect(bodies('authorize_business_return')).toEqual([]);
    await press(getButton(p('ask')));
    await answer(p('ask_yes'));
    await waitFor(() => expect(screenText()).toContain(p('return_soon')), 8_000);
    expect(bodies('authorize_business_return')).toEqual([{ p_ride_id: uuid(7_001), p_expected_fare_cup: 1_700, p_reason: null, p_shop_agreed: false }]);
    expect(queryAllButtons(p('ask'))).toEqual([]);
  });

  it('another price asks for another yes', async () => {
    all = [withDriver(1)];
    parcels = new Map([[uuid(7_001), parcelOf(1, { state: 'support', wait_left_s: null })]]);
    backend.onPath('/rest/v1/rpc/authorize_business_return', () => { returnQuote = { ...returnQuote, fare_cup: 2_100 }; return refused('return_price_changed', '2100'); });
    await openList();
    await openOne('Cliente 1');
    await waitFor(() => expect(queryAllButtons(p('ask'))).toHaveLength(1), 8_000);
    await press(getButton(p('ask')));
    await answer(p('ask_yes'));
    await waitFor(() => expect(screenText()).toContain(p('error_price')), 8_000);
    expect(screenText()).toContain(formatTRC(2_100));
    expect(bodies('authorize_business_return')).toHaveLength(1);
  });

  it('a yes whose answer is lost shows what the parcel says', async () => {
    all = [withDriver(1)];
    parcels = new Map([[uuid(7_001), parcelOf(1)]]);
    backend.onPath('/rest/v1/rpc/authorize_business_return', () => {
      parcels.set(uuid(7_001), parcelOf(1, { return: { ...moved(), status: 'authorized', ride_id: null, code: null } }));
      throw new TypeError('Failed to fetch');
    });
    await openList();
    await openOne('Cliente 1');
    await waitFor(() => expect(queryAllButtons(p('ask'))).toHaveLength(1), 8_000);
    await press(getButton(p('ask')));
    await answer(p('ask_yes'));
    await waitFor(() => expect(screenText()).toContain(p('return_soon')), 8_000);
    expect(screenText()).not.toContain(one('error.network'));
  });

  it('one that does not fit says how much is missing, and cannot be asked for', async () => {
    all = [withDriver(1)];
    parcels = new Map([[uuid(7_001), parcelOf(1, { state: 'held', wait_left_s: null })]]);
    returnQuote = { ...returnQuote, covered_cup: 200, uncovered_cup: 1_500, owed_cup: 4_000, missing_cup: 500 };
    await openList();
    await openOne('Cliente 1');
    await waitFor(() => expect(screenText()).toContain(p('missing', { amount: formatTRC(500) })), 8_000);
    expect(queryAllButtons(p('ask'))).toEqual([]);
    // Support keeps it: the code of the recipient does not work.
    expect(screenText()).not.toContain('4821');
  });

  it('an employee reads what happened, without amounts or the button', async () => {
    businesses = [{ ...AZUL, role: 'employee' }];
    debt = DEBT;
    all = [withDriver(1)];
    parcels = new Map([[uuid(7_001), parcelOf(1)]]);
    await openList();
    await openOne('Cliente 1');
    await waitFor(() => expect(screenText()).toContain(p('ask_admin')), 8_000);
    expect(queryAllButtons(p('ask'))).toEqual([]);
    for (const fn of ['get_business_return_quote', 'get_business_pending']) expect(bodies(fn)).toEqual([]);
  });

  it('on its way back it gives the code to receive it, and goes to the other shipment', async () => {
    all = [shipment(1), withDriver(2, { pickup_id: null as never, recipient_name: 'Taller Azul' })];
    parcels = new Map([
      [uuid(7_001), parcelOf(1, { state: 'return_authorized', wait_left_s: null, return: moved() })],
      [uuid(7_002), parcelOf(2, { kind: 'return', state: 'on_board', reason: null, wait_left_s: null, outbound_ride_id: uuid(7_001) })],
    ]);
    await openList();
    await openOne('Cliente 1');
    await waitFor(() => expect(screenText()).toContain('7733'), 8_000);
    for (const text of [p('coming_back'), formatTRC(1_700), formatTRC(500)]) expect(screenText()).toContain(text);
    // Not over: nothing to repeat.
    expect(queryAllButtons(t('repeat'))).toEqual([]);
    await press(getButton(p('see_return')));
    await waitFor(() => expect(queryAllButtons(p('see_outbound'))).toHaveLength(1), 8_000);
    expect(screenText()).toContain('#00000000');
    // Who receives it is the shop: there is no link to send.
    expect(screenText()).not.toContain(t('link_note'));
    await waitFor(() => expect(screenText()).toContain(p('code_text')), 8_000);
    expect(screenText()).toContain('7733');
    await press(getButton(p('see_outbound')));
    await waitFor(() => expect(screenText()).toContain('7733'), 8_000);
  });
});

/** Every answer of `fn` takes `ms` of the clock of the page. Says how many were on their way at once, at most. */
function slowly(path: string, ms: number, answer: (req: FakeRequest) => Response) {
  const seen = { now: 0, most: 0 };
  backend.onPath(path, async (req) => {
    seen.now += 1;
    seen.most = Math.max(seen.most, seen.now);
    await new Promise<void>((go) => { const timer = setInterval(() => { clearInterval(timer); go(); }, ms); });
    seen.now -= 1;
    return answer(req);
  });
  return seen;
}
const pass = async (seconds: number) => {
  for (let n = 0; n < seconds; n += 1) { await act(async () => { vi.advanceTimersByTime(1_000); }); await flush(); }
};

describe('a line slower than the page', { timeout: 30_000 }, () => {
  const broken = () => json({ code: 'XX000', message: 'x' }, { status: 500 });
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([11_000, 16_000])('with answers of %i ms, the one that is open still says what happened', async (ms) => {
    all = [withDriver(1)];
    await openList();
    const seen = slowly('/rest/v1/rpc/get_business_parcel', ms, () => json(parcelOf(1)));
    // The list goes on behind it, with its own question.
    backend.onPath('/rest/v1/rpc/get_business_parcel_states', () => json([]));
    await openOne('Cliente 1');
    await pass(50);
    expect(screenText()).toContain(p('reason_nobody_there'));
    expect(seen.most).toBe(1);
  });

  it('a parcel that could not be read is asked for until it is known, also with the ride over', async () => {
    await openList();
    backend.onPath('/rest/v1/rpc/get_business_parcel', broken);
    await openOne('Cliente 1');
    await waitFor(() => expect(screenText()).toContain(p('failed')), 8_000);
    backend.onPath('/rest/v1/rpc/get_business_parcel', () => json(parcelOf(1, { state: 'returned', wait_left_s: null, return: moved() })));
    await pass(16);
    await waitFor(() => expect(screenText()).toContain(p('returned_text')), 8_000);
    expect(screenText()).not.toContain(p('failed'));
  });

  it('the list says that it does not know of them, and learns it by itself', async () => {
    const states = (answer: () => Response) => backend.onPath('/rest/v1/rpc/get_business_parcel_states', answer);
    states(broken);
    await openList();
    expect(screenText()).toContain(p('list_failed'));
    states(() => json([]));
    await pass(31);
    await waitFor(() => expect(rowsShown()[0]!.textContent).toContain(one('delivered')), 8_000);
    expect(screenText()).not.toContain(p('list_failed'));
  });

  it('the code of a return that could not be read is asked for until it comes', async () => {
    all = [shipment(1), withDriver(2, { pickup_id: null as never })];
    parcels = new Map([[uuid(7_002), parcelOf(2, { kind: 'return', state: 'on_board', reason: null, wait_left_s: null, outbound_ride_id: uuid(7_001) })]]);
    let known = false;
    backend.onPath('/rest/v1/rpc/get_business_parcel', (req) => {
      if ((req.body as { p_ride_id: string }).p_ride_id === uuid(7_002)) return json(parcels.get(uuid(7_002)));
      return known ? json(parcelOf(1, { state: 'return_authorized', return: moved() })) : broken();
    });
    await openList();
    await openOne('Cliente 2');
    await waitFor(() => expect(screenText()).toContain(p('code_failed')), 8_000);
    known = true;
    await pass(16);
    await waitFor(() => expect(screenText()).toContain('7733'), 8_000);
    expect(screenText()).not.toContain(p('code_failed'));
  });
});

describe('a parcel that changed since it was read', { timeout: 30_000 }, () => {
  it('one that was delivered in the end says nothing of the return that failed', async () => {
    parcels = new Map([[uuid(7_001), parcelOf(1, { state: 'delivered', wait_left_s: null, return: moved({ status: 'failed', ride_id: null, code: null }) })]]);
    await openList();
    await openOne('Cliente 1');
    await waitFor(() => expect(screenText()).toContain(one('delivered')), 8_000);
    expect(screenText()).not.toContain(p('title'));
    expect(screenText()).not.toContain(p('support_text'));
  });

  it.each(['on_board', 'waiting'])('%s, of a ride that is over, is old: not delivered, nothing to ask for, and read again', async (state) => {
    parcels = new Map([[uuid(7_001), parcelOf(1, { state })]]);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await openList();
      await openOne('Cliente 1');
      await waitFor(() => expect(bodies('get_business_parcel').length).toBeGreaterThan(0), 8_000);
      await waitFor(() => expect(screenText()).toContain(p('finished')), 8_000);
      expect(screenText()).not.toContain(one('delivered'));
      expect(queryAllButtons(p('ask'))).toEqual([]);
      expect(queryAllButtons(t('repeat'))).toEqual([]);
      parcels.set(uuid(7_001), parcelOf(1, { state: 'returned', wait_left_s: null, return: moved() }));
      await act(async () => { vi.advanceTimersByTime(16_000); });
      await waitFor(() => expect(screenText()).toContain(p('returned_text')), 8_000);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('what the business has not paid', { timeout: 30_000 }, () => {
  it('at the limit, a key that was left here without an answer can still be asked about', async () => {
    debt = { ...DEBT };
    sessionStorage.setItem('tricigo_business_request_keys', JSON.stringify([{ userId: ANA.id, businessId: AZUL.id, key: uuid(8_100) }]));
    backend.onPath('/rest/v1/rpc/settle_business_request', () => { throw new TypeError('Failed to fetch'); });
    await renderScreen(BusinessShipmentsPage);
    const shownNow = () => getByText(one('parked_text')).closest('[hidden]');
    await waitFor(() => expect(shownNow()).toBeNull(), 8_000);
    await flush();
    expect(shownNow()).toBeNull();
    backend.onPath('/rest/v1/rpc/settle_business_request', () => json({ result: 'closed' }));
    await press(getButton(one('check')));
    await waitFor(() => expect(screenText()).not.toContain(one('parked_text')), 8_000);
    expect(sessionStorage.length).toBe(0);
  });

  it('at the limit there is no form, and paying all of it brings it back', async () => {
    debt = DEBT;
    backend.onPath('/rest/v1/rpc/pay_business_pending', () => { debt = NO_DEBT; return json({ ...NO_DEBT, paid_cup: 5_200, repeated: false }); });
    await renderScreen(BusinessShipmentsPage);
    await waitFor(() => expect(screenText()).toContain(d('blocked')), 8_000);
    expect(getField(one('recipient')).closest('[hidden]')).not.toBeNull();
    for (const text of [d('owed', { amount: formatTRC(5_200) }), d('line_wait'), formatTRC(700), d('line_return'), formatTRC(4_500)]) expect(screenText()).toContain(text);
    await press(getButton(d('pay', { amount: formatTRC(5_200) })));
    await answer(d('pay_yes'));
    await waitFor(() => expect(getField(one('recipient')).closest('[hidden]')).toBeNull(), 8_000);
    expect(bodies('pay_business_pending')).toEqual([{ p_account_id: AZUL.id, p_amount_cup: 5_200, p_request_key: expect.any(String) }]);
    // It says so there, and the focus is not lost with the button.
    expect(document.activeElement?.textContent).toBe(d('paid'));
  });

  it('a debt that cannot be read says so, and can be tried again', async () => {
    backend.onPath('/rest/v1/rpc/get_business_pending', () => json({ code: 'XX000', message: 'x' }, { status: 500 }));
    await renderScreen(BusinessShipmentsPage);
    await waitFor(() => expect(screenText()).toContain(d('failed')), 8_000);
  });

  it('a business with nothing owed and no room is not told of a shipment under way', async () => {
    debt = { ...NO_DEBT, limit_cup: 0, blocked: true };
    await openList();
    await waitFor(() => expect(screenText()).toContain(d('blocked_limit')), 8_000);
    expect(screenText()).not.toContain(d('blocked_committed'));
  });

  it('a return that fills the limit by itself closes the form, and nobody is asked to pay 0', async () => {
    debt = { ...NO_DEBT, limit_cup: 5_000, committed_cup: 5_000, blocked: true };
    await renderScreen(BusinessShipmentsPage);
    await waitFor(() => expect(screenText()).toContain(d('blocked_committed')), 8_000);
    expect(getField(one('recipient')).closest('[hidden]')).not.toBeNull();
    expect(screenText()).toContain(d('committed', { amount: formatTRC(5_000) }));
    expect(screenText()).not.toContain(d('blocked'));
    expect(screenText()).not.toContain(d('owed', { amount: formatTRC(0) }));
    expect(queryAllButtons(d('pay', { amount: formatTRC(0) }))).toEqual([]);
  });

  it('a driver who waits at the shop can fill it meanwhile: it is read on the way back, and what was written stays', async () => {
    debt = { ...NO_DEBT, limit_cup: 5_000 };
    await renderScreen(BusinessShipmentsPage);
    await waitFor(() => expect(screenText()).toContain(one('step_parcel')), 8_000);
    await typeInto(getField(one('recipient')), 'Rosa Prueba');
    const back = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    debt = { ...NO_DEBT, limit_cup: 5_000, committed_cup: 5_000, blocked: true };
    await back();
    await waitFor(() => expect(screenText()).toContain(d('blocked_committed')), 8_000);
    expect(getField(one('recipient')).closest('[hidden]')).not.toBeNull();
    debt = { ...NO_DEBT, limit_cup: 5_000 };
    await back();
    await waitFor(() => expect(getField(one('recipient')).closest('[hidden]')).toBeNull(), 8_000);
    expect(getField(one('recipient')).value).toBe('Rosa Prueba');
  });

  it('a payment without an answer goes again with its key', async () => {
    debt = DEBT;
    let lost = true;
    backend.onPath('/rest/v1/rpc/pay_business_pending', () => {
      if (lost) { lost = false; throw new TypeError('Failed to fetch'); }
      debt = NO_DEBT;
      return json({ ...NO_DEBT, paid_cup: 5_200, repeated: true });
    });
    await openList();
    await waitFor(() => expect(screenText()).toContain(d('blocked')), 8_000);
    const pay = async () => { await press(getButton(d('pay', { amount: formatTRC(5_200) }))); await answer(d('pay_yes')); };
    await pay();
    await waitFor(() => expect(screenText()).toContain(d('no_answer')), 8_000);
    await pay();
    await waitFor(() => expect(screenText()).toContain(d('paid')), 8_000);
    const sent = bodies('pay_business_pending');
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  });

  it('one that was done without an answer is not asked for again', async () => {
    debt = DEBT;
    backend.onPath('/rest/v1/rpc/pay_business_pending', () => { debt = NO_DEBT; throw new TypeError('Failed to fetch'); });
    await openList();
    await waitFor(() => expect(screenText()).toContain(d('blocked')), 8_000);
    await press(getButton(d('pay', { amount: formatTRC(5_200) })));
    await answer(d('pay_yes'));
    await waitFor(() => expect(screenText()).toContain(d('paid')), 8_000);
    expect(screenText()).not.toContain(d('no_answer'));
  });

  it('with a balance that does not reach, it says so and nothing is paid', async () => {
    debt = { ...DEBT, blocked: false };
    backend.onPath('/rest/v1/rpc/pay_business_pending', () => refused('business_insufficient_funds'));
    await openList();
    await waitFor(() => expect(screenText()).toContain(d('owed', { amount: formatTRC(5_200) })), 8_000);
    await press(getButton(d('pay', { amount: formatTRC(5_200) })));
    await answer(d('pay_yes'));
    await waitFor(() => expect(screenText()).toContain(d('error_funds')), 8_000);
    expect(document.querySelector('a[href="/profile/corporate"]')).not.toBeNull();
  });
});

import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  advance, flush, getButton, getField, getSelect, isDisabled, press, renderScreen, screenText, selectOption, typeInto,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import Audit from '@/app/audit/page';

const panel = vi.hoisted(() => ({ role: 'admin' as string | null }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: !panel.role }) }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/audit' }));

const uuid = (n: number) => n.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000';
const platform = '00000000-0000-0000-0000-000000000001';
const actor = { id: uuid(99), full_name: 'Persona Prueba', role: 'operator' };
function event(action = 'approve_driver', target_type = 'driver_profile', n = 1, new_values: object | null = null) {
  return {
    id: uuid(n + 100), action, target_type, target_id: uuid(n), actor, admin_id: actor.id,
    reason: 'Case ' + n, created_at: '2026-12-08T12:00:00.000Z', new_values,
  };
}
let backend: FakeSupabase;
const params = (req: FakeRequest) => new URL(req.path, 'https://example.invalid').searchParams;
const calls = (table = 'admin_actions', method = 'GET') =>
  backend.requests.filter(req => req.path.startsWith('/rest/v1/' + table + '?') && req.method === method);
const latest = (method = 'GET') => params(calls('admin_actions', method).at(-1)!);
const row = (n = 0) => document.querySelectorAll<HTMLElement>('tbody tr')[n]!;
const card = (n = 0) => document.querySelectorAll<HTMLElement>('ul > li')[n]!;
const click = (name: string | RegExp) => press(getButton(name));
const apply = () => click('Aplicar filtros');
const filters = () => click(/^Filtros/);
const input = (name: string | RegExp, value: string) => typeInto(getField(name), value);
function deferred() {
  let resolve!: (r: Response) => void;
  const promise = new Promise<Response>(r => { resolve = r; });
  return { promise, resolve };
}

function feed(items: object[], failCount = false) {
  backend.onPath('/rest/v1/admin_actions', req => {
    const q = params(req);
    const rows = (items as ReturnType<typeof event>[]).filter(item => {
      for (const field of ['admin_id', 'action', 'target_type', 'target_id'] as const) {
        if (q.has(field) && q.get(field) !== 'eq.' + item[field]) return false;
      }
      return q.getAll('created_at').every(bound => bound.startsWith('gte.')
        ? item.created_at >= bound.slice(4) : item.created_at < bound.slice(3));
    });
    if (req.method === 'HEAD') return new Response(null, {
      status: failCount ? 403 : 200, headers: { 'content-range': '*/' + rows.length },
    });
    if (q.get('order')?.startsWith('created_at.asc')) rows.reverse();
    const offset = Number(q.get('offset'));
    return json(rows.slice(offset, offset + Number(q.get('limit') ?? 20)));
  });
}

beforeEach(() => {
  panel.role = 'admin';
  backend = installFakeSupabase();
  feed([event()]);
});
afterEach(() => {
  vi.useRealTimers();
  expect(backend.requests.every(r => ['GET', 'HEAD'].includes(r.method))).toBe(true);
});

function RoleSwitch() {
  const [, refresh] = useState(0);
  return <>{['super_admin', 'marketing'].map(role =>
    <button key={role} onClick={() => { panel.role = role; refresh(n => n + 1); }}>{role}</button>)}
    <Audit /></>;
}

describe('audit filters and role boundaries', () => {
  it.each([null, 'operator', 'marketing'])('sends no requests for %s', async role => {
    panel.role = role;
    await renderScreen(Audit);
    expect(backend.requests).toHaveLength(0);
    expect(document.querySelector('input,button,table')).toBeNull();
  });

  it('includes both ends of a Cuba day, allows clearing either and rejects a reversed range', async () => {
    feed(['2026-12-08T03:59:59.999Z', '2026-12-08T04:00:00.000Z', '2026-12-09T03:59:59.999Z',
      '2026-12-09T04:00:00.000Z'].map((created_at, i) => ({ ...event(undefined, undefined, i), created_at })));
    await renderScreen(Audit);
    await filters();
    expect(screenText()).toContain('Hora de Cuba');
    const start = 'gte.2026-12-08T04:00:00.000Z';
    const end = 'lt.2026-12-09T04:00:00.000Z';
    await input(/Desde/, '2026-12-08');
    await apply();
    expect(latest().getAll('created_at')).toEqual([start]);
    await input(/Hasta/, '2026-12-08');
    await apply();
    for (const method of ['HEAD', 'GET']) expect(latest(method).getAll('created_at')).toEqual([start, end]);
    expect(document.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(row().textContent).toMatch(/Case 1.*08 dic 2026.*00:00/);
    expect(card(1).textContent).toMatch(/Case 2.*08 dic 2026.*23:59/);
    const before = backend.requests.length;
    await input(/Desde/, '2026-12-09');
    await apply();
    expect(screenText()).toContain('Elige una fecha final igual o posterior a la inicial.');
    expect(backend.requests).toHaveLength(before);
    await input(/Desde/, '');
    await apply();
    expect(latest().getAll('created_at')).toEqual([end]);
    await input(/Hasta/, '');
    await apply();
    expect(latest().has('created_at')).toBe(false);
  });

  it('combines exact filters beyond page one and selects a namesake after debounce', async () => {
    vi.useFakeTimers();
    const other = { ...actor, id: uuid(1000) };
    const match = { ...event('update_platform_config', 'platform_config', 25), target_id: 'Mixed_Key', actor: other, admin_id: other.id };
    feed([...Array.from({ length: 20 }, (_, i) => event(undefined, undefined, i)), match]);
    backend.onPath('/rest/v1/users', () => json([actor, other]));
    await renderScreen(Audit);
    expect(row().textContent).not.toContain('Case 25');
    await click('Página siguiente');
    expect(latest().get('offset')).toBe('20');
    await filters();
    await input('Persona registrada', 'Pe%_');
    await advance(299);
    expect(calls('users')).toHaveLength(0);
    await advance(1);
    const q = params(calls('users')[0]!);
    expect(q.get('full_name')).toBe('ilike.%Pe\\%\\_%');
    expect(q.get('select')).toBe('id,full_name,role');
    expect(q.has('or')).toBe(false);
    expect(calls()).toHaveLength(2);
    await click(/Persona Prueba.*Operador.*000003e8/);
    await selectOption(getSelect('Acción'), match.action);
    await selectOption(getSelect('Tipo de objeto'), match.target_type);
    await input('ID o clave del objeto', '  Mixed_Key  ');
    await input(/Desde/, '2026-12-08');
    await input(/Hasta/, '2026-12-08');
    await apply();
    for (const method of ['GET', 'HEAD']) {
      const query = latest(method);
      for (const key of ['admin_id', 'action', 'target_type', 'target_id'] as const) {
        expect(query.get(key)).toBe('eq.' + match[key]);
      }
      expect(query.getAll('created_at')).toHaveLength(2);
    }
    expect(latest().get('select')).toContain('actor:users!admin_actions_admin_id_fkey(full_name,phone,email,role)');
    expect(latest().get('offset')).toBe('0');
    expect(row().textContent).toContain('Case 25');
    expect(screenText()).toContain('1 a 1 de 1');
    await filters();
    await filters();
    expect(getField('ID o clave del objeto').value).toBe('Mixed_Key');
    expect(getButton(/^Filtros/).textContent).toContain('6');
    await input('Persona registrada', 'Later');
    await click('Limpiar filtros');
    await advance(310);
    expect(calls('users')).toHaveLength(1);
    expect(getField('Persona registrada').value).toBe('');
    expect(getButton('Filtros')).toBeTruthy();
    expect(latest().has('admin_id')).toBe(false);
    await input('Persona registrada', uuid(7));
    await apply();
    expect(latest().get('admin_id')).toBe('eq.' + uuid(7));
    expect(screenText()).toContain('No hay acciones con estos filtros');
    await click('Plataforma');
    await apply();
    expect(latest().get('admin_id')).toBe('eq.' + platform);
  });

  it('keeps failed counts optional, skips lookahead evidence and resets on size and sort', async () => {
    const items = Array.from({ length: 40 }, (_, i) => event(undefined, undefined, i));
    items[20] = event('approve_recharge', 'wallet_recharge_request', 20);
    feed(items, true);
    backend.onPath('/rest/v1/wallet_recharge_requests', () => json([]));
    backend.onPath('/rest/v1/ledger_transactions', () => json([]));
    await renderScreen(Audit);
    expect(latest().get('limit')).toBe('21');
    expect(calls('ledger_transactions')).toHaveLength(0);
    await click('Página siguiente');
    expect(isDisabled(getButton('Página siguiente'))).toBe(true);
    expect(row().textContent).toContain('Case 20');
    expect(screenText()).toContain('21 a 40');
    await click('Fecha');
    expect(latest().get('order')).toBe('created_at.asc.nullslast,id.asc');
    expect(latest().get('offset')).toBe('0');
    expect(row().textContent).toContain('Case 39');
    await click('Página siguiente');
    await selectOption(getSelect('Por página'), '50');
    expect(latest().get('limit')).toBe('51');
    expect(latest().get('offset')).toBe('0');
    expect(isDisabled(getButton('Página siguiente'))).toBe(true);
  });

  it('separates list failure, empty history and lookup failure and retries both reads', async () => {
    vi.useFakeTimers();
    backend.onPath('/rest/v1/admin_actions', () => json({}, { status: 403 }));
    await renderScreen(Audit);
    expect(screenText()).toContain('No pudimos cargar');
    feed([]);
    await click('Reintentar');
    expect(screenText()).toContain('Nada que auditar aún');
    await filters();
    backend.onPath('/rest/v1/users', () => json({}, { status: 403 }));
    await input('Persona registrada', 'Prueba');
    await advance(300);
    expect(screenText()).toContain('No pudimos buscar personas');
    backend.onPath('/rest/v1/users', () => json(Array.from({ length: 11 }, (_, i) => ({ ...actor, id: uuid(i) }))));
    await click('Reintentar');
    await advance(300);
    expect([...document.querySelectorAll('button')].filter(b => b.textContent?.includes('Persona Prueba'))).toHaveLength(10);
    expect(screenText()).toContain('Afina la búsqueda');
  });

  it('discards stale lookups and pages, including an allowed role change', async () => {
    vi.useFakeTimers();
    const lookup = deferred();
    const list = deferred();
    backend.onPath('/rest/v1/users', () => lookup.promise);
    await renderScreen(RoleSwitch);
    await filters();
    await input('Persona registrada', 'Old');
    await advance(300);
    expect(calls('users')).toHaveLength(1);
    await click('Limpiar filtros');
    lookup.resolve(json([{ ...actor, full_name: 'Old result' }]));
    await flush();
    expect(screenText()).not.toContain('Old result');
    backend.onPath('/rest/v1/admin_actions', req => req.method === 'HEAD' ? json([]) : list.promise);
    await click('Fecha');
    feed([event(undefined, undefined, 42)]);
    await click('super_admin');
    expect(row().textContent).toContain('Case 42');
    list.resolve(json([event(undefined, undefined, 8)]));
    await flush();
    expect(row().textContent).toContain('Case 42');
    const previous = deferred();
    backend.onPath('/rest/v1/admin_actions', req => req.method === 'HEAD' ? json([]) : previous.promise);
    await click('Fecha');
    feed([event(undefined, undefined, 43)]);
    await filters();
    await apply();
    previous.resolve(json([event(undefined, undefined, 9)]));
    await flush();
    expect(row().textContent).toContain('Case 43');
    await input('Persona registrada', 'pending');
    const count = backend.requests.length;
    await click('marketing');
    await advance(500);
    expect(backend.requests).toHaveLength(count);
    expect(row()).toBeUndefined();
  });
});

describe('audit presentation', () => {
  it('links only the allowed action and object pairs, separately from the current actor', async () => {
    const cases = [
      ['approve_driver', 'driver_profile', '/drivers/'], ['block_user', 'user', '/users/'],
      ['cancel_ride', 'ride', '/rides/'], ['incident_resolved', 'incident_report', '/incidents/'],
      ['collusion_warning', 'cancellation_review', '/cancellations/'], ['approve_corporate', 'corporate_account', '/businesses/'],
      ['ticket_status', 'support_ticket', '/support?ticket='], ['grant_grace_trips', 'driver_profile', '/users/'],
      ['support_shift_off', 'support_staff', '/users/'], ['delete_pending_account', 'user'],
      ['unknown_action', 'user'], ['approve_vehicle', 'vehicle'], ['approve_driver', 'user'],
      ['review_driver_cancellation', 'driver_cancellation'],
    ];
    feed([...cases.map(([action, type], i) => event(action, type, i)),
      { ...event('block_user', 'user', 55), actor: null, target_id: '../bad' }]);
    await renderScreen(Audit);
    for (const [i, [, , prefix]] of cases.entries()) {
      for (const element of [row(i), card(i)]) {
        expect(element.querySelector('a[href="/users/' + actor.id + '"]')?.textContent).toMatch(/Persona Prueba.*Operador/);
        expect(element.querySelectorAll('a')).toHaveLength(prefix ? 2 : 1);
        if (prefix) expect(element.querySelector('a[href="' + prefix + uuid(i) + '"]')).toBeTruthy();
        expect(element.textContent).toContain(uuid(i));
      }
    }
    expect(row(10).textContent).toContain('Otro');
    expect(row(11).textContent).toContain('Aprobó vehículo');
    expect(row(14).querySelectorAll('a')).toHaveLength(1);
    expect(row(14).textContent).toContain(actor.id.slice(0, 8));
    expect(document.querySelector('a[href*="bad"]')).toBeNull();
    expect(screenText()).toContain('Nombre y rol actuales');
  });

  it('identifies exact automation, affected staff and inviters without guessing from payloads', async () => {
    panel.role = 'super_admin';
    feed([{ ...event('update_platform_config', 'platform_config', 0), admin_id: platform },
      ...['auto_approve_driver', 'auto_close_incident', 'auto_fail_tropipay', 'auto_resolve_fraud']
        .map((code, i) => event(code, 'ride', i + 1)),
      event('support_shift_auto_off', 'support_staff', 5), event('team_invite_accepted', 'user', 6),
      { ...event('auto_unknown', 'user', 7, { auto: true }), actor: null }, event('update_platform_config', 'platform_config', 8)]);
    await renderScreen(Audit);
    for (let i = 0; i < 9; i++) expect(row(i).textContent?.includes('Automático')).toBe(i < 6);
    expect(row().textContent).toContain('Plataforma');
    expect(row(5).textContent).toContain('Persona de turno');
    expect(row(5).querySelector('a[href="/users/' + actor.id + '"]')).toBeTruthy();
    expect(row(6).textContent).toContain('Invitación enviada por');
    expect(row(6).querySelector('a[href="/users/' + uuid(6) + '"]')).toBeTruthy();
  });

  it('says which switch changed, from what to what, and who (00813)', async () => {
    feed([{ ...event('update_feature_flag', 'feature_flag', 0, { value: true }), target_id: 'vehicle_routes_enabled', old_values: { value: false } },
      { ...event('update_feature_flag', 'feature_flag', 1, { value: true }), target_id: 'new_name', old_values: { key: 'old_name', value: true } }]);
    await renderScreen(Audit);
    expect(row(1).textContent).toContain('Nombre anterior');
    expect(row(1).textContent).toContain('old_name');
    expect(row().textContent).toContain('Cambió un interruptor');
    expect(row().textContent).toContain(actor.full_name);
    expect(row().textContent).toMatch(/No.*Sí/);
  });

  it('compares safe values on both layouts and never serializes protected snapshot data', async () => {
    const secret = 'withheld-fixture';
    const config = event('update_platform_config', 'platform_config', 6, { value: 45 });
    feed([
      { ...event('approve_driver', 'driver_profile', 0, { status: 'approved', bonus: { status: 'paid', amount_cup: 80, transaction_id: secret } }),
        old_values: { status: 'under_review' } },
      event('support_propose_service', 'ride', 1, { estimated_fare_cup: 90, service_type: 'moto_standard' }),
      event('dispute_resolved', 'ride_dispute', 2, { refund_amount_trc: 0 }),
      event('hide_review', 'review', 3, { is_visible: false }),
      { ...event('team_role_changed', 'user', 4, { role: 'operator' }), old_values: { role: 'admin' } },
      { ...event('block_user', 'user', 5), reason: '<b>reason</b>' },
      { ...config, target_id: 'driver_approval_bonus_cup', old_values: { redacted: true, sha256_12: secret, value: 998 } },
      { ...event('delete_pending_account', 'user', 7), old_values: { email: secret, full_name: secret, phone: secret, rides_as_driver: 2 } },
      event('approve_vehicle', 'vehicle', 8, { chosen: true, plate_number: secret, nested: { key: secret } }),
      event('unknown_action', 'user', 9, { status: secret }),
      { ...event('ticket_status', 'support_ticket', 10, { status: '' }), old_values: { status: null } },
      { ...config, id: uuid(111), target_id: 'private_key', new_values: { value: 999 } },
      { ...config, id: uuid(112), target_id: 'driver_approval_bonus_cup', new_values: { value: { nested: secret } } },
      event('dispute_escalated', 'ride_dispute', 13, { suggested_trc: 130, escalation_id: secret }),
      event('team_invite_created', 'team_invitation', 14, { role: 'operator', email: secret }),
      event('reopen_document', 'driver_document', 15, { is_verified: false, storage_path: secret }),
      { ...event('lost_item_notes', 'lost_item', 16, { status: 'found' }), old_values: { status: 'found' } },
    ]);
    await renderScreen(Audit);
    for (const element of [row(), card()]) {
      const summary = element.querySelector('summary')!;
      expect(summary?.textContent).toContain('Ver cambios');
      await press(summary);
      expect(element.querySelector('details')?.open).toBe(true);
      expect(element.textContent).toMatch(/Antes.*En revisión.*Después.*Aprobado/);
      expect(element.textContent).toContain('80 TriciCoin');
    }
    expect(row(1).textContent).toMatch(/Propuesta.*90 CUP/);
    expect(row(2).textContent).toContain('0 TriciCoin');
    expect(row(3).textContent).toMatch(/No registrado.*DespuésNo/);
    expect(row(4).textContent).toMatch(/Administrador.*Operador/);
    expect(row(5).textContent).toContain('No registrado');
    expect(row(5).querySelector('details')?.textContent).toContain('<b>reason</b>');
    expect(row(5).querySelector('b')).toBeNull();
    expect(row(6).textContent).toMatch(/Valor protegido.*45 CUP/);
    for (const i of [7, 8, 9, 11, 12]) expect(row(i).textContent).toContain('Valor protegido');
    expect(row(10).textContent).toMatch(/Sin valor.*Texto vacío/);
    expect(row(13).textContent).toMatch(/Propuesta.*130 TriciCoin/);
    expect(row(13).textContent).not.toContain('Movimiento vinculado');
    expect(calls('ledger_transactions')).toHaveLength(0);
    expect(row(14).textContent).toContain('Operador');
    expect(row(16).textContent).toMatch(/AntesEncontrado.*DespuésEncontrado/);
    expect(document.body.innerHTML).not.toContain(secret);
    expect(screenText()).not.toMatch(/998 CUP|999 CUP|under_review|moto_standard/);
  });
});

const refund = event('dispute_escalation_refunded', 'ride_dispute', 1, { refund_transaction_id: uuid(11), refund_amount_trc: 30 });
const gift = event('reverse_gift', 'wallet_transfer', 2);
const recharge = event('approve_recharge', 'wallet_recharge_request', 3);
function ledger() {
  const entry = (n: number, amount: number) => ({ account_id: uuid(n), amount, balance_after: 100 + amount });
  const tx = (n: number, key: string, reference_type: string, reference: number, ...entries: ReturnType<typeof entry>[]) => ({
    id: uuid(n + 10), status: 'posted', type: n === 3 ? 'recharge' : 'adjustment', idempotency_key: key + ':' + uuid(n),
    reference_type, reference_id: uuid(reference), created_by: actor.id, ledger_entries: entries,
  });
  const dispute = tx(1, 'dispute_refund', 'ride', 4, entry(31, 30), entry(32, -30));
  const reversal = tx(2, 'gift_reversal', 'wallet_transfer', 2, entry(33, -40), entry(34, 40));
  const topup = tx(3, 'recharge', 'recharge_request', 3, entry(35, 50));
  const tables = {
    ride_disputes: [{ id: uuid(1), ride_id: uuid(4), ride: { customer_id: uuid(21) }, refund_transaction_id: uuid(11), refund_amount_trc: 30 }],
    wallet_transfers: [{ id: uuid(2), to_user_id: uuid(23), from_user_id: uuid(24), amount: 40,
      to_user: { role: 'driver' }, from_user: { role: 'customer' } }],
    wallet_recharge_requests: [{ id: uuid(3), user_id: uuid(25), amount: 50, status: 'approved' }],
    wallet_accounts: [21, 22, 23, 24, 25].map(n => ({
      id: uuid(n + 10), user_id: n === 22 ? platform : uuid(n),
      account_type: n === 22 ? 'platform_revenue' : n === 23 ? 'tricicoin' : 'customer_cash',
    })),
    ledger_transactions: [dispute, reversal, topup],
  };
  for (const [table, records] of Object.entries(tables)) {
    backend.onPath('/rest/v1/' + table, req => {
      const q = params(req);
      const key = q.has('user_id') ? 'user_id' : q.has('idempotency_key') ? 'idempotency_key' : 'id';
      return json(records.filter(record => q.get(key)?.includes(String((record as Record<string, unknown>)[key]))));
    });
  }
  return { tables, dispute, reversal, topup };
}

describe('approval bonus snapshot', () => {
  it('shows the paid amount and marks the internal transaction id as protected', async () => {
    const secret = 'bonus-transaction-fixture';
    feed([event('approve_driver', 'driver_profile', 0, { status: 'approved', bonus: { status: 'paid', amount_cup: 80, transaction_id: secret } })]);
    await renderScreen(Audit);
    expect(row().textContent).toMatch(/Pagado · 80 TriciCoin/);
    expect(row().querySelector('details')?.textContent).toContain('Valor protegido');
    expect(document.body.innerHTML).not.toContain(secret);
  });
});

// TG-470: what a wallet received or paid is TriciCoin, as its balance. A fare, cash and a setting stay in CUP.
describe('units of the amounts in a snapshot', () => {
  const bonus = (n: number, value: object | null) => event('approve_driver', 'driver_profile', n, { status: 'approved', bonus: value });
  const completed = (n: number, payment_method: string, cash_amount_cup: number | null, wallet_amount_cup: number | null) =>
    event('support_complete_ride', 'ride', n, { status: 'completed', final_fare_cup: 900, payment_method, cash_amount_cup, wallet_amount_cup });
  const field = (n: number, name: string) => {
    const label = [...row(n).querySelectorAll('dt')].find(dt => dt.textContent === name)!;
    return label.parentElement!.querySelector('dd')!.lastElementChild!.textContent;
  };

  it('splits a mixed ride into cash in CUP and wallet in TriciCoin', async () => {
    feed([completed(0, 'mixed', 200, 700), completed(1, 'cash', 900, 0), completed(2, 'tricicoin', null, null)]);
    await renderScreen(Audit);
    expect(field(0, 'Tarifa final')).toBe('Después900 CUP');
    expect(field(0, 'Efectivo')).toBe('Después200 CUP');
    expect(field(0, 'Billetera')).toBe('Después700 TriciCoin');
    // A ride that used no wallet, and one whose split was never stored.
    expect(field(1, 'Efectivo')).toBe('Después900 CUP');
    expect(field(1, 'Billetera')).toBe('Después0 TriciCoin');
    expect(field(2, 'Billetera')).toBe('DespuésSin valor');
  });

  it('writes the paid approval bonus in TriciCoin and no amount when nothing was paid', async () => {
    feed([bonus(0, { status: 'paid', amount_cup: 500 }), bonus(1, { status: 'disabled', amount_cup: 500 }), bonus(2, null)]);
    await renderScreen(Audit);
    expect(field(0, 'Bono de aprobación')).toBe('DespuésPagado · 500 TriciCoin');
    expect(field(1, 'Bono de aprobación')).toBe('DespuésDesactivado');
    expect(field(2, 'Bono de aprobación')).toBe('DespuésSin valor');
  });

  it('keeps fares, discounts, waiting charges and the bonus settings in CUP', async () => {
    feed([
      event('support_change_service', 'ride', 0, { estimated_fare_cup: 800, discount_amount_cup: 60, service_type: 'moto_standard' }),
      event('support_advance_ride', 'ride', 1, { wait_cup: 70 }),
      { ...event('update_platform_config', 'platform_config', 2, { value: 5 }), target_id: 'driver_approval_bonus_cup' },
      event('update_signup_driver_bonus', 'acquisition_code', 3, { driver_bonus_cup: 40 }),
    ]);
    await renderScreen(Audit);
    expect(field(0, 'Tarifa estimada')).toBe('Después800 CUP');
    expect(field(0, 'Descuento')).toBe('Después60 CUP');
    expect(field(1, 'Cargo por espera')).toBe('Después70 CUP');
    expect(field(2, 'Valor')).toBe('Después5 CUP');
    expect(field(3, 'Bono del conductor')).toBe('Después40 CUP');
    expect(document.querySelector('tbody')!.textContent).not.toContain('TriciCoin');
  });
});

describe('audit movement validation', () => {
  it('never infers an adjustment from an identical account, time, admin and reason', async () => {
    const adjustment = { ...event('adjust_wallet', 'wallet_account', 31, { amount: 30, balance_after: 130 }), reason: 'Manual' };
    feed([adjustment]);
    const { dispute } = ledger();
    backend.onPath('/rest/v1/ledger_transactions', () => json([{ ...dispute, reference_id: actor.id,
      created_by: actor.id, created_at: adjustment.created_at, description: adjustment.reason }]));
    await renderScreen(Audit);
    expect(row().textContent).toContain('Manual');
    expect(row().textContent).toContain('Sin vínculo con el movimiento');
    expect(row().textContent).not.toMatch(/CUP|TriciCoin|Crédito|Débito/);
    expect(backend.requests.every(r => r.path.startsWith('/rest/v1/admin_actions?'))).toBe(true);
  });

  it('shows each signed entry with its own balances, including both sides of a reversal', async () => {
    ledger();
    feed([refund, gift, recharge]);
    await renderScreen(Audit);
    await flush();
    for (const [i, amounts] of [[0, [30, -30]], [1, [-40, 40]], [2, [50]]] as const) {
      for (const element of [row(i), card(i)]) {
        expect(element.textContent).toContain('Movimiento vinculado');
        for (const amount of amounts) {
          expect(element.textContent).toContain((amount > 0 ? '+' : '') + amount + ' TriciCoin');
          expect(element.textContent).toContain('100 TriciCoin');
          expect(element.textContent).toContain(100 + amount + ' TriciCoin');
        }
        expect(element.textContent).not.toContain('CUP');
      }
    }
    // One read per kind: a hung kind never holds back another one.
    expect(calls('ledger_transactions')).toHaveLength(3);
    const requests = calls('ledger_transactions').map(params);
    expect(requests.some(q => q.get('id') === 'in.(' + uuid(11) + ')')).toBe(true);
    expect(requests.some(q => q.get('idempotency_key')?.includes('gift_reversal:' + uuid(2)))).toBe(true);
    expect(requests.every(q => q.get('select')?.includes('ledger_entries'))).toBe(true);
  });

  const failures: [string, typeof refund, (data: ReturnType<typeof ledger>) => void][] = [
    ['wrong dispute transaction', refund, d => { d.tables.ride_disputes[0]!.refund_transaction_id = uuid(999); }],
    ['another dispute', refund, d => { d.dispute.idempotency_key = 'dispute_refund:' + uuid(42); }],
    ['another ride', refund, d => { d.dispute.reference_id = uuid(42); }],
    ['unrelated adjustment', refund, d => { d.dispute.idempotency_key = 'admin_adjust:' + uuid(42); d.dispute.reference_id = actor.id; }],
    ['wrong type', refund, d => { d.dispute.type = 'recharge'; }],
    ['wrong refund amount', refund, d => { d.dispute.ledger_entries[0]!.amount = 29; }],
    ['wrong rider', refund, d => { d.tables.ride_disputes[0]!.ride.customer_id = uuid(25); }],
    ['missing counterentry', refund, d => { d.dispute.ledger_entries.pop(); }],
    ['unreadable dispute', refund, d => { d.tables.ride_disputes.pop(); }],
    ['wrong transfer reference', gift, d => { d.reversal.reference_id = uuid(44); }],
    ['wrong receiver', gift, d => { d.reversal.ledger_entries[0]!.account_id = uuid(31); }],
    ['wrong sender', gift, d => { d.reversal.ledger_entries[1]!.account_id = uuid(35); }],
    ['unequal gift entries', gift, d => { d.reversal.ledger_entries[0]!.amount = -41; }],
    ['reversed signs', gift, d => { d.reversal.ledger_entries.forEach(e => { e.amount *= -1; }); }],
    ['missing transfer', gift, d => { d.tables.wallet_transfers.pop(); }],
    ['wrong recharge account', recharge, d => { d.topup.ledger_entries[0]!.account_id = uuid(31); }],
    ['wrong request reference', recharge, d => { d.topup.reference_id = actor.id; }],
    ['unapproved request', recharge, d => { d.tables.wallet_recharge_requests[0]!.status = 'pending'; }],
    ['missing request', recharge, d => { d.tables.wallet_recharge_requests.pop(); }],
    ['missing account', recharge, d => { d.tables.wallet_accounts.pop(); }],
    ['unposted', recharge, d => { d.topup.status = 'pending'; }],
    ['missing transaction', recharge, d => { d.tables.ledger_transactions.pop(); }],
    ['duplicate transaction', recharge, d => { d.tables.ledger_transactions.push(d.topup); }],
    ['duplicate entry', recharge, d => { d.topup.ledger_entries.push(d.topup.ledger_entries[0]!); }],
    ['incomplete balance', recharge, d => { d.topup.ledger_entries[0]!.balance_after = NaN; }],
  ];
  it.each(failures)('keeps the event but withholds the movement for %s', async (_, action, change) => {
    change(ledger());
    feed([action]);
    await renderScreen(Audit);
    await flush();
    expect(row().textContent).toContain(action.reason);
    expect(row().textContent).toContain('Monto y sentido no disponibles');
    expect(row().textContent).not.toMatch(/Movimiento vinculado|Crédito|Débito|CUP/);
    expect(row().querySelector('button')?.textContent).toContain('Reintentar');
    expect(calls('ledger_transactions')).toHaveLength(1);
  });

  it('links a movement only to the event whose admin wrote the transaction', async () => {
    const other = { ...actor, id: uuid(98), full_name: 'Otra Persona' };
    const by = (item: typeof refund) => ({ ...item, id: uuid(Number.parseInt(item.id.slice(0, 8), 16) + 100), actor: other, admin_id: other.id });
    ledger();
    feed([refund, by(refund), gift, by(gift), recharge, by(recharge)]);
    await renderScreen(Audit);
    await flush();
    for (const i of [0, 2, 4]) expect(row(i).textContent).toContain('Movimiento vinculado');
    for (const i of [1, 3, 5]) {
      expect(row(i).textContent).toContain('Monto y sentido no disponibles');
      expect(row(i).textContent).not.toMatch(/Movimiento vinculado|Crédito|Débito|CUP/);
    }
  });

  it('withholds the movement from an event by another admin on a later page', async () => {
    const other = { ...actor, id: uuid(98), full_name: 'Otra Persona' };
    ledger();
    feed([{ ...recharge, actor: other, admin_id: other.id }, ...Array.from({ length: 19 }, (_, i) => event(undefined, undefined, i + 40)),
      { ...recharge, id: uuid(500) }]);
    await renderScreen(Audit);
    await flush();
    expect(row().textContent).toContain('Monto y sentido no disponibles');
    expect(row().textContent).not.toMatch(/CUP|TriciCoin/);
    await click('Página siguiente');
    await flush();
    expect(row().textContent).toContain('Movimiento vinculado');
    expect(row().textContent).toContain('+50 TriciCoin');
  });

  it('keeps a valid recharge when the dispute lookup on the same page never answers', async () => {
    vi.useFakeTimers();
    ledger();
    feed([refund, recharge]);
    backend.onPath('/rest/v1/ride_disputes', () => deferred().promise);
    await renderScreen(Audit);
    await advance(8100);
    expect(row().textContent).toContain('Monto y sentido no disponibles');
    expect(row().querySelector('button')?.textContent).toContain('Reintentar');
    expect(row(1).textContent).toContain('Movimiento vinculado');
    expect(row(1).textContent).toContain('+50 TriciCoin');
    expect(row(1).querySelector('button')).toBeNull();
  });

  it('expires a hung movement, retries independently and ignores late results on navigation', async () => {
    vi.useFakeTimers();
    const pending = deferred();
    ledger();
    feed([recharge]);
    backend.onPath('/rest/v1/ledger_transactions', () => pending.promise);
    await renderScreen(Audit);
    await advance(8100);
    expect(row().textContent).toContain('Monto y sentido no disponibles');
    ledger();
    await press(row().querySelector('button')!);
    await flush();
    expect(row().textContent).toContain('+50 TriciCoin');
    expect(calls()).toHaveLength(1);
    const later = deferred();
    backend.onPath('/rest/v1/ledger_transactions', () => later.promise);
    await click('Fecha');
    expect(calls('ledger_transactions')).toHaveLength(3);
    feed([event()]);
    await click('Fecha');
    later.resolve(json([ledger().topup]));
    pending.resolve(json([]));
    await flush();
    expect(row().textContent).not.toMatch(/CUP|TriciCoin/);
  });

  it('cancels the account lookup after a role change even when the same event reappears', async () => {
    const old = deferred();
    const { topup } = ledger();
    feed([recharge]);
    backend.onPath('/rest/v1/ledger_transactions', () => old.promise);
    await renderScreen(RoleSwitch);
    expect(calls('ledger_transactions')).toHaveLength(1);
    ledger().topup.status = 'pending';
    await click('super_admin');
    await flush();
    expect(row().textContent).toContain('Monto y sentido no disponibles');
    const reads = calls('wallet_accounts').length;
    old.resolve(json([topup]));
    await flush();
    expect(calls('wallet_accounts')).toHaveLength(reads);
    expect(row().textContent).not.toContain('Movimiento vinculado');
    await click('marketing');
    expect(row()).toBeUndefined();
  });
});

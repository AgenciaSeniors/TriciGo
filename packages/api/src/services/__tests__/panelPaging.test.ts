import { beforeEach, expect, it, vi } from 'vitest';
import { panelReadService as panel } from '../panel-read.service';
import { adminService as admin } from '../admin.service';
import { createMockQueryChain } from './helpers/mockSupabase';
import { escapeLikePattern, postgrestQuote } from '../_search';
import type { PaymentMethod } from '@tricigo/types';

const from = vi.hoisted(() => vi.fn());
vi.mock('../../client', () => ({ getSupabaseClient: () => ({ from }) }));
beforeEach(() => { from.mockReset(); });

function response(data: unknown[] = [], count: unknown = null, error: unknown = null) {
  const result = { data, count, error };
  const chain = createMockQueryChain(result);
  chain.abortSignal = vi.fn(() => chain);
  from.mockReturnValueOnce(chain);
  return chain;
}

const head = { count: 'exact', head: true };
const options = { page: 1, pageSize: 20 };
function contract(
  table: string,
  page: (input: typeof options & { sort?: { columnId: string; direction: 'asc' } }) => Promise<{ rows: unknown[]; hasMore: boolean; total: number | null }>,
  total: (signal?: AbortSignal) => Promise<number | null>,
  key = 'created_at',
  select = '*',
  countSelect = 'id',
) {
  it.each([[0, 20, 20], [1, 20, 21], [0, 50, 51], [1, 50, 50], [1, 100, 101]])(
    table + ' page %i size %i with %i received',
    async (index, size, length) => {
      const chain = response(Array.from({ length }, (_, id) => ({ id })));
      const result = await page({ page: index, pageSize: size });
      expect(from).toHaveBeenCalledWith(table);
      expect(chain.select).toHaveBeenCalledWith(select);
      expect(chain.order.mock.calls).toEqual([
        [key, { ascending: key === 'service_type', nullsFirst: false }],
        ['id', { ascending: true }],
      ]);
      expect(chain.range).toHaveBeenCalledWith(index * size, (index + 1) * size);
      expect(result.rows).toHaveLength(size);
      expect(result.hasMore).toBe(length > size);
      expect(result.total).toBeNull();
    },
  );
  it(table + ' normalizes a bad page, size and order', async () => {
    const chain = response();
    await page({ page: -1, pageSize: 111, sort: { columnId: 'unknown', direction: 'asc' } });
    expect(chain.order.mock.calls[0]).toEqual([key, { ascending: key === 'service_type', nullsFirst: false }]);
    expect(chain.range).toHaveBeenCalledWith(0, table === 'wallet_receipts' ? 50 : 20);
  });
  it(table + ' counts only matching parents and preserves zero', async () => {
    const chain = response([], 0);
    const signal = new AbortController().signal;
    expect(await total(signal)).toBe(0);
    expect(from).toHaveBeenCalledWith(table);
    expect(chain.select).toHaveBeenCalledWith(countSelect, head);
    expect(chain.abortSignal).toHaveBeenCalledWith(signal);
    expect(chain.range).not.toHaveBeenCalled();
    expect(chain.order).not.toHaveBeenCalled();
  });
}

contract('panel_rides', input => panel.getRidesPage(input), (signal) => panel.getRidesTotal({}, signal));

it.each([null, -1, 0.7, NaN, '3', Infinity])('treats malformed count %s as unknown', async count => {
  response([], count);
  expect(await panel.getRidesTotal({})).toBeNull();
});

it('isolates denied, rejected and aborted metadata from rows', async () => {
  response([], 4, { message: 'denied' });
  expect(await panel.getRidesTotal({})).toBeNull();
  from.mockImplementationOnce(() => { throw new Error('offline'); });
  expect(await panel.getRidesTotal({})).toBeNull();
  const controller = new AbortController();
  controller.abort();
  response([], 4);
  expect(await panel.getRidesTotal({}, controller.signal)).toBeNull();
});

it('applies identical Havana dates, ride code and advanced filters before ordering', async () => {
  const filters = { search: '#abcdef12', status: 'completed', rideMode: 'cargo' as const, cityId: 'city',
    dateFrom: '2026-01-10', dateTo: '2026-01-10', serviceType: 'auto', paymentMethod: 'cash' };
  const rows = response();
  const count = response([], 1);
  await panel.getRidesPage({ ...options, filters, sort: { columnId: 'estimated_fare_cup', direction: 'asc' } });
  await panel.getRidesTotal(filters);
  expect(rows.order.mock.calls[0]).toEqual(['estimated_fare_cup', { ascending: true, nullsFirst: false }]);
  for (const q of [rows, count]) {
    expect(q.eq.mock.calls).toEqual([['status', 'completed'], ['service_type', 'auto'], ['ride_mode', 'cargo'], ['payment_method', 'cash'], ['city_id', 'city']]);
    expect(q.gte).toHaveBeenCalledWith('created_at', '2026-01-10T05:00:00.000Z');
    expect(q.lt).toHaveBeenCalledWith('created_at', '2026-01-11T05:00:00.000Z');
    expect(q.gte).toHaveBeenCalledWith('id', 'abcdef12-0000-0000-0000-000000000000');
  }
  const address = response();
  await panel.getRidesTotal({ search: 'A%' });
  expect(address.or.mock.calls[0]![0]).toMatch(/^pickup_address\.ilike\."%A\\\\%%",dropoff_address\.ilike\."%A\\\\%%",/);
});

contract('users', input => admin.getUsersPage(input), signal => admin.getUsersTotal({}, signal));
contract('panel_driver_profiles', input => panel.getDriversPage(input), signal => panel.getDriversTotal({}, signal));

it('shares active, role, escaped search and date filters between user rows and total', async () => {
  const filters = { role: 'driver', isActive: false, search: 'A_', dateFrom: '2026-01-01', dateTo: '2026-01-02' };
  const rows = response();
  const count = response([], 2);
  await admin.getUsersPage({ ...options, filters });
  await admin.getUsersTotal(filters);
  for (const query of [rows, count]) {
    expect(query.eq.mock.calls).toEqual([['role', 'driver'], ['is_active', false]]);
    expect(query.or.mock.calls[0]![0]).toMatch(/^full_name\.ilike\."%A\\\\_%",phone\.ilike\."%A\\\\_%",and\(email\.ilike/);
    expect(query.gte).toHaveBeenCalledWith('created_at', '2026-01-01T05:00:00.000Z');
    expect(query.lt).toHaveBeenCalledWith('created_at', '2026-01-03T05:00:00.000Z');
  }
});

it('intersects driver counts with the same flat view filters and heartbeat cutoff', async () => {
  const filters = { connection: 'online', trips: 'some', status: 'approved', registered: 'last_7d',
    search: '555 1212', ratingMin: 4, province: 'la_habana', vehicleType: 'auto' } as const;
  const now = Date.parse('2026-01-10T12:00:00Z');
  const queries = [response(), response(), response(), response()];
  await panel.getDriversPage({ ...options, filters, now });
  await panel.getDriversTotal(filters, undefined, now);
  await panel.getDriversTotal(filters, undefined, now, 'pending');
  await panel.getDriversTotal(filters, undefined, now, 'online');
  expect(queries[2]!.eq).toHaveBeenCalledWith('status', 'under_review');
  for (const q of queries) {
    expect(q.eq).toHaveBeenCalledWith('status', 'approved');
    expect(q.eq).toHaveBeenCalledWith('province', 'la_habana');
    expect(q.eq).toHaveBeenCalledWith('vehicle_type', 'auto');
    expect(q.ilike).toHaveBeenCalledWith('phone', '%5551212%');
    expect(q.gt).toHaveBeenCalledWith('total_rides_completed', 0);
    expect(q.gte.mock.calls).toEqual([['rating_avg', 4], ['last_heartbeat_at', '2026-01-10T11:57:00.000Z'], ['created_at', '2026-01-03T12:00:00.000Z']]);
  }
});

it('keeps notification and legacy ride lookups as arrays without counts alongside paged reads', async () => {
  const queries = [response(), response(), response()];
  expect(await admin.getUsers(1, 5)).toEqual([]);
  expect(await admin.getRides({}, 1, 5)).toEqual([]);
  expect(await panel.getRides({}, 1, 5)).toEqual([]);
  for (const q of queries) {
    expect(q.range).toHaveBeenCalledWith(5, 9);
    expect(q.select.mock.calls[0]).toHaveLength(1);
  }
  expect(from).toHaveBeenCalledTimes(3);
  response([], 9);
  expect(await admin.getUsersTotal({})).toBe(9);
});

contract('wallet_transfers', input => admin.getGiftsPage(input), signal => admin.getGiftsTotal({}, signal),
  'created_at', expect.stringMatching(/from_user:users!wallet_transfers_from_user_id_fkey.*to_user:users!wallet_transfers_to_user_id_fkey/));
contract('wallet_receipts', input => admin.getReceiptsPage(input), signal => admin.getReceiptsTotal({}, signal),
  'created_at', expect.stringContaining('user:users!wallet_receipts_user_id_fkey'));

it.each(['all', 'gift', 'reversed'] as const)('uses the same %s transfer scope for rows and counts', async tab => {
  const rows = response();
  const count = response([], 0);
  await admin.getGiftsPage({ ...options, filters: { tab } });
  await admin.getGiftsTotal({ tab });
  for (const q of [rows, count]) {
    expect(q.eq.mock.calls).toEqual(tab === 'gift' ? [['kind', 'gift']] : []);
    expect(q.is.mock.calls).toEqual(tab === 'gift' ? [['reversed_at', null]] : []);
    expect(q.or.mock.calls).toEqual(tab === 'reversed' ? [['reversed_at.not.is.null,kind.eq.gift_reversal']] : []);
  }
});

const receipt = { usd_charged: '0.10', tc_credited: 0.2 };

it('quotes receipt search on every read, including the bounded, exact sum GET', async () => {
  const filters = { search: 'A%_,(")' };
  const rows = response();
  const count = response([], 1);
  const pdf = response([], 1);
  const sum = response([receipt, { usd_charged: '0.20', tc_credited: 0.1 }], 2);
  await admin.getReceiptsPage({ ...options, filters });
  await admin.getReceiptsTotal(filters);
  await admin.getReceiptPdfTotal(filters);
  expect(await admin.getReceiptSums(filters)).toEqual({ usd: 0.3, tc: 0.3 });
  expect(from).toHaveBeenCalledTimes(4);
  const value = String.raw`"%A\\%\\_,(\")%"`;
  for (const q of [rows, count, pdf, sum]) {
    expect(q.or).toHaveBeenCalledWith('receipt_no.ilike.' + value + ',stripe_payment_intent_id.ilike.' + value);
  }
  expect(pdf.select).toHaveBeenCalledWith('id', head);
  expect(pdf.not).toHaveBeenCalledWith('pdf_storage_path', 'is', null);
  // TG-143: the sums leave out test accounts.
  expect(sum.select).toHaveBeenCalledWith('usd_charged,tc_credited,user:users!wallet_receipts_user_id_fkey!inner(is_test)', { count: 'exact' });
  expect(sum.eq).toHaveBeenCalledWith('user.is_test', false);
  expect(sum.range).toHaveBeenCalledWith(0, 999);
});

it.each([
  [0, 0, { usd: 0, tc: 0 }], [1000, 1000, { usd: 100, tc: 200 }],
  [1000, 1001, null], [1001, 1001, null], [2, 3, null], [3, 2, null], [1, null, null],
] as const)('validates %i receipt rows only against their own count %s', async (length, count, expected) => {
  response([], length);
  response(Array.from({ length }, () => receipt), count);
  expect(await admin.getReceiptsTotal({})).toBe(length);
  expect(await admin.getReceiptSums({})).toEqual(expected);
});

it('does not report zero for a failed or malformed sum', async () => {
  response([], 0, { message: 'unavailable' });
  expect(await admin.getReceiptSums({})).toBeNull();
  response([{ ...receipt, tc_credited: null }], 1);
  expect(await admin.getReceiptSums({})).toBeNull();
});

const requester = 'users!wallet_recharge_requests_user_id_fkey!inner(full_name)';
contract('wallet_recharge_requests', input => admin.getPendingRechargesPage(input),
  signal => admin.getPendingRechargesTotal({}, signal), 'created_at', '*, ' + requester, 'id, ' + requester);
const ledgerOwners = '*, ledger_entries!ledger_entries_transaction_id_fkey(amount, account:wallet_accounts!ledger_entries_account_id_fkey(user_id, owner:users!wallet_accounts_user_id_fkey(full_name, phone, email)))';
contract('ledger_transactions', input => admin.getAdminTransactionsPage(input),
  signal => admin.getAdminTransactionsTotal({}, signal), 'created_at', ledgerOwners);

it('limits both requester reads to pending and orders by amount', async () => {
  const rows = response([{ users: { full_name: 'Sample' } }]);
  const count = response([], 1);
  const result = await admin.getPendingRechargesPage({ ...options, sort: { columnId: 'amount', direction: 'asc' } });
  await admin.getPendingRechargesTotal({});
  expect(result.rows[0]?.user_name).toBe('Sample');
  expect(rows.order.mock.calls[0][0]).toBe('amount');
  for (const q of [rows, count]) expect(q.eq).toHaveBeenCalledWith('status', 'pending');
});

it('counts ledger parents with the same filters and preserves all positive entry legs', async () => {
  const filters = { type: 'recharge', status: 'posted', dateFrom: '2026-01-01', dateTo: '2026-01-03',
    reference: '00000000-0000-4000-8000-000000000001' } as const;
  const owner = { user_id: 'u1', owner: { full_name: 'Sample', phone: null, email: null } };
  const rows = response([{ ledger_entries: [{ amount: -300, account: owner }, { amount: 220 }, { amount: '80', account: owner }] }]);
  const count = response([], 1);
  const page = await admin.getAdminTransactionsPage({ ...options, filters, sort: { columnId: 'amount', direction: 'asc' } });
  // The page keeps each wallet owner once, as the ledger page shows them (TG-145 part A).
  expect(page.rows).toEqual([{ amount: 300, participants: [owner] }]);
  expect(rows.order.mock.calls[0][0]).toBe('created_at');
  expect(await admin.getAdminTransactionsTotal(filters)).toBe(1);
  for (const q of [rows, count]) {
    expect(q.eq.mock.calls).toEqual([['type', 'recharge'], ['status', 'posted'], ['reference_id', filters.reference]]);
    expect(q.gte).toHaveBeenCalledWith('created_at', '2026-01-01T05:00:00.000Z');
    expect(q.lt).toHaveBeenCalledWith('created_at', '2026-01-04T05:00:00.000Z');
  }
});

it('does not send an invalid reference to either endpoint', async () => {
  const filters = { reference: 'bad' };
  await expect(admin.getAdminTransactionsPage({ ...options, filters })).rejects.toThrow();
  expect(await admin.getAdminTransactionsTotal(filters)).toBeNull();
  expect(from).not.toHaveBeenCalled();
});

// ---- TG-145 C: team tab, email search, ride party search and filters -------------------------

const quoted = (text: string) => postgrestQuote(`%${escapeLikePattern(text)}%`);
const GUARD = String.raw`"^[[:space:]]*phone_[0-9]+@tricigo[.]app[[:space:]]*$"`;

it('maps the Team tab to the four panel roles on rows and count, never as a role value', async () => {
  const rows = response();
  const count = response([], 4);
  await admin.getUsersPage({ ...options, filters: { role: 'team', isActive: false } });
  await admin.getUsersTotal({ role: 'team', isActive: false });
  for (const q of [rows, count]) {
    expect(q.in.mock.calls).toEqual([['role', ['admin', 'super_admin', 'marketing', 'operator']]]);
    expect(q.eq.mock.calls).toEqual([['is_active', false]]);
  }
});

it('searches name, phone and real email for the users list, skipping synthetic addresses', async () => {
  const rows = response([{ id: 'u1', email: ' PHONE_55550100@TRICIGO.APP ' }, { id: 'u2', email: 'n15+qa@example.invalid' }]);
  const count = response([], 2);
  const page = await admin.getUsersPage({ ...options, filters: { search: '  N15+QA@EXAMPLE.INVALID  ' } });
  await admin.getUsersTotal({ search: '  N15+QA@EXAMPLE.INVALID  ' });
  const v = quoted('N15+QA@EXAMPLE.INVALID');
  for (const q of [rows, count]) {
    expect(q.or.mock.calls).toEqual([[`full_name.ilike.${v},phone.ilike.${v},and(email.ilike.${v},email.not.imatch.${GUARD})`]]);
  }
  expect(page.rows.map(r => (r as { email: string | null }).email)).toEqual([null, 'n15+qa@example.invalid']);
});

it.each(['Pérez, Ana', 'el "Flaco"', 'A%_,(")', String.raw`C:\Uno`, 'Hotel (Nacional)', 'a.b'])(
  'quotes %s as one operand on users and rides', async text => {
    const users = response();
    const rides = response();
    await admin.getUsersTotal({ search: text });
    await panel.getRidesTotal({ search: text });
    const v = quoted(text);
    expect(users.or.mock.calls[0]![0]).toContain(`full_name.ilike.${v}`);
    expect(rides.or.mock.calls[0]![0]).toContain(`pickup_address.ilike.${v},dropoff_address.ilike.${v}`);
  },
);

it('decodes the T1 operand as in the receipt search', () => {
  expect(quoted('A%_,(")')).toBe(String.raw`"%A\\%\\_,(\")%"`);
});

it('reads a literal star as a regex substring and adds nothing for whitespace', async () => {
  const users = response();
  const rides = response();
  await admin.getUsersTotal({ search: 'a*b' });
  await panel.getRidesTotal({ search: '*' });
  expect(users.or.mock.calls[0]![0]).toContain(String.raw`full_name.imatch."a\\*b"`);
  expect(rides.or.mock.calls[0]![0]).toContain(String.raw`pickup_address.imatch."\\*"`);
  const blankUsers = response();
  const blankRides = response();
  await admin.getUsersTotal({ search: '   ' });
  await panel.getRidesTotal({ search: '   ' });
  expect(blankUsers.or).not.toHaveBeenCalled();
  expect(blankRides.or).not.toHaveBeenCalled();
  expect(from).toHaveBeenLastCalledWith('panel_rides');
});

it('keeps the notification picker on name and phone, quoted, as an array without count', async () => {
  const q = response([{ id: 'u' }]);
  expect(await admin.getUsers(1, 5, { search: 'A,b' })).toEqual([{ id: 'u' }]);
  const v = quoted('A,b');
  expect(q.or.mock.calls).toEqual([[`full_name.ilike.${v},phone.ilike.${v}`]]);
  expect(q.select.mock.calls).toEqual([['*']]);
  expect(q.range).toHaveBeenCalledWith(5, 9);
});

it('searches both parties of a ride through panel_ride_search with one OR on rows and count', async () => {
  const rows = response();
  const count = response([], 2);
  await panel.getRidesPage({ ...options, filters: { search: 'Luz' } });
  await panel.getRidesTotal({ search: 'Luz' });
  expect(from.mock.calls).toEqual([['panel_ride_search'], ['panel_ride_search']]);
  const v = quoted('Luz');
  const or = `pickup_address.ilike.${v},dropoff_address.ilike.${v},passenger_name.ilike.${v},driver_name.ilike.${v},passenger_phone.ilike.${v},driver_phone.ilike.${v}`;
  for (const q of [rows, count]) expect(q.or.mock.calls).toEqual([[or]]);
  const select = rows.select.mock.calls[0]![0] as string;
  expect(select.split(',')).toContain('actual_duration_s');
  for (const field of ['passenger_name', 'passenger_phone', 'driver_name', 'driver_phone', '*']) expect(select.split(',')).not.toContain(field);
  expect(count.select).toHaveBeenCalledWith('id', head);
});

it('reads a phone by its digits and a bare code as one more arm; #code keeps the plain range', async () => {
  const phone = response();
  await panel.getRidesTotal({ search: '+53 5555-0200' });
  const t = quoted('+53 5555-0200');
  const d = quoted('5355550200');
  expect(phone.or.mock.calls[0]![0]).toBe(
    `pickup_address.ilike.${t},dropoff_address.ilike.${t},passenger_name.ilike.${t},driver_name.ilike.${t},passenger_phone.ilike.${d},driver_phone.ilike.${d}`);
  const bare = response();
  await panel.getRidesTotal({ search: '55550100' });
  expect(bare.or.mock.calls[0]![0]).toMatch(/,and\(id\.gte\.55550100-0000-0000-0000-000000000000,id\.lte\.55550100-ffff-ffff-ffff-ffffffffffff\)$/);
  expect(bare.gte).not.toHaveBeenCalled();
  const code = response();
  await panel.getRidesTotal({ search: ' #F1A2B3C4 ' });
  expect(from).toHaveBeenLastCalledWith('panel_rides');
  expect(code.or).not.toHaveBeenCalled();
  expect(code.gte).toHaveBeenCalledWith('id', 'f1a2b3c4-0000-0000-0000-000000000000');
  expect(code.lte).toHaveBeenCalledWith('id', 'f1a2b3c4-ffff-ffff-ffff-ffffffffffff');
});

it('keeps the outer filters with a search and groups Mensajería and card methods', async () => {
  const filters = { search: 'Luz', serviceType: 'mensajeria', rideMode: 'passenger' as const,
    paymentMethods: ['tropipay', 'stripe'] as PaymentMethod[], status: 'completed' };
  const rows = response();
  const count = response([], 0);
  await panel.getRidesPage({ ...options, filters });
  await panel.getRidesTotal(filters);
  for (const q of [rows, count]) {
    expect(q.or.mock.calls[0]).toEqual(['ride_mode.eq.cargo,service_type.eq.mensajeria']);
    expect(q.or).toHaveBeenCalledTimes(2);
    expect(q.eq.mock.calls).toEqual([['status', 'completed']]);
    expect(q.in.mock.calls).toEqual([['payment_method', ['tropipay', 'stripe']]]);
  }
  const moto = response();
  await panel.getRidesTotal({ serviceType: 'moto_standard', rideMode: 'cargo', paymentMethod: 'mixed' });
  expect(moto.eq.mock.calls).toEqual([['service_type', 'moto_standard'], ['ride_mode', 'cargo'], ['payment_method', 'mixed']]);
});

it('falls back to address and code search, marked limited, only when the search view is missing', async () => {
  const missing = { code: 'PGRST205', message: "Could not find the table 'public.panel_ride_search' in the schema cache" };
  const failed = response([], null, missing);
  const fallback = response([{ id: 'r1' }]);
  const page = await panel.getRidesPage({ ...options, filters: { search: 'Hotel', status: 'completed' } });
  expect(from.mock.calls).toEqual([['panel_ride_search'], ['panel_rides']]);
  expect(failed.or).toHaveBeenCalled();
  expect(fallback.or.mock.calls).toEqual([[`pickup_address.ilike.${quoted('Hotel')},dropoff_address.ilike.${quoted('Hotel')}`]]);
  expect(fallback.eq).toHaveBeenCalledWith('status', 'completed');
  expect(fallback.range).toHaveBeenCalledWith(20, 40);
  expect(page).toEqual({ rows: [{ id: 'r1' }], hasMore: false, total: null, limitedSearch: true });
  const empty = [response([], null, { code: '42P01', message: 'relation "public.panel_ride_search" does not exist' }), response()];
  expect((await panel.getRidesPage({ ...options, filters: { search: 'x' } })).limitedSearch).toBe(true);
  expect(empty[1]!.range).toHaveBeenCalled();
  response([], null, { code: '42501', message: 'permission denied' });
  await expect(panel.getRidesPage({ ...options, filters: { search: 'x' } })).rejects.toMatchObject({ code: '42501' });
  expect(from).toHaveBeenCalledTimes(5);
});

it('filters by the province of the pickup on rows and count, in the list and in a text search', async () => {
  const queries = [response(), response([], 3), response(), response([], 3)];
  await panel.getRidesPage({ ...options, filters: { province: 'CU-04' } });
  await panel.getRidesTotal({ province: 'CU-04' });
  await panel.getRidesPage({ ...options, filters: { province: 'unknown', search: 'Luz', tests: 'hide' } });
  await panel.getRidesTotal({ province: 'unknown', search: 'Luz', tests: 'hide' });
  expect(from.mock.calls.flat()).toEqual(['panel_rides', 'panel_rides', 'panel_ride_search', 'panel_ride_search']);
  for (const q of queries.slice(0, 2)) expect(q.eq.mock.calls).toEqual([['pickup_province', 'CU-04']]);
  for (const q of queries.slice(2)) expect(q.eq.mock.calls).toEqual([['customer_is_test', false], ['pickup_province', 'unknown']]);
  expect((queries[2]!.select.mock.calls[0]![0] as string).split(',')).toContain('pickup_province');
  const all = response();
  await panel.getRidesPage({ ...options, filters: { province: '' } });
  expect(all.eq).not.toHaveBeenCalled();
});

it('before 00880 a search still answers, without the province, and filtering by it is an error and not an empty list', async () => {
  const missing = { code: '42703', message: 'column panel_ride_search.pickup_province does not exist' };
  response([], null, missing);
  const again = response([{ id: 'r1' }]);
  expect((await panel.getRidesPage({ ...options, filters: { search: 'Luz' } })).rows).toEqual([{ id: 'r1' }]);
  const columns = (again.select.mock.calls[0]![0] as string).split(',');
  expect(columns).not.toContain('pickup_province');
  expect(columns).toContain('customer_is_test');
  response([], null, missing);
  await expect(panel.getRidesPage({ ...options, filters: { search: 'Luz', province: 'CU-04' } })).rejects.toMatchObject({ code: '42703' });
  expect(from).toHaveBeenCalledTimes(3);
});

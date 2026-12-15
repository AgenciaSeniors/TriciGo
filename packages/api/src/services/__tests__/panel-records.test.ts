import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Reply { data: unknown; error: unknown; count?: number | null }
interface Query { table: string; ops: Array<[string, unknown[]]> }
const calls: Query[] = [];
const answers = new Map<string, Reply[]>();
function from(table: string) {
  const query: Query = { table, ops: [] }; calls.push(query);
  const reply = answers.get(table)?.shift() ?? { data: [], error: null };
  const chain: Record<string, unknown> = {};
  for (const name of ['select', 'eq', 'in', 'or', 'order', 'limit', 'range', 'single', 'maybeSingle']) {
    chain[name] = (...args: unknown[]) => { query.ops.push([name, args]); return chain; };
  }
  chain.then = (resolve: (value: unknown) => unknown, reject: (value: unknown) => unknown) => Promise.resolve(reply).then(resolve, reject);
  return chain;
}
vi.mock('../../client', () => ({ getSupabaseClient: () => ({ from }) }));
import { adminService } from '../admin.service';
import { panelReadService } from '../panel-read.service';
function reply(table: string, data: unknown, count?: number | null, error: unknown = null) {
  const queue = answers.get(table) ?? []; queue.push({ data, error, count }); answers.set(table, queue);
}
beforeEach(() => { calls.length = 0; answers.clear(); });

describe('record summaries', () => {
  it('uses three exact HEAD counts and never adds a bounded lifetime spend', async () => {
    reply('users', { id: 'u' });
    reply('panel_rides', null, 2400); reply('panel_rides', null, 2200); reply('panel_rides', null, 100);
    expect(await panelReadService.getUserDetail('u')).toMatchObject({ ridesAsCustomer: 2400, completedAsCustomer: 2200, canceledAsCustomer: 100, totalSpentCup: null });
    const counts = calls.filter(q => q.table === 'panel_rides');
    expect(counts).toHaveLength(3);
    counts.forEach(q => expect(q.ops).toEqual(expect.arrayContaining([['select', ['id', { count: 'exact', head: true }]], ['eq', ['customer_id', 'u']]])));
    expect(counts[1]!.ops).toContainEqual(['eq', ['status', 'completed']]);
    expect(counts[2]!.ops).toContainEqual(['eq', ['status', 'canceled']]);
  });
  it('keeps the user and independent counts after a count fails or is absent', async () => {
    reply('users', { id: 'u' }); reply('panel_rides', null, null, new Error('denied'));
    reply('panel_rides', null, 12); reply('panel_rides', null);
    expect(await panelReadService.getUserDetail('u')).toMatchObject({ user: { id: 'u' }, ridesAsCustomer: null, completedAsCustomer: 12, canceledAsCustomer: null });
  });
  it('removes the full user reader monetary slice', async () => {
    reply('users', { id: 'u', role: 'customer' });
    expect(await adminService.getUserDetail('u')).toMatchObject({ totalSpentCup: null });
    expect(calls.some(q => q.table === 'rides')).toBe(false);
  });
  it.each(['panel_driver_documents', 'driver_score_events', 'panel_driver_churn_risk'])('keeps a marketing driver after %s fails', async (table) => {
    reply('panel_driver_profiles', { id: 'd', user_id: 'u' }); reply(table, null, null, new Error('denied'));
    const result = await panelReadService.getDriverDetail('d');
    expect(result?.profile.id).toBe('d');
    expect(result).toMatchObject({ [table === 'panel_driver_documents' ? 'documentsUnavailable' : table === 'driver_score_events' ? 'scoreEventsUnavailable' : 'churnUnavailable']: true });
  });
  it('flags incomplete document populations and orders reuploads deterministically', async () => {
    reply('panel_driver_profiles', { id: 'd', user_id: 'u' });
    reply('panel_driver_documents', [{ id: 'new', document_type: 'selfie' }, { id: 'old', document_type: 'selfie' }, { id: 'extra', document_type: 'operating_license' }], 104);
    const result = await panelReadService.getDriverDetail('d');
    expect(result?.documents.map(d => d.id)).toEqual(['new', 'extra']);
    expect(result).toMatchObject({ documentsIncomplete: true });
    expect(calls.find(q => q.table === 'panel_driver_documents')?.ops).toEqual(expect.arrayContaining([['select', ['*', { count: 'exact' }]], ['order', ['uploaded_at', { ascending: false }]], ['order', ['id', { ascending: false }]]]));
  });
  it.each([true, false])('keeps a ride after a transition failure, full = %s', async full => {
    reply(full ? 'rides' : 'panel_rides', { id: 'r', customer_id: 'u', driver_id: null, pickup_location: 'POINT(-82 23)', dropoff_location: null });
    reply('ride_transitions', null, null, new Error('denied'));
    const result = full ? await adminService.getRideDetail('r') : await panelReadService.getRideDetail('r');
    expect(result).toMatchObject({ ride: { id: 'r' }, transitionsUnavailable: true, transitions: [] });
    if (full) expect(result).toMatchObject({ mapPoints: { pickup: { latitude: 23, longitude: -82 }, dropoff: null } });
  });
});

describe('scoped record histories', () => {
  it.each(['user', 'driver'] as const)('pages %s rides on the safe view with stable order', async kind => {
    const read = kind === 'user' ? panelReadService.getRecentRidesForUser : panelReadService.getRecentRidesForDriver;
    await read('subject', 0); await read('subject', 1);
    expect(calls.map(q => q.table)).toEqual(['panel_rides', 'panel_rides']);
    expect(calls[0]!.ops).toEqual([
      ['select', ['id,created_at,status,customer_id,driver_id,service_type,ride_mode,pickup_address,dropoff_address']],
      ['eq', [kind === 'user' ? 'customer_id' : 'driver_id', 'subject']],
      ['order', ['created_at', { ascending: false }]], ['order', ['id', { ascending: false }]], ['range', [0, 19]],
    ]);
    expect(calls[1]!.ops).toContainEqual(['range', [20, 39]]);
  });
  it('reads latest completion with nulls last, independently of churn or history', async () => {
    reply('panel_rides', { id: 'old', completed_at: '2024-01-01' });
    expect(await panelReadService.getLastCompletedRideForDriver('d')).toEqual({ id: 'old', completed_at: '2024-01-01' });
    expect(calls[0]!.ops).toEqual([
      ['select', ['id,completed_at']], ['eq', ['driver_id', 'd']], ['eq', ['status', 'completed']],
      ['order', ['completed_at', { ascending: false, nullsFirst: false }]], ['order', ['id', { ascending: false }]],
      ['limit', [1]], ['maybeSingle', []],
    ]);
  });
  it('uses the recipient account and preserves signed entries and a hidden transaction', async () => {
    reply('wallet_accounts', { id: 'recipient-wallet', account_type: 'tricicoin' });
    const entries = [{ id: 'debit', amount: -70, balance_after: 30, transaction: null }, { id: 'staff-credit', amount: 10, balance_after: 40, transaction: { created_by: 'staff' } }];
    reply('ledger_entries', entries);
    expect(await adminService.getRecordWalletEntries('recipient', 'tricicoin', 1)).toMatchObject({ entries, account: { id: 'recipient-wallet' } });
    expect(calls[0]!.ops).toEqual([['select', ['id,account_type']], ['eq', ['user_id', 'recipient']], ['eq', ['account_type', 'tricicoin']], ['maybeSingle', []]]);
    expect(calls[1]!.ops).toEqual([
      ['select', ['id,account_id,transaction_id,amount,balance_after,created_at,transaction:ledger_transactions!ledger_entries_transaction_id_fkey(id,type,status,reference_type,reference_id,description,created_at)']],
      ['eq', ['account_id', 'recipient-wallet']], ['order', ['created_at', { ascending: false }]], ['order', ['id', { ascending: false }]], ['range', [20, 39]],
    ]);
  });
  it('distinguishes an absent account from a failed lookup', async () => {
    reply('wallet_accounts', null);
    expect(await adminService.getRecordWalletEntries('u', 'customer_cash')).toEqual({ account: null, entries: [] });
    expect(calls).toHaveLength(1);
    reply('wallet_accounts', null, null, new Error('wallet denied'));
    await expect(adminService.getRecordWalletEntries('u', 'customer_cash')).rejects.toThrow('wallet denied');
  });
  it('propagates entry errors so a card cannot claim an empty wallet', async () => {
    reply('wallet_accounts', { id: 'w', account_type: 'customer_cash' });
    reply('ledger_entries', null, null, new Error('entries denied'));
    await expect(adminService.getRecordWalletEntries('u', 'customer_cash')).rejects.toThrow('entries denied');
  });
});

import { locationService } from '../location.service';
describe('bounded current-driver track', () => {
  const point = { id: 'p', driver_id: 'd', location: 'POINT(-82 23)', recorded_at: '2026-12-01' };
  it('pages 500 points, filters current driver and breaks at invalid fixes', async () => {
    reply('ride_location_events', Array.from({ length: 500 }, () => point));
    reply('ride_location_events', [{ ...point, location: 'invalid' }, { ...point, location: { type: 'Point', coordinates: [-81, 22] } }]);
    const track = await locationService.getRideTrack('r', 'd');
    expect(track.partial).toBe(false);
    expect(track.segments.map(s => s.length)).toEqual([500, 1]);
    expect(track.segments[1]).toEqual([{ latitude: 22, longitude: -81 }]);
    expect(calls[0]!.ops).toEqual([['select', ['id,driver_id,location,recorded_at']], ['eq', ['ride_id', 'r']], ['eq', ['driver_id', 'd']], ['order', ['recorded_at', { ascending: true }]], ['order', ['id', { ascending: true }]], ['range', [0, 499]]]);
    expect(calls[1]!.ops).toContainEqual(['range', [500, 999]]);
  });
  it('does not filter a null driver and distinguishes empty tracks', async () => {
    expect(await locationService.getRideTrack('r', null)).toEqual({ segments: [], partial: false });
    expect(calls[0]!.ops.filter(([op]) => op === 'eq')).toEqual([['eq', ['ride_id', 'r']]]);
  });
  it('marks a 5000-row ceiling partial even with invalid points', async () => {
    for (let i = 0; i < 10; i++) reply('ride_location_events', Array.from({ length: 500 }, () => ({ ...point, location: null })));
    expect(await locationService.getRideTrack('r', 'd')).toEqual({ segments: [], partial: true });
    expect(calls).toHaveLength(10);
  });
  it('rejects the whole track when a continuation fails', async () => {
    reply('ride_location_events', Array.from({ length: 500 }, () => point));
    reply('ride_location_events', null, null, new Error('page failed'));
    await expect(locationService.getRideTrack('r', 'd')).rejects.toThrow('page failed');
  });
});

it('uses a public account id for full driver score events and flags incomplete documents', async () => {
  reply('driver_profiles', { id: 'profile', user_id: 'account', users: { wallet_accounts: [] } });
  reply('driver_documents', [{ id: 'latest', document_type: 'selfie' }, { id: 'old', document_type: 'selfie' }], 150);
  reply('driver_score_events', null, null, new Error('denied'));
  expect(await adminService.getDriverDetail('profile')).toMatchObject({ documents: [{ id: 'latest' }], documentsIncomplete: true, scoreEventsUnavailable: true });
  expect(calls.find(q => q.table === 'driver_score_events')?.ops).toContainEqual(['eq', ['driver_id', 'account']]);
  expect(calls.find(q => q.table === 'driver_documents')?.ops).toEqual(expect.arrayContaining([['select', ['*', { count: 'exact' }]], ['order', ['id', { ascending: false }]]]));
});
it('distinguishes no churn row from a failed full churn read', async () => {
  reply('driver_churn_risk', null); expect(await adminService.getDriverChurnRisk('d')).toBeNull();
  reply('driver_churn_risk', null, null, new Error('denied'));
  await expect(adminService.getDriverChurnRisk('d')).rejects.toThrow('denied');
});
it('starts ledger history at rows 0 through 19 without a monetary reduction', async () => {
  reply('wallet_accounts', { id: 'w', account_type: 'customer_cash' }); reply('ledger_entries', []);
  expect(await adminService.getRecordWalletEntries('u', 'customer_cash')).toEqual({ account: { id: 'w', account_type: 'customer_cash' }, entries: [] });
  expect(calls[1]!.ops).toContainEqual(['range', [0, 19]]);
});

import { parsePostgisPoint } from '../_postgis-point';
it.each([[null, null], ['', ''], [false, true], ['-82', '23']])('does not invent a location from nonnumeric GeoJSON coordinates %j', (...coordinates) => {
  expect(parsePostgisPoint({ type: 'Point', coordinates })).toBeNull();
});

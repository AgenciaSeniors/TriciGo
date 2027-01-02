import { beforeEach, describe, expect, it, vi } from 'vitest';
import { havanaDayRangeUtc } from '@tricigo/utils';

/** What postgrest-js answers when single() or maybeSingle() cannot pick one row. */
const PGRST116 = { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' };

/**
 * A query chain that records every call and resolves to the next queued result (an unqueued call
 * finds no rows). Like supabase-js, single() and maybeSingle() turn a list of rows into one row:
 * maybeSingle() gives null for no rows, single() an error; both give an error for 2+ rows.
 */
const calls: Array<{ table: string; ops: Array<[string, unknown[]]> }> = [];
const results: Array<{ data: unknown; error: unknown; count?: number | null }> = [];
function chain(table: string) {
  const entry = { table, ops: [] as Array<[string, unknown[]]> };
  calls.push(entry);
  const queued = results.shift() ?? { data: [], error: null };
  const proxy: Record<string, unknown> = {};
  for (const op of ['select', 'eq', 'in', 'gt', 'gte', 'lt', 'lte', 'or', 'ilike', 'order', 'range', 'limit', 'maybeSingle', 'single']) {
    proxy[op] = (...args: unknown[]) => {
      entry.ops.push([op, args]);
      return proxy;
    };
  }
  const settle = () => {
    const mode = entry.ops.some(([op]) => op === 'single') ? 'single'
      : entry.ops.some(([op]) => op === 'maybeSingle') ? 'maybeSingle' : null;
    if (!mode || queued.error || !Array.isArray(queued.data)) return queued;
    const rows = queued.data;
    if (rows.length === 1) return { data: rows[0], error: null };
    if (rows.length === 0 && mode === 'maybeSingle') return { data: null, error: null };
    return { data: null, error: PGRST116 };
  };
  proxy.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve(settle()).then(resolve, reject);
  return proxy;
}
/** The error PostgREST gives for an id that is not a uuid. */
const BAD_UUID = { code: '22P02', message: 'invalid input syntax for type uuid: "abc"' };
const mockRpc = vi.fn();
vi.mock('../../client', () => ({
  getSupabaseClient: () => ({ from: (t: string) => chain(t), rpc: mockRpc }),
}));

import { panelReadService, parseProductFailures } from '../panel-read.service';
import { driverSearch, postgrestQuote } from '../_search';

beforeEach(() => {
  calls.length = 0;
  results.length = 0;
  mockRpc.mockReset();
});

describe('panelReadService.getRides', () => {
  it('reads panel_rides with the same filters as the admin list', async () => {
    results.push({ data: [{ id: 'r1' }], error: null });
    const rows = await panelReadService.getRides({ status: 'canceled', search: 'F1A2B3C4', rideMode: 'cargo' }, 1, 20);
    expect(rows).toEqual([{ id: 'r1' }]);
    expect(calls[0]!.table).toBe('panel_rides');
    expect(calls[0]!.ops).toEqual(expect.arrayContaining([
      ['range', [20, 39]],
      ['eq', ['status', 'canceled']],
      ['eq', ['ride_mode', 'cargo']],
      ['gte', ['id', 'f1a2b3c4-0000-0000-0000-000000000000']],
      ['lte', ['id', 'f1a2b3c4-ffff-ffff-ffff-ffffffffffff']],
    ]));
    // The home reads this every 30 seconds and does not show the province: the base must not work it out.
    const columns = (calls[0]!.ops.find(([op]) => op === 'select')![1][0] as string).split(',');
    expect(columns).toContain('pickup_address');
    expect(columns).toContain('customer_is_test');
    expect(columns).not.toContain('pickup_province');
  });

  it('searches addresses when the text is not a ride code, escaping LIKE characters', async () => {
    results.push({ data: [], error: null });
    await panelReadService.getRides({ search: 'Calle 23_%' });
    expect(calls[0]!.ops).toContainEqual(['or', [String.raw`pickup_address.ilike."%Calle 23\\_\\%%",dropoff_address.ilike."%Calle 23\\_\\%%"`]]);
  });

  it('finds a ride code by its id range alone, with no address filter', async () => {
    await panelReadService.getRides({ search: ' #F1A2B3C4 ' });
    expect(calls[0]!.ops).toContainEqual(['gte', ['id', 'f1a2b3c4-0000-0000-0000-000000000000']]);
    expect(calls[0]!.ops.some(([op]) => op === 'or')).toBe(false);
  });

  it('reads the date inputs as Havana calendar days', async () => {
    await panelReadService.getRides({ dateFrom: '2026-07-10', dateTo: '2026-07-12' });
    const from = havanaDayRangeUtc('2026-07-10').start.toISOString();
    const to = havanaDayRangeUtc('2026-07-12').end.toISOString();
    // July is Cuban summer time (UTC-4): a day starts at 04:00 UTC.
    expect([from, to]).toEqual(['2026-07-10T04:00:00.000Z', '2026-07-13T04:00:00.000Z']);
    expect(calls[0]!.ops).toContainEqual(['gte', ['created_at', from]]);
    expect(calls[0]!.ops).toContainEqual(['lt', ['created_at', to]]);
  });

  it('throws the Supabase error', async () => {
    results.push({ data: null, error: new Error('boom') });
    await expect(panelReadService.getRides()).rejects.toThrow('boom');
  });
});

describe('panelReadService.getDrivers', () => {
  it('reads panel_driver_profiles and shapes rows like the admin list', async () => {
    results.push({
      data: [{ id: 'd1', full_name: 'Diego', phone: null, email: 'd@x.cu', vehicle_type: 'triciclo', plate_number: 'P1' },
             { id: 'd2', full_name: 'Sin auto', phone: '+535', email: null, vehicle_type: null, plate_number: null }],
      error: null,
    });
    const rows = await panelReadService.getDrivers(0, 20, { search: 'Die', vehicleType: 'triciclo', ratingMin: 4 });
    expect(calls[0]!.table).toBe('panel_driver_profiles');
    expect(calls[0]!.ops).toEqual(expect.arrayContaining([
      ['or', ['full_name.ilike."%Die%",plate_number.ilike."%Die%"']],
      ['eq', ['vehicle_type', 'triciclo']],
      ['gte', ['rating_avg', 4]],
    ]));
    expect(rows[0]!.users).toEqual({ full_name: 'Diego', phone: '', email: 'd@x.cu' });
    expect(rows[0]!.vehicles).toEqual([{ type: 'triciclo', plate_number: 'P1' }]);
    expect(rows[1]!.vehicles).toEqual([]);
  });

  it('does not filter by status for "all"', async () => {
    await panelReadService.getDrivers(0, 20, { status: 'all' });
    await panelReadService.getDrivers(0, 20, { status: 'approved' });
    expect(calls[0]!.ops.some(([op, args]) => op === 'eq' && args[0] === 'status')).toBe(false);
    expect(calls[1]!.ops).toContainEqual(['eq', ['status', 'approved']]);
  });

  it('searches by phone when the text is a phone number, in any way it is written', async () => {
    await panelReadService.getDrivers(0, 20, { search: '+53 5555-0100' });
    await panelReadService.getDrivers(0, 20, { search: '5555 0100' });
    expect(calls[0]!.ops).toContainEqual(['ilike', ['phone', '%5355550100%']]);
    expect(calls[1]!.ops).toContainEqual(['ilike', ['phone', '%55550100%']]);
    expect(calls[0]!.ops.some(([op]) => op === 'or')).toBe(false);
  });

  it('filters by province, connection, trips and sign-up date', async () => {
    const now = Date.parse('2026-11-27T20:00:00.000Z');
    vi.useFakeTimers();
    vi.setSystemTime(now);
    try {
      await panelReadService.getDrivers(0, 20, { province: 'la_habana', connection: 'online', trips: 'none', registered: 'last_7d' });
      await panelReadService.getDrivers(0, 20, { connection: 'active_7d', trips: 'some', registered: 'last_30d' });
      await panelReadService.getDrivers(0, 20, { connection: 'inactive_7d' });
    } finally {
      vi.useRealTimers();
    }
    const sevenDaysAgo = new Date(now - 7 * 86_400_000).toISOString();
    const thirtyDaysAgo = new Date(now - 30 * 86_400_000).toISOString();
    expect(calls[0]!.ops).toEqual(expect.arrayContaining([
      ['eq', ['province', 'la_habana']],
      ['eq', ['is_online', true]],
      ['gte', ['last_heartbeat_at', new Date(now - 3 * 60_000).toISOString()]],
      ['eq', ['total_rides_completed', 0]],
      ['gte', ['created_at', sevenDaysAgo]],
    ]));
    expect(calls[1]!.ops).toEqual(expect.arrayContaining([
      ['gte', ['last_heartbeat_at', sevenDaysAgo]],
      ['gt', ['total_rides_completed', 0]],
      ['gte', ['created_at', thirtyDaysAgo]],
    ]));
    expect(calls[2]!.ops).toContainEqual(['lt', ['last_heartbeat_at', sevenDaysAgo]]);
  });

  it('adds no filter for an empty search or the "any" options', async () => {
    await panelReadService.getDrivers(0, 20, { search: '   ' });
    const ops = calls[0]!.ops.map(([op]) => op);
    expect(ops).toEqual(['select', 'order', 'range']);
  });
});

describe('driverSearch', () => {
  it('reads a phone number written with spaces, dashes, dots, parentheses or a plus', () => {
    expect(driverSearch('+53 5 555-0100')).toEqual({ kind: 'phone', pattern: '%5355550100%' });
    expect(driverSearch('(53) 5555.0100')).toEqual({ kind: 'phone', pattern: '%5355550100%' });
    expect(driverSearch('555')).toEqual({ kind: 'phone', pattern: '%555%' });
  });

  it('searches name and plate for anything else, and for fewer than 3 digits', () => {
    expect(driverSearch('Ana')).toEqual({ kind: 'text', or: 'full_name.ilike."%Ana%",plate_number.ilike."%Ana%"' });
    expect(driverSearch('P123456')).toMatchObject({ kind: 'text' });
    expect(driverSearch('12')).toMatchObject({ kind: 'text' });
  });

  it('keeps a comma, a parenthesis, a quote or a wildcard inside the value', () => {
    expect(driverSearch('Pérez, Ana')).toEqual({
      kind: 'text', or: 'full_name.ilike."%Pérez, Ana%",plate_number.ilike."%Pérez, Ana%"',
    });
    // % and _ are escaped for LIKE (\% \_), and the backslash is escaped again for PostgREST.
    expect(postgrestQuote('%50\\%%')).toBe('"%50\\\\%%"');
    expect(postgrestQuote('el "Flaco"')).toBe('"el \\"Flaco\\""');
  });

  it('answers null for an empty search', () => {
    expect(driverSearch('')).toBeNull();
    expect(driverSearch('   ')).toBeNull();
  });
});

describe('panelReadService details', () => {
  it('reads a ride, its timeline, its price and both people without the chat or delivery', async () => {
    results.push(
      { data: { id: 'r1', customer_id: 'c1', driver_id: 'd1' }, error: null }, // panel_rides
      { data: [{ id: 't1' }], error: null },                                   // ride_transitions
      { data: { ride_id: 'r1', total: 1500 }, error: null },                    // ride_pricing_snapshots
      { data: { full_name: 'Carla', phone: '+5355' }, error: null },            // users
      { data: { id: 'd1', full_name: 'Diego', phone: null }, error: null },     // panel_driver_profiles
    );
    const detail = await panelReadService.getRideDetail('r1');
    expect(calls.map((c) => c.table)).toEqual(['panel_rides', 'ride_transitions', 'ride_pricing_snapshots', 'users', 'panel_driver_profiles']);
    expect(calls[0]!.ops).toContainEqual(['maybeSingle', []]);
    expect(detail?.customerInfo).toEqual({ name: 'Carla', phone: '+5355' });
    expect(detail?.driverInfo).toEqual({ id: 'd1', name: 'Diego', phone: null });
    expect(detail?.pricing).toEqual({ ride_id: 'r1', total: 1500 });
    expect(detail?.pricingUnavailable).toBe(false);
  });

  it('answers null for a ride that does not exist or an id that is not a uuid', async () => {
    expect(await panelReadService.getRideDetail('00000000-0000-0000-0000-000000000000')).toBeNull();
    expect(calls.map((c) => c.table)).toEqual(['panel_rides', 'ride_transitions', 'ride_pricing_snapshots']);
    calls.length = 0;
    results.push({ data: null, error: BAD_UUID }, { data: null, error: BAD_UUID }, { data: null, error: BAD_UUID });
    expect(await panelReadService.getRideDetail('abc')).toBeNull();
    expect(calls.map((c) => c.table)).toEqual(['panel_rides', 'ride_transitions', 'ride_pricing_snapshots']);
  });

  it('throws only when the main ride cannot be read', async () => {
    results.push({ data: null, error: new Error('ride read failed') });
    await expect(panelReadService.getRideDetail('r1')).rejects.toThrow('ride read failed');
    results.length = 0;
    results.push(
      { data: { id: 'r1', customer_id: 'c1', driver_id: null }, error: null },
      { data: null, error: new Error('timeline read failed') },
    );
    expect(await panelReadService.getRideDetail('r1')).toMatchObject({ transitionsUnavailable: true, ride: { id: 'r1' } });
  });

  it('marks the price unavailable when its read fails, instead of looking like no snapshot', async () => {
    results.push(
      { data: { id: 'r1', customer_id: 'c1', driver_id: null }, error: null },
      { data: [], error: null },
      { data: null, error: new Error('pricing read failed') },
    );
    const detail = await panelReadService.getRideDetail('r1');
    expect(detail?.pricing).toBeNull();
    expect(detail?.pricingUnavailable).toBe(true);
  });

  it('does not look for a driver when the ride has none', async () => {
    results.push(
      { data: { id: 'r1', customer_id: 'c1', driver_id: null }, error: null },
      { data: [], error: null },
      { data: null, error: null },
      { data: { full_name: 'Carla', phone: null }, error: null },
    );
    const detail = await panelReadService.getRideDetail('r1');
    expect(calls.map((c) => c.table)).toEqual(['panel_rides', 'ride_transitions', 'ride_pricing_snapshots', 'users']);
    expect(detail?.driverInfo).toBeNull();
    expect(detail?.pricing).toBeNull();
    expect(detail?.pricingUnavailable).toBe(false);
    expect(detail?.transitions).toEqual([]);
  });

  it('reads a driver from the views and keeps the latest document per type', async () => {
    results.push(
      { data: { id: 'd1', user_id: 'u-d1', full_name: 'Diego' }, error: null }, // panel_driver_profiles
      { data: [
          { id: 'a', document_type: 'selfie', uploaded_at: '2026-10-02' },
          { id: 'b', document_type: 'selfie', uploaded_at: '2026-10-01' },
          { id: 'c', document_type: 'national_id', uploaded_at: '2026-10-01' },
        ], error: null },                                                     // panel_driver_documents
      { data: [{ id: 'e1' }], error: null },                                  // driver_score_events
      { data: { driver_profile_id: 'd1', risk_level: 'high' }, error: null }, // panel_driver_churn_risk
    );
    const detail = await panelReadService.getDriverDetail('d1');
    expect(calls.map((c) => c.table)).toEqual(['panel_driver_profiles', 'panel_driver_documents', 'driver_score_events', 'panel_driver_churn_risk']);
    expect(detail?.documents.map((d) => d.id)).toEqual(['a', 'c']);
    expect(detail?.churn).toEqual({ driver_profile_id: 'd1', risk_level: 'high' });
    expect(detail?.churnUnavailable).toBe(false);
  });

  it('filters documents and churn by the profile id, and score events by the user id', async () => {
    // driver_documents.driver_id and driver_churn_risk.driver_profile_id are the profile id;
    // driver_score_events.driver_id references users(id) (all 12 rows in prod match a user_id and none a profile id).
    results.push({ data: { id: 'd1', user_id: 'u-d1' }, error: null });
    await panelReadService.getDriverDetail('d1');
    const byTable = Object.fromEntries(calls.map((c) => [c.table, c.ops]));
    expect(byTable['panel_driver_profiles']).toContainEqual(['eq', ['id', 'd1']]);
    expect(byTable['panel_driver_documents']).toContainEqual(['eq', ['driver_id', 'd1']]);
    expect(byTable['driver_score_events']).toContainEqual(['eq', ['driver_id', 'u-d1']]);
    expect(byTable['panel_driver_churn_risk']).toContainEqual(['eq', ['driver_profile_id', 'd1']]);
  });

  it('answers null and reads nothing else for a driver that does not exist or an id that is not a uuid', async () => {
    expect(await panelReadService.getDriverDetail('00000000-0000-0000-0000-000000000000')).toBeNull();
    results.push({ data: null, error: BAD_UUID });
    expect(await panelReadService.getDriverDetail('abc')).toBeNull();
    expect(calls.map((c) => c.table)).toEqual(['panel_driver_profiles', 'panel_driver_profiles']);
  });

  it('throws when the profile cannot be read, and reads nothing else', async () => {
    results.push({ data: null, error: new Error('profile read failed') });
    await expect(panelReadService.getDriverDetail('d1')).rejects.toThrow('profile read failed');
    expect(calls.map((c) => c.table)).toEqual(['panel_driver_profiles']);
  });

  it('keeps the profile when documents or score events cannot be read', async () => {
    results.push({ data: { id: 'd1', user_id: 'u-d1' }, error: null }, { data: null, error: new Error('documents read failed') });
    expect(await panelReadService.getDriverDetail('d1')).toMatchObject({ documentsUnavailable: true, profile: { id: 'd1' } });
    results.length = 0;
    results.push(
      { data: { id: 'd1', user_id: 'u-d1' }, error: null },
      { data: [], error: null },
      { data: null, error: new Error('score events read failed') },
    );
    expect(await panelReadService.getDriverDetail('d1')).toMatchObject({ scoreEventsUnavailable: true, profile: { id: 'd1' } });
  });

  it('marks churn risk unavailable when its read fails, instead of looking like no risk row', async () => {
    results.push(
      { data: { id: 'd1', user_id: 'u-d1' }, error: null },
      { data: [], error: null },
      { data: [], error: null },
      { data: null, error: new Error('churn read failed') },
    );
    const detail = await panelReadService.getDriverDetail('d1');
    expect(detail?.churn).toBeNull();
    expect(detail?.churnUnavailable).toBe(true);
  });

  it('reads exact counts without claiming a lifetime monetary total', async () => {
    results.push({ data: { id: 'u1' }, error: null }, { data: null, error: null, count: 4 },
      { data: null, error: null, count: 2 }, { data: null, error: null, count: 1 });
    expect(await panelReadService.getUserDetail('u1')).toMatchObject({ ridesAsCustomer: 4, completedAsCustomer: 2, canceledAsCustomer: 1, totalSpentCup: null });
  });

  it('answers null for a user that does not exist or an id that is not a uuid', async () => {
    expect(await panelReadService.getUserDetail('00000000-0000-0000-0000-000000000000')).toBeNull();
    results.push({ data: null, error: BAD_UUID }, { data: null, error: BAD_UUID });
    expect(await panelReadService.getUserDetail('abc')).toBeNull();
  });

  it('throws only for the main user and marks failed counts unavailable', async () => {
    results.push({ data: null, error: new Error('user read failed') });
    await expect(panelReadService.getUserDetail('u1')).rejects.toThrow('user read failed');
    results.length = 0;
    results.push({ data: { id: 'u1', full_name: 'Carla' }, error: null }, { data: null, error: new Error('rides read failed') });
    expect(await panelReadService.getUserDetail('u1')).toMatchObject({ ridesAsCustomer: null, user: { id: 'u1' } });
  });

  it('reads disputes and incidents from their views', async () => {
    results.push({ data: [{ id: 'x' }], error: null }, { data: [{ id: 'y' }], error: null });
    await panelReadService.getDisputes({ status: 'open', limit: 10 });
    expect(await panelReadService.getIncidentPage('open', 0, 20)).toMatchObject({ rows: [{ id: 'y' }], hasMore: false });
    expect(calls.map((c) => c.table)).toEqual(['panel_ride_disputes', 'panel_incident_reports']);
    expect(calls[0]!.ops).toContainEqual(['eq', ['status', 'open']]);
    expect(calls[0]!.ops).toContainEqual(['limit', [10]]);
    expect(calls[1]!.ops).toContainEqual(['eq', ['status', 'open']]);
  });

  it('does not filter by status for "all" and pages incidents', async () => {
    await panelReadService.getIncidentPage('all', 2, 20);
    await panelReadService.getDisputes();
    expect(calls[0]!.ops).toContainEqual(['range', [40, 60]]);
    expect(calls[0]!.ops.some(([op]) => op === 'eq')).toBe(false);
    expect(calls[1]!.ops.some(([op]) => op === 'eq')).toBe(false);
    expect(calls[1]!.ops).toContainEqual(['limit', [50]]);
  });

  it('reads an incident with names, a ride summary from panel_rides and the reported review', async () => {
    results.push(
      { data: { id: 'i1', reported_by: 'u1', against_user_id: 'u2', resolved_by: null, ride_id: 'r1', type: 'review_abuse', review_id: 'v1' }, error: null },
      { data: [{ id: 'u1', full_name: 'Carla', phone: '1' }, { id: 'u2', full_name: 'Diego', phone: '2' }], error: null },
      { data: { id: 'r1', status: 'completed', pickup_address: 'A', dropoff_address: 'B' }, error: null },
      { data: { id: 'v1', rating: 1, comment: 'x', is_visible: true, created_at: 't' }, error: null },
    );
    const detail = await panelReadService.getIncidentDetail('i1');
    expect(calls.map((c) => c.table)).toEqual(['panel_incident_reports', 'users', 'panel_rides', 'reviews']);
    expect(detail?.reporter).toEqual({ name: 'Carla', phone: '1' });
    expect(detail?.ride?.pickup_address).toBe('A');
  });

  it('skips the review for other incident types and answers null for an unknown incident', async () => {
    results.push(
      { data: { id: 'i2', reported_by: 'u1', against_user_id: null, resolved_by: null, ride_id: null, type: 'sos', review_id: null }, error: null },
      { data: [{ id: 'u1', full_name: 'Carla', phone: '1' }], error: null },
      { data: null, error: null },
    );
    const sos = await panelReadService.getIncidentDetail('i2');
    expect(calls.map((c) => c.table)).toEqual(['panel_incident_reports', 'users']);
    expect(sos).toMatchObject({ against: null, resolver: null, ride: null, review: null });
    expect(await panelReadService.getIncidentDetail('missing')).toBeNull();
    expect(calls.map((c) => c.table)).toEqual(['panel_incident_reports', 'users', 'panel_incident_reports']);
  });

  it('answers null and reads nothing else for an incident that does not exist or an id that is not a uuid', async () => {
    expect(await panelReadService.getIncidentDetail('00000000-0000-0000-0000-000000000000')).toBeNull();
    results.push({ data: null, error: BAD_UUID });
    expect(await panelReadService.getIncidentDetail('abc')).toBeNull();
    expect(calls.map((c) => c.table)).toEqual(['panel_incident_reports', 'panel_incident_reports']);
    expect(calls[0]!.ops).toContainEqual(['maybeSingle', []]);
  });

  it('throws when the incident cannot be read, and reads nothing else', async () => {
    results.push({ data: null, error: new Error('incident read failed') });
    await expect(panelReadService.getIncidentDetail('i1')).rejects.toThrow('incident read failed');
    expect(calls.map((c) => c.table)).toEqual(['panel_incident_reports']);
  });

  it('flags the ride and the review as unavailable only when their reads fail', async () => {
    const incident = { id: 'i1', reported_by: 'u1', against_user_id: null, resolved_by: null, ride_id: 'r1', type: 'review_abuse', review_id: 'v1' };
    results.push(
      { data: incident, error: null },
      { data: [{ id: 'u1', full_name: 'Carla', phone: '1' }], error: null },
      { data: null, error: new Error('ride read failed') },
      { data: { id: 'v1', rating: 1, comment: null, is_visible: true, created_at: 't' }, error: null },
    );
    const noRide = await panelReadService.getIncidentDetail('i1');
    expect(noRide).toMatchObject({ ride: null, rideUnavailable: true, reviewUnavailable: false });
    expect(noRide?.review?.id).toBe('v1');

    results.length = 0;
    results.push(
      { data: incident, error: null },
      { data: [{ id: 'u1', full_name: 'Carla', phone: '1' }], error: null },
      { data: { id: 'r1', status: 'completed', pickup_address: 'A', dropoff_address: 'B' }, error: null },
      { data: null, error: new Error('review read failed') },
    );
    const noReview = await panelReadService.getIncidentDetail('i1');
    expect(noReview).toMatchObject({ review: null, reviewUnavailable: true, rideUnavailable: false });
    expect(noReview?.ride?.id).toBe('r1');
  });

  it('does not flag a ride or review the incident has none of', async () => {
    results.push(
      { data: { id: 'i2', reported_by: 'u1', against_user_id: null, resolved_by: null, ride_id: null, type: 'sos', review_id: null }, error: null },
    );
    expect(await panelReadService.getIncidentDetail('i2')).toMatchObject({
      ride: null, rideUnavailable: false, review: null, reviewUnavailable: false,
    });
  });

  it('leaves the names out when the people lookup fails (the page shows the ids)', async () => {
    results.push(
      { data: { id: 'i3', reported_by: 'u1', against_user_id: 'u2', resolved_by: null, ride_id: null, type: 'sos', review_id: null }, error: null },
      { data: null, error: new Error('users read failed') },
    );
    expect(await panelReadService.getIncidentDetail('i3')).toMatchObject({ reporter: null, against: null });
  });
});

describe('panelReadService.getLostItems', () => {
  /** The columns of panel_lost_items, in the view's order (00663). */
  const VIEW_COLUMNS = [
    'id', 'ride_id', 'reporter_id', 'driver_id', 'description', 'category', 'photo_urls', 'status',
    'driver_response', 'driver_found', 'return_fee_cup', 'resolved_by', 'created_at', 'updated_at', 'resolved_at',
  ];

  it('reads panel_lost_items newest first, 100 by default, without a status filter', async () => {
    results.push({ data: [{ id: 'l1' }], error: null });
    expect(await panelReadService.getLostItems()).toEqual([{ id: 'l1' }]);
    expect(calls[0]!.table).toBe('panel_lost_items');
    expect(calls[0]!.ops).toContainEqual(['order', ['created_at', { ascending: false }]]);
    expect(calls[0]!.ops).toContainEqual(['limit', [100]]);
    expect(calls[0]!.ops.some(([op]) => op === 'eq')).toBe(false);
  });

  it('filters by status only when given, with the limit asked for', async () => {
    await panelReadService.getLostItems({ status: 'found', limit: 20 });
    expect(calls[0]!.ops).toContainEqual(['eq', ['status', 'found']]);
    expect(calls[0]!.ops).toContainEqual(['limit', [20]]);
  });

  it('selects the view’s columns by name and none of the hidden ones', async () => {
    await panelReadService.getLostItems();
    const select = calls[0]!.ops.find(([op]) => op === 'select');
    const columns = String(select?.[1][0]).split(',').map((c) => c.trim());
    expect(columns).toEqual(VIEW_COLUMNS);
    for (const hidden of ['admin_notes', 'return_location', 'return_notes', '*']) {
      expect(columns).not.toContain(hidden);
    }
  });

  it('answers an empty list when there are no rows', async () => {
    results.push({ data: null, error: null });
    expect(await panelReadService.getLostItems()).toEqual([]);
  });

  it('throws the Supabase error', async () => {
    results.push({ data: null, error: new Error('lost items read failed') });
    await expect(panelReadService.getLostItems()).rejects.toThrow('lost items read failed');
  });
});

describe('product failures', () => {
  it('parses the RPC answer and drops malformed entries', () => {
    expect(parseProductFailures({
      days: 30,
      places_not_found: [{ name: 'Paladar X', rides: 3, riders: 2, last_seen: '2026-10-01T12:00:00Z', imported: 0 }, { name: 5 }],
      push_outcomes: [{ app: 'client', outcome: 'denied', users: 3 }],
      push_reach: { riders_active: 10, riders_reachable: 4, drivers_active: 5, drivers_reachable: 5 },
      app_versions: [{ app: 'client', version: '1.7.3', platform: 'android', installs: 2 }],
      failed_payments: [{ reason: 'Invalid card number', payments: 4, last_seen: '2026-10-02T08:30:00Z' }],
    })).toEqual({
      days: 30,
      placesNotFound: [{ name: 'Paladar X', rides: 3, riders: 2, lastSeen: '2026-10-01T12:00:00Z', imported: 0 }],
      pushOutcomes: [{ app: 'client', outcome: 'denied', users: 3 }],
      pushReach: { ridersActive: 10, ridersReachable: 4, driversActive: 5, driversReachable: 5 },
      appVersions: [{ app: 'client', version: '1.7.3', platform: 'android', installs: 2 }],
      failedPayments: [{ reason: 'Invalid card number', payments: 4, lastSeen: '2026-10-02T08:30:00Z' }],
    });
  });

  it('parses a place with missing counts as zero', () => {
    expect(parseProductFailures({ places_not_found: [{ name: 'Paladar Y', last_seen: '2026-10-01T12:00:00Z' }] }).placesNotFound)
      .toEqual([{ name: 'Paladar Y', rides: 0, riders: 0, lastSeen: '2026-10-01T12:00:00Z', imported: 0 }]);
  });

  it('reads wrongly typed fields as zeros, empty text and empty lists', () => {
    // Counts that are strings, NaN or null are 0; a last_seen that is not a date is '' (the page
    // draws a dash for it, never "Invalid Date"); a missing last_seen is '' too.
    const parsed = parseProductFailures({
      days: '30',
      places_not_found: [{ name: 'Paladar Z', rides: '3', riders: NaN, last_seen: 'not a date', imported: null }],
      push_outcomes: [{ app: 'driver', outcome: 'error', users: '7' }],
      push_reach: { riders_active: '10', riders_reachable: NaN, drivers_active: null },
      app_versions: [{ app: 'client', version: 3, platform: null, installs: '2' }],
      failed_payments: [{ reason: 'Declined', payments: null, last_seen: 'tomorrow-ish' }],
    });
    expect(parsed.days).toBe(0);
    expect(parsed.placesNotFound).toEqual([{ name: 'Paladar Z', rides: 0, riders: 0, lastSeen: '', imported: 0 }]);
    expect(parsed.pushOutcomes).toEqual([{ app: 'driver', outcome: 'error', users: 0 }]);
    expect(parsed.pushReach).toEqual({ ridersActive: 0, ridersReachable: 0, driversActive: 0, driversReachable: 0 });
    expect(parsed.appVersions).toEqual([{ app: 'client', version: null, platform: null, installs: 0 }]);
    expect(parsed.failedPayments).toEqual([{ reason: 'Declined', payments: 0, lastSeen: '' }]);

    // A push_reach that is not an object and lists that are not arrays read as zeros and empty lists.
    expect(parseProductFailures({
      days: 7,
      places_not_found: 'nope',
      push_outcomes: { app: 'client' },
      push_reach: 'nope',
      app_versions: 5,
      failed_payments: null,
    })).toEqual({
      days: 7, placesNotFound: [], pushOutcomes: [],
      pushReach: { ridersActive: 0, ridersReachable: 0, driversActive: 0, driversReachable: 0 },
      appVersions: [], failedPayments: [],
    });
  });

  it('returns empty blocks for an answer it cannot read', () => {
    expect(parseProductFailures(null)).toEqual({
      days: 0, placesNotFound: [], pushOutcomes: [],
      pushReach: { ridersActive: 0, ridersReachable: 0, driversActive: 0, driversReachable: 0 },
      appVersions: [], failedPayments: [],
    });
  });

  it('calls get_product_failures with the period', async () => {
    mockRpc.mockResolvedValueOnce({ data: { days: 7 }, error: null });
    const r = await panelReadService.getProductFailures(7);
    expect(mockRpc).toHaveBeenCalledWith('get_product_failures', { p_days: 7 });
    expect(r.days).toBe(7);
  });

  it('throws the RPC error', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: new Error('Admin only') });
    await expect(panelReadService.getProductFailures(7)).rejects.toThrow('Admin only');
  });
});

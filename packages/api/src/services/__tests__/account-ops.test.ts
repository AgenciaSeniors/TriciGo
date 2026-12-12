import { beforeEach, describe, expect, it, vi } from 'vitest';

type Result = { data: unknown; error: unknown };
const calls: { table: string; filters: unknown[][] }[] = [];
let answers: Record<string, Result[]>;
const mockRpc = vi.fn();

/** A query whose result depends on the table, in call order; it records its filters. */
function from(table: string) {
  const call = { table, filters: [] as unknown[][] };
  calls.push(call);
  const result = answers[table]?.shift() ?? { data: [], error: null };
  const chain: Record<string, unknown> = {
    then: (ok: (r: Result) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(result).then(ok, ko),
  };
  for (const m of ['select', 'eq', 'in']) {
    chain[m] = (...args: unknown[]) => {
      call.filters.push([m, ...args]);
      return chain;
    };
  }
  return chain;
}
vi.mock('../../client', () => ({ getSupabaseClient: () => ({ rpc: mockRpc, from }) }));

import { accountOpsService } from '../account-ops.service';
import { rideAssistService } from '../ride-assist.service';

beforeEach(() => {
  calls.length = 0;
  answers = {};
  mockRpc.mockReset();
});

describe('accountOpsService.getHistory', () => {
  it('asks for one account', async () => {
    const rows = [{ action: 'block_user', reason: 'x', created_at: '2026-12-01T00:00:00Z', actor_name: 'Ana' }];
    mockRpc.mockResolvedValueOnce({ data: rows, error: null });
    await expect(accountOpsService.getHistory('u-1')).resolves.toEqual(rows);
    expect(mockRpc).toHaveBeenCalledWith('ops_account_history', { p_user_id: 'u-1' });
  });

  it('is null, not empty, before 00738', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'x' } });
    await expect(accountOpsService.getHistory('u-1')).resolves.toBeNull();
  });
});

describe('accountOpsService.getOpenRides', () => {
  const ride = (id: string) => ({ id, status: 'searching', pickup_address: 'A', dropoff_address: 'B' });

  it('finds the rides of both sides', async () => {
    answers = {
      rides: [{ data: [ride('r-1')], error: null }, { data: [ride('r-2')], error: null }],
      driver_profiles: [{ data: [{ id: 'dp-1' }], error: null }],
    };
    const rides = await accountOpsService.getOpenRides('u-1');
    expect(rides.map((r) => [r.id, r.role])).toEqual([['r-1', 'rider'], ['r-2', 'driver']]);
    expect(calls[0]!.filters).toContainEqual(['eq', 'customer_id', 'u-1']);
    expect(calls[2]!.filters).toContainEqual(['in', 'driver_id', ['dp-1']]);
  });

  it('throws when a read fails: "no rides" would be wrong', async () => {
    answers = { rides: [{ data: null, error: { message: 'timeout' } }] };
    await expect(accountOpsService.getOpenRides('u-1')).rejects.toMatchObject({ message: 'timeout' });
  });
});

describe('rideAssistService.getTestFlags', () => {
  it('says which drivers are test accounts', async () => {
    answers = { driver_profiles: [{ data: [{ id: 'a', users: { is_test: true } }, { id: 'b', users: { is_test: false } }], error: null }] };
    await expect(rideAssistService.getTestFlags(['a', 'b'])).resolves.toEqual({ a: true, b: false });
  });

  it('knows nothing when the read fails', async () => {
    answers = { driver_profiles: [{ data: null, error: { message: 'x' } }] };
    await expect(rideAssistService.getTestFlags(['a'])).resolves.toEqual({});
  });
});

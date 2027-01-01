// An undelivered parcel, for the shop and the team (TG-447): what goes to the server, which has to be what 00873 declares,
// and what a refusal, a lost answer or a server without the functions becomes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('../../client', () => ({ getSupabaseClient: () => ({ rpc }) }));

import { businessParcelService as service } from '../business-parcel.service';
import { parcelService } from '../parcel.service';
import { NetworkError } from '../../errors';

const sql = readFileSync(resolve(__dirname, '../../../../../supabase/migrations/00873_business_undelivered_parcel.sql'), 'utf8');
/** The names of the parameters the migration declares, without the OUT ones. */
const declared = (fn: string) => {
  const list = new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(([^)]*)\\)`).exec(sql)?.[1];
  if (list === undefined) throw new Error(`${fn} is not in 00873`);
  return list.split(',').map((p) => p.trim().split(' ')[0]!).filter((p) => p.startsWith('p_')).sort();
};

const RIDE = '33333333-3333-4333-8333-333333333333';
const ACCOUNT = 'aaaaaaaa-0000-4000-8000-00000000000a';
beforeEach(() => { rpc.mockReset().mockResolvedValue({ data: null, error: null }); });

describe('businessParcelService', () => {
  it('calls the functions of 00873 with the parameters they have', async () => {
    const here = { latitude: 23.13, longitude: -82.35 };
    await service.get(RIDE);
    rpc.mockResolvedValueOnce({ data: [], error: null });
    await service.getStates([RIDE]);
    await service.quoteReturn(RIDE);
    await service.authorizeReturn(RIDE, 1185);
    await service.getPending(ACCOUNT);
    await service.payPending(ACCOUNT, 5000, 'key-1');
    await service.ops.list();
    await service.ops.authorizeReturn(RIDE, 1185, 'Nadie contesta', true);
    await service.ops.update(RIDE, 'support', 'held', 'Llévalo a Línea', 'Sin saldo');
    await service.ops.take(RIDE, 'held', 'Lo tiene Marta');
    await service.ops.setPendingLimit(ACCOUNT, 8000, 'Acordado');
    await parcelService.get(RIDE);
    await parcelService.startAbsence(RIDE, here);
    await parcelService.logFailedContact(RIDE, 'a1');
    await parcelService.report(RIDE, 'refused', null, here);
    for (const [fn, args] of rpc.mock.calls) {
      expect([fn, Object.keys(args ?? {}).sort()]).toEqual([fn, declared(fn)]);
    }
    expect(new Set(rpc.mock.calls.map(([fn]) => fn)).size).toBe(14);
  });

  it('a long list goes in parts the server takes, and comes back whole', async () => {
    const most = Number(/IF cardinality\(p_ride_ids\) > (\d+) THEN/.exec(sql)![1]);
    const ids = Array.from({ length: 2 * most + 1 }, (_, i) => `ride-${i}`);
    rpc.mockImplementation((_fn, args: { p_ride_ids: string[] }) => Promise.resolve({ data: args.p_ride_ids.map((ride_id) => ({ ride_id })), error: null }));
    expect((await service.getStates(ids)).map((row) => row.ride_id)).toEqual(ids);
    expect(rpc.mock.calls.map(([, args]) => args.p_ride_ids.length)).toEqual([most, most, 1]);
    rpc.mockClear();
    expect(await service.getStates([])).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('the yes of the shop never says that support heard it', async () => {
    await service.authorizeReturn(RIDE, 1185);
    expect(rpc).toHaveBeenCalledWith('authorize_business_return', { p_ride_id: RIDE, p_expected_fare_cup: 1185, p_reason: null, p_shop_agreed: false });
  });

  it('a refusal brings its sentence, its code and the amount', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Faltan 500 CUP para la vuelta.', details: 'return_over_limit', hint: '500' } });
    await expect(service.authorizeReturn(RIDE, 1185)).rejects.toMatchObject({
      message: 'Faltan 500 CUP para la vuelta.', code: 'RETURN_OVER_LIMIT', statusCode: 400, details: { about: '500' },
    });
  });

  it.each([
    ['somebody else has the row', { code: '55P03', message: 'canceling statement due to lock timeout', details: null }, 'BUSINESS_BUSY', 400],
    ['the server does not have it yet', { code: 'PGRST202', message: 'Could not find the function', details: 'Searched for the function public.x' }, 'BUSINESS_UNAVAILABLE', 503],
    ['anything else, which may have been done', { code: '57014', message: 'canceling statement', details: null }, 'BUSINESS_PARCEL_FAILED', 500],
  ])('%s', async (_, error, code, statusCode) => {
    rpc.mockResolvedValue({ data: null, error });
    await expect(service.payPending(ACCOUNT, 5000, 'key-1')).rejects.toMatchObject({ code, statusCode });
  });

  it('an answer that did not arrive is not a refusal', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '', message: 'TypeError: Network request failed' } });
    await expect(service.payPending(ACCOUNT, 5000, 'key-1')).rejects.toBeInstanceOf(NetworkError);
  });
});

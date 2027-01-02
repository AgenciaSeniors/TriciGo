// What a business was charged, its corrections and its claims (TG-447): what goes to the server, which has to be what 00875
// declares, and what a refusal, a lost answer or a server without the functions becomes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('../../client', () => ({ getSupabaseClient: () => ({ rpc }) }));

import { businessCaseService as service } from '../business-case.service';
import { NetworkError } from '../../errors';

const sql = readFileSync(resolve(__dirname, '../../../../../supabase/migrations/00875_business_corrections_and_claims.sql'), 'utf8');
/** The names of the parameters the migration declares. */
const declared = (fn: string) => {
  const list = new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(([^)]*)\\)`).exec(sql)?.[1];
  if (list === undefined) throw new Error(`${fn} is not in 00875`);
  return list.split(',').map((p) => p.trim().split(' ')[0]!).sort();
};

const RIDE = '33333333-3333-4333-8333-333333333333';
const ACCOUNT = 'aaaaaaaa-0000-4000-8000-00000000000a';
beforeEach(() => { rpc.mockReset().mockResolvedValue({ data: null, error: null }); });

describe('businessCaseService', () => {
  it('calls the functions of 00875 with the parameters they have', async () => {
    await service.getCharge(RIDE);
    await service.openClaim(RIDE, 'lost', 'El paquete no aparece', 'claim-1');
    await service.listClaims(ACCOUNT);
    await service.ops.listClaims();
    await service.ops.answerClaim('claim-1', 'open', 'resolved', 'Lo encontramos');
    await service.ops.correct(RIDE, 300, 1485, 'No esperó tanto', 'key-1');
    for (const [fn, args] of rpc.mock.calls) {
      expect([fn, Object.keys(args ?? {}).sort()]).toEqual([fn, declared(fn)]);
    }
    expect(new Set(rpc.mock.calls.map(([fn]) => fn)).size).toBe(6);
  });

  it('a correction says what the screen showed, its key and its claim', async () => {
    rpc.mockResolvedValue({ data: { amount_cup: 300, forgiven_cup: 200, refunded_cup: 100, cost_cup: 1185, repeated: false }, error: null });
    await expect(service.ops.correct(RIDE, 300, 1485, 'No esperó tanto', 'key-1', 'claim-1')).resolves.toMatchObject({ refunded_cup: 100, cost_cup: 1185 });
    expect(rpc).toHaveBeenCalledWith('admin_correct_business_charge', {
      p_ride_id: RIDE, p_amount_cup: 300, p_expected_cost_cup: 1485, p_reason: 'No esperó tanto', p_request_key: 'key-1', p_claim_id: 'claim-1',
    });
  });

  it('a refusal brings its sentence, its code and the amount', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Lo que cuesta este envío cambió: ahora son 985 CUP.', details: 'business_cost_changed', hint: '985' } });
    await expect(service.ops.correct(RIDE, 300, 1185, 'No esperó tanto', 'key-1')).rejects.toMatchObject({
      message: 'Lo que cuesta este envío cambió: ahora son 985 CUP.', code: 'BUSINESS_COST_CHANGED', statusCode: 400, details: { about: '985' },
    });
  });

  it.each([
    ['the server does not have it yet', { code: 'PGRST202', message: 'Could not find the function', details: 'Searched for the function public.x' }, 'BUSINESS_UNAVAILABLE', 503],
    ['anything else, which may have been done', { code: '57014', message: 'canceling statement', details: null }, 'BUSINESS_CASE_FAILED', 500],
  ])('%s', async (_, error, code, statusCode) => {
    rpc.mockResolvedValue({ data: null, error });
    await expect(service.openClaim(RIDE, 'lost', 'El paquete no aparece', 'claim-1')).rejects.toMatchObject({ code, statusCode });
  });

  it('an answer that did not arrive is not a refusal', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '', message: 'TypeError: Network request failed' } });
    await expect(service.ops.correct(RIDE, 300, 1485, 'No esperó tanto', 'key-1')).rejects.toBeInstanceOf(NetworkError);
  });
});

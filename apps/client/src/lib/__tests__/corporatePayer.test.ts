import { describe, expect, it } from 'vitest';
import type { CorporateAccount } from '@tricigo/types';
import { corporatePayerProblem, corporateRefusalKind } from '../corporatePayer';

const t = ((key: string) => key) as never;
const company = (limits: Partial<CorporateAccount> = {}) => ({
  id: 'hostal', name: 'Hostal Vista', status: 'approved', monthly_budget_trc: 0, current_month_spent: 0, per_ride_cap_trc: 0,
  allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null, ...limits,
}) as unknown as CorporateAccount;
type Input = Parameters<typeof corporatePayerProblem>[0];
const problem = (input: Partial<Input> = {}) => corporatePayerProblem({
  payer: { id: 'hostal', name: 'Hostal Vista' }, accounts: [company()], loaded: true, pilotIds: [], refusal: null, balance: null,
  ride: { serviceType: 'triciclo_basico', isDelivery: false, fareCup: 1250, discounted: false, at: Date.now() }, ...input,
}, t);
const refused = (code: string, more: Partial<NonNullable<Input['refusal']>> = {}) => ({ accountId: 'hostal', code, fareCup: 1250, ...more });

describe('why a company would not pay the ride', () => {
  it('nothing is said when the rider pays, nor when the company does', () => {
    expect(problem({ payer: null, accounts: [], balance: { accountId: 'hostal', free: 0 } })).toBeNull();
    expect(problem()).toBeNull();
  });

  it('a list that was not read yet does not say that the company is gone', () => {
    expect(problem({ accounts: [], loaded: false })).toBeNull();
    expect(problem({ accounts: [] })).toEqual({ text: 'rider:corporate.refusal_unavailable', blocks: true });
  });

  it('what the server said stands for that company and that price only', () => {
    expect(problem({ refusal: refused('CORPORATE_INSUFFICIENT_BALANCE') })).toEqual({ text: 'rider:corporate.refusal_balance', blocks: false });
    expect(problem({ refusal: refused('CORPORATE_INSUFFICIENT_BALANCE', { fareCup: 1900 }) })).toBeNull();
    expect(problem({ refusal: refused('CORPORATE_INSUFFICIENT_BALANCE', { accountId: 'taller' }) })).toBeNull();
  });

  it('the balance is the one of that company, and exactly the price is enough', () => {
    // Whoever may read it is told where to top up, also when it was the server who said no.
    expect(problem({ balance: { accountId: 'hostal', free: 1249 } })?.text).toBe('rider:corporate.refusal_balance_admin');
    expect(problem({ balance: { accountId: 'hostal', free: 9000 }, refusal: refused('CORPORATE_INSUFFICIENT_BALANCE') })?.text).toBe('rider:corporate.refusal_balance_admin');
    expect(problem({ balance: { accountId: 'hostal', free: 1250 } })).toBeNull();
    expect(problem({ balance: { accountId: 'taller', free: 0 } })).toBeNull();
  });

  it('a company of the pilot says so before any limit of its own', () => {
    expect(problem({ pilotIds: ['hostal'], accounts: [company({ per_ride_cap_trc: 1 })] })).toEqual({ text: 'rider:corporate.refusal_pilot', blocks: true });
  });

  it('a request that failed for another reason is not about the company', () => {
    for (const code of ['NETWORK_ERROR', 'CUSTOMER_HAS_ACTIVE_RIDE', 'FARE_ABOVE_CEILING', 'BOOKING_CHANGED']) {
      expect(corporateRefusalKind(code), code).toBeNull();
    }
  });
});

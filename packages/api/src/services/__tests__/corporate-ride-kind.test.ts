import { describe, it, expect, vi, beforeEach } from 'vitest';

// corporateService.validateCorporateRide, the client-side pre-check before a
// company-paid ride is created, on the kinds of ride the company pays
// (TG-9 point 11). The account and the employee row come from a stand-in for
// the two PostgREST reads it makes.
const ACCOUNT = '00000000-0000-4000-8000-0000000000a1';
const USER = '00000000-0000-4000-8000-0000000000b1';
let allowed: string[];

function single(data: unknown) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    single: () => Promise.resolve({ data, error: null }),
  };
  return chain;
}

const mockSupabase = {
  from: vi.fn((table: string) => {
    if (table === 'corporate_accounts') {
      return single({
        id: ACCOUNT, status: 'approved', per_ride_cap_trc: 0, monthly_budget_trc: 0, current_month_spent: 0,
        allowed_service_types: allowed, allowed_hours_start: null, allowed_hours_end: null,
      });
    }
    if (table === 'corporate_employees') return single({ role: 'employee' });
    throw new Error(`unexpected table ${table}`);
  }),
};

vi.mock('../../client', () => ({ getSupabaseClient: () => mockSupabase }));

import { corporateService } from '../corporate.service';

beforeEach(() => {
  allowed = [];
});

describe('corporateService.validateCorporateRide — the kinds of ride a company pays', () => {
  it('a company that allows only "Mensajería" pays a delivery by moto', async () => {
    allowed = ['mensajeria'];
    await expect(corporateService.validateCorporateRide(ACCOUNT, USER, 1000, 'moto_standard', 'cargo'))
      .resolves.toEqual({ valid: true });
  });

  it('and turns down a passenger ride by moto', async () => {
    allowed = ['mensajeria'];
    await expect(corporateService.validateCorporateRide(ACCOUNT, USER, 1000, 'moto_standard'))
      .resolves.toEqual({ valid: false, reason: 'SERVICE_TYPE_NOT_ALLOWED' });
  });

  it('a company that allows "Moto" turns down a delivery by moto, saying it does not pay deliveries', async () => {
    allowed = ['moto_standard'];
    await expect(corporateService.validateCorporateRide(ACCOUNT, USER, 1000, 'moto_standard', 'cargo'))
      .resolves.toEqual({ valid: false, reason: 'DELIVERY_NOT_ALLOWED' });
  });

  it('an empty list pays everything', async () => {
    await expect(corporateService.validateCorporateRide(ACCOUNT, USER, 1000, 'auto_confort'))
      .resolves.toEqual({ valid: true });
    await expect(corporateService.validateCorporateRide(ACCOUNT, USER, 1000, 'auto_confort', 'cargo'))
      .resolves.toEqual({ valid: true });
  });
});

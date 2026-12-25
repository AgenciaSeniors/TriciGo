import { describe, it, expect, vi, beforeEach } from 'vitest';

// corporateService.validateCorporateRide, the client-side pre-check before a
// company-paid ride is created, on the kinds of ride the company pays
// (TG-9 point 11). The account and the employee row come from a stand-in for
// the two PostgREST reads it makes.
const ACCOUNT = '00000000-0000-4000-8000-0000000000a1';
const USER = '00000000-0000-4000-8000-0000000000b1';
let allowed: string[];
let hours: { allowed_hours_start: string | null; allowed_hours_end: string | null };
let failed: Record<string, { code: string; message: string } | undefined>;

function single(data: unknown, error: unknown = null) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    single: () => Promise.resolve({ data: error ? null : data, error }),
  };
  return chain;
}

const mockSupabase = {
  from: vi.fn((table: string) => {
    if (table === 'corporate_accounts') {
      return single({
        id: ACCOUNT, status: 'approved', per_ride_cap_trc: 0, monthly_budget_trc: 0, current_month_spent: 0,
        allowed_service_types: allowed, ...hours,
      }, failed[table]);
    }
    if (table === 'corporate_employees') return single({ role: 'employee' }, failed[table]);
    throw new Error(`unexpected table ${table}`);
  }),
};

vi.mock('../../client', () => ({ getSupabaseClient: () => mockSupabase }));

import { corporateService } from '../corporate.service';

beforeEach(() => {
  allowed = [];
  hours = { allowed_hours_start: null, allowed_hours_end: null };
  failed = {};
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

// TG-486: with no connection the rider read "La cuenta de la empresa no está habilitada" or "No eres
// empleado activo de esta empresa": two answers nobody had given.
describe('corporateService.validateCorporateRide — a read that fails', () => {
  const validate = () => corporateService.validateCorporateRide(ACCOUNT, USER, 1000, 'moto_standard');

  it.each(['corporate_accounts', 'corporate_employees'])('no connection reading %s is no connection', async (table) => {
    failed[table] = { code: '', message: 'TypeError: Network request failed' };
    await expect(validate()).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });

  it.each(['corporate_accounts', 'corporate_employees'])('an error of the server reading %s is not an answer either', async (table) => {
    failed[table] = { code: '57014', message: 'canceling statement due to statement timeout' };
    await expect(validate()).rejects.toMatchObject({ code: '57014' });
  });

  it('no row is an answer', async () => {
    failed.corporate_employees = { code: 'PGRST116', message: 'no rows' };
    await expect(validate()).resolves.toEqual({ valid: false, reason: 'NOT_AN_EMPLOYEE' });
    failed.corporate_accounts = { code: 'PGRST116', message: 'no rows' };
    await expect(validate()).resolves.toEqual({ valid: false, reason: 'ACCOUNT_NOT_APPROVED' });
  });
});

describe('corporateService.validateCorporateRide — the hours a company pays', () => {
  it('a ride for later is judged by its own hour, not by the hour it is booked', async () => {
    hours = { allowed_hours_start: '08:00:00', allowed_hours_end: '18:00:00' };
    const validate = (when: string) => corporateService.validateCorporateRide(ACCOUNT, USER, 1000, 'moto_standard', 'passenger', when);
    await expect(validate('2027-07-01T10:00:00-04:00')).resolves.toEqual({ valid: true });
    await expect(validate('2027-07-01T22:00:00-04:00')).resolves.toEqual({ valid: false, reason: 'OUTSIDE_ALLOWED_HOURS' });
  });
});

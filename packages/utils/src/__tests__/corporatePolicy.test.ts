import { describe, expect, it } from 'vitest';
import { CORPORATE_RIDE_KINDS, corporateAllowedKinds, corporateAllowsRide, corporateRequestRidesText, corporateRequestRidesTooMany, corporateRideKind, corporateRideRefusal, type CorporateLimits } from '../corporatePolicy';

const delivery = { ride_mode: 'cargo', service_type: 'moto_standard' };
const motoRide = { ride_mode: 'passenger', service_type: 'moto_standard' };

describe('corporateRideKind', () => {
  it('a delivery is "mensajeria", whatever vehicle carries it', () => {
    expect(corporateRideKind(delivery)).toBe('mensajeria');
    expect(corporateRideKind({ ride_mode: 'cargo', service_type: 'auto_standard' })).toBe('mensajeria');
    expect(corporateRideKind({ service_type: 'triciclo_cargo' })).toBe('mensajeria');
  });

  it('a passenger ride is its service type', () => {
    expect(corporateRideKind(motoRide)).toBe('moto_standard');
    expect(corporateRideKind({ service_type: 'auto_confort' })).toBe('auto_confort');
  });
});

describe('corporateAllowsRide', () => {
  it('an empty or missing list pays every kind', () => {
    expect(corporateAllowsRide([], delivery)).toBe(true);
    expect(corporateAllowsRide(null, motoRide)).toBe(true);
    expect(corporateAllowsRide(undefined, motoRide)).toBe(true);
  });

  it('a company that allows only "Mensajería" pays its deliveries, by any vehicle', () => {
    expect(corporateAllowsRide(['mensajeria'], delivery)).toBe(true);
    expect(corporateAllowsRide(['mensajeria'], { ride_mode: 'cargo', service_type: 'auto_standard' })).toBe(true);
  });

  it('and not passenger rides', () => {
    expect(corporateAllowsRide(['mensajeria'], motoRide)).toBe(false);
  });

  it('a company that allows "Moto" pays moto rides but not deliveries by moto', () => {
    expect(corporateAllowsRide(['moto_standard'], motoRide)).toBe(true);
    expect(corporateAllowsRide(['moto_standard'], delivery)).toBe(false);
  });

  it('the old "Triciclo Cargo" option pays deliveries, not passenger rides', () => {
    expect(corporateAllowsRide(['triciclo_cargo'], { ride_mode: 'cargo', service_type: 'triciclo_basico' })).toBe(true);
    expect(corporateAllowsRide(['triciclo_cargo'], delivery)).toBe(true);
    expect(corporateAllowsRide(['triciclo_cargo'], { ride_mode: 'passenger', service_type: 'triciclo_basico' })).toBe(false);
  });

  it('every kind a company can choose pays some ride when it is the only one ticked', () => {
    for (const kind of CORPORATE_RIDE_KINDS) {
      const ride = kind === 'mensajeria' ? delivery : { ride_mode: 'passenger', service_type: kind };
      expect(corporateAllowsRide([kind], ride), kind).toBe(true);
    }
  });
});

describe('corporateAllowedKinds', () => {
  it('reads the old "Triciclo Cargo" as "mensajeria", once', () => {
    expect(corporateAllowedKinds(['triciclo_cargo'])).toEqual(['mensajeria']);
    expect(corporateAllowedKinds(['moto_standard', 'triciclo_cargo', 'mensajeria'])).toEqual(['moto_standard', 'mensajeria']);
  });

  it('keeps any other list as it is', () => {
    expect(corporateAllowedKinds(['auto_standard', 'mensajeria'])).toEqual(['auto_standard', 'mensajeria']);
    expect(corporateAllowedKinds([])).toEqual([]);
    expect(corporateAllowedKinds(null)).toEqual([]);
  });
});

describe('corporateRideRefusal', () => {
  const NO_LIMITS: CorporateLimits = {
    per_ride_cap_trc: 0, monthly_budget_trc: 0, current_month_spent: 0, allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
  };
  // Cuba is at UTC-4 in July.
  const at = (hour: string) => Date.parse(`2027-07-01T${hour}:00-04:00`);
  const refusal = (limits: Partial<CorporateLimits>, ride: Partial<Parameters<typeof corporateRideRefusal>[1]> = {}) =>
    corporateRideRefusal({ ...NO_LIMITS, ...limits }, { service_type: 'moto_standard', ride_mode: 'passenger', fareTrc: 1000, at: at('12:00'), ...ride });

  it('a company with no limits pays', () => {
    expect(refusal({})).toBeNull();
    expect(refusal({ current_month_spent: 900_000 })).toBeNull();
    expect(refusal({ allowed_service_types: null })).toBeNull();
  });

  it('the kind of ride', () => {
    expect(refusal({ allowed_service_types: ['auto_standard'] })).toBe('SERVICE_TYPE_NOT_ALLOWED');
    expect(refusal({ allowed_service_types: ['moto_standard'] })).toBeNull();
    expect(refusal({ allowed_service_types: ['moto_standard'] }, { ride_mode: 'cargo' })).toBe('DELIVERY_NOT_ALLOWED');
  });

  it('the most it pays for one ride, that price included', () => {
    expect(refusal({ per_ride_cap_trc: 1000 })).toBeNull();
    expect(refusal({ per_ride_cap_trc: 999 })).toBe('EXCEEDS_RIDE_CAP');
  });

  it('what is left of the month, all of it included', () => {
    expect(refusal({ monthly_budget_trc: 5000, current_month_spent: 4000 })).toBeNull();
    expect(refusal({ monthly_budget_trc: 5000, current_month_spent: 4001 })).toBe('EXCEEDS_MONTHLY_BUDGET');
  });

  it("the hours, on Cuba's clock, whatever the zone of the phone", () => {
    const day = { allowed_hours_start: '08:00:00', allowed_hours_end: '18:00:00' };
    expect(refusal(day, { at: at('08:00') })).toBeNull();
    expect(refusal(day, { at: at('18:00') })).toBeNull();
    expect(refusal(day, { at: at('07:59') })).toBe('OUTSIDE_ALLOWED_HOURS');
    expect(refusal(day, { at: at('18:01') })).toBe('OUTSIDE_ALLOWED_HOURS');
  });

  it('hours that go past midnight', () => {
    const night = { allowed_hours_start: '20:00:00', allowed_hours_end: '06:00:00' };
    expect(refusal(night, { at: at('23:30') })).toBeNull();
    expect(refusal(night, { at: at('05:00') })).toBeNull();
    expect(refusal(night, { at: at('12:00') })).toBe('OUTSIDE_ALLOWED_HOURS');
  });
});

describe('corporateRequestRidesText', () => {
  it('keeps the digits, so what is sent is always a whole number', () => {
    expect(corporateRequestRidesText('1.500')).toBe('1500');
    expect(corporateRequestRidesText('200 viajes')).toBe('200');
    expect(corporateRequestRidesText('-5')).toBe('5');
    expect(corporateRequestRidesText('unos')).toBe('');
  });

  it('never turns a number that is too big into another one', () => {
    expect(corporateRequestRidesText('1000000')).toBe('1000000');
    expect(corporateRequestRidesTooMany('1000000')).toBe(true);
    expect(corporateRequestRidesTooMany('9'.repeat(400))).toBe(true);
    expect(corporateRequestRidesTooMany('999999')).toBe(false);
    expect(corporateRequestRidesTooMany('')).toBe(false);
  });
});

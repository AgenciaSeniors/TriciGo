import { describe, expect, it } from 'vitest';
import { corporateAllowsRide, corporateRideKind } from '../corporatePolicy';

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
});

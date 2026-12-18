import { describe, expect, it } from 'vitest';
import { allowsGuestRide, guestRideContactError, guestRideFields } from '../guestRide';

describe('guest ride forms', () => {
  it('shares one validation rule for Cuban and explicit international mobile numbers', () => {
    expect(guestRideFields({ name: '  Mara   Prueba ', phone: '5 000 0100' })).toEqual({
      requester_rides_along: false, passenger_name: 'Mara Prueba', passenger_phone: '+5350000100',
    });
    expect(guestRideContactError({ name: 'Mara', phone: '+1 (202) 555-0100' })).toBeNull();
    expect(guestRideContactError({ name: 'Mara', phone: '+51234567' })).toBe('invalid_phone');
    expect(guestRideContactError({ name: 'Mara', phone: '+53 7 000 0100' })).toBe('invalid_phone');
    expect(guestRideContactError({ name: 'Mara\tPrueba', phone: '50000100' })).toBe('invalid_name');
    expect(guestRideFields(null)).toEqual({});
  });

  it('allows only an immediate personal passenger trip paid in cash or by wallet', () => {
    expect(allowsGuestRide({ paymentMethod: 'cash' })).toBe(true);
    expect(allowsGuestRide({ paymentMethod: 'tricicoin' })).toBe(true);
    for (const blocked of ['cargo', 'scheduled', 'shared', 'split', 'corporate']) {
      expect(allowsGuestRide({ paymentMethod: 'cash', [blocked]: true })).toBe(false);
    }
    expect(allowsGuestRide({ paymentMethod: 'mixed' })).toBe(false);
  });
});

import { describe, it, expect } from 'vitest';
import { formatRideAmount, rideAmountFormatter, rideAmountsInTriciCoin } from '../currency';

// TG-102 R1-02: one unit for a ride's money on every screen of both apps.
describe('rideAmountsInTriciCoin', () => {
  it('is true only for a ride paid in full with TriciCoin and not split', () => {
    expect(rideAmountsInTriciCoin({ payment_method: 'tricicoin', is_split: false })).toBe(true);
    expect(rideAmountsInTriciCoin({ payment_method: 'tricicoin' })).toBe(true);
    expect(rideAmountsInTriciCoin({ payment_method: 'tricicoin', is_split: null })).toBe(true);
  });

  it('is false for a split TriciCoin ride and for every other method', () => {
    expect(rideAmountsInTriciCoin({ payment_method: 'tricicoin', is_split: true })).toBe(false);
    for (const m of ['cash', 'mixed', 'corporate', 'card', null, undefined]) {
      expect(rideAmountsInTriciCoin({ payment_method: m })).toBe(false);
    }
  });
});

describe('formatRideAmount', () => {
  it('names TriciCoin for a TriciCoin ride, with the CUP number', () => {
    expect(formatRideAmount({ payment_method: 'tricicoin' }, 4308)).toBe('4,308 TriciCoin');
    expect(formatRideAmount({ payment_method: 'tricicoin' }, 300)).toBe('300 TriciCoin');
  });

  it('names CUP for cash, mixed, corporate and split rides', () => {
    expect(formatRideAmount({ payment_method: 'cash' }, 4308)).toBe('4,308 CUP');
    expect(formatRideAmount({ payment_method: 'mixed' }, 4308)).toBe('4,308 CUP');
    expect(formatRideAmount({ payment_method: 'corporate' }, 4308)).toBe('4,308 CUP');
    expect(formatRideAmount({ payment_method: 'tricicoin', is_split: true }, 4308)).toBe('4,308 CUP');
  });

  it('rideAmountFormatter gives the same text', () => {
    const ride = { payment_method: 'tricicoin' as const };
    expect(rideAmountFormatter(ride)(40)).toBe(formatRideAmount(ride, 40));
    expect(rideAmountFormatter({ payment_method: 'cash' })(40)).toBe('40 CUP');
  });
});

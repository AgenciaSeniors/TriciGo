import { describe, it, expect } from 'vitest';
import es from '../../../../../packages/i18n/src/locales/es/rider.json';
import en from '../../../../../packages/i18n/src/locales/en/rider.json';
import pt from '../../../../../packages/i18n/src/locales/pt/rider.json';
import { arrivedFarFromPin, destinationArrivalBodyKey, destinationArrivalTitleKey } from '../arrivalCopy';

// TG-107: "Llegaste a tu destino" on the in-progress map more than 2 km from the pin. The
// driver had marked the arrival away from it (update_ride_status_v2 path B.4, 00537), which
// sets rides.completed_far_from_pin.
describe('arrivedFarFromPin', () => {
  it('is true only once the ride is at the destination with the far-pin mark', () => {
    expect(arrivedFarFromPin({ status: 'arrived_at_destination', completed_far_from_pin: true })).toBe(true);
    expect(arrivedFarFromPin({ status: 'arrived_at_destination', completed_far_from_pin: false })).toBe(false);
    expect(arrivedFarFromPin({ status: 'arrived_at_destination' })).toBe(false);
    expect(arrivedFarFromPin({ status: 'in_progress', completed_far_from_pin: true })).toBe(false);
    expect(arrivedFarFromPin(null)).toBe(false);
  });
});

describe('destination arrival copy', () => {
  it('says "Llegaste" only at the pin', () => {
    expect(destinationArrivalTitleKey(false, false)).toBe('ride.arrived_at_destination_title');
    expect(destinationArrivalTitleKey(true, false)).toBe('delivery_trip.arrived_at_destination_title');
    expect(destinationArrivalTitleKey(false, true)).toBe('ride.arrived_far_title');
    expect(destinationArrivalTitleKey(true, true)).toBe('ride.arrived_far_title');
  });

  it('explains a far arrival, for a ride and for a delivery', () => {
    expect(destinationArrivalBodyKey(false, false)).toBeNull();
    expect(destinationArrivalBodyKey(false, true)).toBe('ride.arrived_far_body');
    expect(destinationArrivalBodyKey(true, true)).toBe('delivery_trip.arrived_far_body');
  });

  it.each([['es', es], ['en', en], ['pt', pt]] as const)('has every text in %s', (_lang, dict) => {
    const d = dict as Record<string, Record<string, string>>;
    const keys: Array<[string, string]> = [['ride', 'arrived_far_title'], ['ride', 'arrived_far_body'], ['delivery_trip', 'arrived_far_body']];
    for (const [sec, key] of keys) {
      const text = d[sec]?.[key];
      expect(typeof text).toBe('string');
      expect((text ?? '').trim()).not.toBe('');
    }
  });
});

// The ride API and the delivery forms have to agree on how long a package
// field can be. createRideSchema refuses past its limit, and the forms stop
// the field at DELIVERY_MAX_* (cross-review TG-117, R2: the instructions field
// had no limit, and the booking failed with "Verifica origen y destino").
import { describe, it, expect } from 'vitest';
import {
  DELIVERY_MAX_DESCRIPTION,
  DELIVERY_MAX_INSTRUCTIONS,
  DELIVERY_MAX_RECIPIENT_NAME,
} from '@tricigo/utils';
import { createRideSchema } from '../schemas';

const DELIVERY = {
  service_type: 'moto_standard',
  payment_method: 'cash',
  pickup_latitude: 23.1352,
  pickup_longitude: -82.3599,
  pickup_address: 'Capitolio',
  dropoff_latitude: 23.1375,
  dropoff_longitude: -82.3964,
  dropoff_address: 'Hotel Nacional',
  ride_mode: 'cargo',
  delivery_details: {
    package_description: 'Sobre',
    recipient_name: 'Ana',
    recipient_phone: '+5355551234',
  },
};

function withField(field: string, length: number) {
  return { ...DELIVERY, delivery_details: { ...DELIVERY.delivery_details, [field]: 'x'.repeat(length) } };
}

describe('the delivery forms stop each field where the ride API does', () => {
  it.each([
    ['special_instructions', DELIVERY_MAX_INSTRUCTIONS],
    ['package_description', DELIVERY_MAX_DESCRIPTION],
    ['recipient_name', DELIVERY_MAX_RECIPIENT_NAME],
  ])('%s: the form limit is taken and one more is refused', (field, max) => {
    expect(createRideSchema.safeParse(withField(field, max)).success).toBe(true);
    expect(createRideSchema.safeParse(withField(field, max + 1)).success).toBe(false);
  });
});

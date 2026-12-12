import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ValidationError } from '../errors';
import {
  contactPhoneSchema,
  createDisputeSchema,
  createRideSchema,
  cubanPhoneSchema,
  findDriversSchema,
  sendGiftSchema,
  uuidSchema,
  validate,
} from '../schemas';

describe('validate', () => {
  it('exposes only the schema message for an invalid Cuban phone', () => {
    expect(() => validate(cubanPhoneSchema, '+5511999999999')).toThrow(ValidationError);
    try {
      validate(cubanPhoneSchema, '+5511999999999');
    } catch (error) {
      expect(error).toMatchObject({
        code: 'VALIDATION_ERROR',
        statusCode: 400,
        message: 'Número cubano inválido (+53 5XXXXXXX o 6XXXXXXX)',
        details: { issues: [expect.objectContaining({ path: [] })] },
      });
    }
  });

  it('joins distinct messages in issue order and preserves every issue including nested paths', () => {
    const schema = z.object({
      name: z.string().min(1, 'Nombre requerido'),
      recipient: z.object({
        name: z.string().min(1, 'Nombre requerido'),
        phone: cubanPhoneSchema,
      }),
    });
    const data = { name: '', recipient: { name: '', phone: '+5511999999999' } };
    const result = schema.safeParse(data);
    expect(result.success).toBe(false);
    expect(() => validate(schema, data)).toThrow(ValidationError);
    try {
      validate(schema, data);
    } catch (error) {
      expect(error).toMatchObject({
        message: 'Nombre requerido; Número cubano inválido (+53 5XXXXXXX o 6XXXXXXX)',
        details: { issues: result.success ? [] : result.error.issues },
      });
    }
  });

  it('returns parsed data on success', () => {
    expect(validate(cubanPhoneSchema, '55123456')).toBe('+5355123456');
  });

  it('contactPhoneSchema takes a number from abroad and refuses one without its country', () => {
    expect(validate(contactPhoneSchema, '55123456')).toBe('+5355123456');
    expect(validate(contactPhoneSchema, '+34 612 345 678')).toBe('+34612345678');
    expect(() => validate(contactPhoneSchema, '612345678')).toThrow(/otro país/);
  });
});


describe('validate createDisputeSchema description', () => {
  const dispute = {
    ride_id: '00000000-0000-4000-8000-000000000001',
    opened_by: '00000000-0000-4000-8000-000000000002',
    reason: 'wrong_fare',
  };

  it.each([
    [9, 'Describe el problema con al menos 10 caracteres.'],
    [2001, 'La descripción no puede tener más de 2000 caracteres.'],
  ])('rejects a description of %i characters with the exact Spanish message', (length, message) => {
    const data = { ...dispute, description: 'a'.repeat(length) };

    expect(() => validate(createDisputeSchema, data)).toThrow(ValidationError);
    try {
      validate(createDisputeSchema, data);
    } catch (error) {
      expect(error).toMatchObject({ message });
    }
  });

  it.each([10, 2000])('accepts a description of %i characters', (length) => {
    const data = { ...dispute, description: 'a'.repeat(length) };

    expect(validate(createDisputeSchema, data)).toEqual(data);
  });
});

// Behaviour the schemas must keep across zod major versions (TG-26: zod 3 -> 4).
describe('schemas keep their behaviour across zod versions', () => {
  it.each([
    '00000000-0000-0000-0000-000000000001', // platform account (seeded, not RFC 9562)
    '00000000-0000-0000-0000-000000000099', // anonymous account used by account deletion
    'a1b2c3d4-e5f6-7890-abcd-ef1234567890', // hand-made seed id, version nibble 7, variant a
    'f2b1564e-c0b3-44e5-86e7-7b2c5a0ff7ad', // gen_random_uuid(), RFC v4
  ])('uuidSchema accepts the id %s', (id) => {
    expect(validate(uuidSchema, id)).toBe(id);
  });

  it.each(['abc', '00000000-0000-0000-0000-00000000001', 'g2b1564e-c0b3-44e5-86e7-7b2c5a0ff7ad'])(
    'uuidSchema rejects %s with the Spanish message',
    (id) => {
      expect(() => validate(uuidSchema, id)).toThrow('ID inválido');
    },
  );

  const ride = {
    service_type: 'triciclo_basico',
    payment_method: 'cash',
    pickup_latitude: 23.1357,
    pickup_longitude: -82.3666,
    pickup_address: 'El Capitolio',
    dropoff_latitude: 23.1455,
    dropoff_longitude: -82.3889,
    dropoff_address: 'Hotel Nacional',
  };

  it('createRideSchema keeps rider_preferences, an open object', () => {
    const data = { ...ride, rider_preferences: { quiet_ride: true, temperature: 'cool', extras: [1, 2] } };
    expect(validate(createRideSchema, data)).toEqual(data);
  });

  // zod 3's datetime(): UTC ("Z") only, seconds and their fraction optional.
  it.each([
    '2026-12-24T15:30:00.000Z', // toISOString(), what the apps send
    '2026-12-24T15:30:00Z',
    '2026-12-24T15:30:00.5Z',
    '2026-12-24T15:30Z', // minute precision: zod 4's datetime() alone rejects it
    '2024-02-29T23:59Z',
  ])('createRideSchema accepts the UTC scheduled_at %s', (at) => {
    expect(validate(createRideSchema, { ...ride, scheduled_at: at })).toMatchObject({ scheduled_at: at });
  });

  it.each([
    '2026-12-24T10:30:00-05:00', // offset
    '2026-12-24T17:30+02:00', // offset, minute precision
    '2026-12-24T15:30:00', // local, no zone
    '2026-12-24T15:30', // local, minute precision
    '2026-12-24 15:30Z', // space instead of T
    '2026-12-24T15:30:00.Z', // empty fraction
    '2023-02-29T15:30Z', // not a leap year
    '2026-12-24T24:00Z',
  ])('createRideSchema rejects the scheduled_at %s', (at) => {
    const attempt = () => validate(createRideSchema, { ...ride, scheduled_at: at });
    expect(attempt).toThrow(ValidationError);
    expect(attempt).toThrow(/^Invalid ISO datetime$/);
  });

  it('sendGiftSchema refuses a gift to oneself with its own message', () => {
    const id = 'f2b1564e-c0b3-44e5-86e7-7b2c5a0ff7ad';
    expect(() => validate(sendGiftSchema, { fromUserId: id, toUserId: id, amount: 100 })).toThrow(
      'No puedes regalar a ti mismo',
    );
  });

  it('findDriversSchema fills its defaults', () => {
    expect(
      validate(findDriversSchema, { pickup_lat: 23.1357, pickup_lng: -82.3666, service_type: 'moto_standard' }),
    ).toEqual({ pickup_lat: 23.1357, pickup_lng: -82.3666, service_type: 'moto_standard', limit: 5, radius_m: 5000 });
  });
});

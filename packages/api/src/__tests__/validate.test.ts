import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ValidationError } from '../errors';
import { cubanPhoneSchema, validate } from '../schemas';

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
});

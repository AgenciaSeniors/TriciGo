import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  deliveryAmount,
  deliveryDetailsErrorText,
  deliveryFormProblems,
  isValidRecipientPhone,
  normalizeRecipientPhone,
} from '../deliveryForm';

// TG-9 point 6: the rider app, the web and the app's web build validated the
// delivery form three different ways. The recipient's phone is also the number
// the delivery code is texted to, and send-sms hands it to D7 as stored: in
// prod, the two texts to an 8-digit number saved without +53 came back
// un_delivered, and the two to a number in international form arrived.

describe('isValidRecipientPhone', () => {
  it('accepts a Cuban number written any usual way', () => {
    for (const phone of ['51234567', '5123 4567', '+53 5123 4567', '53 51234567', '+5363234567', '(+53) 5-123-4567']) {
      expect(isValidRecipientPhone(phone), phone).toBe(true);
    }
  });

  it('accepts a Cuban landline: the driver can still call it', () => {
    expect(isValidRecipientPhone('78123456')).toBe(true);
    expect(isValidRecipientPhone('+53 24 123456')).toBe(true);
  });

  it('accepts a number from abroad in international form', () => {
    expect(isValidRecipientPhone('+1 305 555 0142')).toBe(true);
    expect(isValidRecipientPhone('+34612345678')).toBe(true);
  });

  it('rejects a Cuban number with a digit too few or too many', () => {
    for (const phone of ['5123456', '512345678', '+53512345', '123456']) {
      expect(isValidRecipientPhone(phone), phone).toBe(false);
    }
  });

  it('rejects what is not a phone', () => {
    for (const phone of ['', '   ', 'Ana', '+', '+0123456789', '15123456', '81234567x']) {
      expect(isValidRecipientPhone(phone), phone).toBe(false);
    }
  });
});

describe('normalizeRecipientPhone', () => {
  it('stores a Cuban number with +53, the form D7 delivers to', () => {
    expect(normalizeRecipientPhone('51234567')).toBe('+5351234567');
    expect(normalizeRecipientPhone(' 5123-4567 ')).toBe('+5351234567');
    expect(normalizeRecipientPhone('53 51234567')).toBe('+5351234567');
    expect(normalizeRecipientPhone('+53 5123 4567')).toBe('+5351234567');
    expect(normalizeRecipientPhone('78123456')).toBe('+5378123456');
  });

  it('keeps a number from abroad, without separators', () => {
    expect(normalizeRecipientPhone('+1 (305) 555-0142')).toBe('+13055550142');
  });

  it('leaves what it cannot read as typed, trimmed', () => {
    expect(normalizeRecipientPhone(' 123 ')).toBe('123');
  });
});

const good = {
  description: 'Una caja de zapatos',
  recipientName: 'Ana Pérez',
  recipientPhone: '51234567',
  weightKg: '',
  lengthCm: '',
  widthCm: '',
  heightCm: '',
};

describe('deliveryFormProblems', () => {
  it('finds nothing wrong in a complete form, with or without the optional fields', () => {
    expect(deliveryFormProblems(good)).toEqual([]);
    expect(deliveryFormProblems({ ...good, weightKg: '2.5', lengthCm: '40', widthCm: '30', heightCm: '20' })).toEqual([]);
  });

  it('requires what is sent, who receives it and their phone', () => {
    expect(deliveryFormProblems({ ...good, description: '  ', recipientName: '', recipientPhone: ' ' })).toEqual([
      { field: 'description', code: 'required' },
      { field: 'recipient_name', code: 'required' },
      { field: 'recipient_phone', code: 'required' },
    ]);
  });

  it('flags a phone that cannot be right', () => {
    expect(deliveryFormProblems({ ...good, recipientPhone: '5123456' })).toEqual([{ field: 'recipient_phone', code: 'invalid' }]);
  });

  it('flags a weight or a measure that is not a positive number, or a weight over 1000 kg', () => {
    // The ride's API schema caps the weight at 1000 kg: past it the delivery
    // details are refused after the ride exists, and the ride is cancelled.
    expect(deliveryFormProblems({ ...good, weightKg: '1001' })).toEqual([{ field: 'weight', code: 'invalid' }]);
    expect(deliveryFormProblems({ ...good, weightKg: '0' })).toEqual([{ field: 'weight', code: 'invalid' }]);
    // The server keeps 2 decimals: 0.001 kg would be stored as 0 (TG-4).
    expect(deliveryFormProblems({ ...good, weightKg: '0.001' })).toEqual([{ field: 'weight', code: 'invalid' }]);
    expect(deliveryFormProblems({ ...good, weightKg: '0.01' })).toEqual([]);
    expect(deliveryFormProblems({ ...good, weightKg: 'abc' })).toEqual([{ field: 'weight', code: 'invalid' }]);
    expect(deliveryFormProblems({ ...good, lengthCm: '0' })).toEqual([{ field: 'measures', code: 'invalid' }]);
    expect(deliveryFormProblems({ ...good, widthCm: '-3', heightCm: 'x' })).toEqual([{ field: 'measures', code: 'invalid' }]);
  });

  it('accepts 1000 kg and a comma as the decimal mark', () => {
    expect(deliveryFormProblems({ ...good, weightKg: '1000' })).toEqual([]);
    expect(deliveryFormProblems({ ...good, weightKg: '2,5' })).toEqual([]);
  });

  it('caps the text fields at what the API takes', () => {
    expect(deliveryFormProblems({ ...good, description: 'a'.repeat(1001) })).toEqual([{ field: 'description', code: 'invalid' }]);
    expect(deliveryFormProblems({ ...good, recipientName: 'a'.repeat(201) })).toEqual([{ field: 'recipient_name', code: 'invalid' }]);
  });
});

describe('deliveryAmount', () => {
  it('reads a weight as typed, with a comma or a dot', () => {
    expect(deliveryAmount('2,5', 'weight')).toBe(2.5);
    expect(deliveryAmount(' 12 ', 'weight')).toBe(12);
  });

  it('rounds a measure up to whole centimetres', () => {
    // parseInt sent 0.5 cm as 0, which the API refuses (positive only).
    expect(deliveryAmount('0,5', 'measure')).toBe(1);
    expect(deliveryAmount('40.2', 'measure')).toBe(41);
    expect(deliveryAmount('40', 'measure')).toBe(40);
  });

  it('gives nothing for an empty or wrong field', () => {
    for (const raw of ['', '  ', 'abc', '0', '-2']) {
      expect(deliveryAmount(raw, 'weight'), raw).toBeUndefined();
      expect(deliveryAmount(raw, 'measure'), raw).toBeUndefined();
    }
  });
});

// Cross-review TG-117 (round 3, R1): createRide wrote these sentences in
// Spanish and both screens showed them as they came, also in English and
// Portuguese. createRide now says which field and its limit, and this turns
// that into the rider's language.
describe('deliveryDetailsErrorText', () => {
  const LOCALES = join(dirname(fileURLToPath(import.meta.url)), '../../../i18n/src/locales');

  /** A t() backed by one locale file only: a key missing there comes back as the key. */
  function translator(locale: string) {
    const rider = JSON.parse(readFileSync(join(LOCALES, locale, 'rider.json'), 'utf8')) as Record<string, unknown>;
    return (key: string, options?: Record<string, unknown>): string => {
      const path = key.replace(/^rider:/, '').split('.');
      const value = path.reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], rider);
      return typeof value === 'string' ? value.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(options?.[name])) : key;
    };
  }

  const refused = (details?: Record<string, unknown>) => ({ code: 'DELIVERY_DETAILS_INVALID', message: 'x', details });

  it.each([
    ['es', 'special_instructions', 1000, 'Las instrucciones especiales pueden tener hasta 1000 caracteres.'],
    ['es', 'package_description', 1000, 'La descripción puede tener hasta 1000 caracteres.'],
    ['es', 'recipient_name', 200, 'El nombre puede tener hasta 200 caracteres.'],
    ['en', 'special_instructions', 1000, 'The special instructions can be up to 1000 characters long.'],
    ['en', 'package_description', 1000, 'The description can be up to 1000 characters long.'],
    ['en', 'recipient_name', 200, 'The name can be up to 200 characters long.'],
    ['pt', 'special_instructions', 1000, 'As instruções especiais podem ter até 1000 caracteres.'],
    ['pt', 'package_description', 1000, 'A descrição pode ter até 1000 caracteres.'],
    ['pt', 'recipient_name', 200, 'O nome pode ter até 200 caracteres.'],
  ])('%s: names %s and its limit', (locale, field, max, sentence) => {
    expect(deliveryDetailsErrorText(refused({ field, max }), translator(locale))).toBe(sentence);
  });

  it.each([
    ['es', 'No se pudieron guardar los datos del envío. Revisa el paquete y el destinatario.'],
    ['en', 'The delivery details could not be saved. Check the package and the recipient.'],
    ['pt', 'Não foi possível salvar os dados da entrega. Revise o pacote e o destinatário.'],
  ])('%s: any other refusal asks to check the package and the recipient', (locale, sentence) => {
    const t = translator(locale);
    // The server's refusal (00733) carries only a hint.
    expect(deliveryDetailsErrorText(refused({ field: null, max: null, hint: 'invalid input' }), t)).toBe(sentence);
    expect(deliveryDetailsErrorText(refused({ field: 'recipient_phone', max: null }), t)).toBe(sentence);
    expect(deliveryDetailsErrorText(refused({ field: 'recipient_name', max: null }), t)).toBe(sentence);
    expect(deliveryDetailsErrorText(refused(), t)).toBe(sentence);
    expect(deliveryDetailsErrorText(null, t)).toBe(sentence);
  });

  it('without translations loaded it still reads as a sentence', () => {
    const onlyDefaults = (key: string, options?: Record<string, unknown>) =>
      String(options?.defaultValue ?? key).replace('{{max}}', String(options?.max));
    expect(deliveryDetailsErrorText(refused({ field: 'special_instructions', max: 1000 }), onlyDefaults))
      .toBe('Las instrucciones especiales pueden tener hasta 1000 caracteres.');
    expect(deliveryDetailsErrorText(refused(), onlyDefaults))
      .toBe('No se pudieron guardar los datos del envío. Revisa el paquete y el destinatario.');
  });
});

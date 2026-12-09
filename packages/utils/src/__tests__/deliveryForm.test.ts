import { describe, expect, it } from 'vitest';
import { deliveryAmount, deliveryFormProblems, isValidRecipientPhone, normalizeRecipientPhone } from '../deliveryForm';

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

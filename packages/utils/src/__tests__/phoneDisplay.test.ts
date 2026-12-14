import { describe, it, expect } from 'vitest';
import { formatAccountPhoneForDisplay, formatPhoneForDisplay } from '../validation';
import { formatSupportPhone } from '../supportContact';

// The rider's profile showed "12025550146": GoTrue keeps auth.users.phone as
// E.164 digits without "+", and the screen printed it raw (TG-88).

describe('formatPhoneForDisplay', () => {
  it('groups a Cuban mobile like formatSupportPhone does', () => {
    expect(formatPhoneForDisplay('+5351234567')).toBe('+53 5123 4567');
    expect(formatPhoneForDisplay('5351234567')).toBe('+53 5123 4567');
    expect(formatPhoneForDisplay('+5363234567')).toBe('+53 6323 4567');
    expect(formatPhoneForDisplay('+5351234567')).toBe(formatSupportPhone('+5351234567'));
  });

  it('adds +53 to an 8-digit Cuban mobile saved without it', () => {
    expect(formatPhoneForDisplay('51234567')).toBe('+53 5123 4567');
    expect(formatPhoneForDisplay('63234567')).toBe('+53 6323 4567');
  });

  it('reads an 8-digit Cuban landline saved without +53 as Cuban, not as a foreign code', () => {
    // Delivery recipients saved before 00717 keep local landlines (deliveryForm accepts them).
    expect(formatPhoneForDisplay('78123456')).toBe('+53 7812 3456'); // Havana, not Russia (+7)
    expect(formatPhoneForDisplay('24123456')).toBe('+53 2412 3456'); // Holguín, not Gabon (+241)
    expect(formatPhoneForDisplay('7 812 3456')).toBe('+53 7812 3456');
    expect(formatPhoneForDisplay(formatPhoneForDisplay('78123456'))).toBe('+53 7812 3456');
  });

  it('puts back the + and splits the country code of a foreign number', () => {
    expect(formatPhoneForDisplay('12025550146')).toBe('+1 202 555 0146');
    expect(formatPhoneForDisplay('+12025550146')).toBe('+1 202 555 0146');
    expect(formatPhoneForDisplay('34612345678')).toBe('+34 61 234 5678'); // Spain, 2-digit code
    expect(formatPhoneForDisplay('+79123456789')).toBe('+7 912 345 6789'); // Russia, 1-digit code
    expect(formatPhoneForDisplay('+351912345678')).toBe('+351 91 234 5678'); // Portugal, 3-digit code
    expect(formatPhoneForDisplay('+5215512345678')).toBe('+52 1551 234 5678'); // 11 digits after the code: no 1-digit group
  });

  it('reads the 00 international prefix as +', () => {
    expect(formatPhoneForDisplay('0053 5123 4567')).toBe('+53 5123 4567');
    expect(formatPhoneForDisplay('0012025550146')).toBe('+1 202 555 0146');
    // 00 already brings the country code: 8 digits after it are not Cuban.
    expect(formatPhoneForDisplay('0024123456')).toBe('+241 23456');
    expect(formatPhoneForDisplay('0078123456')).toBe('+7 812 3456');
  });

  it('reads a number that already has spaces, dashes or parentheses', () => {
    expect(formatPhoneForDisplay('+1 (202) 555-0146')).toBe('+1 202 555 0146');
    expect(formatPhoneForDisplay(' +53 5123 4567 ')).toBe('+53 5123 4567');
  });

  it('is stable: formatting a formatted number changes nothing', () => {
    for (const raw of ['5351234567', '12025550146', '34612345678', '+351912345678']) {
      const once = formatPhoneForDisplay(raw);
      expect(formatPhoneForDisplay(once)).toBe(once);
    }
  });

  it('leaves what is not a phone number as it came, and nothing as empty', () => {
    expect(formatPhoneForDisplay(null)).toBe('');
    expect(formatPhoneForDisplay(undefined)).toBe('');
    expect(formatPhoneForDisplay('')).toBe('');
    expect(formatPhoneForDisplay('   ')).toBe('');
    expect(formatPhoneForDisplay('1234')).toBe('1234');
    expect(formatPhoneForDisplay('+1234567890123456')).toBe('+1234567890123456');
    expect(formatPhoneForDisplay('call me')).toBe('call me');
  });
});

describe('formatAccountPhoneForDisplay', () => {
  // The account's phone always carries its country code; GoTrue keeps it without "+".
  it('puts the + back and never reads it as a Cuban local number', () => {
    expect(formatAccountPhoneForDisplay('29022123')).toBe('+290 22123');
    expect(formatAccountPhoneForDisplay('5351234567')).toBe('+53 5123 4567');
    expect(formatAccountPhoneForDisplay('12025550146')).toBe('+1 202 555 0146');
  });

  it('leaves a phone that already has its + as formatPhoneForDisplay does, and nothing as empty', () => {
    expect(formatAccountPhoneForDisplay('+5351234567')).toBe('+53 5123 4567');
    expect(formatAccountPhoneForDisplay(' +1 (202) 555-0146 ')).toBe('+1 202 555 0146');
    expect(formatAccountPhoneForDisplay(null)).toBe('');
    expect(formatAccountPhoneForDisplay(undefined)).toBe('');
    expect(formatAccountPhoneForDisplay('')).toBe('');
  });
});

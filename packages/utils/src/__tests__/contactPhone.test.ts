import { describe, expect, it } from 'vitest';
import { isValidContactPhone, normalizeContactPhone } from '../contactPhone';

describe('contact phone', () => {
  it.each([
    ['51234567', '+5351234567'],
    ['6323-4567', '+5363234567'],
    ['53 5123 4567', '+5351234567'],
    ['+53 5123 4567', '+5351234567'],
    ['53512345', '+5353512345'],
    ['+1 (305) 555-0142', '+13055550142'],
    [' +34 612.345.678 ', '+34612345678'],
    ['+55 11 99999-9999', '+5511999999999'],
    ['+61 412 345 678', '+61412345678'],
  ])('%s is stored as %s', (raw, e164) => {
    expect(isValidContactPhone(raw)).toBe(true);
    expect(normalizeContactPhone(raw)).toBe(e164);
  });

  it.each([
    ['', 'empty'],
    ['78123456', 'a Cuban landline'],
    ['+5378123456', 'a Cuban landline with +53'],
    ['+53512345678', 'a digit too many'],
    ['5123456', 'a digit short'],
    ['3055550142', 'abroad without +'],
    ['+0512345678', 'no country starts with 0'],
    ['+1234567890123456', 'more than 15 digits'],
    ['+34abc345678', 'letters'],
    ['+51234567', 'the database would store it as a Cuban mobile'],
  ])('refuses %s (%s)', (raw) => {
    expect(isValidContactPhone(raw)).toBe(false);
    expect(normalizeContactPhone(raw)).toBe(raw.trim());
  });
});

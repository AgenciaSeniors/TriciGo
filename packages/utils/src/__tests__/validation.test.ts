import { describe, it, expect } from 'vitest';
import {
  isValidCubanPhone,
  normalizeCubanPhone,
  isValidEmail,
  isValidPlateNumber,
  plateKey,
  vehicleChangeNeedsReview,
  isPlaceholderPlate,
  vehicleCanHaveNoPlate,
  NO_PLATE_TEXT,
  MAX_VEHICLES_PER_DRIVER,
  isValidVehicleYear,
  isValidCubaLatitude,
  isValidCubaLongitude,
  isLocationInCuba,
  isValidOTP,
  sanitizeText,
  maskPhone,
  isPlaceholderEmail,
  realEmail,
} from '../validation';

// ============================================================
// isValidCubanPhone
// ============================================================
describe('isValidCubanPhone', () => {
  it('accepts valid phone with country code +535XXXXXXX', () => {
    expect(isValidCubanPhone('+5351234567')).toBe(true);
    expect(isValidCubanPhone('+5359876543')).toBe(true);
  });

  it('accepts valid phone without country code 5XXXXXXX', () => {
    expect(isValidCubanPhone('51234567')).toBe(true);
    expect(isValidCubanPhone('59876543')).toBe(true);
  });

  it('accepts new ETECSA mobile prefix 6 (63/64), with and without country code', () => {
    // Since late 2023 every new Cuban SIM is assigned a 63/64 number.
    expect(isValidCubanPhone('63234567')).toBe(true);
    expect(isValidCubanPhone('64123456')).toBe(true);
    expect(isValidCubanPhone('+5363234567')).toBe(true);
    expect(isValidCubanPhone('+5364123456')).toBe(true);
  });

  it('accepts phone with spaces/dashes', () => {
    expect(isValidCubanPhone('+53 5123 4567')).toBe(true);
    expect(isValidCubanPhone('5123-4567')).toBe(true);
  });

  it('rejects ambiguous format with parens (country code + number)', () => {
    // '(53) 51234567' → cleaned '5351234567' (10 digits) doesn't match either pattern
    expect(isValidCubanPhone('(53) 51234567')).toBe(false);
  });

  it('rejects phone that is too short', () => {
    expect(isValidCubanPhone('5123456')).toBe(false); // 7 digits
    expect(isValidCubanPhone('+535123')).toBe(false);
  });

  it('rejects phone that is too long', () => {
    expect(isValidCubanPhone('512345678')).toBe(false); // 9 digits
    expect(isValidCubanPhone('+53512345678')).toBe(false);
  });

  it('rejects phone with letters', () => {
    expect(isValidCubanPhone('5123abcd')).toBe(false);
    expect(isValidCubanPhone('+53abc12345')).toBe(false);
  });

  it('rejects landline / non-mobile prefixes (7, 2-4)', () => {
    // Cuban mobiles are 5X or 6X; landlines use 7 (Havana) and 2x/3x/4x — never 6.
    expect(isValidCubanPhone('71234567')).toBe(false);
    expect(isValidCubanPhone('+5371234567')).toBe(false);
    expect(isValidCubanPhone('41234567')).toBe(false);
  });

  it('rejects empty string', () => {
    expect(isValidCubanPhone('')).toBe(false);
  });
});

// ============================================================
// normalizeCubanPhone
// ============================================================
describe('normalizeCubanPhone', () => {
  it('adds +53 prefix to 8-digit number', () => {
    expect(normalizeCubanPhone('51234567')).toBe('+5351234567');
  });

  it('returns unchanged if already has +53 prefix', () => {
    expect(normalizeCubanPhone('+5351234567')).toBe('+5351234567');
  });

  it('adds + to number starting with 53 (10 digits)', () => {
    expect(normalizeCubanPhone('5351234567')).toBe('+5351234567');
  });

  it('strips spaces and dashes before normalizing', () => {
    expect(normalizeCubanPhone('5123 4567')).toBe('+5351234567');
    expect(normalizeCubanPhone('5123-4567')).toBe('+5351234567');
  });

  it('normalizes all three Cuban input forms to canonical +535XXXXXXX', () => {
    // The three ways a user might type the same number (55512345):
    expect(normalizeCubanPhone('55512345')).toBe('+5355512345'); // bare local 5XXXXXXX
    expect(normalizeCubanPhone('5355512345')).toBe('+5355512345'); // country code without + (535XXXXXXX)
    expect(normalizeCubanPhone('+5355512345')).toBe('+5355512345'); // already E.164
  });

  it('normalizes the new 6-prefix (63/64) forms to canonical E.164', () => {
    expect(normalizeCubanPhone('63234567')).toBe('+5363234567'); // bare local 6XXXXXXX
    expect(normalizeCubanPhone('64123456')).toBe('+5364123456');
    expect(normalizeCubanPhone('5363234567')).toBe('+5363234567'); // country code without +
    expect(normalizeCubanPhone('+5363234567')).toBe('+5363234567'); // already E.164
  });

  it('is idempotent (normalizing twice yields the same value)', () => {
    const once = normalizeCubanPhone('55512345');
    expect(normalizeCubanPhone(once)).toBe(once);
  });
});

// ============================================================
// isValidEmail
// ============================================================
describe('isValidEmail', () => {
  it('accepts valid email addresses', () => {
    expect(isValidEmail('user@example.com')).toBe(true);
    expect(isValidEmail('test.user@domain.co')).toBe(true);
    expect(isValidEmail('name+tag@gmail.com')).toBe(true);
  });

  it('rejects email without @', () => {
    expect(isValidEmail('userexample.com')).toBe(false);
  });

  it('rejects email without domain', () => {
    expect(isValidEmail('user@')).toBe(false);
    expect(isValidEmail('user@.')).toBe(false);
  });

  it('rejects email with spaces', () => {
    expect(isValidEmail('user @example.com')).toBe(false);
    expect(isValidEmail(' user@example.com')).toBe(false);
  });

  it('rejects empty string', () => {
    expect(isValidEmail('')).toBe(false);
  });
});

// ============================================================
// isValidPlateNumber
// ============================================================
describe('isValidPlateNumber', () => {
  it('accepts valid Cuban plate format (letter + 5-6 digits)', () => {
    expect(isValidPlateNumber('P123456')).toBe(true);
    expect(isValidPlateNumber('T12345')).toBe(true);
  });

  it('is case-insensitive', () => {
    expect(isValidPlateNumber('p123456')).toBe(true);
    expect(isValidPlateNumber('t12345')).toBe(true);
  });

  it('accepts plate with spaces/dashes', () => {
    expect(isValidPlateNumber('P 123456')).toBe(true);
    expect(isValidPlateNumber('P-123456')).toBe(true);
  });

  it('rejects plate with too few digits', () => {
    expect(isValidPlateNumber('P1234')).toBe(false);
  });

  it('rejects plate with too many digits', () => {
    expect(isValidPlateNumber('P1234567')).toBe(false);
  });

  it('rejects plate without leading letter', () => {
    expect(isValidPlateNumber('123456')).toBe(false);
  });

  it('rejects empty string', () => {
    expect(isValidPlateNumber('')).toBe(false);
  });
});

// ============================================================
// isValidCubaLatitude / isValidCubaLongitude
// ============================================================
describe('isValidCubaLatitude', () => {
  it('accepts latitude within Cuba (19.5 - 23.5)', () => {
    expect(isValidCubaLatitude(23.1365)).toBe(true); // Havana
    expect(isValidCubaLatitude(20.0247)).toBe(true); // Santiago de Cuba
    expect(isValidCubaLatitude(19.5)).toBe(true); // boundary
    expect(isValidCubaLatitude(23.5)).toBe(true); // boundary
  });

  it('rejects latitude outside Cuba', () => {
    expect(isValidCubaLatitude(19.4)).toBe(false);
    expect(isValidCubaLatitude(23.6)).toBe(false);
    expect(isValidCubaLatitude(25.7617)).toBe(false); // Miami
    expect(isValidCubaLatitude(0)).toBe(false);
  });
});

describe('isValidCubaLongitude', () => {
  it('accepts longitude within Cuba (-85.0 to -74.0)', () => {
    expect(isValidCubaLongitude(-82.3666)).toBe(true); // Havana
    expect(isValidCubaLongitude(-75.8219)).toBe(true); // Santiago de Cuba
    expect(isValidCubaLongitude(-85.0)).toBe(true); // boundary
    expect(isValidCubaLongitude(-74.0)).toBe(true); // boundary
  });

  it('rejects longitude outside Cuba', () => {
    expect(isValidCubaLongitude(-85.1)).toBe(false);
    expect(isValidCubaLongitude(-73.9)).toBe(false);
    expect(isValidCubaLongitude(0)).toBe(false);
  });

  it('note: Miami longitude (-80.19) overlaps Cuba range (only lat distinguishes)', () => {
    // Miami's longitude is within Cuba's longitude range
    // Distinction requires checking BOTH lat and lng (isLocationInCuba)
    expect(isValidCubaLongitude(-80.1918)).toBe(true);
  });
});

// ============================================================
// isLocationInCuba
// ============================================================
describe('isLocationInCuba', () => {
  it('accepts Havana coordinates', () => {
    expect(isLocationInCuba(23.1365, -82.3666)).toBe(true);
  });

  it('accepts Santiago de Cuba coordinates', () => {
    expect(isLocationInCuba(20.0247, -75.8219)).toBe(true);
  });

  it('rejects Miami coordinates', () => {
    expect(isLocationInCuba(25.7617, -80.1918)).toBe(false);
  });

  it('rejects Madrid coordinates', () => {
    expect(isLocationInCuba(40.4168, -3.7038)).toBe(false);
  });

  it('rejects when only lat is valid', () => {
    expect(isLocationInCuba(23.0, 0)).toBe(false);
  });

  it('rejects when only lng is valid', () => {
    expect(isLocationInCuba(0, -82.0)).toBe(false);
  });
});

// ============================================================
// isValidOTP
// ============================================================
describe('isValidOTP', () => {
  it('accepts 6-digit code', () => {
    expect(isValidOTP('123456')).toBe(true);
    expect(isValidOTP('000000')).toBe(true);
    expect(isValidOTP('999999')).toBe(true);
  });

  it('rejects code with fewer than 6 digits', () => {
    expect(isValidOTP('12345')).toBe(false);
    expect(isValidOTP('1')).toBe(false);
  });

  it('rejects code with more than 6 digits', () => {
    expect(isValidOTP('1234567')).toBe(false);
  });

  it('rejects code with letters', () => {
    expect(isValidOTP('12345a')).toBe(false);
    expect(isValidOTP('abcdef')).toBe(false);
  });

  it('rejects empty string', () => {
    expect(isValidOTP('')).toBe(false);
  });
});

// ============================================================
// sanitizeText
// ============================================================
describe('sanitizeText', () => {
  it('trims whitespace', () => {
    expect(sanitizeText('  hello  ')).toBe('hello');
  });

  it('preserves normal text', () => {
    expect(sanitizeText('Hola mundo')).toBe('Hola mundo');
  });

  it('removes control characters', () => {
    expect(sanitizeText('hello\x00world')).toBe('helloworld');
    expect(sanitizeText('test\x1Fvalue')).toBe('testvalue');
    expect(sanitizeText('del\x7Fete')).toBe('delete');
  });

  it('handles combined trim + control chars', () => {
    expect(sanitizeText('  \x00hello\x1F  ')).toBe('hello');
  });

  it('returns empty for whitespace-only input', () => {
    expect(sanitizeText('   ')).toBe('');
  });

  it('preserves unicode characters', () => {
    expect(sanitizeText('¡Hola! ñ á é')).toBe('¡Hola! ñ á é');
  });
});

// ============================================================
// maskPhone
// ============================================================
describe('maskPhone', () => {
  it('masks Cuban phone with country code', () => {
    expect(maskPhone('+5355123456')).toBe('+53 •••• 3456');
    expect(maskPhone('+5351234567')).toBe('+53 •••• 4567');
  });

  it('masks phone without country code', () => {
    expect(maskPhone('55123456')).toBe('•••• 3456');
    expect(maskPhone('51234567')).toBe('•••• 4567');
  });

  it('masks international phone with + prefix', () => {
    expect(maskPhone('+14155551234')).toBe('+1415 •••• 1234');
  });

  it('returns empty string for null/undefined/empty', () => {
    expect(maskPhone(null)).toBe('');
    expect(maskPhone(undefined)).toBe('');
    expect(maskPhone('')).toBe('');
  });

  it('handles very short numbers', () => {
    expect(maskPhone('123')).toBe('••••');
    expect(maskPhone('1234')).toBe('•••• 1234');
  });

  it('strips spaces and dashes before masking', () => {
    expect(maskPhone('+53 5512 3456')).toBe('+53 •••• 3456');
    expect(maskPhone('5512-3456')).toBe('•••• 3456');
  });
});

// ============================================================
// isPlaceholderEmail / realEmail
// ============================================================
describe('isPlaceholderEmail', () => {
  it('detects the synthetic phone-OTP placeholder', () => {
    expect(isPlaceholderEmail('phone_5351234567@tricigo.app')).toBe(true);
    expect(isPlaceholderEmail('phone_15551234567@tricigo.app')).toBe(true);
  });

  it('is case-insensitive and tolerates surrounding whitespace', () => {
    expect(isPlaceholderEmail('  PHONE_5351234567@TriciGo.App  ')).toBe(true);
  });

  it('rejects real email addresses', () => {
    expect(isPlaceholderEmail('user@example.com')).toBe(false);
    expect(isPlaceholderEmail('eduardo@tricigo.com')).toBe(false);
    // Looks similar but not the synthetic shape (has letters / wrong domain)
    expect(isPlaceholderEmail('phone_abc@tricigo.app')).toBe(false);
    expect(isPlaceholderEmail('phone_5351234567@tricigo.com')).toBe(false);
  });

  it('rejects null/undefined/empty', () => {
    expect(isPlaceholderEmail(null)).toBe(false);
    expect(isPlaceholderEmail(undefined)).toBe(false);
    expect(isPlaceholderEmail('')).toBe(false);
  });
});

describe('realEmail', () => {
  it('returns null for the synthetic placeholder', () => {
    expect(realEmail('phone_5351234567@tricigo.app')).toBeNull();
  });

  it('returns null for empty/null/undefined', () => {
    expect(realEmail('')).toBeNull();
    expect(realEmail('   ')).toBeNull();
    expect(realEmail(null)).toBeNull();
    expect(realEmail(undefined)).toBeNull();
  });

  it('returns the trimmed real email unchanged', () => {
    expect(realEmail('user@example.com')).toBe('user@example.com');
    expect(realEmail('  eduardo@tricigo.com  ')).toBe('eduardo@tricigo.com');
  });
});

// ============================================================
// plateKey / vehicleChangeNeedsReview (mirror tg_vehicles_client_guard, 00650)
// ============================================================
describe('plateKey', () => {
  it('ignores case, spaces, dashes and any other symbol, like the server', () => {
    expect(plateKey('p 123-456')).toBe('P123456');
    expect(plateKey(' P.123_456 ')).toBe('P123456');
    expect(plateKey('')).toBe('');
  });
});

describe('vehicleChangeNeedsReview', () => {
  const before = { type: 'triciclo', plate: 'P123456' };

  it('is true when the type changes', () => {
    expect(vehicleChangeNeedsReview(before, { type: 'confort', plate: 'P123456' })).toBe(true);
  });

  it('is true when the plate changes', () => {
    expect(vehicleChangeNeedsReview(before, { type: 'triciclo', plate: 'P123465' })).toBe(true);
  });

  it('is false when the plate is only rewritten', () => {
    expect(vehicleChangeNeedsReview(before, { type: 'triciclo', plate: 'p 123-456' })).toBe(false);
  });
});

describe('isValidVehicleYear', () => {
  const now = new Date('2026-11-27T12:00:00Z');

  it('accepts a 1975 Lada (reported by a driver who could not register)', () => {
    expect(isValidVehicleYear('1975', now)).toBe(true);
  });

  it('accepts a 1950s classic car', () => {
    expect(isValidVehicleYear('1955', now)).toBe(true);
  });

  it('accepts 1900 and rejects 1899', () => {
    expect(isValidVehicleYear('1900', now)).toBe(true);
    expect(isValidVehicleYear('1899', now)).toBe(false);
  });

  it('accepts the current year and rejects the next one', () => {
    expect(isValidVehicleYear('2026', now)).toBe(true);
    expect(isValidVehicleYear('2027', now)).toBe(false);
  });

  it('ignores surrounding spaces', () => {
    expect(isValidVehicleYear(' 1988 ', now)).toBe(true);
  });

  it('rejects empty, partial and non-numeric input', () => {
    expect(isValidVehicleYear('', now)).toBe(false);
    expect(isValidVehicleYear('975', now)).toBe(false);
    expect(isValidVehicleYear('1975a', now)).toBe(false);
    expect(isValidVehicleYear('abcd', now)).toBe(false);
  });

  it('uses the device clock by default', () => {
    expect(isValidVehicleYear(String(new Date().getFullYear()))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Filler plates and vehicles without a plate (00745)
// ---------------------------------------------------------------------------
describe('isPlaceholderPlate', () => {
  it('treats the examples the forms used to show as fillers', () => {
    for (const plate of ['X12345', 'P123456', 'P12345', 'P00000', 'X123456', 'A12345', 'P000000', 'x-123 45']) {
      expect(isPlaceholderPlate(plate)).toBe(true);
    }
  });

  it('treats one repeated digit as a filler', () => {
    expect(isPlaceholderPlate('M111111')).toBe(true);
    expect(isPlaceholderPlate('B 777 777')).toBe(true);
    expect(isPlaceholderPlate('00000')).toBe(true);
  });

  it('treats an empty plate and the "Sin chapa" text as no plate', () => {
    expect(isPlaceholderPlate('')).toBe(true);
    expect(isPlaceholderPlate('  - ')).toBe(true);
    expect(isPlaceholderPlate('sin chapa')).toBe(true);
    expect(isPlaceholderPlate('Sin placa')).toBe(true);
  });

  it('accepts real plates, also one that only contains 12345', () => {
    for (const plate of ['P123450', 'A372819', 'C556071', 'T12345A', 'P812345', 'M481516', 'p-481 516']) {
      expect(isPlaceholderPlate(plate)).toBe(false);
    }
  });
});

describe('vehicleCanHaveNoPlate', () => {
  it('allows motos and triciclos only', () => {
    expect(vehicleCanHaveNoPlate('moto')).toBe(true);
    expect(vehicleCanHaveNoPlate('triciclo')).toBe(true);
    expect(vehicleCanHaveNoPlate('auto')).toBe(false);
    expect(vehicleCanHaveNoPlate('confort')).toBe(false);
    // TG-4: a bicycle is always "Sin chapa".
    expect(vehicleCanHaveNoPlate('bicicleta')).toBe(true);
  });
});

describe('vehicle constants', () => {
  it('matches the server: "Sin chapa" and three vehicles', () => {
    expect(NO_PLATE_TEXT).toBe('Sin chapa');
    expect(MAX_VEHICLES_PER_DRIVER).toBe(3);
  });

  it('a plate added to, or removed from, a vehicle is a plate change', () => {
    expect(vehicleChangeNeedsReview({ type: 'moto', plate: NO_PLATE_TEXT }, { type: 'moto', plate: 'M481516' })).toBe(true);
    expect(vehicleChangeNeedsReview({ type: 'moto', plate: 'M481516' }, { type: 'moto', plate: NO_PLATE_TEXT })).toBe(true);
  });
});

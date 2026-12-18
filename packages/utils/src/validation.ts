// ============================================================
// TriciGo — Validation Utilities
// ============================================================

/**
 * Validate a Cuban phone number.
 * Cuban mobile numbers are 8 digits starting with 5 or 6:
 *   - 5XXXXXXX  (legacy prefix, since 1993)
 *   - 6XXXXXXX  (new ETECSA prefixes 63/64, assigned to every new SIM since late 2023)
 * Full E.164 form: +53 5XXXXXXX / +53 6XXXXXXX. Landlines (7 / 2x-4x) are not mobiles.
 */
export function isValidCubanPhone(phone: string): boolean {
  if (!phone) return false;
  const cleaned = phone.replace(/[\s\-()]/g, '');
  // With country code: +53 5XXXXXXX / +53 6XXXXXXX
  if (/^\+53[56]\d{7}$/.test(cleaned)) return true;
  // Without country code: 5XXXXXXX / 6XXXXXXX
  if (/^[56]\d{7}$/.test(cleaned)) return true;
  return false;
}

/**
 * Normalize a phone number to E.164 format for Cuba.
 * "51234567" → "+5351234567", "63234567" → "+5363234567"
 */
export function normalizeCubanPhone(phone: string): string {
  const cleaned = phone.replace(/[\s\-()]/g, '');
  // Already in E.164 Cuba format
  if (cleaned.startsWith('+53') && cleaned.length === 11) return cleaned;
  // Country code without +
  if (cleaned.startsWith('53') && cleaned.length === 10) return `+${cleaned}`;
  // Local mobile number (8 digits starting with 5 or 6)
  if ((cleaned.startsWith('5') || cleaned.startsWith('6')) && cleaned.length === 8) return `+53${cleaned}`;
  // Short local number without country code — prepend +53
  if (!cleaned.startsWith('+') && cleaned.length <= 8) return `+53${cleaned}`;
  // Already has +, return as-is
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
}

/**
 * Validate an email address (basic).
 */
export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * Validate a license plate number (Cuba format).
 * Common formats: P123456, T12345, etc.
 */
export function isValidPlateNumber(plate: string): boolean {
  const cleaned = plate.replace(/[\s\-]/g, '').toUpperCase();
  return /^[A-Z]\d{5,6}$/.test(cleaned);
}

/**
 * Oldest vehicle year a driver can register. Cuba still runs many cars from
 * the 1950s to the 1980s (American classics, Ladas, Moskvich), so a recent
 * cutoff locks real drivers out: a 1975 Lada was rejected under the old 1990
 * limit.
 */
export const MIN_VEHICLE_YEAR = 1900;

/**
 * Validate the year typed for a vehicle: four digits, from MIN_VEHICLE_YEAR
 * up to the current year on the device clock.
 */
export function isValidVehicleYear(year: string, now: Date = new Date()): boolean {
  const trimmed = year.trim();
  if (!/^\d{4}$/.test(trimmed)) return false;
  const value = Number(trimmed);
  return value >= MIN_VEHICLE_YEAR && value <= now.getFullYear();
}

/**
 * A plate reduced to its letters and digits, uppercase. Same rule as
 * tg_vehicles_client_guard (00650): rewriting a plate with spaces, dashes or
 * lowercase is not a change.
 */
export function plateKey(plate: string): string {
  return plate.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

/** 00745: what a moto or triciclo without a plate shows where the plate goes. */
export const NO_PLATE_TEXT = 'Sin chapa';

/** 00745: a driver keeps at most this many vehicles that are not deleted. */
export const MAX_VEHICLES_PER_DRIVER = 3;

/**
 * Whether the plate is a filler: empty, "Sin chapa", an example the forms used
 * to show (X12345, P123456, P00000...) or one repeated digit. Anchored on the
 * whole plate, so a real plate that only contains 12345 is not one. Same rule
 * as _plate_is_placeholder in the database (00745).
 */
export function isPlaceholderPlate(plate: string): boolean {
  const key = plateKey(plate);
  return key === ''
    || /^[A-Z]{0,2}(0+|12345|123456|1234567)$/.test(key)
    || /^[A-Z]{0,2}([0-9])\1{4,}$/.test(key)
    || key === 'SINCHAPA'
    || key === 'SINPLACA';
}

/**
 * 00745: only a moto or a triciclo can be registered without a plate; a bicycle (TG-4, 00781) never
 * has one.
 */
export function vehicleCanHaveNoPlate(type: string): boolean {
  return type === 'moto' || type === 'triciclo' || type === 'bicicleta';
}

/**
 * Whether saving this vehicle sends it back to review: a new type or a
 * different plate (adding or removing the plate included). Everything else
 * saves directly. Since 00745 only that vehicle goes back to review, not the
 * driver (00650 sent the whole profile).
 */
export function vehicleChangeNeedsReview(
  before: { type: string; plate: string },
  after: { type: string; plate: string },
): boolean {
  return before.type !== after.type || plateKey(before.plate) !== plateKey(after.plate);
}

/**
 * Validates a Cuban identity card number (Carnet de Identidad).
 * Format: 11 digits where first 6 are birth date (YYMMDD).
 */
export function isValidCubanId(id: string): boolean {
  if (!/^\d{11}$/.test(id)) return false;
  const month = parseInt(id.substring(2, 4), 10);
  const day = parseInt(id.substring(4, 6), 10);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

/**
 * Validate latitude is within Cuba's range.
 */
export function isValidCubaLatitude(lat: number): boolean {
  return lat >= 19.5 && lat <= 23.5;
}

/**
 * Validate longitude is within Cuba's range.
 */
export function isValidCubaLongitude(lng: number): boolean {
  return lng >= -85.0 && lng <= -74.0;
}

/**
 * Validate coordinates are within Cuba's bounding box.
 */
export function isLocationInCuba(lat: number, lng: number): boolean {
  return isValidCubaLatitude(lat) && isValidCubaLongitude(lng);
}

/**
 * Validate OTP code (6 digits).
 */
export function isValidOTP(code: string): boolean {
  return /^\d{6}$/.test(code);
}

/**
 * Mask a phone number for display, showing only country code + last 4 digits.
 * "+5355123456" → "+53 •••• 3456"
 * "55123456"    → "•••• 3456"
 */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const cleaned = phone.replace(/[\s\-()]/g, '');
  if (cleaned.length < 4) return '••••';
  const last4 = cleaned.slice(-4);
  if (cleaned.startsWith('+53')) return `+53 •••• ${last4}`;
  if (cleaned.startsWith('+')) {
    // Dynamically detect country code length (digits before subscriber number)
    const codeEnd = Math.max(2, cleaned.length - 7);
    return `${cleaned.slice(0, codeEnd)} •••• ${last4}`;
  }
  return `•••• ${last4}`;
}

/** Country calling codes with two digits; 1 and 7 have one, every other code three (ITU-T E.164 is prefix-free). */
const TWO_DIGIT_COUNTRY_CODES = new Set([
  '20', '27', '30', '31', '32', '33', '34', '36', '39', '40', '41', '43', '44', '45', '46', '47', '48', '49',
  '51', '52', '53', '54', '55', '56', '57', '58', '60', '61', '62', '63', '64', '65', '66',
  '81', '82', '84', '86', '90', '91', '92', '93', '94', '95', '98',
]);

/** "51234567" → "5123 4567", "2025550146" → "202 555 0146": a last group of 4, groups of 3 before it, never a 1-digit group. */
function groupSubscriberDigits(digits: string): string {
  if (digits.length <= 4) return digits;
  const groups = [digits.slice(-4)];
  let rest = digits.slice(0, -4);
  while (rest.length > 3) {
    groups.unshift(rest.slice(-3));
    rest = rest.slice(0, -3);
  }
  if (rest.length === 1) groups[0] = rest + groups[0];
  else if (rest) groups.unshift(rest);
  return groups.join(' ');
}

/**
 * A phone number as people read it: "+53 5123 4567", "+1 202 555 0146".
 * Display only: store and send the E.164 value. Takes E.164 with or without the
 * "+" (GoTrue keeps auth.users.phone as digits without it), with spaces, dashes
 * or parentheses, the 00 international prefix, and an 8-digit Cuban number
 * saved without +53: a mobile (5 or 6) or a landline from before migration
 * 00717 normalized phones (78123456, 24123456). Without "+" or "00", 8 digits
 * are always read as Cuban, never as a foreign country code. Anything that is
 * not 8 to 15 digits comes back as it was, trimmed.
 */
export function formatPhoneForDisplay(phone: string | null | undefined): string {
  if (!phone) return '';
  const trimmed = phone.trim();
  if (/[^\d\s\-().+]/.test(trimmed)) return trimmed;
  let digits = trimmed.replace(/\D/g, '');
  // "+" or "00" means the country code is already there: never add +53 then.
  const international = trimmed.startsWith('+') || digits.startsWith('00');
  if (!trimmed.startsWith('+') && digits.startsWith('00')) digits = digits.slice(2);
  if (!international && digits.length === 8) digits = `53${digits}`;
  if (digits.length < 8 || digits.length > 15) return trimmed;
  const codeLength = digits[0] === '1' || digits[0] === '7' ? 1 : TWO_DIGIT_COUNTRY_CODES.has(digits.slice(0, 2)) ? 2 : 3;
  return `+${digits.slice(0, codeLength)} ${groupSubscriberDigits(digits.slice(codeLength))}`;
}

/**
 * The account's own phone (auth.users.phone or users.phone) as people read it. It always
 * carries its country code, and GoTrue keeps it as digits without "+", so it is never read
 * as a Cuban local number: "29022123" is +290 22123, not +53 2902 2123. Only a phone a
 * person typed elsewhere (a delivery recipient) can be an 8-digit Cuban number without +53.
 */
export function formatAccountPhoneForDisplay(phone: string | null | undefined): string {
  if (!phone) return '';
  const trimmed = phone.trim();
  return formatPhoneForDisplay(/^\d+$/.test(trimmed) && !trimmed.startsWith('00') ? `+${trimmed}` : trimmed);
}

/**
 * Sanitize user input text (trim, remove control characters).
 */
export function sanitizeText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.trim().replace(/[\x00-\x1F\x7F]/g, '');
}

/**
 * Phone-OTP signups get a synthetic placeholder email
 * (`phone_<digits>@tricigo.app`) written to auth.users by the verify-otp Edge
 * Function. It is load-bearing for session minting (magic-link / password
 * grant) but is NOT a real address the user owns, so it must never be shown,
 * pre-filled into a form, or emailed. Detect it so the UI treats it as
 * "no email on file".
 *
 * NOTE: the same pattern is mirrored inline in Deno Edge Functions
 * (e.g. behavioral-emails) because they cannot import @tricigo/utils — keep
 * the regex in sync.
 */
const PLACEHOLDER_EMAIL_RE = /^phone_\d+@tricigo\.app$/i;

export function isPlaceholderEmail(email?: string | null): boolean {
  return !!email && PLACEHOLDER_EMAIL_RE.test(email.trim());
}

/**
 * Returns the email unless it is empty or the synthetic phone-OTP placeholder,
 * in which case it returns null (treat as "no real email on file").
 */
export function realEmail(email?: string | null): string | null {
  const e = email?.trim();
  if (!e || isPlaceholderEmail(e)) return null;
  return e;
}

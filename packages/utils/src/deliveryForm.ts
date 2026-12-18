// ============================================================
// TriciGo — the delivery form, the same rules in the app and the web
// (TG-9 point 6). They validated it three different ways.
// ============================================================

/** Spaces, dashes, dots and parentheses people put in a phone number. */
function stripPhone(raw: string): string {
  return raw.trim().replace(/[\s\-().]/g, '');
}

/** The 8 national digits of a Cuban number, or null. Cuban numbers start 2-7
 *  (5 and 6 are mobiles, the rest landlines). */
function cubanNationalDigits(cleaned: string): string | null {
  const national = cleaned.replace(/^\+?53(?=\d{8}$)/, '');
  return /^[2-7]\d{7}$/.test(national) ? national : null;
}

/** A number from abroad, in international form: + and 8 to 15 digits. */
function isForeignInternational(cleaned: string): boolean {
  return !cleaned.startsWith('+53') && /^\+[1-9]\d{7,14}$/.test(cleaned);
}

/**
 * Whether the recipient's phone can be right: a Cuban number (mobile or
 * landline, with or without +53) or a number from abroad in international
 * form. The driver calls it, and the delivery code is texted to it.
 */
export function isValidRecipientPhone(raw: string): boolean {
  const cleaned = stripPhone(raw);
  return cubanNationalDigits(cleaned) !== null || isForeignInternational(cleaned);
}

/**
 * The recipient's phone as it is stored: international form. send-sms hands
 * the stored number to D7 as it is, and in prod the code texts to 8-digit
 * numbers saved without +53 came back un_delivered. A number that is not valid
 * is returned trimmed, unchanged.
 */
export function normalizeRecipientPhone(raw: string): string {
  const cleaned = stripPhone(raw);
  const national = cubanNationalDigits(cleaned);
  if (national) return `+53${national}`;
  if (isForeignInternational(cleaned)) return cleaned;
  return raw.trim();
}

/** A positive number typed in a form field ("2,5" is 2.5), null if empty,
 *  NaN if it is not a number. */
function parseAmount(raw: string): number | null {
  const s = raw.trim().replace(',', '.');
  if (s === '') return null;
  return /^\d*\.?\d+$/.test(s) ? Number(s) : NaN;
}

export interface DeliveryFormFields {
  description: string;
  recipientName: string;
  recipientPhone: string;
  weightKg: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
}

export type DeliveryFormField = 'description' | 'recipient_name' | 'recipient_phone' | 'weight' | 'measures';

export interface DeliveryFormProblem {
  field: DeliveryFormField;
  code: 'required' | 'invalid';
}

/** The ride API's limits (packages/api/src/schemas.ts, createRideSchema). Past
 *  them the delivery details are refused after the ride exists. */
export const DELIVERY_MAX_DESCRIPTION = 1000;
export const DELIVERY_MAX_RECIPIENT_NAME = 200;
/** The special instructions are optional, with the same API limit: the forms
 *  stop the field there (cross-review TG-117, R2). */
export const DELIVERY_MAX_INSTRUCTIONS = 1000;
const MAX_WEIGHT_KG = 1000;

/**
 * What is wrong with a delivery form, in the order the fields appear. The
 * description, the recipient and their phone are required (Eduardo's decision
 * of 2026-11-27); weight and measures are optional and, when given, have to be
 * positive numbers, the weight 1000 kg at most.
 */
export function deliveryFormProblems(form: DeliveryFormFields): DeliveryFormProblem[] {
  const problems: DeliveryFormProblem[] = [];
  const description = form.description.trim();
  if (!description) problems.push({ field: 'description', code: 'required' });
  else if (description.length > DELIVERY_MAX_DESCRIPTION) problems.push({ field: 'description', code: 'invalid' });

  const name = form.recipientName.trim();
  if (!name) problems.push({ field: 'recipient_name', code: 'required' });
  else if (name.length > DELIVERY_MAX_RECIPIENT_NAME) problems.push({ field: 'recipient_name', code: 'invalid' });

  if (!form.recipientPhone.trim()) problems.push({ field: 'recipient_phone', code: 'required' });
  else if (!isValidRecipientPhone(form.recipientPhone)) problems.push({ field: 'recipient_phone', code: 'invalid' });

  const weight = parseAmount(form.weightKg);
  // The server keeps 2 decimals: 0.001 would be stored as 0 kg (TG-4, Codex review of #1551).
  if (weight !== null && !(weight >= 0.01 && weight <= MAX_WEIGHT_KG)) problems.push({ field: 'weight', code: 'invalid' });

  const measures = [form.lengthCm, form.widthCm, form.heightCm].map(parseAmount);
  if (measures.some((m) => m !== null && !(m > 0))) problems.push({ field: 'measures', code: 'invalid' });

  return problems;
}

/** A weight or measure from the form as a number, or undefined when empty or
 *  not a number. Measures are whole centimetres, like the API stores them,
 *  rounded up: 0.5 cm cut to 0 was refused by the API, and rounding down could
 *  pass a package as fitting a vehicle it does not fit. */
export function deliveryAmount(raw: string, kind: 'weight' | 'measure'): number | undefined {
  const n = parseAmount(raw);
  if (n === null || !(n > 0)) return undefined;
  return kind === 'measure' ? Math.ceil(n) : n;
}

/** The package fields createRide can name in DELIVERY_DETAILS_INVALID. */
export type DeliveryDetailsTextField = 'package_description' | 'recipient_name' | 'special_instructions';

/** Key and Spanish text of "this field is too long". The keys carry their
 *  namespace, so any i18next `t` works (the web loads `rider` too). */
const TOO_LONG_TEXT: Record<DeliveryDetailsTextField, { key: string; defaultValue: string }> = {
  package_description: {
    key: 'rider:delivery.description_too_long',
    defaultValue: 'La descripción puede tener hasta {{max}} caracteres.',
  },
  recipient_name: {
    key: 'rider:delivery.name_too_long',
    defaultValue: 'El nombre puede tener hasta {{max}} caracteres.',
  },
  special_instructions: {
    key: 'rider:delivery.instructions_too_long',
    defaultValue: 'Las instrucciones especiales pueden tener hasta {{max}} caracteres.',
  },
};

/**
 * What the rider reads for createRide's DELIVERY_DETAILS_INVALID, in their
 * language. The error's `details` carry `field` and `max` when a text is too
 * long; anything else (another field, or the server's refusal, 00733) asks to
 * check the package and the recipient. The error's own message is for logs.
 */
export function deliveryDetailsErrorText(
  err: unknown,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  const { field, max } = (err as { details?: { field?: unknown; max?: unknown } } | null)?.details ?? {};
  if (typeof field === 'string' && typeof max === 'number' && Object.prototype.hasOwnProperty.call(TOO_LONG_TEXT, field)) {
    const { key, defaultValue } = TOO_LONG_TEXT[field as DeliveryDetailsTextField];
    return t(key, { max, defaultValue });
  }
  return t('rider:delivery.details_invalid', {
    defaultValue: 'No se pudieron guardar los datos del envío. Revisa el paquete y el destinatario.',
  });
}

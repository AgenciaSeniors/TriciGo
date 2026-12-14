// ============================================================
// TriciGo — a phone typed by a person: their own in the login, or the one of
// a trusted contact, the emergency contact or who receives a gift (TG-130).
// One rule for the web, the apps and the API schemas.
// ============================================================

/**
 * The number in E.164, or null when it cannot receive an SMS: a Cuban mobile
 * (with or without +53), or a number from abroad written with + and its
 * country code. Cuban landlines are out, because an SOS is sent by SMS.
 */
function toContactE164(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s\-().]/g, '');
  const cuban = /^(?:\+?53)?([56]\d{7})$/.exec(cleaned);
  if (cuban) return `+53${cuban[1]}`;
  if (cleaned.startsWith('+53') || !/^\+[1-9]\d{7,14}$/.test(cleaned)) return null;
  // _normalize_cuban_phone (00487) ignores the "+" and would store these as Cuban
  // mobiles: +51234567 would become +5351234567, someone else's number.
  // send-sms-otp refuses them too.
  if (/^\+[56]\d{7}$/.test(cleaned)) return null;
  return cleaned;
}

export function isValidContactPhone(raw: string): boolean {
  return toContactE164(raw) !== null;
}

/** E.164 as it is stored and texted. A number that is not valid comes back trimmed, unchanged. */
export function normalizeContactPhone(raw: string): string {
  return toContactE164(raw) ?? raw.trim();
}

/** The text of a field that shows "+53" next to it: a pasted or autofilled number can bring its own. */
export function withoutCubanCode(text: string): string {
  return text.replace(/^\s*\+53\s*/, '');
}

/** Whether the number is being written with its own country code, so the "+53" next to the field has to go. */
export function hasOwnCountryCode(text: string): boolean {
  return text.trimStart().startsWith('+');
}

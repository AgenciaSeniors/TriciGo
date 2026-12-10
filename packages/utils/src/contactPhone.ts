// ============================================================
// TriciGo — the phone of another person: a trusted contact, the emergency
// contact, who receives a gift (TG-130). One rule for the web, the apps and
// the API schemas. Not for the login, which only takes Cuban mobiles.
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

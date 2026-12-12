// ============================================================
// The number send-sms hands to the SMS providers: international form (TG-85).
//
// DUPLICATE of normalizeRecipientPhone in packages/utils/src/deliveryForm.ts
// (Edge Functions run on Deno and do not import @tricigo/utils), and the same
// rule as public._normalize_recipient_phone (00717). Keep them the same:
// sms-phone.test.ts checks this copy against the one in packages/utils.
//
//   - a Cuban number (8 digits starting 2-7, with or without 53 / +53) → +53…;
//   - a number from abroad in international form (+ and 8 to 15 digits, not
//     +53) → without spaces, dashes, dots or parentheses;
//   - anything else → as it came, trimmed.
//
// Why at send time too: notify_delivery_recipient_on_accept texts the number
// delivery_details holds, and the rows saved before the app (#1354) and the
// trigger (00717) normalized it have 8 digits without +53. D7 does not deliver
// those: the two delivery code texts of 2026-11-19 came back un_delivered.
//
// Pure module with no remote imports, so packages/api's vitest runs its test.
// ============================================================

export function normalizeSmsPhone(raw: string): string {
  const cleaned = raw.trim().replace(/[\s\-().]/g, '');
  const national = cleaned.replace(/^\+?53(?=\d{8}$)/, '');
  if (/^[2-7]\d{7}$/.test(national)) return `+53${national}`;
  if (!cleaned.startsWith('+53') && /^\+[1-9]\d{7,14}$/.test(cleaned)) return cleaned;
  return raw.trim();
}

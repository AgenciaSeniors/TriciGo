/**
 * The phone to show for an account. users.phone is E.164 and follows every
 * link-phone change; the session keeps the number it was opened with, as digits
 * without "+" (GoTrue). user_metadata.phone is never read: anyone could type it
 * in the old profile form, so it may not be the account's number (TG-136).
 */
export function accountPhone(
  profilePhone: string | null | undefined,
  sessionPhone: string | null | undefined,
): string | null {
  const stored = profilePhone?.trim();
  if (stored) return stored;
  const digits = sessionPhone?.replace(/\D/g, '');
  return digits ? `+${digits}` : null;
}

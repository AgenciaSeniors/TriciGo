/**
 * The notices the driver's home sheet can show, most important first (TG-110 point 4).
 *
 * Three or more notices used to stack on the sheet and push "Conectarme" and the day's numbers
 * out of view. The sheet now shows only the first one present in this order. The order is what
 * each notice blocks:
 *  1. ineligible     — no credit: "Conectarme" is off and no ride can be accepted.
 *  2. notifications  — notifications off: no ride offer can reach the phone.
 *  3. location       — online with no position on the server: dispatch cannot see him.
 *  4. selfie         — the identity check is due; the driver can do it now.
 *  5. offerPause     — offers paused after a counted cancellation (00726), until a time.
 *  6. systemDrop     — offline: the system took him offline; "Conectarme" is the way back.
 *  7. autoNav        — online: the app is about to drive him to a busy zone ("Quedarme aquí").
 *  8. fatigue        — online: hours on shift, a suggestion to rest.
 *  9. email          — account housekeeping: the e-mail is not confirmed.
 * 10. whatsapp       — community: the drivers' WhatsApp group.
 * systemDrop is offline-only and autoNav and fatigue online-only, so their relative order never
 * matters.
 */
export const HOME_NOTICE_ORDER = [
  'ineligible',
  'notifications',
  'location',
  'selfie',
  'offerPause',
  'systemDrop',
  'autoNav',
  'fatigue',
  'email',
  'whatsapp',
] as const;

export type HomeNoticeKey = (typeof HOME_NOTICE_ORDER)[number];

/** The first notice of HOME_NOTICE_ORDER that is on, or null. */
export function firstHomeNotice<T>(
  notices: Record<HomeNoticeKey, T | null | false | undefined>,
): { key: HomeNoticeKey; node: T } | null {
  for (const key of HOME_NOTICE_ORDER) {
    const node = notices[key];
    if (node) return { key, node };
  }
  return null;
}

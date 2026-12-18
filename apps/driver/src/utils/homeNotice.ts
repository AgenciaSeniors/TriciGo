/**
 * The notices the driver's home sheet can show, most important first (TG-110 point 4).
 *
 * Three or more notices used to stack on the sheet and push "Conectarme" and the day's numbers
 * out of view. The sheet now shows only the first one present in this order. The order is what
 * each notice blocks, safest for dispatch and money first:
 *  1. connection     — off shift with no connection: "Conectarme" is off, and the line under it
 *                      (TG-113) says why. Nothing else shows beside it (round 1, B8).
 *  2. ineligible     — no credit: "Conectarme" is off and no ride can be accepted.
 *  3. location       — online with no position on the server: dispatch cannot see him at all.
 *                      Above notifications (B7): without push, offers still come by read and
 *                      Realtime; without a position none is made.
 *  4. systemDrop     — offline: the system took him offline. It expires in three hours and can be
 *                      hidden, so it goes before notifications, which never go away by themselves
 *                      and would hide it until it expired unseen (R3).
 *  5. offerPause     — offers paused after a counted cancellation (00726), until a time. The
 *                      server leaves him out of dispatch for 15, 60 or 1,440 minutes, so it goes
 *                      above everything that only weakens offers (notifications, selfie): those
 *                      can stay on for the whole pause and would hide it (m2 round 1, B7). Below
 *                      systemDrop, which is off shift only and expires within three hours.
 *  6. notifications  — notifications off: offers do not ring when the app is in the background.
 *  7. selfie         — the identity check is due; the driver can do it now.
 *  8. autoNav        — online: the app is about to drive him to a busy zone ("Quedarme aquí").
 *                      Its countdown only runs while this notice is the one shown (B6, autoNavStep).
 *  9. fatigue        — online: hours on shift, a suggestion to rest.
 * 10. email          — account housekeeping: the e-mail is not confirmed.
 * 11. whatsapp       — community: the drivers' WhatsApp group.
 * connection and systemDrop are offline-only, location, autoNav and fatigue online-only.
 */
export const HOME_NOTICE_ORDER = [
  'connection',
  'ineligible',
  'location',
  'systemDrop',
  'offerPause',
  'notifications',
  'selfie',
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

/** The auto-navigation countdown, in seconds. */
export const AUTO_NAV_SECONDS = 10;

/**
 * One second of the auto-navigation countdown (B6). While its notice is not the one on screen the
 * driver cannot see it nor press "Quedarme aquí", so it goes back to the full countdown and never
 * fires; it counts down only while shown, and fires (opens the navigation app) at the end.
 */
export function autoNavStep(seconds: number | null, shown: boolean): { next: number | null; fire: boolean } {
  if (seconds === null) return { next: null, fire: false };
  if (!shown) return { next: AUTO_NAV_SECONDS, fire: false };
  if (seconds <= 1) return { next: null, fire: true };
  return { next: seconds - 1, fire: false };
}

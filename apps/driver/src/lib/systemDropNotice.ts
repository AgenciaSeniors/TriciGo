/**
 * The notice on the home screen when the SYSTEM took the driver offline.
 *
 * The phone stops this app in the background, the heartbeat stops, and auto_offline_stale_drivers
 * takes the driver offline (it marks auto_offline_at). When the phone has also killed the
 * process, the app opens offline on purpose (a shift never starts from a dropped row: a driver who
 * closed the app to end his day is not put back online), and until now it said nothing about why.
 * A driver reported it as "me desconecta solo" (2026-11-20).
 *
 * Shown while the app is offline and the server says the system dropped the driver less than
 * SYSTEM_DROP_NOTICE_MAX_AGE_MS ago; older than that he is more likely done for the day. A person's
 * offline clears auto_offline_at, so it never shows after the driver's own "Desconectar". Closing
 * it hides it until the next drop.
 */

export const SYSTEM_DROP_NOTICE_MAX_AGE_MS = 3 * 60 * 60_000;

/** A phone clock a little behind the server must not hide a fresh drop. */
const CLOCK_SKEW_MS = 5 * 60_000;

interface DropRow {
  is_online?: boolean | null;
  auto_offline_at?: string | null;
}

export function systemDropNotice(
  profile: DropRow | null | undefined,
  isOnlineInApp: boolean,
  nowMs: number,
  dismissedDropAt: string | null,
): { dropAt: string } | null {
  if (!profile || isOnlineInApp || profile.is_online !== false) return null;
  const dropAt = profile.auto_offline_at;
  if (!dropAt || dropAt === dismissedDropAt) return null;
  const dropMs = Date.parse(dropAt);
  if (Number.isNaN(dropMs)) return null;
  const age = nowMs - dropMs;
  if (age > SYSTEM_DROP_NOTICE_MAX_AGE_MS || age < -CLOCK_SKEW_MS) return null;
  return { dropAt };
}

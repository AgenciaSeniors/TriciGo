/**
 * The driver app's answer to the silent keepalive nudge (00694).
 *
 * The phone stops this app in the background (most driver shifts end that way), its heartbeat
 * stops, and the server took the driver offline 10 minutes later. Now, after 5 minutes without a
 * heartbeat, the server sends a data-only push that wakes the app, also after the phone stopped it
 * (expo-task-manager starts the JS headless), and this answers it: a heartbeat, plus the position
 * when it can read one.
 *
 * The location service cannot be restarted from here: expo-location refuses to start it while the
 * app is not in front, and Android 14 restricts it too. A position is only readable when the
 * driver gave the "always" location permission; without it the server keeps the driver online for
 * at most 3 nudges in a row, then takes him offline as before.
 *
 * Plain functions with their dependencies passed in, so the rule is testable without Expo.
 */

export interface KeepalivePosition {
  latitude: number;
  longitude: number;
}

export interface KeepaliveDeps {
  /** The driver on shift on this device (the background task's context), or null. */
  readShiftDriverId(): Promise<string | null>;
  /** A recent position, or null when the app may not read one in the background. */
  readPosition(): Promise<KeepalivePosition | null>;
  /** driverService.answerKeepalive: 'no_session' when it was skipped for lack of a session. */
  answer(driverId: string, position: KeepalivePosition | null): Promise<'sent' | 'no_session' | void>;
}

/** 'no_session': nothing reached the server, the answer was skipped for lack of a session. */
export type KeepaliveResult = 'answered_with_position' | 'answered' | 'no_shift' | 'no_session';

/** How long the answer waits for a position before going without one. */
export const KEEPALIVE_POSITION_TIMEOUT_MS = 8_000;

function isCoordinate(p: KeepalivePosition | null): p is KeepalivePosition {
  return (
    !!p &&
    Number.isFinite(p.latitude) &&
    Number.isFinite(p.longitude) &&
    Math.abs(p.latitude) <= 90 &&
    Math.abs(p.longitude) <= 180
  );
}

async function positionWithin(deps: KeepaliveDeps, timeoutMs: number): Promise<KeepalivePosition | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    const position = await Promise.race([deps.readPosition().catch(() => null), timeout]);
    return isCoordinate(position) ? position : null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Answers the nudge for the driver on shift on this device. Throws only if the answer itself fails. */
export async function answerKeepaliveNudge(
  deps: KeepaliveDeps,
  opts: { positionTimeoutMs?: number } = {},
): Promise<KeepaliveResult> {
  const driverId = await deps.readShiftDriverId();
  if (!driverId) return 'no_shift';
  const position = await positionWithin(deps, opts.positionTimeoutMs ?? KEEPALIVE_POSITION_TIMEOUT_MS);
  const outcome = await deps.answer(driverId, position);
  if (outcome === 'no_session') return 'no_session';
  return position ? 'answered_with_position' : 'answered';
}

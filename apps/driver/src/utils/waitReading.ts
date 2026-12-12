/**
 * What the wait box at the pickup says (TG-96 point 13; from Lucía's TG-108 branch). Pure: the
 * clock comes in as `nowMs`, which the screen takes from serverNowMs, because driver_arrived_at
 * is a server time and the server charges the wait with its own clock (_wait_charge_for: whole
 * minutes, the first `freeMinutes` free).
 */
export type WaitReading =
  | { kind: 'pending' }
  | { kind: 'free'; elapsed: string; freeLeft: string }
  | { kind: 'charging'; elapsed: string; pastFreeMinutes: number };

function mmss(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function waitReading(arrivedAt: string | null | undefined, freeMinutes: number, nowMs: number): WaitReading {
  const at = arrivedAt ? Date.parse(arrivedAt) : NaN;
  if (!Number.isFinite(at)) return { kind: 'pending' };
  // A clock behind the server's would count from a negative time: start at 0.
  const elapsedS = Math.max(0, Math.floor((nowMs - at) / 1000));
  const freeS = Math.max(0, freeMinutes) * 60;
  if (elapsedS < freeS) {
    return { kind: 'free', elapsed: mmss(elapsedS), freeLeft: mmss(freeS - elapsedS) };
  }
  // Whole minutes past the free ones, as the server counts them. Not what it charges: the server
  // also caps the charged minutes (max_billable_wait_minutes), which the app does not have.
  const pastFreeMinutes = Math.max(0, Math.floor(elapsedS / 60) - Math.max(0, freeMinutes));
  return { kind: 'charging', elapsed: mmss(elapsedS), pastFreeMinutes };
}

/**
 * Clock math of a ride offer (TG-34). Everything is measured against the server's clock
 * (serverNowMs), because offer expiries are server timestamps.
 *
 * Android stops React Native timers while the app is in the background or the screen is off
 * (JavaTimerManager.onHostPause), so a countdown that only subtracts 1 per tick freezes and, on
 * resume, shows seconds that no longer exist. The card recomputes from these functions instead.
 */

/** Window used when an offer has no server expiry (legacy rides). */
export const OFFER_FALLBACK_WINDOW_MS = 30_000;

/** When the offer runs out, in ms: its server expiry, else 30 s after `nowMs`. */
export function offerDeadlineMs(expiresAt: string | null | undefined, nowMs: number): number {
  const ms = expiresAt ? Date.parse(expiresAt) : NaN;
  return Number.isFinite(ms) ? ms : nowMs + OFFER_FALLBACK_WINDOW_MS;
}

/** Whole seconds left, rounded up, never negative. */
export function offerSecondsLeft(deadlineMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
}

/** Share of the window [startMs, deadlineMs] already gone at `nowMs`, between 0 and 1. */
export function offerElapsedFraction(startMs: number, deadlineMs: number, nowMs: number): number {
  const span = deadlineMs - startMs;
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, (nowMs - startMs) / span));
}

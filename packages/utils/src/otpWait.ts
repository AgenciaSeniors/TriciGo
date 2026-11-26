/**
 * How long to tell someone to wait after send-sms-otp answers 429.
 *
 * The 429 carries `retryAfterSec`. It is the end of the per-number window (up to
 * 10 min), of the per-IP window, or of the per-number day cap (up to 24 h, fixed
 * UTC days), so minutes alone would show "1380 min". Rounded up so the wait shown
 * is never shorter than the real one.
 */
export interface OtpWait {
  unit: 'minutes' | 'hours';
  count: number;
}

const ONE_DAY_SEC = 24 * 60 * 60;

/**
 * The wait in seconds, cleaned up: a missing, zero, negative or non-finite value
 * (a malformed Retry-After can arrive as Infinity) counts as one minute, and
 * nothing waits longer than a day, the longest window the server has. The screen
 * uses this both for the message and for how long the button stays off, so the
 * two always agree.
 */
export function otpWaitSeconds(retryAfterSec: number): number {
  if (!Number.isFinite(retryAfterSec) || retryAfterSec <= 0) return 60;
  return Math.min(retryAfterSec, ONE_DAY_SEC);
}

export function otpWait(retryAfterSec: number): OtpWait {
  const sec = otpWaitSeconds(retryAfterSec);
  const minutes = Math.max(1, Math.ceil(sec / 60));
  if (minutes < 60) return { unit: 'minutes', count: minutes };
  return { unit: 'hours', count: Math.ceil(sec / 3600) };
}

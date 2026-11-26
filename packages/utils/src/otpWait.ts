/**
 * How long to tell someone to wait after send-sms-otp answers 429.
 *
 * The 429 carries `retryAfterSec`. It is the end of the per-number window (up to
 * 10 min), of the per-IP window, or of the per-number day cap (up to 24 h, fixed
 * UTC days), so minutes alone would show "1380 min". Rounded up so the wait shown
 * is never shorter than the real one; anything unreadable counts as one minute.
 */
export interface OtpWait {
  unit: 'minutes' | 'hours';
  count: number;
}

export function otpWait(retryAfterSec: number): OtpWait {
  const sec = Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec : 60;
  const minutes = Math.max(1, Math.ceil(sec / 60));
  if (minutes < 60) return { unit: 'minutes', count: minutes };
  return { unit: 'hours', count: Math.ceil(sec / 3600) };
}

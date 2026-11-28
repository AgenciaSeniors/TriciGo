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

/** How long the login screen keeps "send code" off after a 429, and what it says. */
export interface OtpSendBlock {
  untilMs: number;
  wait: OtpWait;
}

/**
 * Ties a 429 to the number that was sent. The number field stays editable while a
 * send is out, so the answer can arrive after the person typed another number. That
 * late 429 belongs to the old number and must not turn the button off, nor show a
 * wait, for the new one (cross-review R1, 2026-11-28). Editing the number already
 * turns the button back on after a block; this covers the answer that is still out.
 *
 * One gate per screen. `send()` when a send starts gives its ticket; `edit()` on every
 * change of the number or of its dial code; `rateLimited(ticket, retryAfterSec, now)`
 * gives the block for that send's 429, or null when the number changed since.
 */
export interface OtpSendGate {
  send(): number;
  edit(): void;
  rateLimited(ticket: number, retryAfterSec: number, nowMs: number): OtpSendBlock | null;
}

export function createOtpSendGate(): OtpSendGate {
  let edits = 0;
  return {
    send: () => edits,
    edit: () => {
      edits += 1;
    },
    rateLimited: (ticket, retryAfterSec, nowMs) => {
      if (ticket !== edits) return null;
      const sec = otpWaitSeconds(retryAfterSec);
      return { untilMs: nowMs + sec * 1000, wait: otpWait(sec) };
    },
  };
}

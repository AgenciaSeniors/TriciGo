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
 * gives the block for that send's 429, or null when the number changed since;
 * `current(ticket)` says whether any other answer to that send (a success) still belongs
 * to the number on screen.
 */
export interface OtpSendGate {
  send(): number;
  edit(): void;
  current(ticket: number): boolean;
  rateLimited(ticket: number, retryAfterSec: number, nowMs: number): OtpSendBlock | null;
}

export function createOtpSendGate(): OtpSendGate {
  let edits = 0;
  const current = (ticket: number) => ticket === edits;
  return {
    send: () => edits,
    edit: () => {
      edits += 1;
    },
    current,
    rateLimited: (ticket, retryAfterSec, nowMs) => {
      if (!current(ticket)) return null;
      const sec = otpWaitSeconds(retryAfterSec);
      return { untilMs: nowMs + sec * 1000, wait: otpWait(sec) };
    },
  };
}

/**
 * After a 429 the login offers the code screen ("¿Ya te llegó un código? Escríbelo"): a code
 * from an earlier send can still be valid (a resend repeats the live code, which lives up to
 * 30 min), and with the day cap the wait can be almost 24 h. The offer is shown after every
 * 429 for the number on screen, decided in the app from the 429 alone: send-sms-otp does not say
 * whether a live code exists, and the offer adds no way to learn it.
 *
 * The code screen's resend timer then starts with what is left of the server's wait instead
 * of 60 s. These helpers carry that wait through the route param.
 */

/** Seconds the code screen's resend timer counts down from: `otpWaitSeconds`, rounded up. */
export function otpResendSeconds(sec: number): number {
  return Math.ceil(otpWaitSeconds(sec));
}

/**
 * The `wait` route param the login passes when the offer is tapped: what is left of the block.
 * The block is a countdown started at the 429, so a phone clock set back before the tap does not
 * make the wait grow.
 */
export function otpResendWaitParam(block: OtpCountdown, nowMs: number): string {
  return String(otpResendSeconds(otpCountdownLeft(tickOtpCountdown(block, nowMs))));
}

/**
 * Reads the `wait` route param on the code screen. Without it (the normal path after a send)
 * the timer starts at 60 s, as before. It is a deep-link param, so anything else is cleaned
 * the same way as a 429: broken values give 60 s and nothing waits more than a day.
 */
export function parseOtpResendWait(param: string | string[] | undefined): number {
  const raw = Array.isArray(param) ? param[0] : param;
  return otpResendSeconds(raw === undefined ? Number.NaN : Number(raw));
}

/**
 * Whole seconds left until `untilMs`, never below 0. The code screen counts from a deadline
 * and not by ticks: JS timers stop while the app is in the background, and with an hours-long
 * wait a tick counter would come back behind the real one.
 */
export function otpSecondsLeft(untilMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((untilMs - nowMs) / 1000));
}

/**
 * The code screen's resend countdown. A clock that goes forward is time that passed (the app may
 * have been in the background), so it counts. A clock that goes back is the phone's time being
 * changed (Cuban phones often run with a wrong clock and correct it on their own), and would make
 * the wait grow: the deadline moves back with it.
 */
export interface OtpCountdown {
  untilMs: number;
  seenMs: number;
}

export function startOtpCountdown(sec: number, nowMs: number): OtpCountdown {
  return { untilMs: nowMs + sec * 1000, seenMs: nowMs };
}

export function tickOtpCountdown(countdown: OtpCountdown, nowMs: number): OtpCountdown {
  const back = Math.max(0, countdown.seenMs - nowMs);
  return { untilMs: countdown.untilMs - back, seenMs: nowMs };
}

/** Whole seconds left on the countdown, as of its last tick. */
export function otpCountdownLeft(countdown: OtpCountdown): number {
  return otpSecondsLeft(countdown.untilMs, countdown.seenMs);
}

/** The countdown on the resend button: `0:59`, `9:42`, `23:15:02`. A day-cap wait in seconds would read `86400s`. */
export function formatOtpCountdown(sec: number): string {
  const total = Number.isFinite(sec) && sec > 0 ? Math.ceil(sec) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`;
  return `${minutes}:${seconds}`;
}

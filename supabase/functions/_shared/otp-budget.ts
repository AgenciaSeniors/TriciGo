// ============================================================
// How many login codes a phone number can get, and fail, in a day.
//
// send-sms-otp already allows 3 codes per number every 10 minutes (6 until
// 2026-11-26), and
// verify-otp and link-phone 10 checks each per number every 10 minutes, in
// separate buckets. Nothing capped the day: an attacker could make a number
// receive 864 SMS a day (our D7 bill, and the owner's phone buzzing all day),
// and check about 2,880 guesses a day against it (both endpoints use the same
// verify_cuba_otp, and a link-phone hit turns into a login through verify-otp's
// "recently verified" re-mint). At one million codes that is ~0.3 % a day of
// taking over the account behind the number, ~8 % a month.
//
// The day caps below sit well above what real users needed in 30 days of
// production (measured 2026-10-08 on rate_limits: at most 9 sends and 7
// link-phone checks per number in a day, verify-otp at most 6 outside the
// store-review demo phones):
//  - OTP_SEND_DAILY_MAX codes sent per number (send-sms-otp; the demo phones,
//    which get a fixed code and no SMS, keep their exemption).
//  - OTP_FAIL_DAILY_MAX failed checks per number, shared by verify-otp and
//    link-phone. A token is taken before the check and given back when the code
//    is right, so only wrong, expired or exhausted codes count. That also bounds
//    guesses against the demo phones' fixed code, which never rotates.
//
// Someone who burns a number's budget locks its owner out of OTP until the
// window rolls (fixed UTC days, like every check_rate_limit window). That was
// already possible by keeping the 10-minute buckets full; it is the price of a
// guess budget of 20 a day instead of thousands.
//
// Pure module with no remote imports, so packages/api's vitest runs its test.
// ============================================================

export const OTP_DAY_MS = 24 * 60 * 60 * 1000;

// The per-number and foreign budgets of send-sms-otp, here so the automatic recovery after a D7
// failure receipt (TG-152, _shared/sms-otp-resend.ts) charges the same buckets with the same
// windows. See send-sms-otp/index.ts for why these values.
export const OTP_PHONE_WINDOW_MAX = 3;
export const OTP_PHONE_WINDOW_MS = 10 * 60 * 1000;
export const otpPhoneKey = (phone: string) => `send-sms-otp:phone:${phone}`;
export const OTP_FOREIGN_DAILY_MAX = 20;
export const OTP_FOREIGN_WINDOW_MS = 24 * 60 * 60 * 1000;
export const OTP_FOREIGN_KEY = 'send-sms-otp:foreign:global';

/** The SMS text of a login code. One formatter for every submission of it (first, fallback, repeat). */
export const otpSmsText = (code: string) => `Tu código TriciGo es ${code}. Vence en 10 min. No lo compartas.`;
export const OTP_SEND_DAILY_MAX = 15;
export const OTP_FAIL_DAILY_MAX = 20;

// Not under send-sms-otp: or verify-otp:. The SMS watchdog (00556) and
// supabase/sms-delivery-health-check.sql read send-sms-otp:phone:% as one row
// per real send and the rest of send-sms-otp:% as per-IP buckets.
export const otpSendDayKey = (phone: string) => `otp-send-day:${phone}`;
export const otpFailDayKey = (phone: string) => `otp-fail-day:${phone}`;

// ── Resend cooldown and repeated codes (2026-11-26) ─────────────────────────
// After a signup spike emptied the D7 balance, codes were marked delivered but
// most did not arrive, and people kept asking for more. Two rules cut the SMS
// that nobody can use:
//
//  1. A number texted less than OTP_RESEND_COOLDOWN_MS ago gets no new SMS; the
//     caller answers exactly as if it had sent one. The apps open the resend
//     button 60 s after the answer, so this never holds back a tap on it: it
//     only catches double taps and repeated requests (3 within 300 ms were seen).
//
//  2. A resend while the current code is still valid texts the SAME code, so any
//     SMS that arrives works. verify_cuba_otp (00213) checks only the newest
//     active row and allows 5 attempts per row; the resend reuses that row and
//     does not reset its attempts, so it adds no guesses. A new code (a new row
//     with 5 fresh attempts, as before) is issued when the current one has fewer
//     than OTP_REPEAT_MIN_ATTEMPTS_LEFT attempts left, expired, or was first sent
//     CODE_REPEAT_MAX_AGE_MS ago, which caps a code's life at that plus
//     OTP_TTL_MS (30 min). Two attempts left, not one: a check that lands while
//     the SMS is out spends one, and with one left the person would get a code
//     with none (Codex review on #1287). Two checks in that same second can still
//     do it; the code then answers too_many_attempts and the next resend, 60 s
//     later, issues a new one.
//
// "When was this number last texted" is read from the code row: every send sets
// expires_at to the send time + OTP_TTL_MS, and a send that D7 rejects puts it
// back (or, for a brand-new row, moves it out of the cooldown). So
// expires_at − OTP_TTL_MS is the last send. The rows are read and written by
// send-sms-otp only; verify-otp and link-phone only read them through
// verify_cuba_otp and the "recently verified" lookup, which ignore expires_at
// of verified rows.
export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5; // verify_cuba_otp, 00213
export const OTP_REPEAT_MIN_ATTEMPTS_LEFT = 2;
/** A code is repeated only while its attempts are below this (3 used at most). */
export const OTP_REPEAT_ATTEMPTS_BELOW = OTP_MAX_ATTEMPTS - OTP_REPEAT_MIN_ATTEMPTS_LEFT + 1;
export const CODE_REPEAT_MAX_AGE_MS = 20 * 60 * 1000;

// Requests that arrive together all read "no recent SMS" before any of them
// writes, so the first one also takes this one-token lock (60 s fixed window)
// and the rest are held back. A send that does not go out gives it back. Not
// under send-sms-otp: for the same reason as the day keys above.
export const OTP_SEND_LOCK_WINDOW_MS = 60 * 1000;
export const otpSendLockKey = (phone: string) => `otp-send-lock:${phone}`;

const ms = (v: unknown): number => (typeof v === 'string' ? Date.parse(v) : NaN);

/**
 * When the code was last handed to a provider: `last_dispatch_at` (00786, TG-152), which an
 * automatic recovery inside the first minute also moves; else the legacy expires_at - 10 min.
 */
export function lastDispatchMs(row: { expires_at?: unknown; last_dispatch_at?: unknown }): number {
  const recorded = ms(row.last_dispatch_at);
  return Number.isFinite(recorded) ? recorded : ms(row.expires_at) - OTP_TTL_MS;
}

/** True when the code row says the number was texted less than 60 s ago. Unreadable → false (send). */
export function isWithinResendCooldown(row: { expires_at?: unknown; last_dispatch_at?: unknown }, nowMs: number): boolean {
  const lastSend = lastDispatchMs(row);
  return Number.isFinite(lastSend) && lastSend > nowMs - OTP_RESEND_COOLDOWN_MS;
}

/** True when a resend should text this code again instead of a new one. Unreadable → false (new code). */
export function canRepeatCode(row: { attempts?: unknown; created_at?: unknown }, nowMs: number): boolean {
  const created = ms(row.created_at);
  return typeof row.attempts === 'number' && row.attempts < OTP_REPEAT_ATTEMPTS_BELOW
    && Number.isFinite(created) && created > nowMs - CODE_REPEAT_MAX_AGE_MS;
}

/**
 * A six-digit login code. `byte % 10` over 0-255 makes 0-5 more likely than
 * 6-9 (26 vs 25 bytes each), which makes "000000" about 10 % likelier than a
 * fair code; bytes 250-255 are dropped instead.
 */
export function generateOtpCode(
  fill: (buf: Uint8Array) => Uint8Array = (buf) => crypto.getRandomValues(buf),
): string {
  let code = '';
  while (code.length < 6) {
    for (const byte of fill(new Uint8Array(16))) {
      if (byte >= 250) continue;
      code += String(byte % 10);
      if (code.length === 6) break;
    }
  }
  return code;
}

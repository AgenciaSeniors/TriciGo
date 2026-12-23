import { describe, expect, it } from 'vitest';
import {
  OTP_FAIL_DAILY_MAX,
  OTP_SEND_DAILY_MAX,
  OTP_DAY_MS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  canRepeatCode,
  generateOtpCode,
  isWithinResendCooldown,
  otpFailDayKey,
  otpSendDayKey,
  otpSendLockKey,
} from './otp-budget';

/** A random source that hands out `bytes` in order, then zeros. */
function scripted(bytes: number[]) {
  let i = 0;
  return (buf: Uint8Array) => {
    for (let j = 0; j < buf.length; j++) buf[j] = i < bytes.length ? bytes[i++] : 0;
    return buf;
  };
}

describe('generateOtpCode', () => {
  it('returns six digits', () => {
    for (let n = 0; n < 200; n++) expect(generateOtpCode()).toMatch(/^\d{6}$/);
  });

  it('skips bytes from 250 to 255, which would make 0-5 more likely than 6-9', () => {
    expect(generateOtpCode(scripted([255, 250, 7, 251, 13, 249, 0, 120, 99]))).toBe('739009');
  });

  it('keeps drawing until it has six digits', () => {
    expect(generateOtpCode(scripted([...Array(40).fill(255), 1, 2, 3, 4, 5, 6]))).toBe('123456');
  });

  it('gives every digit the same weight over the bytes it accepts', () => {
    const counts = Array(10).fill(0);
    for (let b = 0; b < 256; b++) {
      const code = generateOtpCode(scripted([b, b, b, b, b, b, 0, 0, 0, 0, 0, 0]));
      if (b < 250) counts[Number(code[0])]++;
    }
    expect(counts).toEqual(Array(10).fill(25));
  });
});

describe('daily budgets', () => {
  it('sit above what real users needed in 30 days of production', () => {
    // Measured 2026-10-08 on rate_limits: at most 9 sends and 7 link-phone checks
    // per number in a day; verify-otp at most 6 outside the store-review demo phones.
    expect(OTP_SEND_DAILY_MAX).toBeGreaterThanOrEqual(15);
    expect(OTP_FAIL_DAILY_MAX).toBeGreaterThanOrEqual(20);
    expect(OTP_DAY_MS).toBe(24 * 60 * 60 * 1000);
  });

  it('use keys the SMS watchdog does not read', () => {
    // 00556 and sms-delivery-health-check.sql read send-sms-otp:phone:% as "one
    // per real send" and send-sms-otp:% minus that as per-IP buckets.
    for (const key of [otpSendDayKey('+5355512345'), otpFailDayKey('+5355512345'), otpSendLockKey('+5355512345')]) {
      expect(key.startsWith('send-sms-otp:')).toBe(false);
      expect(key.startsWith('verify-otp:')).toBe(false);
      expect(key.endsWith('+5355512345')).toBe(true);
    }
    expect(otpSendDayKey('+5355512345')).not.toBe(otpFailDayKey('+5355512345'));
  });
});

describe('resend cooldown and repeated codes', () => {
  const NOW = Date.parse('2026-11-26T12:00:00Z');
  // A code's expiry is set to "texted at + OTP_TTL_MS" on every send, so the expiry
  // tells when the number was last texted.
  const textedAgo = (ms: number) => new Date(NOW - ms + OTP_TTL_MS).toISOString();
  const createdAgo = (ms: number) => new Date(NOW - ms).toISOString();

  it('holds a resend back for 60 seconds after the last SMS, and not one second more', () => {
    expect(OTP_RESEND_COOLDOWN_MS).toBe(60_000);
    expect(isWithinResendCooldown({ expires_at: textedAgo(0) }, NOW)).toBe(true);
    expect(isWithinResendCooldown({ expires_at: textedAgo(59_000) }, NOW)).toBe(true);
    expect(isWithinResendCooldown({ expires_at: textedAgo(60_000) }, NOW)).toBe(false);
    expect(isWithinResendCooldown({ expires_at: textedAgo(61_000) }, NOW)).toBe(false);
  });

  it('reads the last dispatch from last_dispatch_at when it is there (TG-152): an automatic repeat moves it', () => {
    const at = (ms: number) => new Date(NOW - ms).toISOString();
    // The expiry says 2 minutes ago, the recorded dispatch 10 s ago: held back.
    expect(isWithinResendCooldown({ expires_at: textedAgo(120_000), last_dispatch_at: at(10_000) }, NOW)).toBe(true);
    // A failed repeat restored an older dispatch: the expiry no longer decides.
    expect(isWithinResendCooldown({ expires_at: textedAgo(0), last_dispatch_at: at(60_000) }, NOW)).toBe(false);
    // A null last_dispatch_at (a legacy row) falls back to the expiry.
    expect(isWithinResendCooldown({ expires_at: textedAgo(10_000), last_dispatch_at: null }, NOW)).toBe(true);
  });

  it('lets a code through when its expiry cannot be read', () => {
    expect(isWithinResendCooldown({ expires_at: 'not a date' }, NOW)).toBe(false);
    expect(isWithinResendCooldown({ expires_at: null }, NOW)).toBe(false);
  });

  it('repeats a code with two or more attempts left that was first sent less than 20 minutes ago', () => {
    expect(canRepeatCode({ attempts: 0, created_at: createdAgo(60_000) }, NOW)).toBe(true);
    expect(canRepeatCode({ attempts: 3, created_at: createdAgo(19 * 60_000) }, NOW)).toBe(true);
  });

  it('issues a new code when only one attempt is left, so a check during the send cannot use it up', () => {
    // A repeated code keeps its attempts. With one left, a check that lands while the SMS
    // is out would leave the person holding a code with none (Codex review on #1287).
    expect(canRepeatCode({ attempts: 4, created_at: createdAgo(60_000) }, NOW)).toBe(false);
  });

  it('issues a new code once the current one used its 5 attempts or is 20 minutes old', () => {
    expect(canRepeatCode({ attempts: 5, created_at: createdAgo(60_000) }, NOW)).toBe(false);
    expect(canRepeatCode({ attempts: 0, created_at: createdAgo(20 * 60_000) }, NOW)).toBe(false);
    expect(canRepeatCode({ attempts: 0, created_at: 'not a date' }, NOW)).toBe(false);
    expect(canRepeatCode({ attempts: null, created_at: createdAgo(60_000) }, NOW)).toBe(false);
  });
});

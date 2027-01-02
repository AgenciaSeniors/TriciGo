import type { ReferralErrorCode } from '@tricigo/api/services/referral';

/**
 * Locale key of each referral refusal. The service keeps Spanish messages
 * (callers compare them); screens show these keys so English and Portuguese
 * read their own language (QA R8-01). Typed by the service's codes, so a
 * renamed code fails to compile instead of falling back to Spanish.
 */
export const REFERRAL_ERROR_KEYS: Record<ReferralErrorCode, string> = {
  REFERRAL_CODE_INVALID: 'profile.referral_error_code_invalid',
  REFERRAL_OWN_CODE: 'profile.referral_error_own_code',
  REFERRAL_ALREADY_USED: 'profile.referral_error_already_used',
  REFERRAL_PHONE_REQUIRED: 'profile.referral_error_phone_required',
};

/** The locale key for a referral refusal, or null for any other error. */
export function referralErrorKey(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(REFERRAL_ERROR_KEYS, code)
    ? REFERRAL_ERROR_KEYS[code as ReferralErrorCode]
    : null;
}

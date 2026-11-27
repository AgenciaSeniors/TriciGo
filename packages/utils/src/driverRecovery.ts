// Driver account recovery (00706): what the onboarding does after the signup check,
// and which driver.json message goes with each server answer.
import type { SignupConflictAction, SignupConflicts } from '@tricigo/types';

/**
 * The phone wins over the carnet: signing in with that number lands in the old
 * account, which is the whole point. A failed check (null) lets the form go on;
 * the carnet trigger and link-phone stay as backstops.
 */
export function signupConflictAction(r: SignupConflicts | 'rate_limited' | null): SignupConflictAction {
  if (r === 'rate_limited') return 'rate_limited';
  if (!r) return 'continue';
  if (r.phoneTaken) return 'phone_taken';
  if (r.identityTaken) return 'identity_taken';
  return 'continue';
}

const ERROR_KEYS: Record<string, string> = {
  wrong_code: 'email_code.error_wrong',
  locked: 'email_code.error_locked',
  code_expired: 'email_code.error_expired',
  no_code: 'email_code.error_expired',
  cooldown: 'email_code.error_wait',
  too_many_hour: 'email_code.error_wait',
  too_many_day: 'email_code.error_wait',
  rate_limited: 'email_code.error_wait',
  email_already_taken: 'email_code.error_taken',
  send_failed: 'email_code.error_send',
  target_not_empty: 'recover.error_not_empty',
  old_account_unavailable: 'recover.error_unavailable',
  no_way_back: 'recover.error_no_way_back',
  phone_move_failed: 'recover.error_phone_move_failed',
  revoke_failed: 'recover.error_revoke_failed',
  driver_on_trip: 'recover.error_on_trip',
};

/** The driver.json key for an email-code or move-driver-phone error code. */
export function emailCodeErrorKey(code: string | null | undefined): string {
  return ERROR_KEYS[code ?? ''] ?? 'email_code.error_generic';
}

import { describe, expect, it } from 'vitest';
import { emailCodeErrorKey, signupConflictAction } from '../driverRecovery';

const none = { phoneTaken: false, identityTaken: false, phoneSuffix: null, emailMasked: null, recoverable: false };

describe('signupConflictAction', () => {
  it('continues when nothing is taken, or when the check could not run', () => {
    expect(signupConflictAction(none)).toBe('continue');
    expect(signupConflictAction(null)).toBe('continue');
  });

  it('the number wins over the carnet: signing in with it lands in the old account', () => {
    expect(signupConflictAction({ ...none, phoneTaken: true, identityTaken: true })).toBe('phone_taken');
    expect(signupConflictAction({ ...none, identityTaken: true })).toBe('identity_taken');
  });

  it('too many checks stop the form', () => {
    expect(signupConflictAction('rate_limited')).toBe('rate_limited');
  });
});

describe('emailCodeErrorKey', () => {
  it('maps the server answers to the driver copy', () => {
    expect(emailCodeErrorKey('wrong_code')).toBe('email_code.error_wrong');
    expect(emailCodeErrorKey('locked')).toBe('email_code.error_locked');
    expect(emailCodeErrorKey('code_expired')).toBe('email_code.error_expired');
    expect(emailCodeErrorKey('no_code')).toBe('email_code.error_expired');
    expect(emailCodeErrorKey('cooldown')).toBe('email_code.error_wait');
    expect(emailCodeErrorKey('too_many_day')).toBe('email_code.error_wait');
    expect(emailCodeErrorKey('rate_limited')).toBe('email_code.error_wait');
    expect(emailCodeErrorKey('email_already_taken')).toBe('email_code.error_taken');
    expect(emailCodeErrorKey('target_not_empty')).toBe('recover.error_not_empty');
    expect(emailCodeErrorKey('old_account_unavailable')).toBe('recover.error_unavailable');
    expect(emailCodeErrorKey('no_way_back')).toBe('recover.error_no_way_back');
    expect(emailCodeErrorKey('phone_move_failed')).toBe('recover.error_phone_move_failed');
  });

  it('anything else is the generic message', () => {
    expect(emailCodeErrorKey('send_failed')).toBe('email_code.error_send');
    expect(emailCodeErrorKey('whatever')).toBe('email_code.error_generic');
    expect(emailCodeErrorKey(undefined)).toBe('email_code.error_generic');
  });
});

import { describe, expect, it } from 'vitest';
import { REFERRAL_ERROR_MESSAGES } from '@tricigo/api/services/referral';
import { REFERRAL_ERROR_KEYS, referralErrorKey } from '../referralErrorText';

describe('referralErrorKey', () => {
  it('has a locale key for every code the service throws', () => {
    expect(Object.keys(REFERRAL_ERROR_KEYS).sort()).toEqual(Object.keys(REFERRAL_ERROR_MESSAGES).sort());
  });

  it('maps a referral refusal to its key', () => {
    expect(referralErrorKey({ code: 'REFERRAL_OWN_CODE' })).toBe('profile.referral_error_own_code');
  });

  it('leaves any other error to the caller', () => {
    expect(referralErrorKey(new Error('permission denied'))).toBeNull();
    expect(referralErrorKey({ code: 'toString' })).toBeNull();
    expect(referralErrorKey(null)).toBeNull();
  });
});

import { isForeignCodesUsedUp, type RateLimitError } from '@tricigo/api';
import { otpWait } from '@tricigo/utils';

type Translate = (key: string, options: { ns: 'common'; count: number }) => string;

/**
 * What to say when send-sms-otp answers 429: how long to wait, and that it is the
 * day's cap of codes for other countries when it is that one (TG-130).
 */
export function otpWaitText(t: Translate, err: RateLimitError): string {
  const { unit, count } = otpWait(err.retryAfterSec);
  const hours = unit === 'hours';
  return isForeignCodesUsedUp(err)
    ? t(hours ? 'auth.foreign_codes_used_up_hours' : 'auth.foreign_codes_used_up_minutes', { ns: 'common', count })
    : t(hours ? 'auth.otp_rate_limited_wait_hours' : 'auth.otp_rate_limited_wait_minutes', { ns: 'common', count });
}

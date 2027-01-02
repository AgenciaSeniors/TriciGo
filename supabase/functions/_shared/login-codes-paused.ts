// ── Pause switch of the login codes ──
// platform_config.sms_otp_paused = true stops every login-code SMS without a
// deploy (2026-11-26: after a D7 top-up, codes were marked delivered but most
// did not arrive, so each one was money spent on nothing). While paused
// send-sms-otp sends nothing, writes no code and answers 503 with reason
// 'sms_paused'. The store-review demo numbers keep working (they send no SMS).
// A read error counts as "not paused": a broken switch must not stop logins.
// Only the login codes read it (send-sms-otp, and login-code-rescue.ts, which then sends
// nothing): SOS, trusted-contact and bulk SMS keep sending.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { configFlag } from './fx-sync-outcome.ts';

const SMS_OTP_PAUSED_KEY = 'sms_otp_paused';

export async function loginCodesPaused(supabase: SupabaseClient): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('platform_config')
      .select('value')
      .eq('key', SMS_OTP_PAUSED_KEY)
      .maybeSingle();
    if (error) {
      console.warn('[login-codes] could not read sms_otp_paused, sending:', error.message);
      return false;
    }
    return configFlag((data as { value?: unknown } | null)?.value, false);
  } catch (e) {
    console.warn('[login-codes] could not read sms_otp_paused, sending:', e instanceof Error ? e.message : String(e));
    return false;
  }
}

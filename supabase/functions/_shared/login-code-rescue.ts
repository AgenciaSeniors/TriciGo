// ============================================================
// A login code that a provider says it could not deliver goes out again,
// once and the same, through the other one (TG-152, 00887): the person does
// not have to ask for it. Both webhooks of receipts call it, process-digits-dlr
// and process-sms-dlr (D7): it does not matter which provider goes first.
//
// claim_login_code_rescue decides, in the database: the SMS carried a code
// that is alive, not used and the last of its number, no later SMS of it has
// started, and no provider had failed it before. Here is only what money and
// the providers say: the pause switch of the codes, the day of the number (and
// the one that the numbers of other countries share), and whether the other
// provider can send it. What happened stays in code_ref.rescue of the SMS that
// failed: sent, refused, paused, day_cap, no_provider (D7 with no credit, a
// number it does not deliver to, or no other provider in sms_routes), failed,
// or claimed if the function stopped half way.
//
// It writes no send-sms-otp:phone: row (nobody asked for this SMS, and the
// watchdogs count those) and leaves the 60-second wait of the code as it was.
// ============================================================
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { loginCodesPaused } from './login-codes-paused.ts';
import {
  OTP_DAY_MS, OTP_FOREIGN_DAILY_MAX, OTP_FOREIGN_KEY, OTP_SEND_DAILY_MAX, loginCodeText, otpSendDayKey,
} from './otp-budget.ts';
import { rateLimit, refundRateLimit, type RateLimitSource } from './rate-limiter.ts';
import { rescueProviderFor, sendSms } from './sms.ts';

const DB_TIMEOUT_MS = 5_000;
/**
 * When to look again for the code of a failure that came before its SMS was written down (00810 makes that
 * row with what the receipt says). The send adds the code when it finds the row (_shared/sms-delivery-row.ts):
 * it takes 0.1 s, and 4 s at most in the 414 notices of 120 days.
 */
const EARLY_WAITS_MS = [2_000, 5_000, 10_000];

// Supabase Edge runtime: keeps the isolate alive until the promise settles.
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

interface Claim {
  claimed: boolean;
  reason?: string;
  /** Who could not deliver it. */
  provider: string;
  /** Its otp_codes row. */
  id: string;
  phone: string;
  code: string;
  expires_at: string;
}

/**
 * Starts the rescue and returns at once: the webhook answers its provider without waiting for an SMS.
 * `early`: this receipt made the row of the SMS, so which code it carried is still to come.
 */
export function rescueInBackground(db: SupabaseClient, requestId: string, label: string, early = false): void {
  const rescue = rescueWhenKnown(db, requestId, early ? EARLY_WAITS_MS : []).then(
    (outcome) => {
      // Any other SMS that failed: nothing to say.
      if (outcome !== 'not_a_failed_code') console.log(`${label} rescue of its code: ${outcome}`);
    },
    (e) => console.error(`${label} rescue of its code:`, (e as Error).message),
  );
  if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(rescue);
}

async function rescueWhenKnown(db: SupabaseClient, requestId: string, waits: readonly number[]): Promise<string> {
  let outcome = await rescueLoginCode(db, requestId);
  for (const ms of waits) {
    if (outcome !== 'not_a_failed_code') break;
    await new Promise((resolve) => setTimeout(resolve, ms));
    outcome = await rescueLoginCode(db, requestId);
  }
  return outcome;
}

/** Sends the code of this failed SMS again if it can. Answers what happened, for the log. */
async function rescueLoginCode(db: SupabaseClient, requestId: string): Promise<string> {
  const { data, error } = await db.rpc('claim_login_code_rescue', { p_request_id: requestId })
    .abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS));
  if (error) throw new Error(`claim: ${error.code}`);
  const claim = data as Claim | null;
  if (!claim?.claimed) return claim?.reason ?? 'no_answer';

  const done = await sendAgain(db, claim).catch(() => ({ outcome: 'failed', provider: null }));
  const { error: notRecorded } = await db
    .rpc('record_login_code_rescue', { p_request_id: requestId, p_outcome: done.outcome, p_provider: done.provider })
    .abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS));
  if (notRecorded) console.error('[login-code-rescue] could not write down what happened:', notRecorded.code);
  return done.outcome;
}

async function sendAgain(
  db: SupabaseClient,
  { provider: failed, id, phone, code, expires_at }: Claim,
): Promise<{ outcome: string; provider: string | null }> {
  if (await loginCodesPaused(db)) return { outcome: 'paused', provider: null };
  const provider = await rescueProviderFor(phone, failed, db);
  if (!provider) return { outcome: 'no_provider', provider: null };

  const budgets: Array<[string, number]> = [[otpSendDayKey(phone), OTP_SEND_DAILY_MAX]];
  if (!phone.startsWith('+53')) budgets.push([OTP_FOREIGN_KEY, OTP_FOREIGN_DAILY_MAX]);
  const took: Array<[string, RateLimitSource]> = [];
  const giveBack = () => Promise.all(took.map(([key, source]) => refundRateLimit(key, OTP_DAY_MS, source)));
  for (const [key, max] of budgets) {
    const token = await rateLimit(key, max, OTP_DAY_MS);
    if (!token.allowed) {
      await giveBack();
      return { outcome: 'day_cap', provider: null };
    }
    took.push([key, token.source]);
  }

  const minutes = Math.floor((Date.parse(expires_at) - Date.now()) / 60_000);
  const result = await sendSms(
    { phone, body: loginCodeText(code, minutes), code, codeRef: { id, expires_at }, eventType: 'otp' },
    { db, chain: [provider] },
  );
  if (!result.ok) await giveBack();
  return { outcome: result.ok ? 'sent' : 'refused', provider: provider.name };
}

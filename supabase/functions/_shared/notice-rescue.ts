// ============================================================
// An SOS, a notice to a trusted contact or one to the recipient of a parcel
// that a provider says it could not deliver goes out again, once and with the
// same text, through the other one (TG-152, 00888). Login codes have their own
// rescue (_shared/login-code-rescue.ts); campaigns, and the steps of a ride
// that the passenger also sees in the app, have none.
//
// claim_notice_rescue decides, in the database: what it is, that the SMS failed
// less than an hour after it went out, that it still serves, and that it was not
// sent again before. Here is only what money and the providers say. What happened
// stays in sms_log.rescue: sent, refused, day_cap, no_provider (D7 with no credit,
// a number it does not deliver to, or no other provider in sms_routes), failed, or
// claimed if the function stopped half way.
//
// The pause switch of the login codes does not stop these: it does not stop them
// the first time either.
// ============================================================
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { rateLimit, refundRateLimit } from './rate-limiter.ts';
import { rescueProviderFor, sendSms } from './sms.ts';

const DB_TIMEOUT_MS = 5_000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How many of these a number gets again in a day. An SOS has its own ten: the other notices cannot use them up. */
const RESCUES_A_DAY = 10;
const SOS = ['sos_alert', 'emergency_broadcast'];

interface Claim {
  claimed: boolean;
  reason?: string;
  /** Who could not deliver it. */
  provider: string;
  phone: string;
  body: string;
  event_type: string;
}
interface Done { outcome: string; provider: string | null; requestId: string | null }

/** Sends the notice of this failed SMS again if it can. Answers what happened, for the log. */
export async function rescueNotice(db: SupabaseClient, requestId: string): Promise<string> {
  const { data, error } = await db.rpc('claim_notice_rescue', { p_request_id: requestId })
    .abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS));
  if (error) throw new Error(`claim of the notice: ${error.code}`);
  const claim = data as Claim | null;
  if (!claim?.claimed) return claim?.reason ?? 'no_answer';

  const done = await sendAgain(db, claim).catch((): Done => ({ outcome: 'failed', provider: null, requestId: null }));
  const { error: notRecorded } = await db
    .rpc('record_notice_rescue', { p_request_id: requestId, p_outcome: done.outcome, p_provider: done.provider, p_new_request_id: done.requestId })
    .abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS));
  if (notRecorded) console.error('[notice-rescue] could not write down what happened:', notRecorded.code);
  return done.outcome;
}

async function sendAgain(db: SupabaseClient, { provider: failed, phone, body, event_type }: Claim): Promise<Done> {
  const provider = await rescueProviderFor(phone, failed, db);
  if (!provider) return { outcome: 'no_provider', provider: null, requestId: null };

  const day = `${SOS.includes(event_type) ? 'sms-rescue-sos-day' : 'sms-rescue-day'}:${phone}`;
  const token = await rateLimit(day, RESCUES_A_DAY, DAY_MS);
  if (!token.allowed) return { outcome: 'day_cap', provider: null, requestId: null };

  const result = await sendSms({ phone, body, eventType: event_type }, { db, chain: [provider] });
  if (!result.ok) await refundRateLimit(day, DAY_MS, token.source);
  return { outcome: result.ok ? 'sent' : 'refused', provider: provider.name, requestId: (result.ok && result.requestId) || null };
}

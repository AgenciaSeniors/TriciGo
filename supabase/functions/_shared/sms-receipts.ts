// ============================================================
// sms_deliveries writes shared by the adapters and the D7 webhook (TG-152, 00786).
//
// The senders used to insert a plain row and the webhook read-then-upserted. Both now go through
// service-only merge functions that take a lock on the request id, so either order (receipt
// first or acceptance first) ends in one row, the provider is checked on every conflict and a
// receipt can never change who sent the message or which login code it carried.
//
// Until 00786 is applied (PostgREST answers PGRST202, or the client has no rpc), the old plain
// insert runs, untracked, so a deploy before the migration changes nothing. Nothing here logs a
// phone number, a code or a provider payload: only result names and database error codes.
// ============================================================
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import type { SmsTrack, SmsTrackingResult } from './sms.ts';

type DbError = { code?: string; message?: string } | null | undefined;

/** The function is not in the database yet (00786 not applied). */
export function isMissingRpc(error: DbError): boolean {
  return !!error && (error.code === 'PGRST202' || error.code === '42883');
}

export interface SendRecord {
  provider: 'd7' | 'digits';
  requestId: string;
  recipient: string;
  originator: string | null;
  eventType: string | null;
  track?: SmsTrack;
  digitsReference?: string | null;
  /** Initial send metadata (allowlisted by the adapter). */
  initial: Record<string, unknown>;
}

/**
 * Records an accepted message. Never throws: a failed record is logged with its code and the
 * caller keeps its acceptance (the SMS already went out). The result tells a tracked sender
 * whether the link exists (`inserted`, `bound`, `duplicate`) and what status a receipt that came
 * first left on the row.
 */
export async function recordSmsSend(tracker: SupabaseClient, rec: SendRecord, tag: string): Promise<SmsTrackingResult> {
  const legacyInsert = async (): Promise<SmsTrackingResult> => {
    const tracked = await tracker.from('sms_deliveries').insert({
      request_id: rec.requestId,
      recipient: rec.recipient,
      originator: rec.originator,
      provider: rec.provider,
      status: 'sent',
      sent_at: new Date().toISOString(),
      raw_dlr: { initial_send_response: rec.initial, event_type: rec.eventType },
    });
    const trackError = (tracked as { error?: DbError } | null | undefined)?.error;
    if (trackError) {
      console.error(`[${tag}] sms_deliveries insert failed (non-fatal):`, trackError.code ?? '', trackError.message ?? '');
      return { result: 'failed' };
    }
    return { result: 'legacy', status: 'sent' };
  };
  try {
    if (typeof (tracker as { rpc?: unknown }).rpc !== 'function') return await legacyInsert();
    const { data, error } = await tracker.rpc('sms_delivery_record_send', {
      p_provider: rec.provider,
      p_request_id: rec.requestId,
      p_recipient: rec.recipient,
      p_originator: rec.originator,
      p_event_type: rec.eventType,
      p_otp_id: rec.track?.otpId ?? null,
      p_attempt_kind: rec.track?.attemptKind ?? null,
      p_digits_reference: rec.digitsReference ?? null,
      p_initial: rec.initial,
    });
    // Not applied yet, or a client with no answer for this function: the old plain insert.
    if (isMissingRpc(error) || (!error && (data === null || data === undefined))) return await legacyInsert();
    if (error) {
      console.error(`[${tag}] sms_deliveries record failed (non-fatal):`, error.code ?? '', error.message ?? '');
      return { result: 'failed' };
    }
    const out = (data ?? {}) as { result?: unknown; status?: unknown };
    const result = typeof out.result === 'string' ? out.result : 'failed';
    if (!['inserted', 'bound', 'duplicate'].includes(result)) {
      // A counter, never the id or the number: provider_conflict, binding_conflict, recipient_mismatch.
      console.error(`[${tag}] sms_deliveries record refused: ${result}`);
    }
    return { result, ...(typeof out.status === 'string' ? { status: out.status } : {}) };
  } catch (e) {
    console.error(`[${tag}] sms_deliveries insert failed (non-fatal):`, (e as Error).message);
    return { result: 'failed' };
  }
}

/** True when the record links the accepted attempt to its code (TG-152: trusted acceptance). */
export function isLinked(tracking: SmsTrackingResult | undefined): boolean {
  return !!tracking && ['inserted', 'bound', 'duplicate'].includes(tracking.result);
}

/**
 * D7 receipt statuses that are transport failures a recovery may act on (plan section "D7
 * handler"). Never spam_content, not_reachable or anything unknown: those are not routed around.
 */
export const D7_RECOVERABLE_STATUSES = ['insufficient_credit', 'un_delivered', 'failed', 'expired', 'rejected'] as const;

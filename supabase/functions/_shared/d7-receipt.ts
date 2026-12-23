// ============================================================
// Stores a D7 delivery receipt in sms_deliveries (TG-152, 00810).
// Used by process-sms-dlr.
//
// public.apply_d7_sms_receipt does it in one transaction, with the row
// locked. With separate requests (read, decide, write) two receipts that
// cross both read the row before either one writes, and a read that failed
// looks like "there is no row". Production had a delivery stored as 'sent'
// for the first reason (2026-12-04) and, most likely, one for the second
// (2026-09-07).
//
// While the database does not have the function (migrations are applied by
// hand), storeWithoutFunction follows the same rules with separate requests:
// it looks at the error of every one, and a write that moves the row only
// goes through if the row still says what was read. It can go once 00810 is
// in production for good.
//
// No console calls here: process-sms-dlr decides what goes to the logs, and
// the payload carries the recipient's phone.
// ============================================================
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';

/**
 * What can replace what: a receipt is stored only over a lower rank, and with the same rank the
 * first one stays. The scale of public._d7_receipt_rank; both are checked against
 * supabase/tests/00810/status-ranks.psv.
 */
const RANK = new Map<string, number>([
  ['queued', 0],
  ['scheduled', 0],
  ['unknown', 0],
  ['sent', 1],
  ['un_delivered', 2],
  ['expired', 2],
  ['failed', 2],
  ['rejected', 2],
  ['insufficient_credit', 2],
  ['not_reachable', 2],
  ['spam_content', 2],
  ['delivered', 3],
]);

/** The rank of a status. One with no place on the scale counts as the lowest. */
export function receiptRank(status: string): number {
  return RANK.get(status) ?? 0;
}

/** D7's status text as one of ours, without regard to case, or 'unknown'. */
export function receiptStatus(raw: string): string {
  const normalized = raw.toLowerCase();
  return RANK.has(normalized) ? normalized : 'unknown';
}

export interface D7Receipt {
  requestId: string;
  /** From receiptStatus(). */
  status: string;
  /** What D7 posted, stored as raw_dlr. */
  payload: Record<string, unknown>;
}

export interface StoredReceipt {
  /**
   * created: there was no row. advanced: the row moved to this receipt. kept: a repeated or late
   * receipt, only last_event_at moved. other_provider: the row is not D7's, nothing changed.
   */
  outcome: 'created' | 'advanced' | 'kept' | 'other_provider';
  /** The status the row ends with. */
  status: string;
}

export interface StoreError {
  code?: string;
  message?: string;
}

export type StoreResult = { stored: StoredReceipt; error: null } | { stored: null; error: StoreError };

const done = (outcome: StoredReceipt['outcome'], status: string): StoreResult => ({
  stored: { outcome, status },
  error: null,
});
const failed = (error: StoreError): StoreResult => ({ stored: null, error });

/** Stores one receipt. Never throws. After an error the same receipt can be stored again: it is never applied twice. */
export async function storeD7Receipt(db: SupabaseClient, receipt: D7Receipt): Promise<StoreResult> {
  try {
    const result = await store(db, receipt);
    // The database does not know this failure (23514): keep it as a plain failure instead of an
    // error that D7 would retry and that would never go through.
    if (
      result.error?.code === '23514' &&
      receiptRank(receipt.status) === receiptRank('failed') &&
      receipt.status !== 'failed'
    ) {
      return await store(db, { ...receipt, status: 'failed' });
    }
    return result;
  } catch (e) {
    return failed({ code: 'threw', message: e instanceof Error ? e.message : String(e) });
  }
}

async function store(db: SupabaseClient, receipt: D7Receipt): Promise<StoreResult> {
  const { data, error } = await db.rpc('apply_d7_sms_receipt', {
    p_request_id: receipt.requestId,
    p_status: receipt.status,
    p_receipt: receipt.payload,
  });
  if (!error) {
    // Only an answer that says what happened counts as stored.
    const stored = data as StoredReceipt | null;
    return stored?.outcome ? { stored, error: null } : failed({ code: 'no_outcome', message: 'unexpected answer' });
  }
  // PGRST202: PostgREST has no such function. Any other error is a receipt that was not stored,
  // and storing it another way could write over what the function protects.
  if (error.code !== 'PGRST202') return failed(error);
  return storeWithoutFunction(db, receipt);
}

/** How many times the row may change between our read and our write before D7 has to send it again. */
const MAX_ATTEMPTS = 4;

async function storeWithoutFunction(db: SupabaseClient, receipt: D7Receipt): Promise<StoreResult> {
  const { requestId, status, payload } = receipt;
  const field = (key: string) => (payload[key] ? String(payload[key]) : null);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const now = new Date().toISOString();
    const { data: row, error: readError } = await db
      .from('sms_deliveries')
      .select('status, provider, recipient, originator, msg_id, tag, delivered_at')
      .eq('request_id', requestId)
      .maybeSingle();
    if (readError) return failed(readError);

    if (!row) {
      const { error } = await db.from('sms_deliveries').insert({
        request_id: requestId,
        recipient: field('recipient') ?? '',
        originator: field('originator'),
        msg_id: field('msg_id'),
        tag: field('tag'),
        provider: 'd7',
        status,
        // The receipt came before the send was recorded. Without a sent_at the row would sort first
        // in check_sms_delivery_rate for ever and hide every outage after it.
        sent_at: now,
        last_event_at: now,
        raw_dlr: payload,
        ...(status === 'delivered' ? { delivered_at: now } : {}),
      });
      if (!error) return done('created', status);
      if (error.code !== '23505') return failed(error);
      continue; // our send, or another receipt, made the row in between: read it
    }

    if (row.provider !== 'd7') return done('other_provider', row.status);

    // What the row already says stays; the receipt fills what is missing.
    const missing: Record<string, unknown> = {};
    for (const key of ['recipient', 'originator', 'msg_id', 'tag'] as const) {
      const value = field(key);
      if (!row[key] && value) missing[key] = value;
    }

    if (receiptRank(status) > receiptRank(row.status)) {
      const { data: moved, error } = await db
        .from('sms_deliveries')
        .update({
          ...missing,
          status,
          last_event_at: now,
          raw_dlr: payload,
          ...(status === 'delivered' && !row.delivered_at ? { delivered_at: now } : {}),
        })
        .eq('request_id', requestId)
        .eq('status', row.status) // only if it still says what we read
        .select('status');
      if (error) return failed(error);
      if (moved.length > 0) return done('advanced', status);
      continue; // another receipt moved it first: decide again with what it left
    }

    const { error } = await db
      .from('sms_deliveries')
      .update({ ...missing, last_event_at: now })
      .eq('request_id', requestId);
    if (error) return failed(error);
    return done('kept', row.status);
  }
  return failed({ code: 'row_kept_changing', message: `not stored after ${MAX_ATTEMPTS} attempts` });
}

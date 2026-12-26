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
// It is the only way in: 00810 is applied BEFORE process-sms-dlr is deployed.
// Without the function (PGRST202) a receipt is an error like any other, never
// stored another way: separate requests are what lost receipts.
//
// A failure is tried once more here. The caller then answers D7 with a 500,
// but nothing we have read says that D7 sends a receipt again.
//
// No console calls here: process-sms-dlr decides what goes to the logs, and
// the payload carries the recipient's phone.
// ============================================================
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';

/**
 * What can replace what: a receipt is stored only over a lower rank, and with the same rank the
 * first one stays. The scale of public._d7_receipt_rank and the statuses the table accepts: the tests
 * of process-sms-dlr compare the three, reading the newest migration that defines each one.
 */
export const RECEIPT_RANKS: ReadonlyMap<string, number> = new Map([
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
  return RECEIPT_RANKS.get(status) ?? 0;
}

/** D7's status text as one of ours, without regard to case, or 'unknown'. */
export function receiptStatus(raw: string): string {
  const normalized = raw.toLowerCase();
  return RECEIPT_RANKS.has(normalized) ? normalized : 'unknown';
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
   * receipt, the row keeps its status and hours; last_event_at moves and the ids it did not have
   * fill in. other_provider: the row is not D7's, nothing changed.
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

const failed = (error: StoreError): StoreResult => ({ stored: null, error });

/** Wrong data (22) and a refused value (23) fail the same way every time. */
const DEFINITIVE = /^2[23]/;
const SECOND_TRY_AFTER_MS = 200;

/**
 * Stores one receipt, with a second try. Never throws. An error means it may not be stored: storing
 * the same receipt again is always safe, because it is never applied twice.
 */
export async function storeD7Receipt(db: SupabaseClient, receipt: D7Receipt): Promise<StoreResult> {
  const first = await attempt(db, receipt);
  if (!first.error || DEFINITIVE.test(first.error.code ?? '')) return first;
  await new Promise((resolve) => setTimeout(resolve, SECOND_TRY_AFTER_MS));
  return attempt(db, receipt);
}

async function attempt(db: SupabaseClient, receipt: D7Receipt): Promise<StoreResult> {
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
  if (error) return failed(error);
  // Only an answer that says what happened counts as stored.
  const stored = data as StoredReceipt | null;
  return stored?.outcome ? { stored, error: null } : failed({ code: 'no_outcome', message: 'unexpected answer' });
}

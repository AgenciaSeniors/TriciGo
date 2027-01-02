// ============================================================
// The sms_deliveries row of an SMS that its provider has just accepted. Both
// clients write it here, _shared/d7.ts and _shared/digits.ts.
//
// An SMS with a login code says which one in code_ref (00887), or it cannot go
// out again by itself when it is not delivered. Two things can be in the way:
//  - A receipt of D7 came first and made the row (00810). Its status and its
//    receipt stay, and only what the SMS carried is added. If that receipt was
//    already a failure, process-sms-dlr looks for the code again a few seconds
//    later (_shared/login-code-rescue.ts).
//  - The column is not there: 00887 is not applied. The row is written as before
//    it, and the log says that this code has no rescue.
// It never throws and never turns the send into a failure: the SMS is already out.
// ============================================================
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';

interface WriteError { code?: string; message?: string }
type Row = { request_id: string | undefined; recipient: string } & Record<string, unknown>;

/** What the API answers for a column that it does not know, and what the database does. */
const NO_COLUMN = ['PGRST204', '42703'];

export async function recordSms(
  tracker: SupabaseClient,
  row: Row,
  codeRef: { id: string; expires_at: string } | undefined,
  label: string,
): Promise<void> {
  // supabase-js answers a failed write with { error } instead of throwing.
  const insert = async (r: Record<string, unknown>) =>
    ((await tracker.from('sms_deliveries').insert(r)) as { error?: WriteError | null } | null | undefined)?.error;
  try {
    let error = await insert(codeRef ? { ...row, code_ref: codeRef } : row);
    if (codeRef && NO_COLUMN.includes(error?.code ?? '')) {
      console.error(`${label} sms_deliveries has no code_ref (00887): this code will not go out again by itself`);
      error = await insert(row);
    } else if (codeRef && error?.code === '23505') {
      ({ error } = await tracker.from('sms_deliveries')
        .update({ code_ref: codeRef, recipient: row.recipient })
        .eq('request_id', row.request_id)
        .is('code_ref', null));
    }
    if (error) console.error(`${label} sms_deliveries insert failed (non-fatal):`, error.code ?? '', error.message ?? '');
  } catch (e) {
    console.error(`${label} sms_deliveries insert failed (non-fatal):`, (e as Error).message);
  }
}

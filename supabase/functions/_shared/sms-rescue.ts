// ============================================================
// What both webhooks of receipts (process-digits-dlr and process-sms-dlr) do
// with an SMS that its provider could not deliver: if it was a login code
// (00887) or a notice that somebody waits for (00888), it goes out again once
// through the other provider. Anything else is left as it is.
// ============================================================
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { rescueLoginCode } from './login-code-rescue.ts';
import { rescueNotice } from './notice-rescue.ts';

// Supabase Edge runtime: keeps the isolate alive until the promise settles.
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

/** Starts the rescue and returns at once: the webhook answers its provider without waiting for an SMS. */
export function rescueInBackground(db: SupabaseClient, requestId: string, label: string): void {
  const rescue = rescueEither(db, requestId).then(
    (what) => { if (what) console.log(`${label} rescue of its ${what}`); },
    (e) => console.error(`${label} rescue:`, (e as Error).message),
  );
  if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(rescue);
}

/** What was done, for the log, or null for an SMS that neither rescue is for. */
async function rescueEither(db: SupabaseClient, requestId: string): Promise<string | null> {
  const code = await rescueLoginCode(db, requestId);
  if (code !== 'not_a_failed_code') return `code: ${code}`;
  const notice = await rescueNotice(db, requestId);
  return notice === 'not_one_of_these' ? null : `notice: ${notice}`;
}

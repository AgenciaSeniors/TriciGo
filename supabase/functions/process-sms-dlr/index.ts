import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getServiceKey } from '../_shared/service-key.ts';
import { fetchD7Balance } from '../_shared/d7-balance.ts';
import { rateLimit } from '../_shared/rate-limiter.ts';
import { receiptRank, receiptStatus, storeD7Receipt } from '../_shared/d7-receipt.ts';
import { rescueInBackground } from '../_shared/sms-rescue.ts';

// ============================================================
// process-sms-dlr — Receives delivery receipt webhooks from
// D7 Networks and stores them in the sms_deliveries table
// (_shared/d7-receipt.ts, 00810). Deploy it only after 00810 is
// applied: without its function every receipt gets a 500.
//
// D7 doesn't sign requests, so we use a shared secret in the
// query string: D7 dashboard must be configured to POST to
//   https://<project>.supabase.co/functions/v1/process-sms-dlr?secret=<value>
// Set D7_WEBHOOK_SECRET in Supabase secrets to <value>.
//
// (D7 also supports a "Report URL Secret" field that sends as
// X-Webhook-Secret header — see future TODO to also verify it.)
//
// D7 sends form-data by default per docs; JSON also handled.
// Payload fields: request_id, msg_id, recipient, originator, status, tag.
// Status values: delivered, sent, scheduled, un_delivered, and (D7's "Get Status" list)
// not_reachable, spam_content, insufficient_credit. See the TG-29 note below.
// Answers 200 OK only when the receipt was stored, or needs nothing
// stored. One that could not be stored, after a second try, gets a 500:
// the answer after which a sender posts again.
//
// A login code, an SOS or a notice to a contact or a recipient that could
// not be delivered goes out again through the other provider, after the
// answer (_shared/sms-rescue.ts, 00887 and 00888).
//
// The receipt carries the recipient's phone: nothing here logs the
// payload, and a text that came from outside is logged without numbers.
//
// This function is configured with verify_jwt:false (Supabase dashboard
// + supabase/config.toml). Auth is via the shared secret only.
// ============================================================

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  // ── Shared-secret auth ──
  const url = new URL(req.url);
  const incomingSecret = url.searchParams.get('secret');
  const expectedSecret = Deno.env.get('D7_WEBHOOK_SECRET');
  if (!expectedSecret) {
    console.error('[process-sms-dlr] D7_WEBHOOK_SECRET not configured');
    return new Response('Server not configured', { status: 503 });
  }
  if (incomingSecret !== expectedSecret) {
    const ip = req.headers.get('x-forwarded-for') || 'unknown';
    console.warn('[process-sms-dlr] Invalid secret from', ip);
    return new Response('Unauthorized', { status: 401 });
  }

  // ── Parse payload ──
  const contentType = req.headers.get('content-type') || '';
  let payload: Record<string, unknown> = {};
  try {
    if (contentType.includes('application/json')) {
      payload = (await req.json()) ?? {};
    } else {
      const form = await req.formData();
      for (const [k, v] of form.entries()) {
        payload[k] = typeof v === 'string' ? v : '';
      }
    }
  } catch (e) {
    // Only the kind of error: the message of a JSON error quotes the body.
    console.error('[process-sms-dlr] Failed to parse payload:', (e as Error).name);
    return new Response('Bad payload', { status: 400 });
  }

  const requestId = String(payload.request_id || '').trim();
  const rawStatus = String(payload.status || '').trim();
  if (!requestId || !rawStatus) {
    // Which fields came, by name. A JSON body sent as a form comes as one field whose name is the
    // whole body, phone included: a name that does not look like one is not printed.
    const fields = Object.keys(payload).map((k) => (/^[a-z_]{1,30}$/i.test(k) ? k : '?')).join(',');
    console.warn('[process-sms-dlr] Missing request_id or status; fields:', fields);
    return new Response('Bad payload', { status: 400 });
  }
  // Guest acceptance is tracked by its ride claim. Its callback can echo the
  // raw destination and arrives independently of the provider send response.
  if (payload.tag === 'guest_ride_accepted') return new Response('OK', { status: 200 });

  // Normalize status to our enum (CHECK constraint values in sms_deliveries).
  // TG-29 / 00710: D7's status list (docs "Get Status") also has not_reachable, spam_content and
  // insufficient_credit, and its panel writes the last one as "Insufficient_credit". During the
  // 25-11 outage this function dropped 2239 of them as 'unknown' without logging the raw value,
  // so nothing saw that the account had run out of credit. Matched without regard to case.
  const status = receiptStatus(rawStatus);
  // The whole shape: 36 hexadecimal characters alone could be a phone with letters after it.
  const isD7Id = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId);
  // Printable, short and on one line: it goes to the logs and comes from outside. With six digits
  // or more, however they are written or separated, it could carry the phone: none of it is printed.
  const forLog = (v: string, max: number) =>
    (v.match(/\p{Nd}/gu)?.length ?? 0) >= 6 ? '[has a number]' : v.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, max);
  const rawForLog = forLog(rawStatus, 40);
  const ridForLog = isD7Id ? requestId : forLog(requestId, 64);

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    getServiceKey(),
  );

  if (status === 'unknown') {
    console.warn(`[process-sms-dlr] ${ridForLog} unknown status raw="${rawForLog}"`);
  }

  // Out of credit: tell someone now, whatever the row says. A receipt alone is not proof (this
  // webhook sits behind a secret that travels in the URL, and storing the receipt creates a row
  // for any request_id), so before alerting it reads the balance from D7 with our token, which
  // nothing outside can change. alert_sms_insufficient_credit (00710) then decides: only an
  // empty balance alerts, at most once per cooldown; a balance above sms_balance_empty_usd, or
  // one that could not be read (null), sends nothing and spends no cooldown, because then the
  // receipt proves nothing (check-sms-balance answers 502 when it cannot read the balance, and
  // check_sms_login_flow sees the outage either way). sms_credit_alert_due is checked
  // first: once the alert is sent, receipts stop reading the balance for the whole cooldown.
  // Before that, and while D7 reports money or cannot be read, receipts take one balance-read
  // slot per minute (rate_limits key 'd7-balance-read:credit-alert', apart from the cooldown):
  // a burst of receipts reads the balance once, and a receipt the next minute reads it again,
  // so an unread balance never keeps a later empty one from alerting. The request_id only goes
  // in the email when it has D7's shape (a UUID). A failure here must never cost D7 its 200:
  // the DLR is still recorded below.
  if (status === 'insufficient_credit') {
    try {
      const { data: due, error: dueError } = await supabase.rpc('sms_credit_alert_due');
      if (dueError) {
        console.error('[process-sms-dlr] credit alert check failed:', dueError.code, dueError.message);
      } else if (due === true && (await rateLimit('d7-balance-read:credit-alert', 1, 60_000)).allowed) {
        const token = Deno.env.get('D7_API_TOKEN');
        const read = token
          ? await fetchD7Balance(token, 8_000)
          : { balance: null, error: 'd7_not_configured' };
        if (read.balance === null) {
          console.warn('[process-sms-dlr] could not read the D7 balance:', read.error);
        }
        const { data: alert, error: alertError } = await supabase.rpc('alert_sms_insufficient_credit', {
          p_request_id: isD7Id ? requestId : null,
          p_balance_usd: read.balance,
        });
        if (alertError) {
          console.error('[process-sms-dlr] credit alert failed:', alertError.code, alertError.message);
        } else {
          console.log('[process-sms-dlr] credit alert:', JSON.stringify(alert));
        }
      }
    } catch (e) {
      console.error('[process-sms-dlr] credit alert threw:', (e as Error).message);
    }
  }

  // One receipt, stored once and in order: a late or repeated one never takes a delivery back.
  const { stored, error } = await storeD7Receipt(supabase, { requestId, status, payload });
  if (error) {
    console.error('[process-sms-dlr] DB error, receipt not confirmed:', ridForLog, error.code, forLog(error.message ?? '', 200));
    return new Response('DB error', { status: 500 });
  }

  if (stored.outcome === 'created' || stored.outcome === 'advanced') {
    // A failure that the CHECK of the table does not know (23514) is stored as a plain failure.
    const note = stored.status === status ? '' : ` (${status} not accepted yet)`;
    console.log(`[process-sms-dlr] ${ridForLog} -> status=${stored.status}${note}`);
  } else if (stored.outcome === 'other_provider') {
    console.warn(`[process-sms-dlr] ${ridForLog} status=${status} ignored: the message is not D7's`);
  } else if (stored.status === status) {
    console.log(`[process-sms-dlr] ${ridForLog} already status=${status}`);
  } else {
    console.log(
      `[process-sms-dlr] ${ridForLog} keep=${stored.status} ignored=${status} raw="${rawForLog}" (out-of-order DLR)`,
    );
  }
  if (stored.outcome !== 'other_provider' && receiptRank(stored.status) === receiptRank('failed')) {
    rescueInBackground(supabase, requestId, `[process-sms-dlr] ${ridForLog}`, stored.outcome === 'created');
  }
  return new Response('OK', { status: 200 });
});

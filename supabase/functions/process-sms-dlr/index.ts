import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getServiceKey } from '../_shared/service-key.ts';
import { fetchD7Balance } from '../_shared/d7-balance.ts';
import { rateLimit } from '../_shared/rate-limiter.ts';
import { D7_RECOVERABLE_STATUSES, isMissingRpc } from '../_shared/sms-receipts.ts';
import { countSmsEvent, inBackground, recoverAfterD7Failure } from '../_shared/sms-otp-resend.ts';

// ============================================================
// process-sms-dlr — Receives delivery receipt webhooks from
// D7 Networks and upserts into the sms_deliveries table.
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
// Endpoint must return 200 OK to acknowledge.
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
      payload = await req.json();
    } else {
      const form = await req.formData();
      for (const [k, v] of form.entries()) {
        payload[k] = typeof v === 'string' ? v : '';
      }
    }
  } catch (e) {
    console.error('[process-sms-dlr] Failed to parse payload:', e);
    return new Response('Bad payload', { status: 400 });
  }

  const requestId = String(payload.request_id || '').trim();
  const rawStatus = String(payload.status || '').trim();
  if (!requestId || !rawStatus) {
    // The payload carries the recipient's phone number: log only which fields came.
    console.warn('[process-sms-dlr] Missing request_id or status; fields:', Object.keys(payload).join(','));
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
  const knownStatuses = new Set([
    'queued', 'sent', 'scheduled', 'delivered',
    'un_delivered', 'expired', 'failed', 'rejected',
    'insufficient_credit', 'not_reachable', 'spam_content',
  ]);
  const normalized = rawStatus.toLowerCase();
  const status = knownStatuses.has(normalized) ? normalized : 'unknown';
  // Printable, short and on one line: it goes to the logs and comes from outside.
  const forLog = (v: string, max: number) => v.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, max);
  const rawForLog = forLog(rawStatus, 40);
  const ridForLog = forLog(requestId, 64);

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    getServiceKey(),
  );

  const nowIso = new Date().toISOString();

  if (status === 'unknown') {
    console.warn(`[process-sms-dlr] ${ridForLog} unknown status raw="${rawForLog}"`);
  }

  // Out of credit: tell someone now, whatever the row says. A receipt alone is not proof (this
  // webhook sits behind a secret that travels in the URL, and its own upsert below creates a row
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
          p_request_id: /^[0-9a-f-]{36}$/i.test(requestId) ? requestId : null,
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

  // ── TG-152 (00786): one merge under a lock on the request id ──
  // sms_delivery_merge_d7_receipt orders the states (the ladder below), keeps the first terminal
  // evidence and the first delivered_at, never touches a Digits row with the same id, and returns
  // the code the sender linked to this attempt. Only allowlisted receipt details are stored (the
  // raw status, D7's message id and tag; never the recipient). Before 00786 the old path runs.
  const detail: Record<string, string> = { status: rawForLog };
  if (payload.msg_id) detail.msg_id = forLog(String(payload.msg_id), 64);
  if (payload.tag) detail.tag = forLog(String(payload.tag), 40);
  const { data: merged, error: mergeError } = await supabase.rpc('sms_delivery_merge_d7_receipt', {
    p_request_id: requestId,
    p_status: status,
    p_recipient: String(payload.recipient || ''),
    p_originator: payload.originator ? String(payload.originator) : null,
    p_msg_id: payload.msg_id ? String(payload.msg_id) : null,
    p_tag: payload.tag ? String(payload.tag) : null,
    p_detail: detail,
  });
  const mergeAnswer = merged as { result?: unknown; status?: unknown; otp_id?: unknown; attempt_kind?: unknown } | null;
  if (!isMissingRpc(mergeError) && (mergeError || typeof mergeAnswer?.result === 'string')) {
    if (mergeError) {
      console.error('[process-sms-dlr] merge error:', ridForLog, mergeError.code, mergeError.message);
      return new Response('DB error', { status: 500 });
    }
    const stored = String(mergeAnswer!.status ?? '');
    console.log(`[process-sms-dlr] ${ridForLog} ${String(mergeAnswer!.result)} status=${stored} raw="${rawForLog}"`);
    if (mergeAnswer!.result === 'provider_conflict') countSmsEvent('d7_receipt_provider_conflict');
    // A terminal transport failure of a linked login-code attempt: the recovery decision runs
    // after the answer, re-reads everything and is off unless its switch is on. Also on a
    // duplicate receipt, so a worker killed before its claim can still recover.
    const otpId = typeof mergeAnswer!.otp_id === 'string' ? mergeAnswer!.otp_id : null;
    if (otpId && mergeAnswer!.attempt_kind && (D7_RECOVERABLE_STATUSES as readonly string[]).includes(stored)) {
      inBackground(recoverAfterD7Failure(supabase, { requestId, otpId, status: stored }));
    }
    return new Response('OK', { status: 200 });
  }

  // ── No degradar un estado final (bug corregido 2026-08-15, mig 00566) ──
  // D7 puede emitir los DLR fuera de orden: durante el corte de ese día llegó un
  // 'sent' DESPUÉS del 'delivered' del mismo mensaje. Como el upsert de abajo era
  // incondicional, el estado final quedaba pisado por el intermedio y la fila decía
  // 'sent' con delivered_at ya poblado — entregas contadas como no resueltas, que es
  // justo lo que mide el watchdog de entrega. Solo se avanza en esta escala:
  //   0 queued/scheduled · 1 sent · 2 un_delivered/expired/failed/rejected · 3 delivered
  // Un evento que no sube de rango solo refresca last_event_at (deja constancia de que
  // llegó) sin tocar status ni raw_dlr, que ya guardan el desenlace real.
  const rank = (s: string): number => {
    if (s === 'delivered') return 3;
    if ([
      'un_delivered', 'expired', 'failed', 'rejected',
      'insufficient_credit', 'not_reachable', 'spam_content',
    ].includes(s)) return 2;
    if (s === 'sent') return 1;
    return 0;
  };

  const { data: existing } = await supabase
    .from('sms_deliveries')
    .select('status')
    .eq('request_id', requestId)
    .maybeSingle();

  if (existing && rank(String(existing.status)) > rank(status)) {
    await supabase
      .from('sms_deliveries')
      .update({ last_event_at: nowIso })
      .eq('request_id', requestId);
    console.log(
      `[process-sms-dlr] ${ridForLog} keep=${existing.status} ignored=${status} raw="${rawForLog}" (out-of-order DLR)`,
    );
    return new Response('OK', { status: 200 });
  }

  const upsertRow: Record<string, unknown> = {
    request_id: requestId,
    recipient: String(payload.recipient || ''),
    originator: payload.originator ? String(payload.originator) : null,
    msg_id: payload.msg_id ? String(payload.msg_id) : null,
    tag: payload.tag ? String(payload.tag) : null,
    provider: 'd7',
    status,
    last_event_at: nowIso,
    raw_dlr: payload,
  };
  if (status === 'delivered') {
    upsertRow.delivered_at = nowIso;
  }

  // Upsert by request_id. DLR may arrive before send-sms-otp inserted (race),
  // or after (normal path). Either way we capture the latest state.
  let { error } = await supabase
    .from('sms_deliveries')
    .upsert(upsertRow, { onConflict: 'request_id' });

  // A database without 00710 does not accept the three new statuses (23514). Keep the DLR as a
  // plain failure instead of answering 500, which D7 would retry.
  if (error && error.code === '23514' && rank(status) === 2 && status !== 'failed') {
    console.warn(`[process-sms-dlr] ${ridForLog} status=${status} not accepted yet, stored as failed`);
    ({ error } = await supabase
      .from('sms_deliveries')
      .upsert({ ...upsertRow, status: 'failed' }, { onConflict: 'request_id' }));
  }

  if (error) {
    console.error('[process-sms-dlr] DB upsert error:', ridForLog, error.code, error.message);
    return new Response('DB error', { status: 500 });
  }

  console.log(`[process-sms-dlr] ${ridForLog} -> status=${status}`);
  // D7 expects 200 OK to acknowledge receipt.
  return new Response('OK', { status: 200 });
});

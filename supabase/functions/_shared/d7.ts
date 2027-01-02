// ============================================================
// Shared D7 Networks SMS sender.
//
// D7 is TriciGo's main SMS provider (Cuba + rest of world); Digits Cloud
// (_shared/digits.ts) is the second one since TG-37 delivery 2.
// Nothing calls this file directly but _shared/sms.ts, which picks the
// provider per number (TG-37); a guard in sms.test.ts keeps it that way.
// Twilio + Meta WhatsApp fallback were fully removed 2026-06-07
// (Twilio doesn't deliver to Cuba; D7 delivers globally — verified
// ~9s delivery to +53 with DLR confirmation).
//
// `ok` means D7 ACCEPTED the message (HTTP 200 + request_id).
// Final delivery is confirmed later by the DLR webhook
// (process-sms-dlr) which upserts sms_deliveries to
// delivered / un_delivered.
// ============================================================
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';

export interface D7SendResult {
  ok: boolean;
  status: number;
  requestId?: string;
  error?: unknown;
}

const D7_URL = 'https://api.d7networks.com/messages/v1/send';

/**
 * Send a single SMS via D7 Networks.
 *
 * Uses unicode (UCS-2) data coding by default, because Spanish text
 * breaks in GSM-7 ('text' coding): "código" arrives as "c?digo". The
 * price is length: UCS-2 fits 70 characters in one SMS and 67 per part
 * when it is split, against 160 and 153 in GSM-7.
 *
 * `opts.dataCoding: 'text'` sends GSM-7. A caller opts in only with
 * text it knows fits GSM-7: anything else arrives mangled.
 *
 * When `opts.tracker` (a service-role Supabase client) is provided,
 * inserts an sms_deliveries row (status 'sent') for DLR correlation.
 *
 * `opts.signal` aborts the request: _shared/sms.ts gives every provider a
 * time limit, so a D7 that hangs does not keep the next provider from
 * being tried. `opts.onAccepted` tells it the moment D7 accepted: a slow
 * sms_deliveries insert after that is not a failed send.
 */
export async function sendSmsViaD7(
  phone: string,
  body: string,
  opts?: {
    tracker?: SupabaseClient;
    eventType?: string;
    dataCoding?: 'text' | 'unicode';
    signal?: AbortSignal;
    /** Which otp_codes row the SMS carries: sms_deliveries.code_ref (00887). D7's receipt replaces raw_dlr. */
    codeRef?: { id: string; expires_at: string };
    /** Called as soon as D7 accepted, before the sms_deliveries row is written (sms.ts stops its clock here). */
    onAccepted?: (result: D7SendResult) => void;
  },
): Promise<D7SendResult> {
  const token = Deno.env.get('D7_API_TOKEN');
  if (!token) {
    console.error('[d7] D7_API_TOKEN not configured');
    return { ok: false, status: 0, error: 'd7_not_configured' };
  }
  const sender = Deno.env.get('D7_SENDER_ID') || 'TriciGo';
  const guestAcceptance = opts?.eventType === 'guest_ride_accepted';

  let res: Response;
  try {
    res = await fetch(D7_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({
        messages: [{
          channel: 'sms',
          recipients: [phone],
          content: body,
          msg_type: 'text',
          data_coding: opts?.dataCoding ?? 'unicode',
          ...(guestAcceptance ? { tag: 'guest_ride_accepted' } : {}),
        }],
        message_globals: { originator: sender },
      }),
      ...(opts?.signal ? { signal: opts.signal } : {}),
    });
  } catch (err) {
    const aborted = opts?.signal?.aborted === true;
    console.error(`[d7] ${aborted ? 'timed out' : 'network error'}:`, guestAcceptance ? 'guest acceptance' : (err as Error).message);
    return { ok: false, status: 0, error: aborted ? 'timeout' : (err as Error).message };
  }

  const result = await res.json().catch(() => ({} as Record<string, unknown>));
  const requestId = (result as { request_id?: string }).request_id;
  const errors = (result as { errors?: unknown }).errors;
  console.log('[d7] send:', JSON.stringify({
    status: res.status,
    ...(guestAcceptance ? { event: 'guest_ride_accepted' } : { request_id: requestId, errors }),
  }));

  // D7's /messages/v1/send can return HTTP 200 with a per-recipient `errors`
  // payload (rejected number, blocked route) and NO request_id. Treat that as a
  // failure — otherwise send-sms-otp reports a false "code enviado" and the
  // caller burns a rate-limit token for an SMS that never went out.
  const hasErrors = errors != null && (
    Array.isArray(errors) ? errors.length > 0 : Object.keys(errors as object).length > 0
  );
  const accepted = res.ok && !!requestId && !hasErrors;
  if (accepted) opts?.onAccepted?.({ ok: true, status: res.status, requestId });

  // Best-effort delivery tracking — process-sms-dlr updates the status later.
  if (accepted && opts?.tracker) {
    try {
      // supabase-js answers a failed insert with { error } instead of throwing.
      const tracked = await opts.tracker.from('sms_deliveries').insert({
        request_id: requestId,
        recipient: phone,
        originator: sender,
        provider: 'd7',
        status: 'sent',
        sent_at: new Date().toISOString(),
        raw_dlr: { initial_send_response: result, event_type: opts?.eventType ?? null },
        ...(opts.codeRef ? { code_ref: opts.codeRef } : {}),
      });
      const trackError = (tracked as { error?: { code?: string; message?: string } | null } | null | undefined)?.error;
      if (trackError) {
        console.error('[d7] sms_deliveries insert failed (non-fatal):', trackError.code ?? '', trackError.message ?? '');
      }
    } catch (trackErr) {
      console.error('[d7] sms_deliveries insert failed (non-fatal):', (trackErr as Error).message);
    }
  }

  return { ok: accepted, status: res.status, requestId, error: accepted ? undefined : (errors ?? result) };
}

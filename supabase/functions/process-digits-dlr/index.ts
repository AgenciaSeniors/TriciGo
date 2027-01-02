import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getServiceKey } from '../_shared/service-key.ts';
import { digitsSignature } from '../_shared/digits-auth.ts';
import { scrubDigitsText } from '../_shared/digits-scrub.ts';
import { rescueLoginCode } from '../_shared/login-code-rescue.ts';

// ============================================================
// process-digits-dlr: the delivery receipts of Digits Cloud (TG-152).
//
// Digits posts JSON to the address set in its portal, once for each
// change of status, for codes and for messages: messageId, reference,
// phone, status, statusText, reason, segments, price and date (UTC).
// public.apply_digits_sms_receipt (00869) says what each status means
// and which receipt counts, in one transaction. Apply 00869 before
// deploying this: without it every receipt gets a 500.
//
// Auth: X-Signature is the Base64 HMAC-SHA256 of the raw body, keyed
// with the webhook secret of the portal used as text (its 64
// hexadecimal characters are not decoded). It is checked before the
// JSON is read. Secret: DIGITS_WEBHOOK_SECRET. verify_jwt is false.
//
// Digits wants a 2xx within 10 seconds. It tries again, 1, 2 and 4
// seconds later, with no answer, a 408, a 429 or a 5xx; any other 4xx
// is final. So a receipt that could not be stored gets a 500, and one
// whose send has not written its row yet gets a 503: with the waits here
// that gives the row some 15 seconds. The reference says which sends
// never leave a row (_shared/digits.ts).
//
// A login code that could not be delivered goes out again through the
// other provider (_shared/login-code-rescue.ts, 00887), after the answer.
//
// The body carries the phone: nothing here logs it or stores it again.
// ============================================================

const MAX_BODY_BYTES = 16_384;
/** The receipt can come before the sender has written its row: look once more after this. */
const ROW_WAIT_MS = 2_000;
/** For each look at the database: two and the wait are 8 of their 10 seconds. */
const STORE_TIMEOUT_MS = 3_000;

// Supabase Edge runtime: keeps the isolate alive until the promise settles.
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

/** Same time whatever the first different character is. */
function sameText(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return diff === 0;
}

/**
 * Their date in UTC with nine decimals, or null: as text, a later one is a greater one. They send
 * seven, and a timestamptz keeps six. One without an offset is UTC too.
 */
function utcDate(value: unknown): string | null {
  const m = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9})\d*)?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
  const at = m ? Date.parse(`${m[1]}${m[3] ?? 'Z'}`) : Number.NaN;
  if (!m || Number.isNaN(at)) return null;
  return `${new Date(at).toISOString().slice(0, 19)}.${(m[2] ?? '').padEnd(9, '0')}Z`;
}

/** Our references: `tg-` for a send that writes its row, `tgn-` for one that never does. */
const OUR_REFERENCE = /^(tgn?)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const secret = Deno.env.get('DIGITS_WEBHOOK_SECRET');
  if (!secret) {
    console.error('[process-digits-dlr] DIGITS_WEBHOOK_SECRET not configured');
    return new Response('Server not configured', { status: 503 });
  }

  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_BODY_BYTES) return new Response('Too large', { status: 413 });
  // ignoreBOM: the text signed below has to be the bytes that came. Bytes that are not UTF-8 change
  // here and do not match their signature.
  const body = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  const signature = req.headers.get('x-signature')?.trim() ?? '';
  if (!sameText(await digitsSignature(secret, body), signature)) {
    console.warn('[process-digits-dlr] refused: bad signature');
    return new Response('Unauthorized', { status: 401 });
  }

  let payload: Record<string, unknown> | null = null;
  try {
    payload = JSON.parse(body);
  } catch {
    // Answered below. The message of a JSON error quotes the body.
  }
  const messageId = typeof payload?.messageId === 'string' ? payload.messageId.trim() : '';
  const status = payload?.status;
  if (!messageId || messageId.length > 100 || !Number.isInteger(status) || Math.abs(status as number) > 1000) {
    console.warn('[process-digits-dlr] bad payload: no message id or no numeric status');
    return new Response('Bad payload', { status: 400 });
  }
  // Only the shape of their ids goes to the logs: anything else could carry a phone.
  const id = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(messageId) ? messageId : '[other id]';

  // Their free texts can quote the phone: it goes out before anything is stored.
  const phone = typeof payload?.phone === 'string' ? payload.phone : '';
  const text = (value: unknown, max: number) => scrubDigitsText(value, [phone])?.slice(0, max) ?? null;
  const ours = typeof payload?.reference === 'string' ? OUR_REFERENCE.exec(payload.reference) : null;

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, getServiceKey());
  const store = () => supabase.rpc('apply_digits_sms_receipt', {
    p_message_id: messageId,
    p_status: status,
    p_date: utcDate(payload?.date),
    p_receipt: {
      status,
      statusText: text(payload?.statusText, 60),
      reason: text(payload?.reason, 300),
      reference: ours ? ours[0] : text(payload?.reference, 60),
      segments: number(payload?.segments),
      price: number(payload?.price),
    },
  }).abortSignal(AbortSignal.timeout(STORE_TIMEOUT_MS));

  try {
    let { data, error } = await store();
    if (!error && data?.outcome === 'no_row') {
      await new Promise((resolve) => setTimeout(resolve, ROW_WAIT_MS));
      ({ data, error } = await store());
    }
    if (error || !data?.outcome) {
      console.error(`[process-digits-dlr] ${id} not stored:`, error?.code ?? 'no_outcome');
      return new Response('DB error', { status: 500 });
    }
    if (data.outcome === 'no_row' && ours?.[1] === 'tg') {
      console.warn(`[process-digits-dlr] ${id} status=${status}: its send has no row yet, asked for it again`);
      return new Response('Not recorded yet', { status: 503 });
    }
    console.log(`[process-digits-dlr] ${id} status=${status} -> ${data.outcome}${data.status ? ` (${data.status})` : ''}`);
    if (data.status === 'un_delivered') {
      const rescue = rescueLoginCode(supabase, messageId).then(
        (outcome) => console.log(`[process-digits-dlr] ${id} sent again: ${outcome}`),
        (e) => console.error(`[process-digits-dlr] ${id} not sent again:`, (e as Error).message),
      );
      if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(rescue);
    }
    return new Response('OK', { status: 200 });
  } catch (e) {
    console.error(`[process-digits-dlr] ${id} not stored:`, (e as Error).name);
    return new Response('DB error', { status: 500 });
  }
});

// ============================================================
// Digits Cloud (TOTP) SMS sender, TriciGo's second provider (TG-37,
// delivery 2). Nothing calls this file directly but _shared/sms.ts, which
// picks the provider per number; a guard in sms.test.ts keeps it that way.
//
// Why this provider: D7 accepts every send to +5363/+5364 numbers and its
// DLR says un_delivered ~10 s later (TG-37), and Prelude failed them the
// same way. Digits Cloud sends through a route inside Cuba (recipients see
// the ETECSA short code 8900) and its first test on 2026-12-05 came back
// DELIVERED from a +5363 phone, at $0.01 a segment.
//
// API (public spec: https://api.totp.digits-cloud.com/openapi/v1.json):
//  - Every request carries X-Public-Key and X-SecretHash, the Base64
//    HMAC-SHA256 of the exact body bytes keyed with the secret key. The
//    secret never travels. Secrets: DIGITS_PUBLIC_KEY, DIGITS_SECRET_KEY.
//  - A login code goes to POST /api/Otp/Send with OUR code (`code`, 4 to 10
//    digits): the platform renders it in a template and never expires it, so
//    the same code can go out through D7 and through Digits, and verify-otp
//    keeps checking it in our database. DIGITS_OTP_TEMPLATE names the
//    template; unset, the account's default template is used.
//  - Any other text goes to POST /api/Message/Send. Free text is OFF on the
//    account until Digits enables it (the portal says an administrator turns
//    it on): until then those sends are refused, and _shared/sms.ts moves to
//    the next provider exactly as it does for any refusal.
//  - Every answer is { success, message, data }. `ok` here means HTTP 2xx,
//    success === true and a message id.
//
// The delivery webhook of Digits is not wired yet (its format is not in the
// public spec): the sms_deliveries row this file writes stays 'sent'.
// ============================================================
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';

export const DIGITS_API_URL = 'https://api.totp.digits-cloud.com';

export interface DigitsSendResult {
  ok: boolean;
  status: number;
  requestId?: string;
  error?: unknown;
}

export interface DigitsMessage {
  phone: string;
  body: string;
  /** Our login code. With it the message goes to /api/Otp/Send; without it, to /api/Message/Send. */
  code?: string;
  eventType?: string;
}

/** Both keys are set. */
export function digitsConfigured(): boolean {
  return !!Deno.env.get('DIGITS_PUBLIC_KEY') && !!Deno.env.get('DIGITS_SECRET_KEY');
}

/** Base64 of the HMAC-SHA256 of `body` (UTF-8) keyed with the secret key: the X-SecretHash header. */
export async function digitsSignature(secretKey: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secretKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
  let bin = '';
  for (const b of mac) bin += String.fromCharCode(b);
  return btoa(bin);
}

/**
 * An error text from Digits, without the phone number or the code: they are replaced where they
 * appear (with or without + and 53), and then any run of 6 or more digits, spaces, dots, dashes
 * or brackets that starts and ends with a digit ("482915", "+53-6355-5012", "(+53) 63555012").
 */
export function scrubDigitsText(text: unknown, secrets: readonly string[]): string | null {
  if (typeof text !== 'string') return null;
  let out = text;
  const literals = secrets
    .flatMap((s) => [s, s.replace(/^\+/, ''), s.replace(/^\+53/, '')])
    .filter((s) => s.length >= 4)
    .sort((a, b) => b.length - a.length);
  for (const literal of literals) out = out.split(literal).join('[number]');
  return out.replace(/\+?\d[\d\s().-]{4,}\d/g, '[number]');
}

/**
 * Sends one SMS through Digits Cloud. `opts.tracker` (the service-role client) records an
 * sms_deliveries row with provider 'digits' when the message is accepted. `opts.signal`
 * aborts the request (_shared/sms.ts gives every provider a time limit), and `opts.onAccepted`
 * tells it the moment Digits accepted, so a slow insert after that is not a failed send.
 */
export async function sendSmsViaDigits(
  message: DigitsMessage,
  opts: {
    tracker?: SupabaseClient;
    signal?: AbortSignal;
    /** Called as soon as Digits accepted, before the sms_deliveries row is written (sms.ts stops its clock here). */
    onAccepted?: (result: DigitsSendResult) => void;
  } = {},
): Promise<DigitsSendResult> {
  const publicKey = Deno.env.get('DIGITS_PUBLIC_KEY');
  const secretKey = Deno.env.get('DIGITS_SECRET_KEY');
  if (!publicKey || !secretKey) {
    console.error('[digits] DIGITS_PUBLIC_KEY / DIGITS_SECRET_KEY not configured');
    return { ok: false, status: 0, error: 'digits_not_configured' };
  }

  // A fresh reference per send, never derived from the phone: it is echoed in Digits' webhook
  // and shown in its portal. Within 60 s Digits answers the same reference + code as a retry.
  const reference = `tg-${crypto.randomUUID()}`;
  const isCode = typeof message.code === 'string' && message.code.length > 0;
  const template = Deno.env.get('DIGITS_OTP_TEMPLATE');
  const path = isCode ? '/api/Otp/Send' : '/api/Message/Send';
  const payload = isCode
    ? { phone: message.phone, language: 'es', ...(template ? { template } : {}), code: message.code, reference }
    : { phone: message.phone, text: message.body, reference };
  // Serialize once and sign exactly the string that is sent.
  const body = JSON.stringify(payload);

  let res: Response;
  try {
    res = await fetch(`${DIGITS_API_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Accept-Language': 'es',
        'X-Public-Key': publicKey,
        'X-SecretHash': await digitsSignature(secretKey, body),
      },
      body,
      signal: opts.signal,
    });
  } catch (err) {
    const aborted = opts.signal?.aborted === true;
    console.error(`[digits] ${aborted ? 'timed out' : 'network error'}:`, (err as Error).message);
    return { ok: false, status: 0, error: aborted ? 'timeout' : (err as Error).message };
  }

  const json = (await res.json().catch(() => null)) as
    | { success?: unknown; message?: unknown; data?: { id?: unknown; status?: unknown; segments?: unknown; price?: unknown } | null }
    | null;
  const id = typeof json?.data?.id === 'string' && json.data.id.length > 0 ? json.data.id : undefined;
  const accepted = res.ok && json?.success === true && id !== undefined;
  if (accepted) opts.onAccepted?.({ ok: true, status: res.status, requestId: id });
  const answer = scrubDigitsText(json?.message, [message.phone, message.code ?? '']);
  // Never the phone number: the response data echoes it, so only these fields are logged.
  console.log('[digits] send:', JSON.stringify({
    path,
    status: res.status,
    success: json?.success ?? null,
    id: id ?? null,
    message: answer,
  }));

  if (accepted && opts.tracker) {
    try {
      // supabase-js answers a failed insert with { error } instead of throwing.
      const tracked = await opts.tracker.from('sms_deliveries').insert({
        request_id: id,
        recipient: message.phone,
        originator: null,
        provider: 'digits',
        status: 'sent',
        sent_at: new Date().toISOString(),
        raw_dlr: {
          initial_send_response: {
            reference,
            path,
            status: json?.data?.status ?? null,
            segments: json?.data?.segments ?? null,
            price: json?.data?.price ?? null,
          },
          event_type: message.eventType ?? null,
        },
      });
      const trackError = (tracked as { error?: { code?: string; message?: string } | null } | null | undefined)?.error;
      if (trackError) {
        console.error('[digits] sms_deliveries insert failed (non-fatal):', trackError.code ?? '', trackError.message ?? '');
      }
    } catch (trackErr) {
      console.error('[digits] sms_deliveries insert failed (non-fatal):', (trackErr as Error).message);
    }
  }

  return {
    ok: accepted,
    status: res.status,
    requestId: id,
    error: accepted ? undefined : { success: json?.success ?? null, message: answer },
  };
}

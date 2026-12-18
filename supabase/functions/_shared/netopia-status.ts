// ============================================================
// Asking NETOPIA about one payment, and asking it to close one.
//
// process-netopia-webhook asks before it moves money (it lived there until
// TG-133). check-netopia-payment asks when the payer wants to pay again after a
// decline, which is offered only if NETOPIA says the first payment ended.
//
// No remote imports, so packages/api's vitest runs its test.
// ============================================================

import { requeryOrderMismatch } from './netopia-ipn.ts';

export interface NetopiaStatusAnswer {
  /** Null when there was no usable answer. */
  status: number | null;
  confirmedPaid: boolean;
  reason: string;
  httpStatus?: number;
  /** The answer names another order. */
  orderMismatch?: true;
  /**
   * payment.amount, payment.currency and payment.instrument as NETOPIA sent them, when it did.
   * check-netopia-payment passes them on to the webhook: without the amount,
   * process_recharge_payment skips its amount check, and without the instrument the receipt
   * has no card.
   */
  details?: { amount?: unknown; currency?: unknown; instrument?: unknown };
}

/**
 * What a status means for paying again (guide 2.10 section 8.1 and the PHP and
 * Python SDKs). No NETOPIA document calls a status final; anything that is not
 * plainly "it ended" or "it was charged" is open.
 *  - ended:   4 canceled, 23 expired link.
 *  - charged: 3 paid, 5 confirmed.
 *  - open:    everything else. 12 (declined) too: the guide does not list it, the
 *             PHP SDK groups it as "Not yet terminated", and on 2026-05-23 a 12
 *             was followed by a 3 twenty seconds later.
 */
export function netopiaStatusClass(status: number | null): 'ended' | 'charged' | 'open' {
  if (status === 4 || status === 23) return 'ended';
  if (status === 3 || status === 5) return 'charged';
  return 'open';
}

/**
 * The statuses in which we may ask NETOPIA to close a payment: 1 (created, not
 * processed) and 12 (declined). Never 2, 11, 13, 14 or 15: there may be an
 * authorization, a review or a 3-D Secure step in progress.
 */
export function isClosableNetopiaStatus(status: number | null): boolean {
  return status === 1 || status === 12;
}

/** Base URL for the NETOPIA v2 status re-query, per environment (env-overridable). */
function netopiaStatusBase(env: 'sandbox' | 'live'): string {
  // Match create-netopia-payment-intent's host per environment. LIVE routes
  // through the VPS nginx proxy (tricigo.com/np-proxy/* → secure.mobilpay.ro/pay/*)
  // because NETOPIA's live edge blocks Supabase's datacenter IPs with a 403; the
  // VPS static IP is not blocked. Guarded by x-proxy-secret (see requeryNetopiaStatus).
  // SANDBOX stays direct (secure.sandbox.netopia-payments.com, no proxy). Both
  // overridable via env var.
  if (env === 'live') {
    return Deno.env.get('NETOPIA_LIVE_STATUS_BASE') ?? 'https://tricigo.com/np-proxy';
  }
  return Deno.env.get('NETOPIA_SANDBOX_STATUS_BASE') ?? 'https://secure.sandbox.netopia-payments.com';
}

/**
 * Server-to-server re-query of a payment's authoritative status (WPS-01 gate).
 *
 * POST {base}/operation/status with the RAW secret API key in the Authorization
 * header (no "Bearer") and body { posID, ntpID, orderID }. The trusted response's
 * payment.status is what we gate on (3=paid, 5=confirmed). This is forgery-proof:
 * an attacker cannot make NETOPIA report a paid transaction it never processed.
 * Never throws — any failure maps to confirmedPaid=false so the caller fails closed.
 *
 * Source: NETOPIA Go/PHP/Python SDKs (client.GetStatus / Status::getStatus).
 */
export async function requeryNetopiaStatus(args: {
  env: 'sandbox' | 'live';
  apiKey: string;
  posSignature: string;
  ntpId: string;
  orderId: string;
  /** 15 s for the webhook; check-netopia-payment, where a person waits, uses less. */
  timeoutMs?: number;
}): Promise<NetopiaStatusAnswer> {
  const timeoutMs = args.timeoutMs ?? 15000;
  try {
    if (!args.apiKey) return { status: null, confirmedPaid: false, reason: 'api key not configured' };
    if (!args.posSignature) return { status: null, confirmedPaid: false, reason: 'POS signature not configured' };
    const url = `${netopiaStatusBase(args.env)}/operation/status`;

    let resp: Response;
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Authorization': args.apiKey, // raw API key, no "Bearer" (v2.x scheme)
          // LIVE routes through the VPS nginx proxy (see netopiaStatusBase); the
          // proxy forwards only when this shared secret matches. No-op in sandbox.
          ...(args.env === 'live' && Deno.env.get('NETOPIA_PROXY_SECRET')
            ? { 'x-proxy-secret': Deno.env.get('NETOPIA_PROXY_SECRET')! }
            : {}),
        },
        body: JSON.stringify({ posID: args.posSignature, ntpID: args.ntpId, orderID: args.orderId }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'TimeoutError') {
        return { status: null, confirmedPaid: false, reason: `status re-query timed out after ${timeoutMs / 1000}s` };
      }
      throw err;
    }

    const text = await resp.text();
    let parsed: {
      order?: { orderID?: unknown };
      payment?: { status?: number; amount?: unknown; currency?: unknown; instrument?: unknown };
      error?: { code?: string; message?: string };
    } = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      return {
        status: null,
        confirmedPaid: false,
        reason: `non-JSON status response (HTTP ${resp.status}): ${text.slice(0, 200)}`,
        httpStatus: resp.status,
      };
    }
    // If NETOPIA names the order this transaction belongs to, it should be
    // ours. LOG ONLY for now: no paid-path response has been captured, so the
    // field's presence and format are unverified, and enforcing on a guess
    // could refuse every real recharge. The binding that IS enforced is the
    // one-ntpID-one-intent check in the handler. Make this refuse once the
    // logs show NETOPIA echoing our orderID verbatim.
    const orderMismatch = requeryOrderMismatch(parsed, args.orderId);
    if (orderMismatch) {
      console.error(`[netopia] status re-query for ntp=${args.ntpId} names order ${String(parsed?.order?.orderID)}, not ${args.orderId}`);
    }
    const st = typeof parsed?.payment?.status === 'number' ? parsed.payment.status : null;
    if (st === null) {
      const errInfo = parsed?.error?.code ?? parsed?.error?.message ?? 'none';
      return { status: null, confirmedPaid: false, reason: `no payment.status (HTTP ${resp.status}, error=${errInfo})`, httpStatus: resp.status };
    }
    const details: NonNullable<NetopiaStatusAnswer['details']> = {};
    for (const key of ['amount', 'currency', 'instrument'] as const) {
      if (parsed.payment?.[key] !== undefined) details[key] = parsed.payment[key];
    }
    return {
      status: st,
      confirmedPaid: st === 3 || st === 5,
      reason: 'ok',
      httpStatus: resp.status,
      ...(orderMismatch ? { orderMismatch } : {}),
      ...(Object.keys(details).length ? { details } : {}),
    };
  } catch (err) {
    return { status: null, confirmedPaid: false, reason: `status re-query error: ${String((err as Error)?.message ?? err)}` };
  }
}

/**
 * Ask NETOPIA to close a payment link: POST {base}/operation/expire, same body and
 * key as the status call. Never throws. The answer is only for the log: whether
 * the payment ended is what requeryNetopiaStatus says afterwards.
 */
export async function expireNetopiaPayment(args: {
  env: 'sandbox' | 'live';
  apiKey: string;
  posSignature: string;
  ntpId: string;
  orderId: string;
  timeoutMs: number;
}): Promise<string> {
  try {
    const resp = await fetch(`${netopiaStatusBase(args.env)}/operation/expire`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Authorization': args.apiKey,
        ...(args.env === 'live' && Deno.env.get('NETOPIA_PROXY_SECRET')
          ? { 'x-proxy-secret': Deno.env.get('NETOPIA_PROXY_SECRET')! }
          : {}),
      },
      body: JSON.stringify({ posID: args.posSignature, ntpID: args.ntpId, orderID: args.orderId }),
      signal: AbortSignal.timeout(args.timeoutMs),
    });
    return `HTTP ${resp.status}: ${(await resp.text()).slice(0, 200)}`;
  } catch (err) {
    return `failed: ${String((err as Error)?.message ?? err)}`;
  }
}

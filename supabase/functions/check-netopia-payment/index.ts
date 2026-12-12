// ============================================================
// TriciGo — check-netopia-payment (TG-133)
//
// "May I pay again?", asked by the payer on a recharge result page. The answer
// is yes only when NETOPIA says the first payment ended without a charge. Time
// proves nothing: process-netopia-webhook credits a paid notice that arrives
// after a decline, however late.
//
// POST { intent_id } → { result }, one word: those of get_recharge_result
// (00736), plus 'not_started' and 'unknown'. Nothing else of the payment.
//   503 provider_unavailable  NETOPIA gave no usable answer: the page keeps what it knew
//   429                       asked too often
//
// verify_jwt = false: NETOPIA sends the payer back to a browser that often has
// no session. The random intent id is what they hold, as in get_recharge_result.
//
// - Charged: the paid notice goes to process-netopia-webhook, the only code that
//   credits. It asks NETOPIA again by itself and claims the intent, so this
//   function cannot credit anything NETOPIA does not confirm.
// - Ended: written on the intent (provider_closed_*), which is what makes
//   get_recharge_result say that the person may pay again.
// - Declined or never processed: with netopia_close_enabled, NETOPIA is asked to
//   close it, and only its status afterwards counts.
//
// Plan: docs/superpowers/plans/2026-12-10-recharge-retry-after-decline.md
// ============================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { rateLimit, rateLimitResponse } from '../_shared/rate-limiter.ts';
import { getServiceKey } from '../_shared/service-key.ts';
import {
  expireNetopiaPayment,
  isClosableNetopiaStatus,
  netopiaStatusClass,
  requeryNetopiaStatus,
} from '../_shared/netopia-status.ts';

// Supabase's background-task API; absent in tests and older runtimes.
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

/** At worst three calls to NETOPIA and the webhook: 24 s. The page gives up at 30. */
const NETOPIA_TIMEOUT_MS = 6_000;
const WEBHOOK_WAIT_MS = 6_000;
/**
 * A payment is not closed until this long after its last change. The only
 * decline on record that became a payment took 20 seconds (2026-05-23).
 */
const CLOSE_AFTER_MS = 2 * 60 * 1000;

/** A payment without a result: the statuses a paid notice can still claim. */
const UNSETTLED = ['created', 'pending', 'failed', 'expired'];

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : '',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  };
}

/** platform_config holds these as a jsonb boolean or, from the panel, as text. */
const isOn = (value: unknown) => value === true || value === 'true' || value === '"true"';
const asText = (value: unknown) => String(value ?? '').replace(/^"|"$/g, '');

Deno.serve(async (req) => {
  const cors = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  if (parseInt(req.headers.get('content-length') ?? '0', 10) > 1024) return json(413, { error: 'payload_too_large' });

  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    const byIp = await rateLimit(`check-netopia-ip:${ip}`, 20, 60 * 60 * 1000);
    if (!byIp.allowed) return rateLimitResponse(byIp.retryAfterMs, cors);

    const body = (await req.json().catch(() => null)) as { intent_id?: unknown } | null;
    const intentId = typeof body?.intent_id === 'string' ? body.intent_id.toLowerCase() : '';
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(intentId)) return json(400, { error: 'invalid_intent_id' });

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabase = createClient(supabaseUrl, getServiceKey());

    const { data: intent, error: intentError } = await supabase
      .from('payment_intents')
      .select('id, status, intent_type, payment_provider, stripe_payment_intent_id, provider_closed_at')
      .eq('id', intentId)
      .maybeSingle();
    if (intentError) {
      console.error(`[check-netopia] could not read ${intentId}:`, intentError.message);
      return json(503, { error: 'unavailable' });
    }
    // One answer for an id that does not exist and for a payment that is not a NETOPIA recharge.
    if (!intent || intent.payment_provider !== 'netopia' || (intent.intent_type ?? 'recharge') !== 'recharge') {
      return json(200, { result: 'unknown' });
    }

    /** What the pages read, always from the row. */
    const readResult = async (): Promise<string | null> => {
      const { data, error } = await supabase.rpc('get_recharge_result', { p_intent_id: intentId });
      if (error) console.error(`[check-netopia] get_recharge_result failed for ${intentId}:`, error.message);
      return typeof data === 'string' ? data : null;
    };
    const answer = async () => {
      const result = await readResult();
      return result ? json(200, { result }) : json(503, { error: 'unavailable' });
    };

    const ntpId = intent.stripe_payment_intent_id as string | null;
    if (!UNSETTLED.includes(String(intent.status)) || intent.provider_closed_at || !ntpId) return await answer();

    const spacing = await rateLimit(`check-netopia-intent:${intentId}`, 1, 20 * 1000);
    if (!spacing.allowed) return rateLimitResponse(spacing.retryAfterMs, cors);
    const perDay = await rateLimit(`check-netopia-intent-day:${intentId}`, 20, 24 * 60 * 60 * 1000);
    if (!perDay.allowed) return rateLimitResponse(perDay.retryAfterMs, cors);

    const { data: configRows, error: configError } = await supabase
      .from('platform_config')
      .select('key, value')
      .in('key', [
        'netopia_environment', 'netopia_sandbox_signature', 'netopia_live_signature',
        'netopia_close_enabled', 'netopia_retry_unprocessed',
      ]);
    if (configError) {
      console.error('[check-netopia] could not read platform_config:', configError.message);
      return json(503, { error: 'unavailable' });
    }
    const config: Record<string, unknown> = {};
    (configRows ?? []).forEach((r: { key: string; value: unknown }) => { config[r.key] = r.value; });
    const env: 'sandbox' | 'live' = asText(config.netopia_environment) === 'live' ? 'live' : 'sandbox';
    const payment = {
      env,
      apiKey: Deno.env.get(env === 'live' ? 'NETOPIA_LIVE_API_KEY' : 'NETOPIA_SANDBOX_API_KEY') ?? '',
      posSignature: asText(env === 'live' ? config.netopia_live_signature : config.netopia_sandbox_signature),
      ntpId,
      orderId: intentId,
      timeoutMs: NETOPIA_TIMEOUT_MS,
    };

    let asked = await requeryNetopiaStatus(payment);

    /**
     * Nothing happened to the payment in the last two minutes, read now and not from `intent`: a
     * decline, or the paid notice, may have arrived while NETOPIA answered. Unreadable is no.
     */
    const isQuiet = async () => {
      const { data: row, error } = await supabase
        .from('payment_intents')
        .select('status, created_at, updated_at')
        .eq('id', intentId)
        .maybeSingle();
      if (error || !row || !UNSETTLED.includes(String(row.status))) return false;
      return Date.now() - Date.parse(String(row.updated_at ?? row.created_at)) >= CLOSE_AFTER_MS;
    };
    if (
      !asked.orderMismatch && isClosableNetopiaStatus(asked.status) &&
      isOn(config.netopia_close_enabled) && (await isQuiet())
    ) {
      const closing = await expireNetopiaPayment(payment);
      console.log(`[check-netopia] expire ${intentId} (was ${asked.status}): ${closing}`);
      asked = await requeryNetopiaStatus(payment);
    }

    console.log(`[check-netopia] intent=${intentId} row=${intent.status} netopia=${asked.status} reason=${asked.reason}`);
    if (asked.status === null) return json(503, { error: 'provider_unavailable' });
    // The status of some other order says nothing about this one.
    if (asked.orderMismatch) return await answer();

    const kind = netopiaStatusClass(asked.status);

    if (kind === 'charged') {
      const credit = fetch(`${supabaseUrl}/functions/v1/process-netopia-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The amount, currency and card as NETOPIA's status gave them: the credit compares the
        // amount with the intent only when it has one, and the receipt shows the card. The real
        // notice that arrives later finds the intent completed and is skipped.
        body: JSON.stringify({
          order: { orderID: intentId },
          payment: { ...asked.details, ntpID: ntpId, status: asked.status },
        }),
      })
        .then((r) => {
          if (!r.ok) console.error(`[check-netopia] the webhook answered ${r.status} for the paid intent ${intentId}`);
        })
        .catch((err) => console.error(`[check-netopia] could not reach the webhook for the paid intent ${intentId}:`, err));
      // It goes on after this answer, and the page keeps reading the result.
      if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(credit);
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([credit, new Promise((resolve) => { timer = setTimeout(resolve, WEBHOOK_WAIT_MS); })]);
      clearTimeout(timer);
      return await answer();
    }

    if (kind === 'ended') {
      // Only a payment still without a result: the paid notice may have arrived meanwhile.
      const { error: closeError } = await supabase
        .from('payment_intents')
        .update({ provider_closed_at: new Date().toISOString(), provider_closed_status: asked.status })
        .eq('id', intentId)
        .in('status', UNSETTLED);
      if (closeError) {
        console.error(`[check-netopia] could not store that ${intentId} ended:`, closeError.message);
        return json(503, { error: 'unavailable' });
      }
      return await answer();
    }

    const result = await readResult();
    if (!result) return json(503, { error: 'unavailable' });
    // No card was processed, and no decline was recorded (a decline reads 'confirming').
    if (asked.status === 1 && isOn(config.netopia_retry_unprocessed) && ['processing', 'unconfirmed'].includes(result)) {
      return json(200, { result: 'not_started' });
    }
    return json(200, { result });
  } catch (err) {
    console.error('[check-netopia]', err);
    return json(500, { error: 'internal_error' });
  }
});

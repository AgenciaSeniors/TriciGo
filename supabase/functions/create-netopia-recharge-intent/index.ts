// create-netopia-recharge-intent — PUBLIC (verify_jwt=false).
// Diaspora recharge via NETOPIA: someone abroad funds a Cuban user's wallet on
// the NETOPIA hosted card page. The NETOPIA sibling of
// create-stripe-recharge-intent — same public/recipient-by-phone structure
// (resolve recipient SERVER-SIDE, OFAC region block, rate limit, frozen-wallet
// check, FX fail-closed, additive fee), but opens NETOPIA's hosted page instead
// of Stripe Checkout. Settlement is handled by process-netopia-webhook (which
// credits payment_intents.user_id = the recipient — verified generic).
//
// The /recargar page picks this EF when platform_config.active_payment_provider
// = 'netopia'. NETOPIA is live and the diaspora payer is abroad (non-Cuban IP),
// so this works without the Stripe KYC. Writes diaspora `metadata` (payer name +
// email; the jsonb column exists in prod since migration 00463) so the settlement
// path can show "X te recargó" and email the payer a confirmation.
//
// The NETOPIA call (callNetopiaCardStart / netopiaApiBase) is copied verbatim
// from create-netopia-payment-intent, including the live VPS np-proxy routing.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { rateLimit, rateLimitResponse } from '../_shared/rate-limiter.ts';
import { sanitizePayerName } from '../_shared/sanitize.ts';
import { getFreshFx, FX_UNAVAILABLE_DETAIL } from '../_shared/fx-freshness.ts';
import { getServiceKey } from '../_shared/service-key.ts';
import { startNtpId } from '../_shared/netopia-ipn.ts';
import { type NetopiaBilling, netopiaBilling, netopiaRefusal, originHeaders, payerCountry, typedPhone, withoutPhone } from '../_shared/netopia-billing.ts';
import { rechargeRecipient, RECIPIENT_UNAVAILABLE_DETAIL } from '../_shared/recharge-recipient.ts';

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') ?? '';
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : '';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  };
}

const MIN_USD = 20;
const MAX_USD = 500;
const SANCTIONED_REGIONS = new Set(['CU', 'IR', 'KP', 'SY']);

/** NETOPIA v2.x `/payment/card/start` response shape (subset we consume). */
interface NetopiaStartResponse {
  payment?: { ntpID?: string; paymentURL?: string; status?: number; method?: string; amount?: number; currency?: string };
  customerAction?: { type?: string; url?: string; returnUrl?: string; authenticationToken?: string; formData?: Record<string, string> };
  error?: { code?: string; message?: string; details?: Array<{ code?: string; message?: string; field?: string }> };
}

/** Maps NETOPIA API base URL by environment (live routes through the VPS np-proxy). */
function netopiaApiBase(env: 'sandbox' | 'live'): string {
  // LIVE: NETOPIA's live API edge blocks Supabase Edge's datacenter egress with a
  // generic 403, while sandbox is open. Route live through the VPS nginx reverse-
  // proxy (static IP, not blocked): tricigo.com/np-proxy/* → secure.mobilpay.ro/pay/*,
  // guarded by the x-proxy-secret header (added in callNetopiaCardStart).
  if (env === 'live') {
    return Deno.env.get('NETOPIA_LIVE_API_BASE') ?? 'https://tricigo.com/np-proxy';
  }
  return Deno.env.get('NETOPIA_SANDBOX_API_BASE') ?? 'https://secure.sandbox.netopia-payments.com';
}

/** POST a card-payment start request to NETOPIA v2.x. Auth: raw API key (no Bearer). */
async function callNetopiaCardStart(args: {
  env: 'sandbox' | 'live';
  apiKey: string;
  posSignature: string;
  intentId: string;
  amountUsd: number;
  currency: string;
  description: string;
  notifyUrl: string;
  redirectUrl: string;
  language: string;
  billing: NetopiaBilling;
}): Promise<NetopiaStartResponse> {
  const base = netopiaApiBase(args.env);
  const url = `${base}/payment/card/start`;

  const body = {
    config: { notifyUrl: args.notifyUrl, redirectUrl: args.redirectUrl, language: args.language },
    payment: { options: { installments: 0, bonus: 0 }, instrument: { type: 'card' }, data: {} },
    order: {
      posSignature: args.posSignature,
      dateTime: new Date().toISOString(),
      description: args.description,
      orderID: args.intentId,
      amount: args.amountUsd,
      currency: args.currency,
      billing: args.billing,
      shipping: args.billing,
      products: [{ name: 'TriciGo wallet recharge', code: 'WALLET_RECHARGE', category: 'service', price: args.amountUsd, vat: 0 }],
      data: { tricigo_intent_id: args.intentId },
    },
  };

  let resp: Response;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Authorization': args.apiKey, // v2.x: raw API key, no "Bearer" prefix
        ...(args.env === 'live' && Deno.env.get('NETOPIA_PROXY_SECRET')
          ? { 'x-proxy-secret': Deno.env.get('NETOPIA_PROXY_SECRET')! }
          : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      throw new Error('netopia request timed out after 15s');
    }
    throw err;
  }

  const text = await resp.text();
  // What is said of the answer is kept in the row. The phone goes out before the cut, or the cut leaves a piece of it.
  const said = () => withoutPhone(text, args.billing.phone).slice(0, 500);
  let parsed: NetopiaStartResponse = {};
  try {
    parsed = text ? JSON.parse(text) as NetopiaStartResponse : {};
  } catch (_err) {
    throw new Error(`netopia returned non-JSON response (HTTP ${resp.status}): ${said()}`);
  }
  if (!resp.ok && !parsed.error && !parsed.payment) {
    throw new Error(`netopia HTTP ${resp.status}: ${said()}`);
  }
  return parsed;
}

Deno.serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const J = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

  const contentLength = parseInt(req.headers.get('content-length') ?? '0', 10);
  if (contentLength > 1_048_576) return J(413, { ok: false, error: 'payload_too_large' });

  const clientIP = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  const rl = await rateLimit(`create-netopia-recharge:${clientIP}`, 5, 60 * 1000);
  if (!rl.allowed) return rateLimitResponse(rl.retryAfterMs, corsHeaders);

  // OFAC region block: the PAYER must NOT be in a sanctioned country (diaspora is abroad).
  const country = (req.headers.get('cf-ipcountry') ?? 'XX').toUpperCase();
  if (SANCTIONED_REGIONS.has(country)) {
    return J(451, {
      ok: false,
      error: 'region_unsupported',
      detail: 'Card payments are not available from this region. ' +
        'Ask a contact abroad to top-up the wallet on your behalf.',
    });
  }

  try {
    const { phone, amount_usd, payer_email, payer_name, payer_phone, billing_country } = (await req.json()) as {
      phone?: string; amount_usd?: number; payer_email?: string; payer_name?: unknown; payer_phone?: unknown;
      /** TG-491: the country of the payer's card, ISO 3166-1 alpha-2. */
      billing_country?: string;
    };
    // payer_name is shown in the recipient's email/push and the payer's receipt —
    // sanitize it (control chars, HTML metacharacters, length) before persisting.
    // Only a text is a name: it would go to NETOPIA as "[object Object]" (TG-491).
    const payerName = typeof payer_name === 'string' ? sanitizePayerName(payer_name) : '';
    if (
      typeof phone !== 'string' || !phone ||
      !Number.isFinite(amount_usd as number) || (amount_usd as number) <= 0 ||
      typeof payer_email !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(payer_email) ||
      payerName.length < 2
    ) {
      return J(400, { ok: false, error: 'invalid_params' });
    }
    const amt = amount_usd as number;
    if (amt < MIN_USD) return J(400, { ok: false, error: 'amount_too_low', min_usd: MIN_USD });
    if (amt > MAX_USD) return J(400, { ok: false, error: 'amount_too_high', max_usd: MAX_USD });

    // The country of the PAYER's card (TG-491). `phone` is of the person who receives, so it says
    // nothing about the card: without a country chosen on the page, the payment does not start.
    const cardCountry = payerCountry(billing_country, null);
    if (!cardCountry.ok) {
      // Only a page opened before the country was asked for sends none.
      const detail = cardCountry.error === 'billing_country_required'
        ? 'Vuelve a cargar la página para elegir el país de tu tarjeta.'
        : cardCountry.detail;
      return J(cardCountry.status, { ok: false, error: cardCountry.error, detail });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabase = createClient(supabaseUrl, getServiceKey());

    // Authoritative recipient resolution (server-side; the payer cannot forge it).
    const { data: recRows, error: recErr } = await supabase.rpc('find_recipient_for_recharge', { p_phone: phone });
    const recipient = Array.isArray(recRows) ? recRows[0] : recRows;
    if (recErr || !recipient?.id) {
      return J(404, { ok: false, error: 'recipient_not_found', detail: 'Este número no es usuario de TriciGo.' });
    }

    // recharge_type from role (driver → tricicoin, else customer). Wallet must not be frozen.
    const wallet = await rechargeRecipient(supabase, recipient.id);
    if (!wallet) {
      console.error('[create-netopia-recharge-intent] recipient_unavailable: role or wallet not read');
      return J(503, { ok: false, error: 'recipient_unavailable', detail: RECIPIENT_UNAVAILABLE_DETAIL });
    }
    const { rechargeType } = wallet;
    if (wallet.frozen) {
      return J(409, { ok: false, error: 'recipient_wallet_frozen', detail: 'La billetera del destinatario está suspendida.' });
    }

    // FX staleness (fail closed if missing / stale). Window from getFreshFx —
    // one shared definition, reads platform_config.exchange_rate_max_age_hours.
    const fx = await getFreshFx(supabase);
    if (!fx.ok) {
      console.error(`[create-netopia-recharge-intent] fx_unavailable reason=${fx.reason} ageHours=${fx.ageHours?.toFixed(1) ?? 'n/a'} maxAgeHours=${fx.maxAgeHours}`);
      return J(503, { ok: false, error: 'fx_unavailable', detail: FX_UNAVAILABLE_DETAIL });
    }
    const exchangeRate = fx.rate as number;

    // Fee math: payer pays the fee additively (same model as the Stripe/NETOPIA recharge).
    const feeUsd = Math.max(Number((amt * 0.03).toFixed(2)), 0.50);
    const chargeUsd = Number((amt + feeUsd).toFixed(2));
    const amountCupCredited = Math.round(amt * exchangeRate);

    // ── NETOPIA config (platform_config + Deno env) ─────────────────
    const { data: configs } = await supabase
      .from('platform_config').select('key, value')
      .in('key', ['netopia_enabled', 'netopia_environment', 'netopia_sandbox_signature', 'netopia_live_signature']);
    const configMap: Record<string, string> = {};
    (configs ?? []).forEach((c: { key: string; value: string }) => {
      const raw = c.value;
      configMap[c.key] = typeof raw === 'string' && raw.startsWith('"') ? JSON.parse(raw) : String(raw);
    });
    const netopiaEnabled = configMap['netopia_enabled'] !== 'false';
    const env: 'sandbox' | 'live' = (configMap['netopia_environment'] as 'sandbox' | 'live') ?? 'sandbox';
    const posSignature = env === 'live' ? (configMap['netopia_live_signature'] ?? '') : (configMap['netopia_sandbox_signature'] ?? '');
    const apiKey = env === 'live' ? (Deno.env.get('NETOPIA_LIVE_API_KEY') ?? '') : (Deno.env.get('NETOPIA_SANDBOX_API_KEY') ?? '');
    if (!netopiaEnabled) {
      return J(503, { ok: false, error: 'netopia_disabled', detail: 'NETOPIA payments are currently disabled' });
    }
    if (!posSignature || !apiKey) {
      return J(503, { ok: false, error: 'not_configured', detail: `NETOPIA ${env} credentials not set` });
    }

    // payment_intents: user_id = RECIPIENT. Diaspora metadata (payer name +
    // email) lets the settlement path show "X te recargó" and email the payer.
    // The `metadata` jsonb column exists in prod since migration 00463.
    const phoneDigits = phone.replace(/\D/g, '');
    const { data: intent, error: insErr } = await supabase
      .from('payment_intents')
      .insert({
        user_id: recipient.id,
        amount_usd: amt,
        amount_cup: amountCupCredited,
        exchange_rate: exchangeRate,
        fee_usd: feeUsd,
        status: 'created',
        payment_provider: 'netopia',
        intent_type: 'recharge',
        recharge_type: rechargeType,
        client_ip: clientIP,
        metadata: { source: 'diaspora', payer_name: payerName, payer_email, recipient_phone_masked: `***${phoneDigits.slice(-4)}` },
      })
      .select()
      .single();
    if (insErr || !intent) {
      console.error('[create-netopia-recharge] insert error:', insErr?.message);
      return J(500, { ok: false, error: 'db_error' });
    }

    // Billing block: the cardholder is the PAYER (abroad), NOT the recipient, with the name, the
    // email, the phone and the country they wrote (TG-491). Deliberately nothing of the recipient: their
    // name would go on the payer's hosted page and make this public EF a phone→full-name enumeration
    // vector, and their phone is not the payer's. The payer's goes only to NETOPIA: the recipient can
    // read the row above, and the logs do not carry it.
    const billing = netopiaBilling({ country: cardCountry.country, email: payer_email, phone: typedPhone(payer_phone), fullName: payerName });
    console.log('[netopia] payer', { intent: intent.id, country: cardCountry.country.code, from: cardCountry.from, ...originHeaders(req.headers) });

    // Return URL: NETOPIA uses a single redirect (no ok/cancel distinction — the
    // real result arrives via the IPN). Land back on /recargar with a "processing"
    // marker so the page shows the right banner. The page polls nothing (anon).
    const notifyUrl = `${supabaseUrl}/functions/v1/process-netopia-webhook`;
    const returnBase = `${Deno.env.get('PUBLIC_SITE_URL') ?? 'https://tricigo.com'}/recargar?status=processing`;
    const redirectUrl = `${returnBase}&intent=${intent.id}`;

    let netopiaResp: NetopiaStartResponse;
    try {
      netopiaResp = await callNetopiaCardStart({
        env,
        apiKey,
        posSignature,
        intentId: intent.id,
        amountUsd: chargeUsd, // NETOPIA charges the full amount incl. the additive fee
        currency: 'USD',
        description: `TriciGo wallet recharge ${intent.id.slice(0, 8)}`,
        notifyUrl,
        redirectUrl,
        language: 'es',
        billing,
      });
    } catch (netopiaErr) {
      const msg = String(netopiaErr);
      await supabase.from('payment_intents')
        .update({ status: 'failed', error_message: msg, updated_at: new Date().toISOString() })
        .eq('id', intent.id);
      return J(502, { ok: false, error: 'netopia_error', detail: msg });
    }

    const paymentURL = netopiaResp.payment?.paymentURL;
    if (!paymentURL) {
      const msg = withoutPhone(netopiaRefusal(netopiaResp.error), billing.phone);
      await supabase.from('payment_intents')
        .update({ status: 'failed', error_message: `netopia: ${msg}`, updated_at: new Date().toISOString() })
        .eq('id', intent.id);
      return J(502, { ok: false, error: 'netopia_error', detail: msg, netopia_code: netopiaResp.error?.code });
    }

    // The webhook credits an IPN only for the intent that stores its ntpID
    // (process-netopia-webhook §2a): without it stored, the checkout ends here.
    const ntpId = startNtpId(netopiaResp);
    const { data: stamped, error: stampError } = ntpId
      ? await supabase.from('payment_intents')
        .update({ stripe_payment_intent_id: ntpId, status: 'pending', updated_at: new Date().toISOString() })
        .eq('id', intent.id)
        .select('id')
      : { data: null, error: { message: 'NETOPIA did not return an ntpID' } };
    if (stampError || !stamped || stamped.length === 0) {
      const detail = stampError?.message ?? 'intent row not updated';
      console.error(`[create-netopia-recharge] could not store ntpID for intent ${intent.id}: ${detail}`);
      await supabase.from('payment_intents')
        .update({ status: 'failed', error_message: `ntpid_not_stored: ${detail}`, updated_at: new Date().toISOString() })
        .eq('id', intent.id);
      return J(502, { ok: false, error: 'netopia_error', detail: 'No se pudo iniciar el pago. Intenta de nuevo.' });
    }

    return J(200, {
      ok: true,
      provider: 'netopia',
      intentId: intent.id,
      amountUsdRequested: amt,
      feeUsd,
      chargeUsd,
      amountCupCredited,
      exchangeRate,
      redirectUrl: paymentURL,
    });
  } catch (err) {
    console.error('[create-netopia-recharge] error:', err);
    return J(500, { ok: false, error: 'internal_error' });
  }
});

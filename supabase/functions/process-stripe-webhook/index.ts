// process-stripe-webhook — PUBLIC (verify_jwt=false), authenticated by the
// Stripe-Signature header. On checkout.session.completed it atomically claims
// the payment_intent and credits the RECIPIENT via process_recharge_payment
// (the existing, idempotent RPC), then triggers the receipt + an in-app
// notification. Mirrors process-netopia-webhook.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getStripe, stripeWebhookSecret } from '../_shared/stripe.ts';
import { getServiceKey } from '../_shared/service-key.ts';
import { claimFilter, unclaimedReply } from '../_shared/payment-intent-claim.ts';
import { recoveredNotice, shortfallOf } from '../_shared/recharge-shortfall.ts';

const ACK = { received: true };

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method', { status: 405 });

  const sig = req.headers.get('stripe-signature');
  const rawBody = await req.text();
  const stripe = getStripe();
  let event;
  try {
    event = await stripe.webhooks.constructEventAsync(rawBody, sig ?? '', stripeWebhookSecret());
  } catch (err) {
    console.error('[stripe-webhook] signature verify failed:', (err as Error).message);
    return new Response(JSON.stringify({ error: 'invalid_signature' }), { status: 400 });
  }

  // ACK any event type other than the one we credit on.
  if (event.type !== 'checkout.session.completed') {
    return new Response(JSON.stringify(ACK), { status: 200 });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceRoleKey = getServiceKey();
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const session = event.data.object as {
    id: string; client_reference_id?: string | null; payment_status?: string;
  };
  const intentId = session.client_reference_id;
  if (!intentId || session.payment_status !== 'paid') {
    return new Response(JSON.stringify(ACK), { status: 200 });
  }

  const { data: existingIntent } = await supabase
    .from('payment_intents')
    .select('user_id, amount_usd, amount_cup, status, recharge_type, corporate_account_id')
    .eq('id', intentId)
    .single();
  if (!existingIntent) return new Response(JSON.stringify(ACK), { status: 200 });
  if (existingIntent.status === 'completed') return new Response(JSON.stringify(ACK), { status: 200 }); // replay

  // Atomic idempotency claim, the same one process-netopia-webhook uses
  // (_shared/payment-intent-claim.ts): a claimable status, or a 'processing'
  // row whose lease ran out (a run that died between the claim and the credit).
  const claimedAt = new Date();
  const { data: claimed, error: claimError } = await supabase
    .from('payment_intents')
    .update({ status: 'processing', error_message: null, updated_at: claimedAt.toISOString() })
    .eq('id', intentId)
    .or(claimFilter(claimedAt))
    .select();
  if (claimError) {
    console.error(`[stripe-webhook] claim failed for intent ${intentId}:`, claimError.message);
    return new Response(JSON.stringify({ error: 'claim_error' }), { status: 500 });
  }
  if (!claimed || claimed.length === 0) {
    // Nothing claimed. A row another run is still processing must be retried
    // (Stripe retries any non-2xx); anything else is settled and gets the ACK.
    const { data: current, error: readError } = await supabase
      .from('payment_intents')
      .select('status')
      .eq('id', intentId)
      .maybeSingle();
    if (readError) {
      console.error(`[stripe-webhook] could not read intent ${intentId} after an empty claim:`, readError.message);
      return new Response(JSON.stringify({ error: 'claim_status_error' }), { status: 500 });
    }
    if (unclaimedReply(current?.status as string | undefined) === 'retry') {
      console.warn(`[stripe-webhook] intent ${intentId} is being processed by another run — asking Stripe to retry`);
      return new Response(JSON.stringify({ error: 'intent_processing' }), { status: 503 });
    }
    return new Response(JSON.stringify(ACK), { status: 200 });
  }

  // Credit the recipient. amount = NET amount_usd so the RPC's ±5% USD check passes.
  const { error: processError } = await supabase.rpc('process_recharge_payment', {
    p_payment_intent_id: intentId,
    p_webhook_payload: { stripe_session_id: session.id, amount: existingIntent.amount_usd, currency: 'USD', stripe_status: 'paid' },
  });
  if (processError) {
    console.error('[stripe-webhook] process_recharge_payment error:', processError.message);
    // Give the claim back so Stripe's retry can credit it. Only a row that is
    // still 'processing': if the RPC committed and only its answer was lost, the
    // row is 'completed' and stays so. 'pending', not the prior status: going
    // back to 'failed' would look like a failed payment.
    const { data: released, error: releaseError } = await supabase
      .from('payment_intents')
      .update({
        status: 'pending',
        error_message: `credit_failed: ${String(processError.message ?? '').slice(0, 300)}`,
        updated_at: new Date().toISOString(),
      })
      .eq('id', intentId)
      .eq('status', 'processing')
      .select('id');
    if (releaseError) {
      console.error(`[stripe-webhook] could not release the claim on ${intentId} (it is claimable again in 10 min):`, releaseError.message);
    } else {
      console.warn(`[stripe-webhook] released the claim on ${intentId}: ${released?.length ?? 0} row(s) back to pending`);
    }
    // 500 → Stripe retries the webhook, and the retry can claim the row again.
    return new Response(JSON.stringify({ error: 'process_error', detail: processError.message }), { status: 500 });
  }

  // Receipt (fire-and-forget; idempotent on payment_intent_id).
  fetch(`${supabaseUrl}/functions/v1/generate-recharge-receipt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'apikey': serviceRoleKey, 'Authorization': `Bearer ${serviceRoleKey}` },
    body: JSON.stringify({ payment_intent_id: intentId }),
  }).catch((e) => console.error('[stripe-webhook] receipt trigger failed:', e));

  // In-app notification to the recipient (best-effort; never fail the credit).
  try {
    const amount = (existingIntent.amount_cup ?? 0).toLocaleString('es-CU');
    const covered = recoveredNotice(await shortfallOf(supabase, intentId, existingIntent), 'TriciCoin');
    await fetch(`${supabaseUrl}/functions/v1/send-push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': serviceRoleKey, 'Authorization': `Bearer ${serviceRoleKey}` },
      body: JSON.stringify({
        user_id: existingIntent.user_id,
        title: 'Recibiste una recarga',
        body: `Te recargaron ${amount} TriciCoin en tu billetera.${covered}`,
        category: 'wallet_recharge',
        data: { type: 'wallet_recharge', success: 'true', provider: 'stripe' },
      }),
    });
  } catch (e) {
    console.error('[stripe-webhook] notify failed:', e);
  }

  return new Response(JSON.stringify(ACK), { status: 200 });
});

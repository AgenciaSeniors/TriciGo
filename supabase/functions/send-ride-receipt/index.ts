// ============================================================
// TriciGo — send-ride-receipt (TG-3 D1)
//
// The "Email receipt" button of the rider app and the web. Until this function they called
// send-email with the user's session; send-email takes only the service key, so every press
// got a 401, the client swallowed it and the screen said "sent".
//
// Contract: POST { ride_id, role?: 'rider' | 'driver' } with the user's session (verify_jwt = true).
//   - Only the rider (rides.customer_id) or the driver (driver_profiles.user_id of
//     rides.driver_id) of the ride may ask, and only for a ride that was charged: completed, or
//     disputed, with completed_at and final_fare_cup present as evidence of the charge. A dispute
//     opened before completion, or resolved without charging, must not produce a receipt.
//   - The receipt goes to the CALLER's proven address (mailable_user_emails, 00635). Nothing in
//     the request picks the recipient or the content: the data is built in the database by
//     _ride_receipt_email_data (rider) or _ride_driver_receipt_email_data (driver), in 00751.
//   - Without role, prefer rider if the caller is customer_id; otherwise use driver. An explicit
//     role must belong to the caller on this ride (404 ride_not_found otherwise). The driver
//     gets ride_driver_receipt with the final snapshot commission, tip and net, matching the PDF.
//   - Limits, counted after the session check and before any work: 5 an hour per user and 10 an
//     hour per client IP. send-email does not count calls that carry the service key (#1097),
//     so a relay like this one has to put its own brake.
//   - { sent: true } only when send-email answered 2xx with success: true. Anything else is
//     { sent: false, error } with a non-2xx status, so the screen never says "sent" by mistake.
//
// Error codes: unauthorized (401), invalid_ride_id (400), invalid_role (400), ride_not_found (404, also for a ride
// the caller is not part of, so the answer does not reveal that the ride exists),
// ride_not_finished (409), no_proven_email (409), rate_limited (429), send_failed (502),
// internal (500).
//
// Logs never carry the address.
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { rateLimit } from '../_shared/rate-limiter.ts';
import { getServiceKey } from '../_shared/service-key.ts';
import { checkMailableEmail } from '../_shared/mailable-emails.ts';

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') || '').split(',').filter(Boolean);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Candidate receipt statuses; completion time and final fare must also prove the charge. */
const RECEIPT_STATUSES = new Set(['completed', 'disputed']);

const HOUR_MS = 60 * 60 * 1000;
export const USER_LIMIT = 5;
export const IP_LIMIT = 10;

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : '',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  };
}

function json(req: Request, body: Record<string, unknown>, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json', ...extra },
  });
}

function fail(req: Request, error: string, status: number, extra: Record<string, string> = {}): Response {
  return json(req, { sent: false, error }, status, extra);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) });
  if (req.method !== 'POST') return fail(req, 'method_not_allowed', 405);

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const serviceKey = getServiceKey();
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) return fail(req, 'unauthorized', 401);

    const supaUser = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userErr } = await supaUser.auth.getUser();
    if (userErr || !user) return fail(req, 'unauthorized', 401);

    const perUser = await rateLimit(`ride-receipt:${user.id}`, USER_LIMIT, HOUR_MS);
    if (!perUser.allowed) {
      return fail(req, 'rate_limited', 429, { 'Retry-After': String(Math.ceil(perUser.retryAfterMs / 1000)) });
    }
    const clientIP = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    const perIp = await rateLimit(`ride-receipt-ip:${clientIP}`, IP_LIMIT, HOUR_MS);
    if (!perIp.allowed) {
      return fail(req, 'rate_limited', 429, { 'Retry-After': String(Math.ceil(perIp.retryAfterMs / 1000)) });
    }

    let rideId: unknown;
    let requestedRole: unknown;
    try {
      const body = (await req.json()) as { ride_id?: unknown; role?: unknown } | null;
      rideId = body?.ride_id;
      requestedRole = body?.role;
    } catch {
      rideId = undefined;
    }
    if (typeof rideId !== 'string' || !UUID_RE.test(rideId)) return fail(req, 'invalid_ride_id', 400);

    if (requestedRole !== undefined && requestedRole !== 'rider' && requestedRole !== 'driver') {
      return fail(req, 'invalid_role', 400);
    }

    const admin = createClient(supabaseUrl, serviceKey);

    const { data: ride, error: rideErr } = await admin
      .from('rides')
      .select('id, status, customer_id, driver_id, completed_at, final_fare_cup')
      .eq('id', rideId)
      .maybeSingle();
    if (rideErr) {
      console.error('[send-ride-receipt] ride lookup failed:', rideErr.message);
      return fail(req, 'internal', 500);
    }
    if (!ride) return fail(req, 'ride_not_found', 404);

    const isRider = ride.customer_id === user.id;
    const role = requestedRole ?? (isRider ? 'rider' : 'driver');
    let isParty = role === 'rider' && isRider;
    if (role === 'driver' && ride.driver_id) {
      const { data: driver, error: driverErr } = await admin
        .from('driver_profiles')
        .select('user_id')
        .eq('id', ride.driver_id)
        .maybeSingle();
      if (driverErr) {
        console.error('[send-ride-receipt] driver lookup failed:', driverErr.message);
        return fail(req, 'internal', 500);
      }
      isParty = !!driver && driver.user_id === user.id;
    }
    // Same answer as a ride that does not exist: a stranger learns nothing about it.
    if (!isParty) return fail(req, 'ride_not_found', 404);

    // R1-01: status alone is not proof of payment. A pre-completion dispute can be
    // resolved to completed without ever running the charge. A zero final fare is valid.
    if (!RECEIPT_STATUSES.has(String(ride.status)) || ride.completed_at == null || ride.final_fare_cup == null) {
      return fail(req, 'ride_not_finished', 409);
    }

    const emailCheck = await checkMailableEmail(admin, user.id);
    if (emailCheck.status === 'unavailable') {
      console.error('[send-ride-receipt] proven-address lookup unavailable');
      return fail(req, 'internal', 500);
    }
    if (emailCheck.status === 'none') return fail(req, 'no_proven_email', 409);
    const email = emailCheck.email;

    const { data: receipt, error: dataErr } = await admin.rpc(role === 'driver' ? '_ride_driver_receipt_email_data' : '_ride_receipt_email_data', {
      p_ride_id: rideId,
    });
    if (dataErr || !receipt || typeof receipt !== 'object') {
      console.error('[send-ride-receipt] receipt data failed for ride', rideId, dataErr?.message ?? 'empty');
      return fail(req, 'internal', 500);
    }

    let sendRes: Response;
    try {
      sendRes = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${serviceKey}`,
          apikey: serviceKey,
        },
        body: JSON.stringify({
          template: role === 'driver' ? 'ride_driver_receipt' : 'ride_receipt',
          recipient_email: email,
          subject: role === 'driver' ? 'Tu comprobante de ingreso TriciGo' : 'Tu recibo de viaje TriciGo',
          locale: 'es',
          data: receipt,
        }),
      });
    } catch (err) {
      console.error('[send-ride-receipt] send-email unreachable for ride', rideId, String(err));
      return fail(req, 'send_failed', 502);
    }
    let sendBody: { success?: unknown } | null = null;
    try {
      sendBody = (await sendRes.json()) as { success?: unknown };
    } catch {
      sendBody = null;
    }
    if (!sendRes.ok || sendBody?.success !== true) {
      console.error('[send-ride-receipt] send-email refused for ride', rideId, 'status', sendRes.status);
      return fail(req, 'send_failed', 502);
    }

    return json(req, { sent: true }, 200);
  } catch (err) {
    console.error('[send-ride-receipt] unexpected error:', String(err));
    return fail(req, 'internal', 500);
  }
});

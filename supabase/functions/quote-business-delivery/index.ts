// ============================================================
// TriciGo — quote-business-delivery (TG-445)
//
// The price of a shipment of a pilot business, set by the server. The caller says who the
// business is, from where to where and with which vehicle. Everything else is ignored: the
// distance is measured here and the price is worked out in the database (00846).
//
// POST { corporate_account_id, service_type, pickup: { lat, lng }, dropoff: { lat, lng } }
//   200 { quote_id, fare_cup, surge_multiplier, distance_m, duration_s, expires_at, enough_funds }
//   400 invalid_request | outside_cuba | too_far
//   401 unauthorized
//   403 not_business_member | business_booking_not_allowed (00848)
//   409 business_not_in_pilot | corporate_not_approved | corporate_service_type_not_allowed | service_not_available
//   429 asked too often
//   503 route_unavailable  no router answered: no price
//   503 quote_unavailable  the database does not have 00846, or the session could not be checked
//
// verify_jwt = true, and the person is read from the session, never from the body.
// ============================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { rateLimit, rateLimitResponse } from '../_shared/rate-limiter.ts';
import { getServiceKey } from '../_shared/service-key.ts';
import { isPointInCuba, MAX_STRAIGHT_LINE_M, measureRoute, straightLineM } from '../_shared/server-route.ts';

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const UUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
/** Enough to try addresses and vehicles, not to use the router through us. */
const QUOTES_PER_HOUR = 60;
/** What business_quotes takes (00846). */
const MAX_ROAD_M = 200_000;
const MAX_ROAD_S = 86_400;

/** The refusals of business_quote_check() and issue_business_quote(), with a text for the person in `message`. */
const REFUSALS: Record<string, number> = {
  not_business_member: 403,
  business_booking_not_allowed: 403,
  business_not_in_pilot: 409,
  corporate_not_approved: 409,
  corporate_service_type_not_allowed: 409,
  service_not_available: 409,
};

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin') ?? '';
  const cors = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : '',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  };
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  try {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', getServiceKey(), { auth: { persistSession: false } });
    const { data: { user }, error: authError } = token ? await db.auth.getUser(token) : { data: { user: null }, error: null };
    // The auth server did not answer: a 401 would tell the person that the session is over.
    if (authError?.name === 'AuthRetryableFetchError') return json(503, { error: 'quote_unavailable' });
    if (!user) return json(401, { error: 'unauthorized' });

    const limit = await rateLimit(`business-quote:${user.id}`, QUOTES_PER_HOUR, 60 * 60 * 1000);
    if (!limit.allowed) return rateLimitResponse(limit.retryAfterMs, cors);

    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    const { corporate_account_id: account, service_type: service, pickup, dropoff } = body ?? {};
    if (typeof account !== 'string' || !UUID.test(account) || typeof service !== 'string' || !pickup || !dropoff) {
      return json(400, { error: 'invalid_request' });
    }
    if (!isPointInCuba(pickup) || !isPointInCuba(dropoff)) {
      return json(400, { error: 'outside_cuba', message: 'Elige una recogida y un destino dentro de Cuba.' });
    }
    const tooFar = () => json(400, { error: 'too_far', message: 'El destino está demasiado lejos: hacemos envíos de hasta 50 km.' });
    if (straightLineM(pickup, dropoff) > MAX_STRAIGHT_LINE_M) return tooFar();

    const refuse = (error: { code?: string; message: string; details?: string | null }) => {
      const status = REFUSALS[error.details ?? ''];
      if (status) return json(status, { error: error.details, message: error.message });
      if (error.code === 'PGRST202') return json(503, { error: 'quote_unavailable' });
      throw new Error(`${error.code} ${error.message}`);
    };
    const check = await db.rpc('business_quote_check', { p_user_id: user.id, p_account_id: account });
    if (check.error) return refuse(check.error);

    const route = await measureRoute(pickup, dropoff, Deno.env.get('MAPBOX_ACCESS_TOKEN') ?? '');
    if (!route) {
      return json(503, { error: 'route_unavailable', message: 'No pudimos medir la ruta en este momento. Inténtalo de nuevo en unos minutos.' });
    }
    if (route.distance_m > MAX_ROAD_M || route.duration_s > MAX_ROAD_S) return tooFar();
    const { data, error } = await db.rpc('issue_business_quote', {
      p_user_id: user.id, p_account_id: account, p_service_type: service,
      p_pickup_lat: pickup.lat, p_pickup_lng: pickup.lng, p_dropoff_lat: dropoff.lat, p_dropoff_lng: dropoff.lng,
      p_distance_m: route.distance_m, p_duration_s: route.duration_s, p_route_source: route.source,
    });
    return error ? refuse(error) : json(200, data);
  } catch (err) {
    console.error('[quote-business-delivery]', err instanceof Error ? err.message : err);
    return json(500, { error: 'quote_failed' });
  }
});

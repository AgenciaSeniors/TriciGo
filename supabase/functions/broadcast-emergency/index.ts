// broadcast-emergency
//
// Authenticated edge function que dispara una alerta SOS:
//   1. Verifica que el caller está autenticado (Supabase JWT en
//      Authorization: Bearer).
//   2. Lee los `trusted_contacts` del usuario con `auto_share` o `is_emergency`:
//      la misma regla que el trigger del SOS en la base (TG-93).
//   3. Por cada contacto, llama internamente a `send-sms` (que es
//      service-role only) con un mensaje preformateado que incluye:
//        · Nombre e inicial del que pidió ayuda (de users, no del request)
//        · Maps URL con la ubicación reportada, o «Ubicación no disponible»
//          si la app no tenía posición (o mandó 0,0, donde cae una posición
//          que falta)
//        · Conductor y placa, solo si el que pide ayuda es el pasajero del
//          viaje (de la base, no del request)
//      El id del viaje no va en el texto (TG-3): queda en `sms_log`, solo si el
//      que pide ayuda es parte del viaje.
//   4. Devuelve un resumen `{ contacts_notified, sms_sids }`.
//
// La razón para esta función dedicada (en vez de llamar send-sms desde
// el cliente) es que send-sms requiere el service role key — el cliente
// nunca debería tenerlo. Esta función actúa de proxy con auth checks.
//
// Rate-limited por user_id: 1 broadcast cada 60s y 10 por día. Evita
// doble-tap o scripts vaciando el budget de SMS (D7 Networks). El pedido que
// llega dentro del minuto no manda nada: responde con los avisos que ya salieron
// (TG-499), y con 429 solo si no salió ninguno.
//
// 2026-10-06: el texto del SMS ya no toma nada del request. Antes la app
// mandaba rider_name / driver_name / vehicle_plate y se pegaban tal cual, así
// que cualquier cuenta podía mandar SMS con texto propio, firmados "TriciGo",
// a los números que pusiera en sus contactos de confianza.

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { rateLimit, rateLimitResponse, refundRateLimit } from '../_shared/rate-limiter.ts';
import { rideVehiclePlate } from '../_shared/ride-vehicle.ts';
import { getServiceKey } from '../_shared/service-key.ts';
import { buildSosSmsBody, cleanSmsField, smsPersonName, validCoordinates } from '../_shared/sos-message.ts';

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') || '').split(',').filter(Boolean);

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') ?? '';
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : '';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  };
}

interface BroadcastBody {
  ride_id?: string;
  /** Reported location (the caller's GPS). Optional since 2026-12-09: an SOS is not
   *  refused for lack of a position; without a usable one (none, out of range, or 0,0)
   *  the SMS says it is not known. */
  latitude?: number | null;
  longitude?: number | null;
  /** IGNORED since 2026-10-06: the SMS takes names and plate from the database.
   *  Still accepted so installed apps that send them keep working. */
  driver_name?: string | null;
  vehicle_plate?: string | null;
  rider_name?: string | null;
  /** UI locale for the SMS body. Defaults to 'es' (Cuba). */
  locale?: 'es' | 'en' | 'pt';
}

interface RideContext {
  id: string;
  customer_id: string;
  driver_id: string | null;
  requester_rides_along?: boolean;
}

const MINUTE_MS = 60 * 1000;
/** How long a repeated SOS waits for the first one to finish texting: what one SMS can take in
 *  send-sms (the routes 1.5 s, Digits 20, D7 10), which writes its line at the end. */
const FIRST_SOS_WAIT_MS = 35 * 1000;
const FIRST_SOS_POLL_MS = 2000;

/**
 * How many contacts there are, and how many the SOS sent since then already texted (TG-499). One tap
 * can arrive twice (Android sends the request again when the connection drops), and the app hears the
 * second answer: the limit's 429 told the person that nobody was reached, with the SMS already out.
 * send-sms writes one line per contact, so this waits, for a while, for the line of each one.
 */
async function contactsAlreadyTold(admin: SupabaseClient, userId: string, since: string) {
  const until = Date.now() + FIRST_SOS_WAIT_MS;
  const { data: contacts, error } = await admin
    .from('trusted_contacts').select('id').eq('user_id', userId).or('auto_share.eq.true,is_emergency.eq.true');
  if (error) console.error('[broadcast-emergency] repeated SOS, contacts not read:', error.message);
  // Not read: the first line is enough to say that somebody was told.
  const expected = contacts ? contacts.length : 1;
  let written = 0;
  let told = 0;
  while (written < expected) {
    const { data: lines, error: linesError } = await admin
      .from('sms_log').select('phone, status')
      .eq('user_id', userId).eq('event_type', 'emergency_broadcast').gte('created_at', since);
    if (linesError) console.error('[broadcast-emergency] repeated SOS, SMS not read:', linesError.message);
    // A failed read does not take back what an earlier one saw.
    if (lines) {
      written = new Set(lines.map((l) => l.phone)).size;
      told = new Set(lines.filter((l) => l.status === 'sent').map((l) => l.phone)).size;
    }
    if (Date.now() >= until) break;
    if (written < expected) await new Promise((resolve) => setTimeout(resolve, FIRST_SOS_POLL_MS));
  }
  return { contacts: expected, told };
}

function nobodyToTell(req: Request): Response {
  return new Response(JSON.stringify({
    success: true,
    contacts_notified: 0,
    message: 'No trusted contacts to alert',
  }), { status: 200, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = getServiceKey();
  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Edge function misconfigured' }),
      { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } });
  }

  try {
    // ─── Auth check ───
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Authorization required' }),
        { status: 401, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } });
    }
    const userClient = createClient(supabaseUrl, serviceRoleKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }),
        { status: 401, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } });
    }

    // ─── Rate limit (per user, 1/min; 10/day counted below, once there are
    // contacts to text) ───
    const admin = createClient(supabaseUrl, serviceRoleKey);
    const rl = await rateLimit(`broadcast-emergency:${user.id}`, 1, MINUTE_MS);
    if (!rl.allowed) {
      // When the minute that refused this one began: the SMS of an SOS before it do not count.
      const since = new Date(Date.now() + rl.retryAfterMs - MINUTE_MS).toISOString();
      const { contacts, told } = await contactsAlreadyTold(admin, user.id, since);
      if (contacts === 0) return nobodyToTell(req);
      if (told === 0) return rateLimitResponse(rl.retryAfterMs);
      return new Response(JSON.stringify({ success: true, contacts_notified: told, repeated: true }),
        { status: 200, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } });
    }

    // ─── Body ───
    // A missing position used to refuse the SOS (400), and installed apps that fell back
    // to `?? 0` got a map link to 0,0 instead. Neither: the SOS goes out, and without a
    // usable position the SMS says it is not known.
    const body = (await req.json()) as BroadcastBody;
    const hasPosition = validCoordinates(body.latitude, body.longitude);
    const locale = (body.locale === 'en' || body.locale === 'pt') ? body.locale : 'es';

    // ─── Get trusted contacts (auto_share or is_emergency) ───
    let ride: RideContext | null = null;
    if (typeof body.ride_id === 'string' && UUID_RE.test(body.ride_id)) {
      let lookup = await admin.from('rides').select('id, customer_id, driver_id, requester_rides_along')
        .eq('id', body.ride_id).maybeSingle<RideContext>();
      if (lookup.error?.code === '42703') {
        // Deploying the Edge Function first still supports the older ride schema.
        lookup = await admin.from('rides').select('id, customer_id, driver_id')
          .eq('id', body.ride_id).maybeSingle<RideContext>();
      }
      // The ride only adds who is driving. Without it the SOS still goes out.
      if (lookup.error) console.error('[broadcast-emergency] ride lookup failed:', lookup.error.message);
      ride = lookup.data;
      if (ride?.customer_id === user.id && ride.requester_rides_along === false) {
        return new Response(JSON.stringify({ success: true, contacts_notified: 0 }),
          { status: 200, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } });
      }
    }
    const { data: contacts, error: contactsErr } = await admin
      .from('trusted_contacts')
      .select('id, name, phone')
      .eq('user_id', user.id)
      .or('auto_share.eq.true,is_emergency.eq.true');
    if (contactsErr) {
      // Nobody was texted, so the next tap must not wait out the minute.
      await refundRateLimit(`broadcast-emergency:${user.id}`, MINUTE_MS, rl.source);
      return new Response(JSON.stringify({ error: contactsErr.message }),
        { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } });
    }
    if (!contacts || contacts.length === 0) return nobodyToTell(req);

    // ─── Daily cap: bounds what one account can spend on SMS (each SOS texts
    // up to 5 contacts). A real emergency is also covered by the incident
    // report trigger, which texts the same contacts from the database. ───
    const rlDay = await rateLimit(`broadcast-emergency:day:${user.id}`, 10, 24 * 60 * 60 * 1000);
    if (!rlDay.allowed) return rateLimitResponse(rlDay.retryAfterMs);

    // ─── Names and plate from the database, never from the request ───
    const { data: caller } = await admin
      .from('users').select('full_name').eq('id', user.id).maybeSingle();
    let driverName: string | null = null;
    let vehiclePlate: string | null = null;
    let rideId: string | undefined;
    if (ride) {
      let driverUserId: string | null = null;
      if (ride.driver_id) {
        const { data: dp } = await admin
          .from('driver_profiles').select('user_id').eq('id', ride.driver_id).maybeSingle();
        driverUserId = dp?.user_id ?? null;
      }
      const isPassenger = ride.customer_id === user.id;
      const isDriver = !!driverUserId && driverUserId === user.id;
      if (isPassenger || isDriver) {
        rideId = ride.id;
        // The passenger's contacts need to know who is driving. The driver's
        // contacts get the driver's own name as the sender, as before.
        if (isPassenger && ride.driver_id && driverUserId) {
          // 00713: the plate of the vehicle that serves this ride, not any
          // active vehicle of the driver. The plate is optional: a failure
          // here must never keep the SOS from going out.
          const [{ data: du }, plate] = await Promise.all([
            admin.from('users').select('full_name').eq('id', driverUserId).maybeSingle(),
            rideVehiclePlate((table) => admin.from(table), ride.id, ride.driver_id).catch(() => null),
          ]);
          driverName = smsPersonName(du?.full_name);
          vehiclePlate = cleanSmsField(plate, 15);
        }
      }
    }

    // ─── Build SMS body once and broadcast in parallel ───
    const smsBody = buildSosSmsBody({
      latitude: hasPosition ? (body.latitude as number) : null,
      longitude: hasPosition ? (body.longitude as number) : null,
      riderName: smsPersonName(caller?.full_name),
      driverName,
      vehiclePlate,
    }, locale);
    const sendSmsUrl = `${supabaseUrl}/functions/v1/send-sms`;

    const sids: Array<{ contact_id: string; sid: string | null; ok: boolean; error?: string }> = [];
    await Promise.all(contacts.map(async (c) => {
      try {
        const res = await fetch(sendSmsUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': serviceRoleKey,
            'Authorization': `Bearer ${serviceRoleKey}`,
          },
          body: JSON.stringify({
            user_id: user.id,
            phone: c.phone,
            body: smsBody,
            ride_id: rideId,
            event_type: 'emergency_broadcast',
          }),
        });
        const result = await res.json().catch(() => ({}));
        sids.push({
          contact_id: c.id,
          sid: result.sid ?? null,
          ok: !!result.success,
          error: result.error ?? undefined,
        });
      } catch (err) {
        sids.push({ contact_id: c.id, sid: null, ok: false, error: (err as Error).message });
      }
    }));

    const ok_count = sids.filter((s) => s.ok).length;

    return new Response(JSON.stringify({
      success: true,
      contacts_notified: ok_count,
      contacts_total: contacts.length,
      results: sids,
    }), { status: 200, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message }),
      { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } });
  }
});

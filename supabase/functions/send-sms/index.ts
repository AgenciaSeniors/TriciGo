// send-sms — internal-only SMS sender. Sends through _shared/sms.ts (D7 and
// Digits Cloud, by platform_config.sms_routes; Twilio removed 2026-06-07). Used by
// broadcast-emergency (SOS), the
// trusted-contact auto-share trigger (tracking link), and other
// server-side notifications. apikey === SUPABASE_SERVICE_ROLE_KEY.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { sendSms } from '../_shared/sms.ts';
import { getServiceKey, isServiceKeyToken } from '../_shared/service-key.ts';
import { normalizeSmsPhone } from '../_shared/sms-phone.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface SmsRequest { user_id?: string; phone: string; body: string; ride_id?: string; event_type?: string; gsm7?: boolean; }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const serviceRoleKey = getServiceKey();
  const presented = req.headers.get('apikey') ?? '';
  if (!isServiceKeyToken(presented)) {
    return new Response(JSON.stringify({ error: 'Forbidden: send-sms is internal-only' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }

  let guestAcceptance = false;
  try {
    const { user_id, phone, body, ride_id, event_type, gsm7 } = (await req.json()) as SmsRequest;
    guestAcceptance = event_type === 'guest_ride_accepted';
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, serviceRoleKey);

    if (guestAcceptance) {
      const headers = { ...corsHeaders, 'Content-Type': 'application/json' };
      if (!ride_id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ride_id)) {
        return new Response(JSON.stringify({ error: 'ride_id is required' }), { status: 400, headers });
      }
      const { data: payload, error: claimError } = await supabase.rpc('claim_guest_ride_sms', {
        p_ride_id: ride_id,
      }).maybeSingle<{ phone: string; body: string }>();
      if (claimError) {
        console.error('[send-sms] guest acceptance claim failed', ride_id, claimError.code);
        return new Response(JSON.stringify({ success: false }), { status: 500, headers });
      }
      if (!payload) return new Response(JSON.stringify({ skipped: true }), { status: 200, headers });

      const result = await sendSms({
        phone: payload.phone,
        body: payload.body,
        dataCoding: 'text',
        eventType: 'guest_ride_accepted',
      }, { db: supabase });
      const { error: outcomeError } = await supabase.from('guest_ride_sms_claims').update({
        outcome: result.ok ? 'accepted' : 'failed',
        reason: result.ok ? null : result.error === 'timeout' ? 'provider_timeout' : 'provider_failed',
      }).eq('ride_id', ride_id).eq('outcome', 'claimed');
      if (outcomeError) console.error('[send-sms] guest acceptance outcome failed', ride_id, outcomeError.code);
      return new Response(JSON.stringify({ success: result.ok }), { status: 200, headers });
    }

    if (!phone || !body) return new Response(JSON.stringify({ error: 'phone and body are required' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    // TG-85: the callers pass numbers as stored. A delivery recipient saved
    // before #1354 and 00717 has 8 digits without +53, which D7 does not
    // deliver: the providers get the international form (_shared/sms-phone.ts),
    // and the log keeps the number that was texted.
    const to = normalizeSmsPhone(String(phone));

    // ── Through _shared/sms.ts (the providers come from platform_config.sms_routes) ──
    // gsm7: true is the caller saying the text fits GSM-7 (see _shared/d7.ts). Anything else stays unicode.
    const result = await sendSms(
      {
        phone: to,
        body,
        eventType: event_type || 'unknown',
        ...(gsm7 === true ? { dataCoding: 'text' as const } : {}),
      },
      { db: supabase },
    );

    // Audit log. The legacy `twilio_sid` column stores the provider's request_id.
    await supabase.from('sms_log').insert({
      user_id: user_id || null, phone: to, message_body: body,
      ride_id: ride_id || null, event_type: event_type || 'unknown',
      twilio_sid: result.requestId ?? null, status: result.ok ? 'sent' : 'failed',
    });

    if (!result.ok) {
      return new Response(JSON.stringify({ success: false, error: 'SMS provider failed' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ success: true, sid: result.requestId }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ error: guestAcceptance ? 'Guest SMS failed' : (err as Error).message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
});

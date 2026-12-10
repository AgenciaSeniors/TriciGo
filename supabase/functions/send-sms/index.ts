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

  try {
    const { user_id, phone, body, ride_id, event_type, gsm7 } = (await req.json()) as SmsRequest;
    if (!phone || !body) return new Response(JSON.stringify({ error: 'phone and body are required' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, serviceRoleKey);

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
    return new Response(JSON.stringify({ error: (err as Error).message }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
});

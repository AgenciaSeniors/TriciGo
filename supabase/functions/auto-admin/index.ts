// ============================================================
// TriciGo — Auto-Admin Edge Function
// BUG-138/139/140/141 fixes (driver approval, redemption,
// stale tropipay, incident close — see RPC delegations).
// BUG-199 fix: apikey === env.SUPABASE_SERVICE_ROLE_KEY (sb_secret_*)
// to reject the leaked legacy service_role JWT in git.
// ============================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getServiceKey, isServiceKeyToken } from '../_shared/service-key.ts';
import { requiredDocumentTypes, verifiedRequiredDocuments } from '../_shared/vehicle-requirements.ts';

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const SYSTEM_USER = '00000000-0000-0000-0000-000000000001';

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') ?? '';
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : '';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  };
}

function getSupabase() {
  return createClient(Deno.env.get('SUPABASE_URL')!, getServiceKey());
}

async function getConfig(supabase: ReturnType<typeof getSupabase>): Promise<Record<string, string>> {
  const { data } = await supabase.from('platform_config').select('key, value').like('key', 'auto_%');
  const config: Record<string, string> = {};
  (data ?? []).forEach((row: { key: string; value: string }) => {
    try { config[row.key] = JSON.parse(row.value); } catch { config[row.key] = row.value; }
  });
  return config;
}

function isEnabled(config: Record<string, string>, key: string): boolean {
  return config[key] === 'true' || (config[key] as unknown) === true;
}
function getNumber(config: Record<string, string>, key: string, fallback: number): number {
  const val = parseFloat(config[key]);
  return isNaN(val) ? fallback : val;
}

// Required KYC documents for approval (2026-07-03): national_id,
// drivers_license, vehicle_registration, vehicle_photo, selfie.
// `operating_license` (licencia operativa) is OPTIONAL and never gates approval.
// Kept in sync with the driver onboarding `optional` flag
// (apps/driver/.../onboarding.store.ts) and the admin approval gate
// REQUIRED_DOC_TYPES (apps/admin/.../drivers/[id]/page.tsx).
//
// SELFIE IS MANUAL REVIEW ONLY. It is required as a photo the admin compares
// against the ID by hand — this does NOT re-enable biometric verification. The
// face_match_score gate stays removed and SELFIE_VERIFICATION_ENABLED stays OFF;
// the onboarding flow never calls verify-selfie. So this list only asserts the
// selfie was UPLOADED + admin-verified (is_verified), not biometrically matched.
//
// SECURITY POSTURE NOTE: the recommended setting is
// `auto_approve_drivers_enabled = false` in platform_config so every driver
// requires explicit admin approval. This function is a NO-OP whenever that flag
// is false (line below).
//
// Which documents are required depends on the vehicle (TG-4):
// _shared/vehicle-requirements.ts.

async function autoApproveDrivers(supabase: ReturnType<typeof getSupabase>, config: Record<string, string>) {
  if (!isEnabled(config, 'auto_approve_drivers_enabled')) return { count: 0, errors: [] };
  let count = 0; const errors: string[] = [];
  const { data: drivers } = await supabase.from('driver_profiles').select('id, user_id').in('status', ['pending_verification', 'under_review']);
  if (!drivers?.length) return { count, errors };
  for (const driver of drivers) {
    try {
      const { data: docs } = await supabase.from('driver_documents').select('document_type, is_verified, uploaded_at, verified_at').eq('driver_id', driver.id)
        // The newest first, ties by id: the order the server's approval check uses (00748).
        .order('uploaded_at', { ascending: false }).order('id', { ascending: false });
      // select('*'): photo_required_since does not exist until 00748 is applied.
      const { data: vehicle } = await supabase.from('vehicles').select('*').eq('driver_id', driver.id).eq('is_active', true)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle();
      if (!vehicle) continue;
      if (verifiedRequiredDocuments(vehicle, docs ?? []).length < requiredDocumentTypes(vehicle.type).length) continue;
      // CC-04: face_match_score gate removed (selfie verification not
      // performing real biometric matching). When this path runs (admin
      // explicitly enabled auto_approve_drivers_enabled), approval is
      // based on doc verification alone. Re-add the gate after provider
      // integration.
      const { error: approveError } = await supabase.from('driver_profiles').update({ status: 'approved', approved_at: new Date().toISOString() }).eq('id', driver.id);
      // The server checks the photo again when it approves (00748). A refusal must not
      // be recorded or announced as an approval.
      if (approveError) throw new Error(approveError.message);
      await supabase.from('admin_actions').insert({ admin_id: SYSTEM_USER, action: 'auto_approve_driver', target_type: 'driver_profile', target_id: driver.id, new_values: { auto: true, selfie_gated: false } });
      if (driver.user_id) {
        const { data: devices } = await supabase.from('user_devices').select('push_token').eq('user_id', driver.user_id).not('push_token', 'is', null);
        const tokens = (devices ?? []).map((d: { push_token: string | null }) => d.push_token).filter(Boolean) as string[];
        if (tokens.length) {
          await supabase.functions.invoke('send-push', {
            body: { tokens, title: 'Cuenta aprobada', body: 'Tu cuenta de conductor ha sido aprobada.', data: { type: 'driver_status', status: 'approved' } },
          }).catch(() => {});
        }
      }
      count++;
    } catch (err) { errors.push(`Driver ${driver.id}: ${(err as Error).message}`); }
  }
  return { count, errors };
}

async function autoResolveFraud(supabase: ReturnType<typeof getSupabase>, config: Record<string, string>) {
  if (!isEnabled(config, 'auto_resolve_fraud_enabled')) return { count: 0, errors: [] };
  const hours = getNumber(config, 'auto_resolve_fraud_hours', 48);
  let count = 0; const errors: string[] = [];
  const cutoff = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const { data: alerts } = await supabase.from('fraud_alerts').select('id').eq('resolved', false).eq('severity', 'low').lt('created_at', cutoff);
  if (!alerts?.length) return { count, errors };
  for (const alert of alerts) {
    try {
      await supabase.from('fraud_alerts').update({ resolved: true, resolved_by: SYSTEM_USER, resolved_at: new Date().toISOString(), resolution_note: `Auto-resolved` }).eq('id', alert.id);
      await supabase.from('admin_actions').insert({ admin_id: SYSTEM_USER, action: 'auto_resolve_fraud', target_type: 'fraud_alert', target_id: alert.id, new_values: { hours_elapsed: hours, auto: true } });
      count++;
    } catch (err) { errors.push(`Fraud ${alert.id}: ${(err as Error).message}`); }
  }
  return { count, errors };
}

async function autoCloseIncidents(supabase: ReturnType<typeof getSupabase>, config: Record<string, string>) {
  if (!isEnabled(config, 'auto_close_incidents_enabled')) return { count: 0, errors: [] };
  const hours = getNumber(config, 'auto_close_incidents_hours', 24);
  let count = 0; const errors: string[] = [];
  const cutoff = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const { data: incidents } = await supabase.from('incident_reports').select('id').eq('status', 'resolved').lt('resolved_at', cutoff);
  if (!incidents?.length) return { count, errors };
  for (const inc of incidents) {
    try {
      await supabase.from('incident_reports').update({ status: 'dismissed' }).eq('id', inc.id);
      await supabase.from('admin_actions').insert({ admin_id: SYSTEM_USER, action: 'auto_close_incident', target_type: 'incident_report', target_id: inc.id, new_values: { hours_after_resolved: hours, auto: true } });
      count++;
    } catch (err) { errors.push(`Incident ${inc.id}: ${(err as Error).message}`); }
  }
  return { count, errors };
}

async function autoFailStaleTropipay(supabase: ReturnType<typeof getSupabase>) {
  let count = 0; const errors: string[] = [];
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: staleRides } = await supabase.from('rides').select('id').eq('status', 'completed').eq('payment_method', 'tropipay').eq('payment_status', 'pending').lt('completed_at', cutoff);
  if (!staleRides?.length) return { count, errors };
  for (const ride of staleRides) {
    try {
      await supabase.from('rides').update({ payment_status: 'failed' }).eq('id', ride.id);
      await supabase.from('payment_intents').update({ status: 'expired' }).eq('ride_id', ride.id).eq('status', 'pending');
      await supabase.from('admin_actions').insert({ admin_id: SYSTEM_USER, action: 'auto_fail_tropipay', target_type: 'ride', target_id: ride.id, new_values: { reason: 'Payment pending >24h', auto: true } });
      count++;
    } catch (err) { errors.push(`TropiPay ${ride.id}: ${(err as Error).message}`); }
  }
  return { count, errors };
}

Deno.serve(async (req: Request) => {
  const cors = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  // BUG-199: apikey vs env.SUPABASE_SERVICE_ROLE_KEY (now sb_secret_*).
  // Leaked legacy service_role JWT in git no longer matches.
  const presented = req.headers.get('apikey') ?? '';
  if (!isServiceKeyToken(presented)) {
    return new Response(JSON.stringify({ error: 'Forbidden: auto-admin is internal-only' }),
      { status: 401, headers: { ...cors, 'Content-Type': 'application/json' } });
  }

  const supabase = getSupabase();
  const { data: runRow } = await supabase.from('auto_admin_runs').insert({ started_at: new Date().toISOString() }).select('id').single();
  const runId = runRow?.id;

  try {
    const config = await getConfig(supabase);
    const [drivers, fraud, incidents, tropipay] = await Promise.all([
      autoApproveDrivers(supabase, config),
      autoResolveFraud(supabase, config),
      autoCloseIncidents(supabase, config),
      autoFailStaleTropipay(supabase),
    ]);
    const allErrors = [...drivers.errors, ...fraud.errors, ...incidents.errors, ...tropipay.errors];
    if (runId) {
      await supabase.from('auto_admin_runs').update({ completed_at: new Date().toISOString(), drivers_approved: drivers.count, fraud_resolved: fraud.count, incidents_closed: incidents.count, errors: allErrors.length > 0 ? JSON.stringify(allErrors) : '[]' }).eq('id', runId);
    }
    return new Response(JSON.stringify({ success: true, drivers_approved: drivers.count, fraud_resolved: fraud.count, incidents_closed: incidents.count, errors: allErrors.length }), { headers: { ...cors, 'Content-Type': 'application/json' } });
  } catch (err) {
    const message = (err as Error).message;
    if (runId) await supabase.from('auto_admin_runs').update({ completed_at: new Date().toISOString(), errors: JSON.stringify([message]) }).eq('id', runId);
    return new Response(JSON.stringify({ success: false, error: message }), { status: 500, headers: { ...cors, 'Content-Type': 'application/json' } });
  }
});

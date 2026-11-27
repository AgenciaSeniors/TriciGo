// ============================================================
// TriciGo — move-driver-phone (00706)
//
// A driver account is its phone number. A driver who changes number and signs in
// with the new one gets a new, empty account; one who taps "Continuar con Google"
// gets one too. This function puts the person back in the old account.
//
//   recover {code}
//     The caller is the new, empty account; it proved its number (if any) with the
//     SMS of the login. The code, mailed by email-code send_recovery to the old
//     account's confirmed address, proves the old account. The empty account is
//     deleted, its number (if it had one) moves to the old account, and the answer
//     carries a one-time token_hash the app turns into a session of the old account
//     (auth.verifyOtp), so no second SMS is needed. Before deleting anything it makes
//     sure the person can get back in: a number to move, or a sign-in link. With
//     neither it refuses (no_way_back) and deletes nothing.
//
//   staff_preview / staff {driver_user_id, new_phone, reason, expected_holder}
//     Admin, super_admin or operator, after checking the carnet over WhatsApp. The
//     new number must already belong to an account that confirmed it by SMS (the
//     driver signed in once with it, which is how the problem shows up): support
//     never hands an account to a number nobody proved, and a typo finds no account.
//     That account must be empty; staff_preview shows it, and staff deletes it only if
//     it is still the one previewed (expected_holder). Logged in admin_actions.
//
// WHAT MOVES AND WHAT NEVER MOVES. Only the phone number moves. TriciCoin, rides,
// rating, documents and the approval hang off the account id, not the number, so
// the old account keeps all of it. The only account ever deleted is an empty one
// (_shared/empty-account.ts: no rides, no money, no wallet history, no payments, no
// company, not blocked, no submitted application, not staff), through the same steps
// as admin-delete-pending-account. Neither mode moves a driver in the middle of a trip
// (driver_on_trip) or a blocked one (driver_blocked, staff mode).
//
// THE OLD ACCOUNT. The phone with the old number may be lost or stolen: the account is
// signed out everywhere, taken offline and its push devices are forgotten
// (_revoke_user_sessions). After a move by support its gifts are frozen for 72 hours:
// support needs no money role, so a move must not hand anyone a wallet to drain. The old
// number gets an SMS about the move, and the login address phone_<old>@tricigo.app
// becomes phone_<new>@tricigo.app, so the old number can open an account again.
//
// ORDER. The empty account is deleted first (it can still be refused, and then nothing
// has changed), then the old account is signed out (a failure stops the move:
// revoke_failed), then the number is set; auth.users.phone is unique, so the deletion
// has to come before it. If setting it fails, the number is simply free: signing in
// with it creates a new empty account and the move can be repeated.
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { rateLimit, rateLimitResponse } from '../_shared/rate-limiter.ts';
import { getServiceKey } from '../_shared/service-key.ts';
import { isAccountBanned, isReservedLoginEmail } from '../_shared/login-identity.ts';
import { isOpsRole, isPanelRole } from '../_shared/panel-roles.ts';
import { fetchMailableEmail, type MailableEmailClient } from '../_shared/mailable-emails.ts';
import {
  accountBlockers,
  deleteEmptyAccount,
  loadAccountFacts,
  type AdminClient,
} from '../_shared/empty-account.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAG = '[move-driver-phone]';
// ride_status values of a trip that is under way.
const ACTIVE_TRIP_STATUSES = ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'];

/** A Cuban mobile as +53XXXXXXXX, or null. */
export function cubanMobile(raw: unknown): string | null {
  const d = String(raw ?? '').replace(/\D/g, '');
  if (/^[56]\d{7}$/.test(d)) return `+53${d}`;
  if (/^53[56]\d{7}$/.test(d)) return `+${d}`;
  return null;
}

/** GoTrue keeps E.164 without '+'; give it back with one. */
function e164(phone: string): string {
  return cubanMobile(phone) ?? `+${phone.replace(/\D/g, '')}`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const json = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const serviceKey = getServiceKey();
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401);

    const supaUser = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: userErr } = await supaUser.auth.getUser();
    if (userErr || !user) return json({ error: 'invalid_token' }, 401);

    const clientIP = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    const rl = await rateLimit(`move-driver-phone-ip:${clientIP}`, 20, 60 * 60 * 1000);
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterMs, corsHeaders);

    const admin = createClient(supabaseUrl, serviceKey);
    const adminClient = admin as unknown as AdminClient;
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

    // Sets a confirmed number on an account and mirrors it in public.users. An account made by
    // verify-otp logs in with phone_<number>@tricigo.app; that address moves with the number, or
    // the old number could never open an account again (verify-otp's createUser would hit the
    // address and answer account_conflict). The address of the new number was freed when the
    // empty account was deleted; if GoTrue still refuses it, only the phone moves.
    const setPhone = async (userId: string, phone: string, loginEmail: string | null | undefined): Promise<boolean> => {
      const synthetic = loginEmail && isReservedLoginEmail(loginEmail)
        ? `phone_${phone.replace(/\D/g, '')}@tricigo.app`
        : null;
      let { error } = await admin.auth.admin.updateUserById(
        userId,
        synthetic ? { phone, phone_confirm: true, email: synthetic, email_confirm: true } : { phone, phone_confirm: true },
      );
      if (error && synthetic) {
        console.error(`${TAG} moving the login address of ${userId} failed, moving the phone only:`, error.message);
        ({ error } = await admin.auth.admin.updateUserById(userId, { phone, phone_confirm: true }));
      }
      if (error) {
        console.error(`${TAG} setting the phone of ${userId} failed:`, error.message);
        return false;
      }
      const { error: mirrorErr } = await admin.from('users').update({ phone }).eq('id', userId);
      if (mirrorErr) console.error(`${TAG} mirroring the phone of ${userId} failed:`, mirrorErr.message);
      return true;
    };

    // The phone with the old number may be lost or stolen: its sessions go, the driver goes
    // offline and its push devices are forgotten (ride offers carry the pickup address). With
    // freezeBy (a move made by support) its gifts are frozen for 72 hours. Never skipped: a
    // failure stops the move before the number changes. The function also refuses when a trip
    // was accepted after onTrip() looked (deleting the empty account takes seconds).
    const signOutEverywhere = async (userId: string, freezeBy: string | null): Promise<'ok' | 'on_trip' | 'failed'> => {
      const { error } = await admin.rpc('_revoke_user_sessions', { p_user: userId, p_freeze_gifts_by: freezeBy });
      if (!error) return 'ok';
      if ((error as { details?: string | null }).details === 'driver_on_trip') return 'on_trip';
      console.error(`${TAG} revoking the sessions of ${userId} failed:`, error.message);
      return 'failed';
    };

    // A short notice to the number the account had, so its owner learns of a move they did
    // not ask for. GSM text without accents, like the other SMS.
    const smsOldNumber = async (userId: string, oldPhone: string | null | undefined, text: string) => {
      if (!oldPhone) return;
      try {
        const res = await fetch(`${supabaseUrl}/functions/v1/send-sms`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
          body: JSON.stringify({ user_id: userId, phone: e164(String(oldPhone)), body: text, event_type: 'driver_phone_moved' }),
        });
        if (!res.ok) console.error(`${TAG} notice SMS to the old number of ${userId} answered ${res.status}`);
      } catch (e) {
        console.error(`${TAG} notice SMS to the old number of ${userId} failed:`, String(e));
      }
    };

    // users row, driver profile and auth user of an account; throws on a failed lookup, so a
    // network error never reads as "not found".
    const loadAccount = async (userId: string) => {
      const { data: row, error: rowErr } = await admin
        .from('users').select('id, role, is_active, full_name, created_at').eq('id', userId).maybeSingle();
      if (rowErr) throw new Error(`user_lookup_failed: ${rowErr.message}`);
      const { data: profile, error: dpErr } = await admin
        .from('driver_profiles').select('id, status').eq('user_id', userId).maybeSingle();
      if (dpErr) throw new Error(`driver_profile_lookup_failed: ${dpErr.message}`);
      const { data: authData, error: authErr } = await admin.auth.admin.getUserById(userId);
      if (authErr && !/not found/i.test(authErr.message)) throw new Error(`auth_lookup_failed: ${authErr.message}`);
      return { row, profile, auth: authData?.user ?? null };
    };

    // A driver in the middle of a trip keeps their session until it ends: support finishes or
    // cancels the trip first.
    const onTrip = async (driverProfileId: string): Promise<boolean> => {
      const { count, error } = await admin
        .from('rides').select('id', { count: 'exact', head: true })
        .eq('driver_id', driverProfileId).in('status', ACTIVE_TRIP_STATUSES);
      if (error) throw new Error(`trip_lookup_failed: ${error.message}`);
      return (count ?? 0) > 0;
    };

    if (body.mode === 'recover') {
      // The caller's own account must be deletable before the code is spent.
      const facts = await loadAccountFacts(adminClient, user.id);
      const blockers = accountBlockers(facts);
      if (blockers.length > 0) return json({ error: 'target_not_empty', blockers }, 409);

      const { data: checked, error: checkErr } = await admin.rpc('email_code_check', {
        p_requester: user.id,
        p_purpose: 'recover_account',
        p_code: String(body.code ?? ''),
      });
      if (checkErr) {
        console.error(`${TAG} email_code_check failed:`, checkErr.message);
        return json({ error: 'internal' }, 500);
      }
      const code = (checked ?? {}) as { result?: string; target_user_id?: string; email?: string; attempts_left?: number };
      if (code.result !== 'ok' || !code.target_user_id) {
        const payload: Record<string, unknown> = { error: code.result ?? 'no_code' };
        if (typeof code.attempts_left === 'number') payload.attempts_left = code.attempts_left;
        return json(payload, 400);
      }
      const oldId = code.target_user_id;
      if (oldId === user.id) return json({ error: 'same_account' }, 409);

      const old = await loadAccount(oldId);
      if (!old.row || !old.row.is_active || !old.profile || !old.auth
          || isPanelRole(old.row.role) || isAccountBanned(old.auth.banned_until)) {
        return json({ error: 'old_account_unavailable' }, 409);
      }
      if (await onTrip(old.profile.id)) return json({ error: 'driver_on_trip' }, 409);

      // The caller's confirmed number, from the session itself (no second lookup that could fail).
      const myPhone = user.phone && user.phone_confirmed_at ? e164(String(user.phone)) : null;

      // The way back in, settled before anything is deleted. A sign-in link only for the
      // address the code went to, and only when it is the old account's login address.
      let tokenHash: string | null = null;
      const oldEmail = (old.auth.email ?? '').toLowerCase();
      if (oldEmail && !isReservedLoginEmail(oldEmail) && oldEmail === (code.email ?? '').toLowerCase()) {
        const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: 'magiclink', email: oldEmail });
        if (linkErr) console.error(`${TAG} generateLink failed:`, linkErr.message);
        tokenHash = (link?.properties?.hashed_token as string | undefined) ?? null;
      }
      if (!myPhone && !tokenHash) return json({ error: 'no_way_back' }, 409);

      const deleted = await deleteEmptyAccount(adminClient, user.id, TAG);
      if (!deleted.ok) {
        if ('blockers' in deleted) return json({ error: 'target_not_empty', blockers: deleted.blockers }, 409);
        return json({ error: 'delete_failed' }, 500);
      }
      const signedOut = await signOutEverywhere(oldId, null);
      if (signedOut === 'on_trip') return json({ error: 'driver_on_trip' }, 409);
      if (signedOut !== 'ok') return json({ error: 'revoke_failed' }, 500);
      const phoneMoved = myPhone ? await setPhone(oldId, myPhone, old.auth.email) : false;
      // Without the number and without a link the person would be locked out; the link,
      // when there is one, still gets them in.
      if (myPhone && !phoneMoved && !tokenHash) return json({ error: 'phone_move_failed' }, 500);

      const { error: auditErr } = await admin.from('security_audit_log').insert({
        action: 'driver_account_recovered',
        actor_id: oldId,
        target_id: oldId,
        details: {
          deleted_account: user.id,
          phone_moved: phoneMoved,
          old_phone: old.auth.phone ?? null,
          new_phone: phoneMoved ? myPhone : null,
        },
      });
      if (auditErr) console.error(`${TAG} audit row for the recovery of ${oldId} (deleted ${user.id}) failed:`, auditErr.message);
      if (phoneMoved && myPhone) {
        await smsOldNumber(oldId, old.auth.phone,
          `TriciGo: tu cuenta de conductor ahora entra con el numero terminado en ${myPhone.slice(-2)}. Si no fuiste tu, escribenos por WhatsApp enseguida.`);
      }
      console.log(`${TAG} recovered ${oldId}; deleted ${user.id}; phone moved: ${phoneMoved}`);
      return json({ success: true, token_hash: tokenHash, phone_moved: phoneMoved }, 200);
    }

    if (body.mode === 'staff_preview' || body.mode === 'staff') {
      const { data: caller, error: callerErr } = await admin
        .from('users').select('id, role, is_active').eq('id', user.id).maybeSingle();
      if (callerErr) throw new Error(`caller_lookup_failed: ${callerErr.message}`);
      if (!caller?.is_active || !isOpsRole(caller.role)) return json({ error: 'forbidden' }, 403);

      const driverId = String(body.driver_user_id ?? '');
      const reason = String(body.reason ?? '').trim();
      const phone = cubanMobile(body.new_phone);
      if (!UUID_RE.test(driverId)) return json({ error: 'invalid_user_id' }, 400);
      if (!phone) return json({ error: 'invalid_phone' }, 400);
      if (body.mode === 'staff' && reason.length < 5) return json({ error: 'reason_required' }, 400);
      if (driverId === user.id) return json({ error: 'self' }, 409);

      const driver = await loadAccount(driverId);
      if (!driver.row || !driver.auth) return json({ error: 'not_found' }, 404);
      if (isPanelRole(driver.row.role)) return json({ error: 'target_is_staff' }, 409);
      if (!driver.profile) return json({ error: 'not_a_driver' }, 404);
      // A blocked account stays blocked: unblock it first, deliberately.
      if (!driver.row.is_active || isAccountBanned(driver.auth.banned_until)) return json({ error: 'driver_blocked' }, 409);
      if (await onTrip(driver.profile.id)) return json({ error: 'driver_on_trip' }, 409);

      const { data: holderId, error: lookupErr } = await admin.rpc('lookup_auth_user_by_contact', {
        p_email: null,
        p_phone: phone,
      });
      if (lookupErr) {
        console.error(`${TAG} lookup failed:`, lookupErr.message);
        return json({ error: 'internal' }, 500);
      }
      if (holderId === driverId) return json({ error: 'already_has_number' }, 409);
      if (!holderId) return json({ error: 'number_not_verified' }, 409);
      const holder = await loadAccount(String(holderId));
      if (!holder.auth?.phone_confirmed_at) return json({ error: 'number_not_verified' }, 409);
      const holderFacts = await loadAccountFacts(adminClient, String(holderId));
      const holderBlockers = accountBlockers(holderFacts);

      if (body.mode === 'staff_preview') {
        return json({
          success: true,
          holder: {
            user_id: String(holderId),
            full_name: holder.row?.full_name ?? '',
            created_at: holder.row?.created_at ?? null,
            blockers: holderBlockers,
          },
        }, 200);
      }

      // Deletes only the account that was previewed.
      if (String(body.expected_holder ?? '') !== String(holderId)) return json({ error: 'holder_changed' }, 409);
      if (holderBlockers.length > 0) return json({ error: 'target_not_empty', blockers: holderBlockers }, 409);
      const deleted = await deleteEmptyAccount(adminClient, String(holderId), TAG);
      if (!deleted.ok) {
        if ('blockers' in deleted) return json({ error: 'target_not_empty', blockers: deleted.blockers }, 409);
        return json({ error: 'delete_failed' }, 500);
      }
      const signedOut = await signOutEverywhere(driverId, user.id);
      if (signedOut === 'on_trip') return json({ error: 'driver_on_trip' }, 409);
      if (signedOut !== 'ok') return json({ error: 'revoke_failed' }, 500);
      if (!(await setPhone(driverId, phone, driver.auth.email))) return json({ error: 'phone_move_failed' }, 500);

      // The record of who moved whom (supabase-js returns the error, it does not throw).
      const { error: auditErr } = await admin.from('admin_actions').insert({
        admin_id: user.id,
        action: 'move_driver_phone',
        target_type: 'user',
        target_id: driverId,
        old_values: { phone: driver.auth.phone ?? null },
        new_values: { phone, deleted_holder: String(holderId), gifts_frozen_hours: 72 },
        reason,
      });
      if (auditErr) {
        console.error(`${TAG} audit row for the move of ${driverId} by ${user.id} (deleted holder ${holderId}) failed:`, auditErr.message);
      }

      await smsOldNumber(driverId, driver.auth.phone,
        `TriciGo: soporte paso tu cuenta de conductor al numero terminado en ${phone.slice(-2)}. Si no lo pediste, escribenos por WhatsApp enseguida.`);

      // Tell the owner, at the address the account proved (00635), that the number changed.
      try {
        const to = await fetchMailableEmail(admin as unknown as MailableEmailClient, driverId);
        if (to) {
          const res = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceKey}`, apikey: serviceKey },
            body: JSON.stringify({
              recipient_email: to,
              subject: 'Cambió el número de tu cuenta de TriciGo',
              template: '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">'
                + '<h2 style="color:#ff6a00;border-bottom:2px solid #ff6a00;padding-bottom:8px">TriciGo</h2>'
                + `<p>Soporte pasó tu cuenta de conductor al número terminado en ${phone.slice(-2)}. Tu saldo, tus viajes y tus documentos siguen igual.</p>`
                + '<p>Por seguridad, durante 72 horas la cuenta no puede enviar regalos.</p>'
                + '<p>Si no lo pediste, escríbenos por WhatsApp enseguida.</p>'
                + '<p style="color:#777;font-size:12px">TriciGo — movilidad urbana en Cuba. No responder.</p>'
                + '</body></html>',
              data: {},
            }),
          });
          if (!res.ok) console.error(`${TAG} notice mail to the owner of ${driverId} answered ${res.status}`);
        }
      } catch (e) {
        console.error(`${TAG} notice to the owner failed:`, String(e));
      }

      console.log(`${TAG} staff ${user.id} moved ${driverId} to a new number; deleted holder ${holderId}`);
      return json({ success: true, deleted_holder: String(holderId) }, 200);
    }

    return json({ error: 'invalid_mode' }, 400);
  } catch (err) {
    console.error(`${TAG} error:`, String(err));
    return json({ error: 'internal' }, 500);
  }
});

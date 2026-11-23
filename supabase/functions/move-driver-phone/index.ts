// ============================================================
// TriciGo — move-driver-phone (00699)
//
// A driver account is its phone number. A driver who changes number and signs in
// with the new one gets a new, empty account; one who taps "Continuar con Google"
// gets one too. This function puts the person back in the old account. Two modes:
//
//   recover {code}
//     The caller is the new, empty account; it proved its number (if any) with the
//     SMS of the login. The code, mailed by email-code send_recovery to the old
//     account's confirmed address, proves the old account. The empty account is
//     deleted, its number (if it had one) moves to the old account, and the answer
//     carries a one-time token_hash the app turns into a session of the old
//     account (auth.verifyOtp), so no second SMS is needed.
//
//   staff {driver_user_id, new_phone, reason}
//     Admin, super_admin or operator, after checking the carnet over WhatsApp. If
//     another account holds the number it must be empty, and it is deleted first.
//     Logged in admin_actions.
//
// WHAT MOVES AND WHAT NEVER MOVES. Only the phone number moves. TriciCoin, rides,
// rating, documents and the approval hang off the account id, not the number, so
// the old account keeps all of it. The only account ever deleted is an empty one
// (_shared/empty-account.ts: no rides, no money, no submitted application, not
// staff), through the same steps as admin-delete-pending-account.
//
// ORDER. The empty account is deleted before the number is set, because
// auth.users.phone is unique. If setting it then fails, the number is simply
// free: signing in with it creates a new empty account and the move can be
// repeated. Nothing is lost.
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getServiceKey } from '../_shared/service-key.ts';
import { isAccountBanned, isReservedLoginEmail } from '../_shared/login-identity.ts';
import { isOpsRole, isPanelRole } from '../_shared/panel-roles.ts';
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

/** A Cuban mobile as +53XXXXXXXX, or null. */
export function cubanMobile(raw: unknown): string | null {
  const d = String(raw ?? '').replace(/\D/g, '');
  if (/^[56]\d{7}$/.test(d)) return `+53${d}`;
  if (/^53[56]\d{7}$/.test(d)) return `+${d}`;
  return null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const json = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401);

    const supaUser = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: userErr } = await supaUser.auth.getUser();
    if (userErr || !user) return json({ error: 'invalid_token' }, 401);

    const admin = createClient(supabaseUrl, getServiceKey());
    const adminClient = admin as unknown as AdminClient;
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

    // Sets a confirmed number on an account and mirrors it in public.users.
    const setPhone = async (userId: string, phone: string): Promise<boolean> => {
      const { error } = await admin.auth.admin.updateUserById(userId, { phone, phone_confirm: true });
      if (error) {
        console.error(`${TAG} setting the phone of ${userId} failed:`, error.message);
        return false;
      }
      await admin.from('users').update({ phone }).eq('id', userId);
      return true;
    };

    // A driver account a number may move to: active, not banned, not staff, with a profile.
    const driverAccount = async (userId: string) => {
      const { data: row } = await admin.from('users').select('id, role, is_active').eq('id', userId).maybeSingle();
      const { data: profile } = await admin.from('driver_profiles').select('id, status').eq('user_id', userId).maybeSingle();
      const { data: authData } = await admin.auth.admin.getUserById(userId);
      return { row, profile, auth: authData?.user ?? null };
    };

    if (body.mode === 'recover') {
      const { data: checked, error: checkErr } = await admin.rpc('email_code_check', {
        p_requester: user.id,
        p_purpose: 'recover_account',
        p_code: String(body.code ?? ''),
      });
      if (checkErr) {
        console.error(`${TAG} email_code_check failed:`, checkErr.message);
        return json({ error: 'internal' }, 500);
      }
      const code = (checked ?? {}) as { result?: string; target_user_id?: string; attempts_left?: number };
      if (code.result !== 'ok' || !code.target_user_id) {
        const payload: Record<string, unknown> = { error: code.result ?? 'no_code' };
        if (typeof code.attempts_left === 'number') payload.attempts_left = code.attempts_left;
        return json(payload, 400);
      }
      const oldId = code.target_user_id;
      if (oldId === user.id) return json({ error: 'same_account' }, 409);

      const old = await driverAccount(oldId);
      if (!old.row || !old.row.is_active || !old.profile || !old.auth
          || isPanelRole(old.row.role) || isAccountBanned(old.auth.banned_until)) {
        return json({ error: 'old_account_unavailable' }, 409);
      }

      const facts = await loadAccountFacts(adminClient, user.id);
      const blockers = accountBlockers(facts);
      if (blockers.length > 0) return json({ error: 'target_not_empty', blockers }, 409);

      const { data: me } = await admin.auth.admin.getUserById(user.id);
      const myPhone = me?.user?.phone && me.user.phone_confirmed_at ? cubanMobile(me.user.phone) ?? `+${String(me.user.phone).replace(/\D/g, '')}` : null;

      const deleted = await deleteEmptyAccount(adminClient, user.id, TAG);
      if (!deleted.ok) {
        if ('blockers' in deleted) return json({ error: 'target_not_empty', blockers: deleted.blockers }, 409);
        return json({ error: 'delete_failed' }, 500);
      }
      if (myPhone && !(await setPhone(oldId, myPhone))) return json({ error: 'phone_move_failed' }, 500);

      // A one-time sign-in for the old account, without a second SMS. Only possible when its
      // login address is a real one (a confirmed e-mail always is: confirm-email and
      // email-code write it there).
      let tokenHash: string | null = null;
      const oldEmail = old.auth.email ?? '';
      if (oldEmail && !isReservedLoginEmail(oldEmail)) {
        const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: 'magiclink', email: oldEmail });
        if (linkErr) console.error(`${TAG} generateLink failed:`, linkErr.message);
        tokenHash = (link?.properties?.hashed_token as string | undefined) ?? null;
      }

      await admin.from('security_audit_log').insert({
        action: 'driver_account_recovered',
        actor_id: oldId,
        target_id: oldId,
        details: { deleted_account: user.id, phone_moved: !!myPhone },
      }).then(() => {}, () => {});
      console.log(`${TAG} recovered ${oldId}; deleted ${user.id}; phone moved: ${!!myPhone}`);
      return json({ success: true, token_hash: tokenHash, phone_moved: !!myPhone }, 200);
    }

    if (body.mode === 'staff') {
      const { data: caller } = await admin.from('users').select('id, role').eq('id', user.id).maybeSingle();
      if (!isOpsRole(caller?.role)) return json({ error: 'forbidden' }, 403);

      const driverId = String(body.driver_user_id ?? '');
      const reason = String(body.reason ?? '').trim();
      const phone = cubanMobile(body.new_phone);
      if (!UUID_RE.test(driverId)) return json({ error: 'invalid_user_id' }, 400);
      if (!phone) return json({ error: 'invalid_phone' }, 400);
      if (reason.length < 5) return json({ error: 'reason_required' }, 400);
      if (driverId === user.id) return json({ error: 'self' }, 409);

      const driver = await driverAccount(driverId);
      if (!driver.row || !driver.auth) return json({ error: 'not_found' }, 404);
      if (isPanelRole(driver.row.role)) return json({ error: 'target_is_staff' }, 409);
      if (!driver.profile) return json({ error: 'not_a_driver' }, 404);

      const { data: holder, error: lookupErr } = await admin.rpc('lookup_auth_user_by_contact', {
        p_email: null,
        p_phone: phone,
      });
      if (lookupErr) {
        console.error(`${TAG} lookup failed:`, lookupErr.message);
        return json({ error: 'internal' }, 500);
      }
      if (holder === driverId) return json({ error: 'already_has_number' }, 409);

      let deletedHolder: string | null = null;
      if (holder) {
        const deleted = await deleteEmptyAccount(adminClient, String(holder), TAG);
        if (!deleted.ok) {
          if ('blockers' in deleted) return json({ error: 'target_not_empty', blockers: deleted.blockers }, 409);
          return json({ error: 'delete_failed' }, 500);
        }
        deletedHolder = String(holder);
      }
      if (!(await setPhone(driverId, phone))) return json({ error: 'phone_move_failed' }, 500);

      try {
        await admin.from('admin_actions').insert({
          admin_id: user.id,
          action: 'move_driver_phone',
          target_type: 'user',
          target_id: driverId,
          old_values: { phone: driver.auth.phone ?? null },
          new_values: { phone, deleted_holder: deletedHolder },
          reason,
        });
      } catch (e) {
        console.error(`${TAG} audit insert failed:`, String(e));
      }
      console.log(`${TAG} staff ${user.id} moved ${driverId} to a new number; deleted holder: ${deletedHolder ?? 'none'}`);
      return json({ success: true, deleted_holder: deletedHolder }, 200);
    }

    return json({ error: 'invalid_mode' }, 400);
  } catch (err) {
    console.error(`${TAG} error:`, String(err));
    return json({ error: 'internal' }, 500);
  }
});

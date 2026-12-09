// ============================================================
// TriciGo — email-code (00706)
//
// Six-digit codes by e-mail, typed in the app with the session open. Three
// actions, all for the signed-in caller:
//   send_confirm   {email}           store the address unconfirmed and mail a code
//   verify_confirm {code}            confirm it: auth.users.email + email_verified_at
//   send_recovery  {identity_number} mail a code to the confirmed address of the
//                                    other driver account that holds this carnet
//
// WHY A CODE AND NOT confirm-email's LINK. The link confirms with a click from
// anywhere, no session needed. If the driver mistyped the address, its owner
// clicks, the address counts as proven, and that stranger can then enter the
// account with "Entrar con mi correo" or Google. A code typed inside the app
// proves both things at once: the inbox, and the session of the account.
//
// The codes live in account_email_codes (lock table) and are issued and checked
// by email_code_issue / email_code_check, service role only: HMAC with a salt,
// 10 minutes, single use, 5 attempts, 60 s between codes, 3 an hour and 10 a day
// per caller. On top, 20 calls an hour per client IP.
//
// The code travels only in the e-mail: no response carries it.
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { rateLimit, rateLimitResponse } from '../_shared/rate-limiter.ts';
import { getServiceKey } from '../_shared/service-key.ts';
import { isReservedLoginEmail } from '../_shared/login-identity.ts';
import { codeMailHtml, codeMailSubject, type CodePurpose } from '../_shared/code-mail.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// email_code_issue's refusals and the status each one gets.
const ISSUE_STATUS: Record<string, number> = {
  cooldown: 429,
  too_many_hour: 429,
  too_many_day: 429,
  not_found: 404,
  no_email: 404,
  already_confirmed: 409,
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface IssueResult {
  result?: string;
  code?: string;
  email?: string;
  email_masked?: string;
  retry_after_s?: number;
}

interface CheckResult {
  result?: string;
  target_user_id?: string;
  email?: string;
  attempts_left?: number;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const json = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceRoleKey = getServiceKey();
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401);

    const supaUser = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: userErr } = await supaUser.auth.getUser();
    if (userErr || !user) return json({ error: 'invalid_token' }, 401);

    const clientIP = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    const rlIp = await rateLimit(`email-code-ip:${clientIP}`, 20, 60 * 60 * 1000);
    if (!rlIp.allowed) return rateLimitResponse(rlIp.retryAfterMs, corsHeaders);

    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      email?: string;
      code?: string;
      identity_number?: string;
    };
    const admin = createClient(supabaseUrl, serviceRoleKey);

    // Mails the code and answers like the app expects; never returns the code.
    const mailCode = async (purpose: CodePurpose, issued: IssueResult) => {
      if (issued.result !== 'issued' || !issued.code || !issued.email) {
        const error = issued.result ?? 'issue_failed';
        const payload: Record<string, unknown> = { error };
        if (typeof issued.retry_after_s === 'number') payload.retry_after_s = issued.retry_after_s;
        return json(payload, ISSUE_STATUS[error] ?? 500);
      }
      let sent = false;
      try {
        const res = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${serviceRoleKey}`,
            apikey: serviceRoleKey,
          },
          body: JSON.stringify({
            recipient_email: issued.email,
            subject: codeMailSubject(purpose),
            template: codeMailHtml({ code: issued.code, purpose }),
            data: {},
          }),
        });
        sent = res.ok;
        if (!res.ok) console.error(`[email-code] send-email answered ${res.status} for a ${purpose} code`);
      } catch (e) {
        console.error('[email-code] send-email call failed:', String(e));
      }
      if (!sent) return json({ error: 'send_failed' }, 502);
      return json({ success: true, email_masked: issued.email_masked ?? null }, 200);
    };

    switch (body.action) {
      case 'send_confirm': {
        const email = (body.email ?? '').trim().toLowerCase();
        if (!email || !EMAIL_RE.test(email) || isReservedLoginEmail(email)) {
          return json({ error: 'invalid_email' }, 400);
        }
        // Asking for an address tells whether another account has it: 10 an hour per account,
        // on top of the 20 per IP (add-email-with-verification allows 5 and 10).
        const rlUser = await rateLimit(`email-code-user:${user.id}`, 10, 60 * 60 * 1000);
        if (!rlUser.allowed) return rateLimitResponse(rlUser.retryAfterMs, corsHeaders);
        // Same two checks as add-email-with-verification: public.users (any casing) and auth.users.
        // users.email is not unique (some addresses sit on two accounts), so look for any other
        // account with it, and fail closed when the lookup fails.
        const { data: others, error: ownerErr } = await admin
          .from('users').select('id').ilike('email', email.replace(/[%_]/g, '\\$&')).neq('id', user.id).limit(1);
        if (ownerErr) {
          console.error('[email-code] address lookup failed:', ownerErr.message);
          return json({ error: 'internal' }, 500);
        }
        if ((others ?? []).length > 0) return json({ error: 'email_already_taken' }, 409);
        const { data: authOwner, error: lookupErr } = await admin.rpc('lookup_auth_user_by_contact', {
          p_email: email,
          p_phone: null,
        });
        if (lookupErr) {
          console.error('[email-code] auth lookup failed:', lookupErr.message);
          return json({ error: 'internal' }, 500);
        }
        if (authOwner && authOwner !== user.id) return json({ error: 'email_already_taken' }, 409);

        // The code first, for the address being set: a refusal (cooldown, limits) leaves the
        // stored address as it was. Only once a code exists is the new address written,
        // unconfirmed (00611 clears email_verified_at on any change anyway).
        const { data: issued, error: issueErr } = await admin.rpc('email_code_issue', {
          p_requester: user.id,
          p_purpose: 'confirm_email',
          p_identity: null,
          p_email: email,
        });
        if (issueErr) {
          console.error('[email-code] email_code_issue failed:', issueErr.message);
          return json({ error: 'internal' }, 500);
        }
        if ((issued as IssueResult | null)?.result === 'issued') {
          const { error: writeErr } = await admin
            .from('users').update({ email, email_verified_at: null }).eq('id', user.id);
          if (writeErr) {
            console.error('[email-code] storing the address failed:', writeErr.message);
            return json({ error: 'internal' }, 500);
          }
          const { error: auditErr } = await admin.from('security_audit_log').insert({
            action: 'email_change_requested',
            actor_id: user.id,
            target_id: user.id,
            details: { method: 'code' },
          });
          if (auditErr) console.error(`[email-code] audit row for the address change of ${user.id} failed:`, auditErr.message);
        }
        return await mailCode('confirm_email', (issued ?? {}) as IssueResult);
      }

      case 'verify_confirm': {
        const { data: checked, error: checkErr } = await admin.rpc('email_code_check', {
          p_requester: user.id,
          p_purpose: 'confirm_email',
          p_code: String(body.code ?? ''),
        });
        if (checkErr) {
          console.error('[email-code] email_code_check failed:', checkErr.message);
          return json({ error: 'internal' }, 500);
        }
        const row = (checked ?? {}) as CheckResult;
        if (row.result !== 'ok' || !row.email) {
          const payload: Record<string, unknown> = { error: row.result ?? 'no_code' };
          if (typeof row.attempts_left === 'number') payload.attempts_left = row.attempts_left;
          return json(payload, 400);
        }
        // The rest mirrors confirm-email after a valid link.
        if (isReservedLoginEmail(row.email)) return json({ error: 'code_expired' }, 400);
        const { data: current } = await admin.from('users').select('email').eq('id', user.id).maybeSingle();
        if (!current?.email || current.email.toLowerCase() !== row.email.toLowerCase()) {
          return json({ error: 'code_expired' }, 400);
        }
        const { error: authErr } = await admin.auth.admin
          .updateUserById(user.id, { email: row.email, email_confirm: true });
        if (authErr) {
          if (/already|registered|exists/i.test(authErr.message)) return json({ error: 'email_already_taken' }, 409);
          console.error('[email-code] auth email update failed:', authErr.message);
          return json({ error: 'internal' }, 500);
        }
        // Re-read after writing auth (sync_user_email_from_auth may rewrite the row), and
        // stamp only that exact address.
        const { data: fresh } = await admin.from('users').select('email').eq('id', user.id).maybeSingle();
        if (!fresh?.email || fresh.email.toLowerCase() !== row.email.toLowerCase()) {
          return json({ error: 'code_expired' }, 400);
        }
        const { data: stamped, error: stampErr } = await admin
          .from('users')
          .update({ email_verified_at: new Date().toISOString() })
          .eq('id', user.id)
          .eq('email', fresh.email)
          .select('id');
        if (stampErr) {
          console.error('[email-code] stamp failed:', stampErr.message);
          return json({ error: 'internal' }, 500);
        }
        if (!stamped || (stamped as unknown[]).length === 0) return json({ error: 'code_expired' }, 400);
        const { error: auditErr } = await admin.from('security_audit_log').insert({
          action: 'email_verified',
          actor_id: user.id,
          target_id: user.id,
          details: { method: 'code' },
        });
        if (auditErr) console.error(`[email-code] audit row for the confirmation of ${user.id} failed:`, auditErr.message);
        return json({ success: true }, 200);
      }

      case 'send_recovery': {
        const identity = String(body.identity_number ?? '').replace(/\D/g, '');
        if (identity.length !== 11) return json({ error: 'invalid_identity' }, 400);
        const { data: issued, error: issueErr } = await admin.rpc('email_code_issue', {
          p_requester: user.id,
          p_purpose: 'recover_account',
          p_identity: identity,
          p_email: null,
        });
        if (issueErr) {
          console.error('[email-code] email_code_issue failed:', issueErr.message);
          return json({ error: 'internal' }, 500);
        }
        return await mailCode('recover_account', (issued ?? {}) as IssueResult);
      }

      default:
        return json({ error: 'invalid_action' }, 400);
    }
  } catch (err) {
    console.error('[email-code] error:', String(err));
    return json({ error: 'internal' }, 500);
  }
});

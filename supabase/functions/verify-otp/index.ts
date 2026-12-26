import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { rateLimit, rateLimitResponse, refundRateLimit } from '../_shared/rate-limiter.ts';
import { getServiceKey } from '../_shared/service-key.ts';
import { isAccountBanned, phoneConflictsWithAccount } from '../_shared/login-identity.ts';
import { OTP_DAY_MS, OTP_FAIL_DAILY_MAX, otpFailDayKey } from '../_shared/otp-budget.ts';

// ── CORS: restrict to allowed origins ──
// BUG-090: No hardcoded fallback — if ALLOWED_ORIGINS is empty, reject all cross-origin requests
const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') || '').split(',').filter(Boolean);

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') ?? '';
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : '';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  };
}

// ── Deterministic per-user password ──
// Reused across every login so we NEVER rotate the password on the happy path.
// Rotating the password (admin.updateUserById({ password })) revokes the user's
// OTHER sessions in GoTrue — and client + driver are the SAME auth.users (one
// synthetic email per phone). That revocation is exactly the "logging in on one
// app logs me out of the other" bug: the other app's next auto-refresh fails →
// SIGNED_OUT. With a stable password, login is just signInWithPassword (which
// does NOT revoke), so both app sessions coexist — same as email/OAuth users.
async function deriveStablePassword(userId: string): Promise<string> {
  const secret = Deno.env.get('OTP_PASSWORD_SECRET') ?? getServiceKey();
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`otp-pw:${userId}`));
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  // `Otp1_` prefix guarantees upper/lower/digit classes in case a password-complexity
  // policy is ever enabled (otherwise a specific user's digest could be unable to log in).
  return `Otp1_${hex}`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }

  // BUG-083: Reject oversized payloads (1 MB limit)
  const contentLength = parseInt(req.headers.get('content-length') ?? '0', 10);
  if (contentLength > 1_048_576) {
    return new Response(JSON.stringify({ error: 'Payload too large' }), { status: 413 });
  }

  try {
    // Rate limit: 10 requests per IP per minute
    const clientIP = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    const rl = await rateLimit(`verify-otp:${clientIP}`, 10, 60 * 1000);
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterMs, getCorsHeaders(req));

    const { phone, code } = await req.json();

    if (!phone || !code) {
      return new Response(
        JSON.stringify({ error: 'Phone and code are required' }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
      );
    }

    const normalizedPhone = phone.startsWith('+') ? phone : `+${phone}`;

    // BUG-186: per-phone rate limit (in addition to per-IP). Caps OTP
    // brute force at 10 verify attempts per phone per 10 minutes,
    // independent of how many IPs the attacker rotates through.
    const rlPhone = await rateLimit(`verify-otp:phone:${normalizedPhone}`, 10, 10 * 60 * 1000);
    if (!rlPhone.allowed) return rateLimitResponse(rlPhone.retryAfterMs, getCorsHeaders(req));

    // And a day budget of FAILED checks per number, shared with link-phone (see
    // _shared/otp-budget.ts). The token is taken here and given back below when the
    // code turns out right, so only wrong, expired or exhausted codes count. Keyed
    // on normalizedPhone because that exact string is what the code lookup matches.
    const failKey = otpFailDayKey(normalizedPhone);
    const rlFail = await rateLimit(failKey, OTP_FAIL_DAILY_MAX, OTP_DAY_MS);
    if (!rlFail.allowed) {
      const retryAfterSec = Math.ceil(rlFail.retryAfterMs / 1000);
      return new Response(
        JSON.stringify({ error: 'Too many attempts. Try again later.', reason: 'too_many_attempts', retryAfterSec }),
        {
          status: 429,
          headers: {
            ...getCorsHeaders(req),
            'Content-Type': 'application/json',
            'Retry-After': String(retryAfterSec),
            'Access-Control-Expose-Headers': 'Retry-After',
          },
        },
      );
    }

    // Supabase client (needed for both Cuba and user creation)
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      getServiceKey(),
    );

    // ── Verify against otp_codes via verify_cuba_otp RPC (all phones, D7-only) ──
    // Twilio Verify removed 2026-06-07. Every phone (Cuba + rest of world) now
    // uses the same atomic RPC (lock row + check + increment in one txn) — the
    // RPC is phone-agnostic; the "cuba" name is historical. BUG-184: atomicity
    // prevents the OTP brute-force race + off-by-one.
    const { data: rpcResult, error: rpcError } = await supabase.rpc('verify_cuba_otp', {
      p_phone: normalizedPhone,
      p_code: code,
    });

    if (rpcError) {
      console.error('verify_cuba_otp RPC failed:', rpcError);
      await refundRateLimit(failKey, OTP_DAY_MS, rlFail.source); // nothing was checked
      return new Response(
        JSON.stringify({ error: 'Verification service unavailable' }),
        { status: 503, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
      );
    }

    const result = rpcResult as { ok: boolean; error?: string; attempts_remaining?: number };
    if (!result?.ok) {
      // Idempotency: if the SAME code was verified very recently (≤3 min), the
      // user already proved possession. A transient session-mint failure on the
      // first attempt burns the code, so a plain retry would 400 and strand them.
      // Allow re-minting the session within that short window (the attacker would
      // still need the real code, so this opens no enumeration/brute-force hole).
      // Whatever the check said (TG-499): with an older code of the number still active,
      // the check compares with that one and answers `invalid_code`.
      const cutoff = new Date(Date.now() - 3 * 60 * 1000).toISOString();
      const { data: recent } = await supabase
        .from('otp_codes')
        .select('id')
        .eq('phone', normalizedPhone)
        .eq('code', code)
        .gte('verified_at', cutoff)
        .limit(1);
      const recentlyVerified = !!(recent && recent.length > 0);
      if (!recentlyVerified) {
        // Map the RPC error to a STABLE, client-facing `reason` code so the app can
        // show a precise message. `no_active_code` (expired / never issued / already
        // used) → "expired" — the fix is always "request a new code". `invalid_code`
        // (wrong digits) → "invalid" — the fix is "retype". Kept distinct from the
        // human `error` string, which stays English (the client localizes off `reason`).
        const errCode = result?.error;
        const reason =
          errCode === 'too_many_attempts' ? 'too_many_attempts'
          : errCode === 'invalid_code' ? 'invalid'
          : 'expired';
        const userMsg =
          reason === 'too_many_attempts' ? 'Too many attempts. Request a new code.'
          : reason === 'invalid' ? 'Incorrect code. Check the digits.'
          : 'Code expired. Request a new one.';
        return new Response(
          JSON.stringify({ error: userMsg, reason, attempts_remaining: result?.attempts_remaining }),
          { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
        );
      }
      console.log('OTP recently verified — idempotent session re-mint');
    }
    // The code was right (now, or within the last 3 minutes): give the token back.
    // Back where the limiter counted it: in memory when check_rate_limit failed.
    await refundRateLimit(failKey, OTP_DAY_MS, rlFail.source);

    // Do not log the phone number (PII). The user id is logged later if needed.
    console.log('OTP verified');

    // ── Code verified — create or find user (shared for both paths) ──

    // Find or create user in auth.users
    const devEmail = `phone_${normalizedPhone.replace(/\+/g, '')}@tricigo.app`;

    // Try to find existing user by email
    // AUD2-002: indexed lookup via RPC instead of an UNPAGINATED listUsers() (which only saw the
    // first ~50 users of auth.users — past one page, an existing user was not found, fell through to
    // createUser, hit a phone-collision 500 and could never log in). The RPC is service_role-only.
    let existingUserId: string | undefined;
    try {
      // By phone ONLY. The email branch matched phone_<n>@tricigo.app, an
      // address anyone can register through GoTrue's public signup before the
      // owner of <n> shows up; no account needs it (every one verify-otp made
      // has its phone, confirmed).
      const { data: foundId, error: lookupError } = await supabase.rpc('lookup_auth_user_by_contact', {
        p_email: null,
        p_phone: normalizedPhone,
      });
      if (lookupError) throw lookupError;
      existingUserId = (foundId as string | null) ?? undefined;
    } catch (err) {
      console.error('Failed to look up user:', err);
      return new Response(
        JSON.stringify({ error: 'Authentication service unavailable' }),
        { status: 503, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
      );
    }

    let userId: string;
    // Sign-in address of an existing account, from the lookup below. The session is
    // minted by address, so it is kept in case the second lookup further down fails.
    let accountEmail: string | undefined;

    if (existingUserId) {
      userId = existingUserId;
      // Proving this phone opens only an account that holds it CONFIRMED.
      // GoTrue's public phone signup can leave an account with this number
      // unconfirmed (signup is open). Fail closed if the account can't be read.
      let accountPhone: string | null | undefined;
      let accountPhoneConfirmedAt: string | null | undefined;
      let accountBannedUntil: string | null | undefined;
      try {
        const { data: existing, error: getErr } = await supabase.auth.admin.getUserById(userId);
        if (getErr || !existing?.user) throw getErr ?? new Error('user not found');
        accountPhone = existing.user.phone;
        accountPhoneConfirmedAt = existing.user.phone_confirmed_at;
        accountBannedUntil = existing.user.banned_until;
        if (existing.user.email) accountEmail = existing.user.email;
      } catch (e) {
        console.error('getUserById before login failed:', e);
        return new Response(
          JSON.stringify({ error: 'Authentication service unavailable' }),
          { status: 503, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
        );
      }
      if (phoneConflictsWithAccount(accountPhone, normalizedPhone, accountPhoneConfirmedAt)) {
        console.error(`verify-otp: account ${userId} belongs to another phone; refusing login`);
        return new Response(
          JSON.stringify({
            error: 'This number is linked to another account. Contact support.',
            reason: 'account_conflict',
          }),
          { status: 409, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
        );
      }
      // Blocked from the admin panel (00629). Without this the password heal
      // below would rewrite the password and the sign-in would still fail,
      // ending in a generic 500.
      if (isAccountBanned(accountBannedUntil)) {
        console.warn(`verify-otp: account ${userId} is blocked; refusing login`);
        return new Response(
          JSON.stringify({
            error: 'This account is blocked. Contact support.',
            reason: 'account_blocked',
          }),
          { status: 403, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
        );
      }
      // The account already has this phone (checked above), so nothing to write:
      // no mutation of auth.users on login, and no extra session revocation.
    } else {
      // Create new user
      const { data: newUser, error: createError } = await supabase.auth.admin.createUser({
        email: devEmail,
        phone: normalizedPhone,
        phone_confirm: true,
        email_confirm: true,
        password: `otp_${Date.now()}_${crypto.randomUUID()}`,
        user_metadata: { phone: normalizedPhone },
      });

      if (createError || !newUser.user) {
        console.error('Failed to create user:', createError);
        // The synthetic email is already taken: someone registered
        // phone_<n>@tricigo.app through GoTrue's signup, or the number's
        // previous owner moved to another one with link-phone. Support has to
        // clear it; say so instead of a generic 500.
        if (createError && /already|registered|exists/i.test(createError.message)) {
          return new Response(
            JSON.stringify({
              error: 'This number is linked to another account. Contact support.',
              reason: 'account_conflict',
            }),
            { status: 409, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ error: 'Failed to create account' }),
          { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
        );
      }

      userId = newUser.user.id;

      // Seed the deterministic password now (no session exists yet → revokes nothing).
      // This lets the very first login take the write-free signInWithPassword happy path
      // instead of failing once and healing via the set-then-signin branch below.
      await supabase.auth.admin
        .updateUserById(userId, { password: await deriveStablePassword(userId) })
        .catch((e) => console.warn('seed stable password failed (non-fatal):', e));

      // Fix NULL token columns (prevent "Database error querying schema").
      // ROOT CAUSE of the new-user signup 500: `supabase.rpc(...)` returns a
      // PostgrestFilterBuilder (a thenable) that has NO `.catch` method — chaining
      // `.catch` throws "TypeError: supabase.rpc(...).catch is not a function",
      // which (only on the createUser path) bubbled to the catch-all → HTTP 500.
      // A recent @supabase/supabase-js@2 bump from esm.sh (unpinned) surfaced it.
      // Await the builder and inspect `error` instead of chaining `.catch`.
      try {
        const { error: fixErr } = await supabase.rpc('fix_null_auth_tokens', { p_user_id: userId });
        if (fixErr) {
          console.warn('fix_null_auth_tokens failed, trying admin fallback:', fixErr.message);
          const { error: fbErr } = await supabase.auth.admin.updateUserById(userId, {
            user_metadata: { tokens_fixed: true },
          });
          if (fbErr) console.warn('Could not fix NULL tokens, may cause issues:', fbErr.message);
        }
      } catch (e) {
        console.warn('fix_null_auth_tokens threw (non-fatal):', e instanceof Error ? e.message : String(e));
      }
    }

    // ── Code verified, user ensured — mint a session (robust, multi-strategy) ──
    // The old magic-link dance was fragile under PKCE / asymmetric (ES256) signing
    // keys: the action_link uses `token_hash` (not `token`), and `new URL(...)` /
    // verifyOtp could THROW, bubbling to the catch-all → HTTP 500 that stranded
    // EVERY new user (the OTP is already burned, so the retry then 400s). Try the
    // reliable password grant first, then the magic-link hashed_token; each
    // strategy is isolated so a single failure can't 500 the whole request.
    // Return 500 only if BOTH strategies fail.
    let session:
      | { access_token: string; refresh_token: string; expires_in: number; user: unknown }
      | null = null;

    // Resolve the user's ACTUAL email. For OAuth/email-origin accounts whose phone
    // was linked later, this is NOT the synthetic devEmail (e.g. a real gmail). Using
    // devEmail for session minting made Strategy B's generateLink CREATE a brand-new
    // synthetic-email user and mint a session for THAT empty user — the "app asks for
    // all my data again as if I never registered" bug. Start from the address the first
    // lookup returned (an existing account), and fall back to devEmail only without one
    // (a new account, or a phone-only user, where email === devEmail): if this second
    // lookup fails, an account with a real address still gets its own magic link.
    let authEmail = accountEmail ?? devEmail;
    try {
      const { data: u } = await supabase.auth.admin.getUserById(userId);
      if (u?.user?.email) authEmail = u.user.email;
    } catch (e) {
      console.warn('getUserById(email) failed, using devEmail:', e instanceof Error ? e.message : String(e));
    }

    // A password the person chose (a team invitation code, the panel's password reset,
    // set-password-after-otp) is marked in users.password_set_at. Strategy A writes the
    // derived password whenever its sign-in fails, so with the mark, or when it cannot be
    // read, the session comes from the magic link only: no password written, no session closed.
    let keepPassword = true;
    try {
      const { data: mark, error: markErr } = await supabase
        .from('users')
        .select('password_set_at')
        .eq('id', userId)
        .maybeSingle();
      if (markErr) console.error('password_set_at read failed, using the magic link:', markErr.message);
      else keepPassword = Boolean((mark as { password_set_at?: string | null } | null)?.password_set_at);
    } catch (e) {
      console.error('password_set_at read threw, using the magic link:', e instanceof Error ? e.message : String(e));
    }

    // Strategy A — stable-password grant (NEVER log/return the password).
    // Sign in with the deterministic per-user password. On the happy path this does
    // NOT write the password, so it does NOT revoke the user's other sessions → the
    // client and driver apps keep their sessions in parallel. We only write the
    // password when the sign-in fails (existing user whose password isn't the
    // deterministic value yet, e.g. first login after this deploy or a secret
    // rotation). That "heal" write happens once, then every later login is write-free.
    if (!keepPassword) {
      try {
        const stablePassword = await deriveStablePassword(userId);
        let { data: pwData, error: pwErr } = await supabase.auth.signInWithPassword({
          email: authEmail,
          password: stablePassword,
        });
        if (pwErr) {
          const { error: pwSetErr } = await supabase.auth.admin.updateUserById(userId, { password: stablePassword });
          if (pwSetErr) {
            console.error('updateUserById(password) failed:', pwSetErr.message);
          } else {
            ({ data: pwData, error: pwErr } = await supabase.auth.signInWithPassword({
              email: authEmail,
              password: stablePassword,
            }));
            if (pwErr) console.error('signInWithPassword (post-heal) failed:', pwErr.message);
          }
        }
        if (pwData?.session) {
          session = {
            access_token: pwData.session.access_token,
            refresh_token: pwData.session.refresh_token,
            expires_in: pwData.session.expires_in,
            user: pwData.session.user,
          };
        }
      } catch (e) {
        console.error('password-grant strategy threw:', e instanceof Error ? e.message : String(e));
      }
    }

    // Strategy B — magic-link hashed_token (fallback; PKCE-correct)
    if (!session) {
      try {
        const { data: linkData, error: linkError } = await supabase.auth.admin.generateLink({
          type: 'magiclink',
          email: authEmail,
        });
        const hashedToken = linkData?.properties?.hashed_token;
        if (linkError) {
          console.error('generateLink failed:', linkError.message);
        } else if (!hashedToken) {
          console.error('generateLink returned no hashed_token');
        } else {
          const { data: verifyData, error: verifyError } = await supabase.auth.verifyOtp({
            token_hash: hashedToken,
            type: 'magiclink',
          });
          if (verifyError) {
            console.error('verifyOtp(magiclink) failed:', verifyError.message);
          } else if (verifyData?.session) {
            session = {
              access_token: verifyData.session.access_token,
              refresh_token: verifyData.session.refresh_token,
              expires_in: verifyData.session.expires_in,
              user: verifyData.session.user,
            };
          }
        }
      } catch (e) {
        console.error('magic-link strategy threw:', e instanceof Error ? e.message : String(e));
      }
    }

    if (!session) {
      return new Response(
        JSON.stringify({ error: 'Failed to create session' }),
        { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
      );
    }

    // The session is minted by EMAIL, so it must belong to the account this
    // phone resolved to. If that account's email is held by another account
    // (or the magic-link path created a new user for it), refuse instead of
    // handing the caller a session for someone else.
    const sessionUserId = (session.user as { id?: string } | null)?.id;
    if (sessionUserId !== userId) {
      console.error(`verify-otp: session minted for ${sessionUserId ?? 'unknown'} instead of ${userId}; refusing`);
      return new Response(
        JSON.stringify({
          error: 'This number is linked to another account. Contact support.',
          reason: 'account_conflict',
        }),
        { status: 409, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
      );
    }

    console.log('Session minted for user', userId);
    return new Response(
      JSON.stringify({ success: true, session }),
      { status: 200, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    console.error('verify-otp error:', err);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
    );
  }
});

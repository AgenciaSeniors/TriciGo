import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { rateLimit, rateLimitResponse, refundRateLimit, type RateLimitSource } from '../_shared/rate-limiter.ts';
import { resolveDemoOtp } from '../_shared/demo-otp.ts';
import { SMS_PROVIDERS, loadSmsRoutingState, sendSms, smsChainFor, type SmsProvider } from '../_shared/sms.ts';
import {
  CLAIM_TIMEOUT_MS,
  OTP_TTL_SECONDS,
  claimRepeat,
  countSmsEvent,
  extraSubmissionGuaranteeOn,
  fallbackClaimGate,
  finishRepeat,
  foreignBudgetExempt,
  inBackground,
  loadOtpAttempts,
  onlyAfterDefiniteRefusal,
  planResend,
  readResendSwitches,
  recoverAfterD7Failure,
  withTimeout,
} from '../_shared/sms-otp-resend.ts';
import { D7_RECOVERABLE_STATUSES, isMissingRpc } from '../_shared/sms-receipts.ts';
import { getServiceKey } from '../_shared/service-key.ts';
import { configFlag } from '../_shared/fx-sync-outcome.ts';
import {
  OTP_DAY_MS,
  OTP_FOREIGN_DAILY_MAX,
  OTP_FOREIGN_KEY,
  OTP_FOREIGN_WINDOW_MS,
  OTP_PHONE_WINDOW_MAX,
  OTP_PHONE_WINDOW_MS,
  OTP_REPEAT_ATTEMPTS_BELOW,
  OTP_RESEND_COOLDOWN_MS,
  OTP_SEND_DAILY_MAX,
  OTP_SEND_LOCK_WINDOW_MS,
  OTP_TTL_MS,
  canRepeatCode,
  generateOtpCode,
  isWithinResendCooldown,
  otpSendDayKey,
  otpSendLockKey,
  otpSmsText,
} from '../_shared/otp-budget.ts';

// ── OTP send rate limits ──────────────────────────────────────────────
// Two tumbling-window budgets gate every send. Tuned for Cuba (2026-07-10):
//
// Per-phone caps SMS-spam of ONE victim number. 3 per 10 minutes since
// 2026-11-26 (it was 6): of 560 successful phone signups, 506 needed one SMS and
// only 9 needed more than 3, and a backtest on real sends showed the 60 s
// cooldown plus 3 per 10 minutes would have avoided 10 % of sends in a normal
// month and 28 % on the night D7 ran out of credit. Requests held back by the
// cooldown take no per-phone token.
//
// Per-IP is an aggregate cap. The old 5/10min was hostile to ETECSA's
// carrier-grade NAT, where many unrelated subscribers share one public IP —
// 5 requests from ANY of them in 10min locked out everyone else on that IP
// (verified: ETECSA IPs hit 2× the cap). Raised to 30/10min: CGNAT-friendly
// while still bounding a single-IP flood (per-phone still caps each victim).
//
// Failed sends are REFUNDED (see refundOtpBudget) so provider failures don't
// consume a user's budget — the tokens throttle delivered SMS, not failures.
const IP_MAX = 30;
const IP_WINDOW_MS = 10 * 60 * 1000;
const PHONE_MAX = OTP_PHONE_WINDOW_MAX;
const PHONE_WINDOW_MS = OTP_PHONE_WINDOW_MS;

// Codes to numbers outside Cuba share ONE daily budget across all callers.
// The per-phone limit doesn't bound cost there (an attacker rotates numbers)
// and the per-IP limit only slows one address, so without this the endpoint
// would send unlimited paid international SMS (premium-number "SMS pumping").
// Measured 2026-10-06: 1,390 SMS to +53 and 1 abroad in 90 days, so 20 a day
// leaves room for every real foreign login. Raise it here if that changes.
const FOREIGN_DAILY_MAX = OTP_FOREIGN_DAILY_MAX;
const FOREIGN_WINDOW_MS = OTP_FOREIGN_WINDOW_MS;
const FOREIGN_KEY = OTP_FOREIGN_KEY;

// ── Pause switch ──────────────────────────────────────────────────────
// platform_config.sms_otp_paused = true stops every login-code SMS without a
// deploy (2026-11-26: after a D7 top-up, codes were marked delivered but most
// did not arrive, so each one was money spent on nothing). While paused this
// function sends nothing, writes no code and answers 503 with reason
// 'sms_paused'. The store-review demo numbers keep working (they send no SMS).
// A read error counts as "not paused": a broken switch must not stop logins.
// Only this function reads it: SOS, trusted-contact and bulk SMS keep sending.
const SMS_OTP_PAUSED_KEY = 'sms_otp_paused';

type ServiceClient = SupabaseClient;

async function smsOtpPaused(supabase: ServiceClient): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('platform_config')
      .select('value')
      .eq('key', SMS_OTP_PAUSED_KEY)
      .maybeSingle();
    if (error) {
      console.warn('[send-sms-otp] could not read sms_otp_paused, sending:', error.message);
      return false;
    }
    return configFlag((data as { value?: unknown } | null)?.value, false);
  } catch (e) {
    console.warn('[send-sms-otp] could not read sms_otp_paused, sending:', e instanceof Error ? e.message : String(e));
    return false;
  }
}

interface ActiveCode {
  id: string;
  code: string;
  attempts: number;
  created_at: string;
  expires_at: string;
  /** 00786 (TG-152). Absent before the migration. */
  last_dispatch_at?: string | null;
  dispatch_tracked?: boolean;
  repeat_claimed_at?: string | null;
}

// A column 00786 adds is not there yet (42703 from Postgres, PGRST204 from PostgREST's cache).
const isMissingColumn = (error: { code?: string } | null | undefined) =>
  !!error && (error.code === '42703' || error.code === 'PGRST204');

// The code verify_cuba_otp would check now: newest unverified, unexpired row.
// Any error → null, so the cooldown lets the send through and a new code is issued.
async function latestActiveCode(supabase: ServiceClient, phone: string): Promise<ActiveCode | null> {
  const read = (columns: string) => supabase
    .from('otp_codes')
    .select(columns)
    .eq('phone', phone)
    .is('verified_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  try {
    let { data, error } = await read('id, code, attempts, created_at, expires_at, last_dispatch_at, dispatch_tracked, repeat_claimed_at');
    if (isMissingColumn(error)) ({ data, error } = await read('id, code, attempts, created_at, expires_at'));
    if (error) {
      console.warn('[send-sms-otp] could not read the current code, sending:', error.message);
      return null;
    }
    return (data as unknown as ActiveCode | null) ?? null;
  } catch (e) {
    console.warn('[send-sms-otp] could not read the current code, sending:', e instanceof Error ? e.message : String(e));
    return null;
  }
}

/**
 * A new code. `viaIssue` (a TG-152 switch is on) goes through sms_otp_issue (00786: under the
 * per-phone lock, tracked, optionally expiring every previous active code at once), bounded by
 * CLAIM_TIMEOUT_MS. Otherwise, and whenever that call is missing or uncertain (an error, a throw,
 * no answer in time), the merge-base direct insert, UNTRACKED (cross-review R1/R2 of PR #1552):
 * the first SMS never depends on the new function, and an untracked row never gives a later claim
 * an allowance its unclaimed fallback may already have used.
 *
 * One consumable issuance (cross-review round 2, R2): the row id is chosen here, once, and both
 * the function and the degraded insert use it, so the primary key keeps one row whichever commits
 * first. A late function finds the id taken, fails with 23505 and rolls back whole (its expire of
 * the previous codes included). A degraded insert that finds the id taken (the function committed
 * but its answer was lost) uses that row: it is the function's, so it is TRACKED, and the first
 * send's move to its second provider goes through the R5 claim gate, which spends the code's one
 * extra submission before the fallback; no later claim can count on an allowance already used.
 * A degraded replacement (expirePrevious) expires every other active unverified code of the
 * number itself, before the insert, so the old code never verifies once the new one is used.
 */
async function issueCode(
  supabase: ServiceClient,
  phone: string,
  code: string,
  expirePrevious: boolean,
  viaIssue: boolean,
): Promise<{ id: string | null; tracked: boolean; dispatchColumn: boolean } | { error: unknown }> {
  const id = crypto.randomUUID();
  if (viaIssue) {
    try {
      const answer = await withTimeout(supabase.rpc('sms_otp_issue', {
        p_phone: phone,
        p_code: code,
        p_ttl_seconds: OTP_TTL_SECONDS,
        p_expire_previous: expirePrevious,
        p_id: id,
      }) as PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>, CLAIM_TIMEOUT_MS);
      const issuedId = answer === 'late' ? undefined : (answer.data as { id?: unknown } | null)?.id;
      if (answer !== 'late' && !answer.error && issuedId === id) {
        return { id, tracked: true, dispatchColumn: true };
      }
      if (answer === 'late' || !isMissingRpc(answer.error)) countSmsEvent('issue_uncertain');
    } catch {
      countSmsEvent('issue_uncertain');
    }
  }
  const nowIso = new Date().toISOString();
  if (expirePrevious) {
    // Before the insert: a failure here leaves the previous code as it was and sends nothing.
    // The function's row, if it already committed, carries `id` and is left alone.
    const { error } = await supabase.from('otp_codes')
      .update({ expires_at: nowIso })
      .eq('phone', phone)
      .is('verified_at', null)
      .gt('expires_at', nowIso)
      .neq('id', id);
    if (error) return { error };
  }
  const row = { id, phone, code, expires_at: new Date(Date.now() + OTP_TTL_MS).toISOString() };
  let ins = await supabase.from('otp_codes').insert({ ...row, last_dispatch_at: nowIso }).select('id').single();
  let dispatchColumn = true;
  if (isMissingColumn(ins.error)) {
    ins = await supabase.from('otp_codes').insert(row).select('id').single();
    dispatchColumn = false;
  }
  if (ins.error) {
    // Only sms_otp_issue, called above with this same id, can have taken it.
    if (viaIssue && (ins.error as { code?: string }).code === '23505') {
      countSmsEvent('issue_committed_late');
      return { id, tracked: true, dispatchColumn: true };
    }
    return { error: ins.error };
  }
  return { id, tracked: false, dispatchColumn };
}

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

// Normalize a phone to E.164, applying Cuban ETECSA rules for local inputs.
// Mirrors @tricigo/utils normalizeCubanPhone / _normalize_cuban_phone (00487)
// — kept inline because Deno Edge Functions can't import @tricigo/utils.
// A number with "+" brings its country code, so it is never read as a local one:
// "+500 51234" (Falkland Islands) was texted as the Cuban mobile +53 5005 1234.
function normalizePhone(raw: string): string {
  const cleaned = raw.replace(/[\s\-().]/g, '');
  if (cleaned.startsWith('+')) return cleaned;
  const digits = cleaned.replace(/\D/g, '');
  // Bare Cuban local mobile: 8 digits starting with 5 (legacy) or 6 (new 63/64)
  if (/^[56]\d{7}$/.test(digits)) return `+53${digits}`;
  // Cuban country code without +: 53 + 8-digit subscriber number
  if (/^53\d{8}$/.test(digits)) return `+${digits}`;
  // Otherwise treat as already-international E.164; just add the +
  return `+${cleaned}`;
}

// Every phone follows one flow: generate a 6-digit code, store it in
// otp_codes, and text it through _shared/sms.ts (the providers come from
// platform_config.sms_routes: D7 and Digits Cloud since TG-37 delivery 2). Twilio
// Verify + Meta WhatsApp fallback were removed 2026-06-07. verify-otp
// validates against otp_codes (verify_cuba_otp RPC) for every phone.
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }

  try {
    // Every token this request takes, and where the limiter counted it. A give-back
    // goes to the same place: when check_rate_limit fails the limiter counts in this
    // isolate's memory, and a give-back sent to the database there freed nothing (the
    // send lock then held every retry back for 60 s with a "sent" 200 and no SMS).
    const took = new Map<string, RateLimitSource>();
    const take = async (key: string, max: number, windowMs: number) => {
      const r = await rateLimit(key, max, windowMs);
      took.set(key, r.source);
      return r;
    };
    const giveBack = (key: string, windowMs: number) => refundRateLimit(key, windowMs, took.get(key));

    // Per-IP rate limit (see IP_MAX above). CGNAT-tolerant.
    const clientIP = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    const rl = await take(`send-sms-otp:${clientIP}`, IP_MAX, IP_WINDOW_MS);
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterMs, getCorsHeaders(req));

    const { phone } = await req.json();

    if (!phone || typeof phone !== 'string') {
      return new Response(
        JSON.stringify({ error: 'Phone number is required' }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
      );
    }

    // Normalize to E.164. For Cuban destinations apply the canonical ETECSA
    // normalization (mirrors @tricigo/utils normalizeCubanPhone /
    // _normalize_cuban_phone — can't import @tricigo/utils into Deno) so a bare
    // 8-digit local number can't be mis-routed to the wrong country code
    // (e.g. "51234567" → "+51234567" = Peru instead of "+5351234567" = Cuba).
    const normalizedPhone = normalizePhone(phone);

    // BUG-086: Validate E.164 phone format
    const e164Regex = /^\+[1-9]\d{6,14}$/;
    if (!e164Regex.test(normalizedPhone)) {
      return new Response(
        JSON.stringify({ error: 'Invalid phone format. Use E.164.' }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
      );
    }

    // Cuba guard: any +53 destination must be a valid ETECSA mobile (5/6 + 7
    // digits). Blocks malformed +53 numbers and landlines from silently
    // consuming a code + burning provider cost on an undeliverable send.
    // International numbers (+55 Brazil, etc.) skip this and pass on E.164 alone.
    if (normalizedPhone.startsWith('+53') && !/^\+53[56]\d{7}$/.test(normalizedPhone)) {
      return new Response(
        JSON.stringify({ error: 'Invalid Cuban phone. Use +53 5XXXXXXX or +53 6XXXXXXX.' }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
      );
    }

    // A number from abroad with 8 digits that start with 5 or 6 (Falkland Islands,
    // Cook Islands, Tuvalu) gets no code. GoTrue stores it without "+", and
    // _normalize_cuban_phone and find_user_by_phone would then take it for the Cuban
    // mobile +53 and those digits: someone else's number (TG-130).
    if (/^\+[56]\d{7}$/.test(normalizedPhone)) {
      return new Response(
        JSON.stringify({ error: 'Numbers of this length are not supported.' }),
        { status: 400, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
      );
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      getServiceKey(),
    );

    // ── Store-review demo account: seed a fixed code, skip real SMS ──
    // Env-gated: resolveDemoOtp returns null unless DEMO_PHONE + DEMO_OTP_CODE
    // are both set and the phone matches, so this path is inert in normal use.
    //
    // ORDER IS LOAD-BEARING: this sits ABOVE the per-phone rate limit on
    // purpose. Do not move it back down.
    //
    // The demo accounts used to be subject to PHONE_MAX sends per
    // PHONE_WINDOW_MS like any other number, so a reviewer — or Firebase Test
    // Lab, which retries automatically and in parallel — could trip it and get
    // locked out for ten minutes behind a generic "too many requests". A
    // blocked reviewer is a rejected submission. Production `rate_limits` shows
    // windows with 19, 16, 10 and 9 sends against the demo phone, all well past
    // PHONE_MAX, so this was not hypothetical.
    //
    // Exempting them costs nothing: this branch sends no SMS (no provider
    // spend, no D7 quota) and only rewrites a single row with a FIXED code, for
    // the two numbers in the DEMO_PHONE allowlist. The per-IP limit above still
    // applies, so the endpoint keeps a backstop against anyone hammering it.
    const demoCode = resolveDemoOtp(
      normalizedPhone,
      Deno.env.get('DEMO_PHONE'),
      Deno.env.get('DEMO_OTP_CODE'),
    );
    if (demoCode) {
      // Keep at most one live code for the demo phone — clear any prior
      // unverified row so the fixed code can't accumulate concurrent rows.
      await supabase.from('otp_codes')
        .delete()
        .eq('phone', normalizedPhone)
        .is('verified_at', null);
      const { error: demoInsertError } = await supabase.from('otp_codes').insert({
        phone: normalizedPhone,
        code: demoCode,
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      });
      if (demoInsertError) {
        console.error('Failed to store demo OTP:', demoInsertError.message, demoInsertError.code);
        return new Response(
          JSON.stringify({ error: 'Failed to generate verification code' }),
          { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
        );
      }
      // Response is byte-identical to a normal D7 send so the bypass is
      // not observable to clients (no demo-account enumeration oracle).
      console.log('Demo OTP seeded for Play review account');
      return new Response(
        JSON.stringify({ success: true, message: 'Verification sent via SMS', provider: 'd7' }),
        { status: 200, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
      );
    }

    // ── Pause switch (see SMS_OTP_PAUSED_KEY). Below the demo branch so store
    // review keeps working, and above every per-number budget so a paused
    // request takes none: the per-IP token is the only one taken, and it goes
    // back. No send-sms-otp:phone: row is written, so the SMS watchdog (00556)
    // sees no failed sends while paused and does not report an outage.
    if (await smsOtpPaused(supabase)) {
      await giveBack(`send-sms-otp:${clientIP}`, IP_WINDOW_MS);
      console.warn('[send-sms-otp] paused by platform_config.sms_otp_paused: no SMS sent');
      return new Response(
        JSON.stringify({ success: false, error: 'Login codes by SMS are paused', reason: 'sms_paused' }),
        { status: 503, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
      );
    }

    // ── Resend cooldown (see _shared/otp-budget.ts). A number texted less than
    // 60 s ago gets the same 200 a send gets, and no SMS. Above every
    // per-number budget, so a held-back request takes none of them and adds no
    // send-sms-otp:phone: row (the watchdog reads each row as a real send).
    const sentResponse = () => new Response(
      JSON.stringify({ success: true, message: 'Verification sent via SMS', provider: 'd7' }),
      { status: 200, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
    );
    const current = await latestActiveCode(supabase, normalizedPhone);
    if (current && isWithinResendCooldown(current, Date.now())) {
      console.log(`[send-sms-otp] held back: number texted less than ${OTP_RESEND_COOLDOWN_MS / 1000} s ago`);
      return sentResponse();
    }
    // Requests that arrive together all pass the read above; the lock lets one
    // through. A held-back request gives its own increment back, so a lock held
    // by a send that later fails drops to 0 when that send gives it back.
    const lockKey = otpSendLockKey(normalizedPhone);
    const lock = await take(lockKey, 1, OTP_SEND_LOCK_WINDOW_MS);
    if (!lock.allowed) {
      await giveBack(lockKey, OTP_SEND_LOCK_WINDOW_MS);
      console.log('[send-sms-otp] held back: another send for this number is in progress');
      return sentResponse();
    }
    const releaseLock = () => giveBack(lockKey, OTP_SEND_LOCK_WINDOW_MS);

    // Refund both budgets when a send fails downstream (provider reject /
    // misconfig / DB error) so a user who never received a code isn't locked
    // out of retrying. Windows MUST match the rateLimit() calls above/below.
    const isForeign = !normalizedPhone.startsWith('+53');
    let foreignCapped = isForeign; // narrowed below, before any refund can run
    const refundOtpBudget = async () => {
      await giveBack(`send-sms-otp:phone:${normalizedPhone}`, PHONE_WINDOW_MS);
      await giveBack(otpSendDayKey(normalizedPhone), OTP_DAY_MS);
      await giveBack(`send-sms-otp:${clientIP}`, IP_WINDOW_MS);
      if (foreignCapped) await giveBack(FOREIGN_KEY, FOREIGN_WINDOW_MS);
      await releaseLock();
    };

    // BUG-186: per-phone rate limit. Caps OTP-spam of one victim number
    // (an attacker rotating IPs). See PHONE_MAX above.
    const rlPhone = await take(`send-sms-otp:phone:${normalizedPhone}`, PHONE_MAX, PHONE_WINDOW_MS);
    if (!rlPhone.allowed) {
      await releaseLock();
      return rateLimitResponse(rlPhone.retryAfterMs, getCorsHeaders(req));
    }

    // And a day cap per number (see _shared/otp-budget.ts): the 10-minute bucket
    // alone let one number receive 864 codes a day, and every code is 5 more
    // guesses at it. This send goes out on no SMS, so give back the 10-minute token.
    const rlPhoneDay = await take(otpSendDayKey(normalizedPhone), OTP_SEND_DAILY_MAX, OTP_DAY_MS);
    if (!rlPhoneDay.allowed) {
      await giveBack(`send-sms-otp:phone:${normalizedPhone}`, PHONE_WINDOW_MS);
      await releaseLock();
      return rateLimitResponse(rlPhoneDay.retryAfterMs, getCorsHeaders(req));
    }

    // Numbers an account already holds CONFIRMED skip the shared foreign
    // budget (still bound by the per-phone and per-IP limits): pumping bots use
    // fresh premium numbers, and a flood of them must not lock real users
    // abroad out of logging in. Confirmed, because GoTrue's open phone signup
    // can leave an account with any number unconfirmed. Any lookup error
    // counts as "no account" (fail closed).
    // The same decision the automatic recovery uses (foreignBudgetExempt, cross-review R4).
    if (isForeign) foreignCapped = !(await foreignBudgetExempt(supabase, normalizedPhone));
    if (foreignCapped) {
      const rlForeign = await take(FOREIGN_KEY, FOREIGN_DAILY_MAX, FOREIGN_WINDOW_MS);
      if (!rlForeign.allowed) {
        console.warn('[send-sms-otp] daily budget for foreign numbers used up');
        // This send went out on no SMS, so give back the per-phone tokens it took.
        await giveBack(`send-sms-otp:phone:${normalizedPhone}`, PHONE_WINDOW_MS);
        await giveBack(otpSendDayKey(normalizedPhone), OTP_DAY_MS);
        await releaseLock();
        // The same 429 as the other limits plus `reason`, so the app can say it is the day's
        // cap for other countries and not this number's (isForeignCodesUsedUp in @tricigo/api).
        const retryAfterSec = Math.ceil(rlForeign.retryAfterMs / 1000);
        return new Response(
          JSON.stringify({ error: 'Too many requests. Try again later.', reason: 'foreign_daily_cap', retryAfterSec }),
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
    }

    const json = (status: number, body: Record<string, unknown>) => new Response(
      JSON.stringify(body),
      { status, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
    );
    const notConfigured = async () => {
      console.error('[send-sms-otp] no SMS provider of this number is configured');
      await refundOtpBudget();
      return json(503, { error: 'SMS service not configured' });
    };
    // After an acceptance, a D7 receipt that arrived first may already say the message failed
    // (the sender bound it, plan A.4): the same recovery decision runs from this side.
    const recoverFromEarlyReceipts = (otpId: string | null, attempts: { provider: string; requestId?: string; tracking?: { result: string; status?: string } }[]) => {
      if (!otpId) return;
      for (const a of attempts) {
        if (a.provider === 'd7' && a.requestId && a.tracking?.result === 'bound'
          && (D7_RECOVERABLE_STATUSES as readonly string[]).includes(a.tracking.status ?? '')) {
          inBackground(recoverAfterD7Failure(supabase, { requestId: a.requestId, otpId, status: a.tracking.status! }));
        }
      }
    };

    // ── Manual resend routing (TG-152, R2). Off: today's behaviour below. ──
    // On, a request outside the cooldown for a number with an active code either repeats that
    // code through the resend route (it takes the code's one extra submission) or, when the
    // allowance is spent or the code can no longer be repeated, issues a new code and expires
    // the old one at once. A +536 number goes through Digits only (planResend).
    // All three switches off: the merge-base path below, with no new call on it (R1/R2).
    const switches = await readResendSwitches(supabase);
    const guaranteeOn = extraSubmissionGuaranteeOn(switches);
    const manualResend = async (code: ActiveCode): Promise<Response | null> => {
      const state = await loadSmsRoutingState(supabase, Object.keys(SMS_PROVIDERS));
      const history = await loadOtpAttempts(supabase, code.id);
      const plan = planResend(normalizedPhone, state, history);
      if (plan.kind === 'not_configured') return await notConfigured();
      if (plan.kind === 'unavailable') {
        // R1: nothing spent. The claim was not taken; the budgets and the lock go back.
        countSmsEvent('manual_resend_unavailable');
        await refundOtpBudget();
        return json(503, { success: false, error: 'SMS provider unavailable', reason: 'unavailable' });
      }
      const canClaim = code.dispatch_tracked === true && !code.repeat_claimed_at && canRepeatCode(code, Date.now());
      if (canClaim) {
        const claim = await claimRepeat(supabase, {
          otpId: code.id,
          phone: normalizedPhone,
          reason: 'manual',
          target: plan.chain[0].name,
          observedDispatchAt: code.last_dispatch_at ?? null,
          checkOnly: false,
        });
        if (!claim) {
          // Uncertain (an error, or no answer in time; it may still commit). Send today's way
          // rather than block: null = the merge-base repeat below, the same code through the
          // normal chain, no new issuance. A committed claim keeps the code from any automatic
          // recovery, so this adds at most the resend the user asked for.
          countSmsEvent('manual_claim_unreadable');
          return null;
        }
        if (claim.status !== 'claimed' || !claim.code) {
          // A lost race (another request, an automatic recovery or a verification got there
          // first). Never turned into a new code: the held-back answer, nothing spent here.
          countSmsEvent(`manual_claim_${claim.status}`);
          await refundOtpBudget();
          return sentResponse();
        }
        const result = await sendSms(
          { phone: normalizedPhone, body: otpSmsText(claim.code), code: claim.code, eventType: 'otp' },
          { db: supabase, chain: plan.chain, advance: onlyAfterDefiniteRefusal, tracking: { otpId: code.id, kinds: ['manual_repeat'] } },
        );
        await finishRepeat(supabase, code.id, claim, result);
        if (!result.ok) {
          console.error('[send-sms-otp] the resend was not accepted:', JSON.stringify(result.attempts.map((a) => ({ p: a.provider, s: a.status }))));
          await refundOtpBudget();
          return json(502, { success: false, error: 'SMS provider failed' });
        }
        recoverFromEarlyReceipts(code.id, result.attempts);
        return sentResponse();
      }
      // A new code on the resend route; the previous code stops working now (sms_otp_issue, or
      // the degraded insert, which expires the previous codes itself, see issueCode).
      const freshCode = generateOtpCode();
      const issued = await issueCode(supabase, normalizedPhone, freshCode, true, true);
      if ('error' in issued) {
        console.error('Failed to store OTP:', (issued.error as { code?: string })?.code ?? 'error');
        await refundOtpBudget();
        return json(500, { error: 'Failed to generate verification code' });
      }
      const result = await sendSms(
        { phone: normalizedPhone, body: otpSmsText(freshCode), code: freshCode, eventType: 'otp' },
        {
          db: supabase,
          chain: plan.chain,
          ...(issued.id ? { tracking: { otpId: issued.id, kinds: ['first', 'fallback'] as const } } : {}),
          advance: issued.id && issued.tracked
            ? fallbackClaimGate(supabase, issued.id, normalizedPhone, true)
            : onlyAfterDefiniteRefusal,
        },
      );
      if (!result.ok) {
        console.error('[send-sms-otp] the new code was not accepted:', JSON.stringify(result.attempts.map((a) => ({ p: a.provider, s: a.status }))));
        await refundOtpBudget();
        return json(502, { success: false, error: 'SMS provider failed' });
      }
      recoverFromEarlyReceipts(issued.id, result.attempts);
      return sentResponse();
    };

    // ── Manual resend routing (TG-152, R2). Off: today's behaviour below. ──
    // On, a request outside the cooldown for a number with an active code either repeats that
    // code through the resend route (it takes the code's one extra submission) or, when the
    // allowance is spent or the code can no longer be repeated, issues a new code and expires
    // the old one at once. A +536 number goes through Digits only (planResend).
    if (current && switches.manual) {
      const answered = await manualResend(current);
      if (answered) return answered;
    }

    // ── The providers for this number (_shared/sms.ts, platform_config.sms_routes) ──
    const smsChain = await smsChainFor(normalizedPhone, { db: supabase });
    if (!smsChain.some((p: SmsProvider) => p.configured())) return await notConfigured();

    // ── Which code to text. verify-otp reads otp_codes via verify_cuba_otp. ──
    // A resend while the current code is valid repeats it (see canRepeatCode):
    // the same row, its attempts untouched, its expiry restarted so the SMS's
    // "vence en 10 min" holds. The update only lands on a row that is still
    // unverified with at least two attempts left (a check that lands while the SMS is out
    // spends one); otherwise a new code is issued, as before.
    // Every path sets expires_at = now + OTP_TTL_MS and last_dispatch_at = now (00786), which
    // is how the cooldown knows when the number was last texted; `undoExpiry` puts them back
    // when no provider sends, so a failed send starts no cooldown. PostgREST answers a failed
    // update with { error } instead of throwing, so undoExpiry throws it: a rollback that fails
    // is logged, and the retry may then be held back for the 60 s cooldown.
    // With the manual-resend switch off, or a manual claim that could not be read, this repeat
    // neither reads nor spends the code's extra-submission claim (R2), as today.
    const newExpiry = new Date(Date.now() + OTP_TTL_MS).toISOString();
    const nowIso = new Date().toISOString();
    let code: string | null = null;
    let undoExpiry: (() => Promise<void>) | null = null;
    let otpId: string | null = null;
    let tracked = false;
    let repeated = false;

    if (current && canRepeatCode(current, Date.now())) {
      try {
        const repeat = (patch: Record<string, unknown>) => supabase
          .from('otp_codes')
          .update(patch)
          .eq('id', current.id)
          .is('verified_at', null)
          .lt('attempts', OTP_REPEAT_ATTEMPTS_BELOW)
          .select('id');
        let { data: rows, error: repeatError } = await repeat({ expires_at: newExpiry, last_dispatch_at: nowIso });
        let hasDispatchColumn = true;
        if (isMissingColumn(repeatError)) {
          ({ data: rows, error: repeatError } = await repeat({ expires_at: newExpiry }));
          hasDispatchColumn = false;
        }
        if (repeatError) {
          console.warn('[send-sms-otp] could not repeat the current code, issuing a new one:', repeatError.message);
        } else if (Array.isArray(rows) && rows.length === 1) {
          code = current.code;
          otpId = current.id;
          repeated = true;
          const previousExpiry = current.expires_at;
          const previousDispatch = current.last_dispatch_at ?? null;
          undoExpiry = async () => {
            const { error } = await supabase.from('otp_codes')
              .update(hasDispatchColumn ? { expires_at: previousExpiry, last_dispatch_at: previousDispatch } : { expires_at: previousExpiry })
              .eq('id', current.id);
            if (error) throw new Error(error.message);
          };
        }
      } catch (e) {
        console.warn('[send-sms-otp] could not repeat the current code, issuing a new one:', e instanceof Error ? e.message : String(e));
      }
    }

    if (code === null) {
      code = generateOtpCode();
      const issued = await issueCode(supabase, normalizedPhone, code, false, guaranteeOn);
      if ('error' in issued) {
        console.error('Failed to store OTP:', issued.error);
        await refundOtpBudget();
        return json(500, { error: 'Failed to generate verification code' });
      }
      otpId = issued.id;
      tracked = issued.tracked;
      const dispatchColumn = issued.dispatchColumn;
      const insertedId = issued.id;
      // A code no provider sent stays valid (a provider may still deliver it late),
      // but its expiry moves to just outside the cooldown, so the retry sends.
      undoExpiry = insertedId
        ? async () => {
          const outsideCooldown = Date.now() + OTP_TTL_MS - OTP_RESEND_COOLDOWN_MS - 1000;
          const patch: Record<string, unknown> = { expires_at: new Date(outsideCooldown).toISOString() };
          if (dispatchColumn) patch.last_dispatch_at = new Date(outsideCooldown - OTP_TTL_MS).toISOString();
          const { error } = await supabase.from('otp_codes').update(patch).eq('id', insertedId);
          if (error) throw new Error(error.message);
        }
        : null;
    }

    // A new tracked code (only issued with a switch on): its move to the second provider spends
    // the code's one extra submission first (R5: a claim write that fails stops the fallback).
    // With every switch off, an untracked code, or a repeat, today's immediate fallback runs and
    // only what was accepted is linked (cross-review R1).
    const result = await sendSms(
      {
        phone: normalizedPhone,
        body: otpSmsText(code),
        code,
        eventType: 'otp',
      },
      {
        db: supabase,
        chain: smsChain,
        ...(otpId ? { tracking: { otpId, kinds: repeated ? ['manual_repeat'] as const : ['first', 'fallback'] as const } } : {}),
        ...(otpId && tracked && guaranteeOn && !repeated ? { advance: fallbackClaimGate(supabase, otpId, normalizedPhone) } : {}),
      },
    );

    if (!result.ok) {
      console.error('[send-sms-otp] no SMS provider accepted the code:', JSON.stringify(result.attempts));
      // No SMS went out → give the rate-limit tokens back so the user can retry,
      // and take the code out of the cooldown.
      try {
        await undoExpiry?.();
      } catch (e) {
        console.error('[send-sms-otp] could not undo the code expiry (the retry may be held back 60 s):', e instanceof Error ? e.message : String(e));
      }
      await refundOtpBudget();
      return json(502, { success: false, error: 'SMS provider failed' });
    }

    recoverFromEarlyReceipts(otpId, result.attempts);
    return sentResponse();
  } catch (err) {
    console.error('send-sms-otp error:', err);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
    );
  }
});

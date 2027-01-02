import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { rateLimit, rateLimitResponse, refundRateLimit, type RateLimitSource } from '../_shared/rate-limiter.ts';
import { resolveDemoOtp } from '../_shared/demo-otp.ts';
import { ROUTES_READ_TIMEOUT_MS, sendSms, smsChainFor } from '../_shared/sms.ts';
import { getServiceKey } from '../_shared/service-key.ts';
import { configFlag } from '../_shared/fx-sync-outcome.ts';
import {
  OTP_DAY_MS,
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
const PHONE_MAX = 3;
const PHONE_WINDOW_MS = 10 * 60 * 1000;

// Codes to numbers outside Cuba share ONE daily budget across all callers.
// The per-phone limit doesn't bound cost there (an attacker rotates numbers)
// and the per-IP limit only slows one address, so without this the endpoint
// would send unlimited paid international SMS (premium-number "SMS pumping").
// Measured 2026-10-06: 1,390 SMS to +53 and 1 abroad in 90 days, so 20 a day
// leaves room for every real foreign login. Raise it here if that changes.
const FOREIGN_DAILY_MAX = 20;
const FOREIGN_WINDOW_MS = 24 * 60 * 60 * 1000;
const FOREIGN_KEY = 'send-sms-otp:foreign:global';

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
  /** The provider that accepted the last SMS with this code (00881). Null or missing: not known. */
  sent_through?: string | null;
}

// The code verify_cuba_otp would check now: newest unverified, unexpired row.
// Any error → null, so the cooldown lets the send through and a new code is issued.
// Every column: before 00881 there is no sent_through, and naming it would be one of those errors.
async function latestActiveCode(supabase: ServiceClient, phone: string): Promise<ActiveCode | null> {
  try {
    const { data, error } = await supabase
      .from('otp_codes')
      .select('*')
      .eq('phone', phone)
      .is('verified_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      console.warn('[send-sms-otp] could not read the current code, sending:', error.message);
      return null;
    }
    return (data as ActiveCode | null) ?? null;
  } catch (e) {
    console.warn('[send-sms-otp] could not read the current code, sending:', e instanceof Error ? e.message : String(e));
    return null;
  }
}

// Writes down which provider accepted the code, next to the code (TG-152): the next resend goes
// through another one. Not read from sms_deliveries, where a notice or a campaign to the same number
// looks the same as a code once D7's receipt replaced its raw_dlr. The SMS already went out: a write
// that fails or is slow is logged, and the next resend goes by what was written before, if anything.
async function rememberProvider(supabase: ServiceClient, codeId: string, provider: string): Promise<void> {
  try {
    const { error } = await supabase
      .from('otp_codes')
      .update({ sent_through: provider })
      .eq('id', codeId)
      .abortSignal(AbortSignal.timeout(ROUTES_READ_TIMEOUT_MS));
    if (error) console.warn('[send-sms-otp] could not write down who sent the code:', error.message);
  } catch (e) {
    console.warn('[send-sms-otp] could not write down who sent the code:', e instanceof Error ? e.message : String(e));
  }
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
    if (isForeign) {
      try {
        const { data: owner } = await supabase.rpc('lookup_auth_user_by_contact', {
          p_email: null,
          p_phone: normalizedPhone,
        });
        if (typeof owner === 'string') {
          const { data: acct } = await supabase.auth.admin.getUserById(owner);
          foreignCapped = !acct?.user?.phone_confirmed_at;
        }
      } catch (e) {
        console.warn('[send-sms-otp] foreign owner lookup failed:', e instanceof Error ? e.message : String(e));
      }
    }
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

    // ── The providers for this number (_shared/sms.ts, platform_config.sms_routes) ──
    // A live code means that this is a resend: whoever asks again probably did not get the SMS, so
    // the provider that accepted it is tried after the others.
    const lastProvider = current?.sent_through ?? undefined;
    const smsChain = await smsChainFor(normalizedPhone, { db: supabase, lastProvider });
    if (lastProvider) {
      console.log(`[send-sms-otp] resend: the code went out through ${lastProvider}, now ${smsChain[0]?.name} goes first`);
    }
    if (!smsChain.some((p) => p.configured())) {
      console.error('[send-sms-otp] no SMS provider of this number is configured');
      await refundOtpBudget();
      return new Response(
        JSON.stringify({ error: 'SMS service not configured' }),
        { status: 503, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
      );
    }

    // ── Which code to text. verify-otp reads otp_codes via verify_cuba_otp. ──
    // A resend while the current code is valid repeats it (see canRepeatCode):
    // the same row, its attempts untouched, its expiry restarted so the SMS's
    // "vence en 10 min" holds. The update only lands on a row that is still
    // unverified with at least two attempts left (a check that lands while the SMS is out
    // spends one); otherwise a new code is issued, as before.
    // Every path sets expires_at = now + OTP_TTL_MS, which is how the cooldown
    // knows when the number was last texted; `undoExpiry` puts it back when no
    // provider sends, so a failed send starts no cooldown. PostgREST answers a failed
    // update with { error } instead of throwing, so undoExpiry throws it: a rollback
    // that fails is logged, and the retry may then be held back for the 60 s cooldown.
    const newExpiry = new Date(Date.now() + OTP_TTL_MS).toISOString();
    let code: string | null = null;
    let codeId: string | undefined;
    let undoExpiry: (() => Promise<void>) | null = null;

    if (current && canRepeatCode(current, Date.now())) {
      try {
        const { data: repeated, error: repeatError } = await supabase
          .from('otp_codes')
          .update({ expires_at: newExpiry })
          .eq('id', current.id)
          .is('verified_at', null)
          .lt('attempts', OTP_REPEAT_ATTEMPTS_BELOW)
          .select('id');
        if (repeatError) {
          console.warn('[send-sms-otp] could not repeat the current code, issuing a new one:', repeatError.message);
        } else if (Array.isArray(repeated) && repeated.length === 1) {
          code = current.code;
          codeId = current.id;
          const previousExpiry = current.expires_at;
          undoExpiry = async () => {
            const { error } = await supabase.from('otp_codes').update({ expires_at: previousExpiry }).eq('id', current.id);
            if (error) throw new Error(error.message);
          };
        }
      } catch (e) {
        console.warn('[send-sms-otp] could not repeat the current code, issuing a new one:', e instanceof Error ? e.message : String(e));
      }
    }

    if (code === null) {
      code = generateOtpCode();
      const { data: inserted, error: insertError } = await supabase.from('otp_codes').insert({
        phone: normalizedPhone,
        code,
        expires_at: newExpiry,
      }).select('id').single();

      if (insertError) {
        console.error('Failed to store OTP:', insertError);
        await refundOtpBudget();
        return new Response(
          JSON.stringify({ error: 'Failed to generate verification code' }),
          { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
        );
      }
      const insertedId = (inserted as { id?: string } | null)?.id;
      codeId = insertedId;
      // A code no provider sent stays valid (a provider may still deliver it late),
      // but its expiry moves to just outside the cooldown, so the retry sends.
      undoExpiry = insertedId
        ? async () => {
          const outsideCooldown = Date.now() + OTP_TTL_MS - OTP_RESEND_COOLDOWN_MS - 1000;
          const { error } = await supabase.from('otp_codes')
            .update({ expires_at: new Date(outsideCooldown).toISOString() })
            .eq('id', insertedId);
          if (error) throw new Error(error.message);
        }
        : null;
    }

    const result = await sendSms(
      {
        phone: normalizedPhone,
        body: `Tu código TriciGo es ${code}. Vence en 10 min. No lo compartas.`,
        code,
        eventType: 'otp',
      },
      { db: supabase, chain: smsChain },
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
      return new Response(
        JSON.stringify({ success: false, error: 'SMS provider failed' }),
        { status: 502, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
      );
    }

    if (codeId && result.provider) await rememberProvider(supabase, codeId, result.provider);
    return sentResponse();
  } catch (err) {
    console.error('send-sms-otp error:', err);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } },
    );
  }
});

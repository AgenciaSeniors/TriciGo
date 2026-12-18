// ============================================================
// One extra submission per login code (TG-152, TG-37 delivery 3, release A).
//
// Plan: docs/superpowers/plans/2026-12-18-TG-152-sms-receipts-and-resend.md. The authority is
// Postgres (00786): sms_otp_claim_repeat and sms_otp_claim_fallback take a per-phone transaction
// lock, lock the code row and consume the code's one extra submission atomically; only the winner
// gets the code back. This module decides WHICH provider a resend uses and runs the automatic
// recovery after a D7 failure receipt. It never sends without a claim, never sends twice for one
// claim and never logs a phone number, a code or a provider payload.
//
// Switches in platform_config, all off by default; unreadable or late means off:
//  - sms_otp_manual_resend_routing (R2): a manual resend prefers the other provider, a +536 resend
//    goes through Digits only, and a new code is issued once the allowance is spent. Off is
//    today's behaviour (send-sms-otp repeats the code through the normal chain).
//  - sms_otp_d7_recovery: a D7 insufficient_credit receipt recovers the code through Digits.
//  - sms_otp_d7_recovery_all_failures: also un_delivered, failed, expired and rejected.
// Enable the manual switch before any recovery switch, and disable it after them (plan, rollout).
// ============================================================
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { configFlag } from './fx-sync-outcome.ts';
import { resolveDemoOtp } from './demo-otp.ts';
import { rateLimit, refundRateLimit, type RateLimitSource } from './rate-limiter.ts';
import {
  OTP_DAY_MS,
  OTP_FOREIGN_DAILY_MAX,
  OTP_FOREIGN_KEY,
  OTP_FOREIGN_WINDOW_MS,
  OTP_PHONE_WINDOW_MAX,
  OTP_PHONE_WINDOW_MS,
  OTP_SEND_DAILY_MAX,
  OTP_TTL_MS,
  otpPhoneKey,
  otpSendDayKey,
  otpSmsText,
} from './otp-budget.ts';
import {
  SMS_PROVIDERS,
  digitsServes,
  isDefiniteRefusal,
  loadSmsRoutingState,
  resolveSmsChain,
  sendSms,
  type SmsAttempt,
  type SmsProvider,
  type SmsRoutingState,
  type SmsSendResult,
} from './sms.ts';
import { D7_RECOVERABLE_STATUSES, isMissingRpc } from './sms-receipts.ts';

export const MANUAL_RESEND_SWITCH = 'sms_otp_manual_resend_routing';
export const D7_RECOVERY_SWITCH = 'sms_otp_d7_recovery';
export const D7_RECOVERY_ALL_SWITCH = 'sms_otp_d7_recovery_all_failures';
export const SWITCH_READ_TIMEOUT_MS = 1500;
/** How long a claim write may take before it counts as failed (R5: fail closed). */
export const CLAIM_TIMEOUT_MS = 3000;
export const OTP_TTL_SECONDS = OTP_TTL_MS / 1000;

type Db = SupabaseClient;
type DbError = { code?: string; message?: string } | null | undefined;

/** Bounded reason counters: one line per event, a fixed name, never data. */
export function countSmsEvent(name: string): void {
  console.warn(`[sms-otp] count ${name}`);
}

/** Races `p` against `ms`. 'late' when it did not settle in time (it may still commit later). */
export async function withTimeout<T>(p: PromiseLike<T>, ms: number): Promise<T | 'late'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), ms);
  });
  try {
    return await Promise.race([Promise.resolve(p), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** A platform_config switch. Unreadable, late or missing: false. */
export async function readSwitch(db: Db, key: string, timeoutMs = SWITCH_READ_TIMEOUT_MS): Promise<boolean> {
  try {
    const answer = await withTimeout(
      db.from('platform_config').select('value').eq('key', key).maybeSingle() as PromiseLike<{ data: unknown; error: DbError }>,
      timeoutMs,
    );
    if (answer === 'late' || answer.error) return false;
    return configFlag((answer.data as { value?: unknown } | null)?.value, false);
  } catch {
    return false;
  }
}

export interface OtpAttemptRow {
  provider: string;
  status: string;
  sent_at: string | null;
}

export interface ResendSwitches {
  manual: boolean;
  recovery: boolean;
  recoveryAll: boolean;
}

/** The three TG-152 switches, read together (each bounded, unreadable or late = off). */
export async function readResendSwitches(db: Db): Promise<ResendSwitches> {
  const [manual, recovery, recoveryAll] = await Promise.all([
    readSwitch(db, MANUAL_RESEND_SWITCH),
    readSwitch(db, D7_RECOVERY_SWITCH),
    readSwitch(db, D7_RECOVERY_ALL_SWITCH),
  ]);
  return { manual, recovery, recoveryAll };
}

/**
 * Whether the one-extra-submission guarantee is in use: some switch that relies on a code's
 * allowance is on. Off, send-sms-otp is the merge-base path (cross-review R1/R2 of PR #1552):
 * the first code is a direct insert, never sms_otp_issue, and its fallback waits on no claim.
 */
export function extraSubmissionGuaranteeOn(sw: ResendSwitches): boolean {
  return sw.manual || sw.recovery || sw.recoveryAll;
}

/**
 * True when an account holds `phone` CONFIRMED, so the shared foreign budget does not apply
 * (send-sms-otp's rule since TG-130). Any lookup error or a late answer counts as "no account":
 * the conservative side, the budget is charged.
 */
export async function foreignBudgetExempt(db: Db, phone: string, timeoutMs = CLAIM_TIMEOUT_MS): Promise<boolean> {
  try {
    const answer = await withTimeout((async () => {
      const { data: owner, error } = await (db.rpc('lookup_auth_user_by_contact', { p_email: null, p_phone: phone }) as unknown as
        PromiseLike<{ data: unknown; error: DbError }>);
      if (error || typeof owner !== 'string') return false;
      const { data: acct } = await db.auth.admin.getUserById(owner);
      return !!acct?.user?.phone_confirmed_at;
    })(), timeoutMs);
    return answer === true;
  } catch (e) {
    console.warn('[sms-otp] foreign owner lookup failed:', e instanceof Error ? e.name : 'error');
    return false;
  }
}

/** The accepted attempts linked to a code (sms_deliveries.otp_id). Null when unreadable or late. */
export async function loadOtpAttempts(db: Db, otpId: string): Promise<OtpAttemptRow[] | null> {
  try {
    const answer = await withTimeout(db.from('sms_deliveries')
      .select('provider, status, sent_at')
      .eq('otp_id', otpId) as unknown as PromiseLike<{ data: unknown; error: DbError }>, CLAIM_TIMEOUT_MS);
    if (answer === 'late' || answer.error || !Array.isArray(answer.data)) return null;
    return answer.data as OtpAttemptRow[];
  } catch {
    return null;
  }
}

export type ResendPlan =
  | { kind: 'send'; chain: SmsProvider[] }
  | { kind: 'unavailable' }
  | { kind: 'not_configured' };

/**
 * The providers of a manual resend (switch on), at most two (R4: the second only after a definite
 * refusal of the first). A +536 number goes through Digits ALONE: missing credentials, a route that
 * names no Digits for it, or a fresh empty Digits balance mean unavailable, and a failed route read
 * never turns it into the default D7 route. Other numbers prefer the provider that did not carry
 * the code's last accepted attempt, skipping a fresh empty provider, D7 after an
 * insufficient_credit receipt for this code, and Digits outside its countries. With nothing
 * viable left, the first configured provider of the route is used.
 */
export function planResend(
  phone: string,
  state: SmsRoutingState,
  history: OtpAttemptRow[] | null,
  registry: Readonly<Record<string, SmsProvider>> = SMS_PROVIDERS,
): ResendPlan {
  if (phone.startsWith('+536')) {
    const digits = registry.digits;
    if (!digits || !digits.configured() || state.digitsEmpty) return { kind: 'unavailable' };
    if (state.routes && !resolveSmsChain(state.routes, phone).includes('digits')) return { kind: 'unavailable' };
    return { kind: 'send', chain: [digits] };
  }
  const routed = resolveSmsChain(state.routes, phone)
    .map((name) => registry[name])
    .filter((p): p is SmsProvider => p !== undefined && p.configured());
  if (routed.length === 0) return { kind: 'not_configured' };
  const d7CreditFailed = (history ?? []).some((a) => a.provider === 'd7' && a.status === 'insufficient_credit');
  let viable = routed.filter((p) => {
    if (p.name === 'digits') return digitsServes(phone) && !state.digitsEmpty;
    if (p.name === 'd7') return !state.d7Empty && !d7CreditFailed;
    return true;
  });
  if (viable.length === 0) viable = routed.slice(0, 1);
  const last = (history ?? [])
    .filter((a) => typeof a.sent_at === 'string')
    .sort((a, b) => Date.parse(String(b.sent_at)) - Date.parse(String(a.sent_at)))[0];
  if (last && viable.length > 1 && viable[0].name === last.provider) {
    viable = [...viable.slice(1), viable[0]];
  }
  return { kind: 'send', chain: viable.slice(0, 2) };
}

/** R4: a manual resend moves to its second provider only after a definite refusal of the first. */
export function onlyAfterDefiniteRefusal(failed: SmsAttempt): Promise<boolean> {
  return Promise.resolve(isDefiniteRefusal(failed));
}

export type FallbackGate = (failed: SmsAttempt, next: SmsProvider) => Promise<boolean>;

/**
 * The first send of a tracked code spends the code's one extra submission before its second
 * adapter is called (plan A.2). A write that fails or does not answer within CLAIM_TIMEOUT_MS
 * stops the fallback (R5, fail closed): a lost login SMS is the accepted cost, an untracked second
 * submission that a later receipt could repeat is not. Before 00786 (no function) the old
 * fallback runs, untracked. `definiteOnly` adds R4 (a fresh issuance on the resend route).
 * send-sms-otp installs it only on a row sms_otp_issue tracked, which happens only while a
 * TG-152 switch is on: with every switch off the fallback waits on no claim (cross-review R1).
 */
export function fallbackClaimGate(db: Db, otpId: string, phone: string, definiteOnly = false): FallbackGate {
  return async (failed, next) => {
    if (definiteOnly && !isDefiniteRefusal(failed)) return false;
    try {
      const answer = await withTimeout(
        db.rpc('sms_otp_claim_fallback', { p_otp_id: otpId, p_phone: phone, p_target: next.name }) as PromiseLike<
          { data: unknown; error: DbError }
        >,
        CLAIM_TIMEOUT_MS,
      );
      if (answer === 'late') {
        countSmsEvent('fallback_claim_write_failed');
        return false;
      }
      if (isMissingRpc(answer.error) || (!answer.error && (answer.data === null || answer.data === undefined))) return true;
      if (answer.error) {
        countSmsEvent('fallback_claim_write_failed');
        return false;
      }
      const status = (answer.data as { status?: unknown }).status;
      if (status === 'claimed') return true;
      // 'untracked' is a row the sender could not mark (an older schema): the old fallback.
      if (status === 'untracked') return true;
      countSmsEvent(`fallback_claim_${typeof status === 'string' ? status : 'unknown'}`);
      return false;
    } catch {
      countSmsEvent('fallback_claim_write_failed');
      return false;
    }
  };
}

export interface ClaimAnswer {
  status: string;
  code?: string;
  phone?: string;
  claimed_at?: string;
  previous_expires_at?: string | null;
  previous_dispatch_at?: string | null;
}

/** sms_otp_claim_repeat. Null when it could not be called (error, late, missing). */
export async function claimRepeat(db: Db, args: {
  otpId: string;
  phone: string;
  reason: 'manual' | 'd7_failure';
  target: string;
  observedDispatchAt?: string | null;
  failedRequestId?: string | null;
  failureStatuses?: readonly string[] | null;
  checkOnly: boolean;
}): Promise<ClaimAnswer | null> {
  try {
    const answer = await withTimeout(
      db.rpc('sms_otp_claim_repeat', {
        p_otp_id: args.otpId,
        p_phone: args.phone,
        p_reason: args.reason,
        p_target: args.target,
        p_observed_dispatch_at: args.observedDispatchAt ?? null,
        p_failed_request_id: args.failedRequestId ?? null,
        p_failure_statuses: args.failureStatuses ?? null,
        p_ttl_seconds: OTP_TTL_SECONDS,
        p_check_only: args.checkOnly,
      }) as PromiseLike<{ data: unknown; error: DbError }>,
      CLAIM_TIMEOUT_MS,
    );
    if (answer === 'late' || answer.error || !answer.data || typeof (answer.data as ClaimAnswer).status !== 'string') {
      return null;
    }
    return answer.data as ClaimAnswer;
  } catch {
    return null;
  }
}

/** sms_otp_finish_repeat: the outcome, and the previous expiry back only on a definite rejection. */
export async function finishRepeat(db: Db, otpId: string, claim: ClaimAnswer, result: SmsSendResult): Promise<void> {
  const outcome = result.ok ? 'accepted' : result.attempts.every((a) => isDefiniteRefusal(a)) ? 'rejected' : 'ambiguous';
  try {
    // Bounded: the SMS already went out (or not); a stuck finish must not hold the response.
    const answer = await withTimeout(db.rpc('sms_otp_finish_repeat', {
      p_otp_id: otpId,
      p_claimed_at: claim.claimed_at ?? null,
      p_outcome: outcome,
      p_previous_expires_at: claim.previous_expires_at ?? null,
      p_previous_dispatch_at: claim.previous_dispatch_at ?? null,
    }) as PromiseLike<{ data: unknown; error: DbError }>, CLAIM_TIMEOUT_MS);
    if (answer === 'late' || answer.error) countSmsEvent('repeat_finish_failed');
  } catch {
    countSmsEvent('repeat_finish_failed');
  }
  if (outcome === 'ambiguous') countSmsEvent('repeat_ambiguous');
}

/** Which D7 statuses a recovery acts on with the switches as they are. */
export async function enabledRecoveryStatuses(db: Db): Promise<string[]> {
  const [credit, all] = await Promise.all([readSwitch(db, D7_RECOVERY_SWITCH), readSwitch(db, D7_RECOVERY_ALL_SWITCH)]);
  if (all) return [...D7_RECOVERABLE_STATUSES];
  return credit ? ['insufficient_credit'] : [];
}

export interface RecoveryInput {
  requestId: string;
  otpId: string;
  status: string;
}

export interface RecoveryDeps {
  providers?: Readonly<Record<string, SmsProvider>>;
}

/**
 * Recovers a login code after a D7 failure receipt: once, through Digits, only when every rule
 * holds. Order (plan A.6): switch and status, the code's number, demo numbers out, Digits viable
 * for it (in the route, configured, its country, not freshly empty: R1), a check-only claim (so a
 * refused recovery spends nothing), budgets (database-backed only), the claim, the send, the
 * outcome. Returns a reason name for the log; never throws.
 */
export async function recoverAfterD7Failure(db: Db, input: RecoveryInput, deps: RecoveryDeps = {}): Promise<string> {
  try {
    if (!(D7_RECOVERABLE_STATUSES as readonly string[]).includes(input.status)) return 'not_recoverable';
    const statuses = await enabledRecoveryStatuses(db);
    if (!statuses.includes(input.status)) return 'switched_off';

    const { data: row, error } = await (db.from('otp_codes').select('id, phone, last_dispatch_at')
      .eq('id', input.otpId).maybeSingle() as unknown as PromiseLike<{ data: unknown; error: DbError }>);
    if (error || !row) return 'gone';
    const phone = String((row as { phone?: unknown }).phone ?? '');
    if (resolveDemoOtp(phone, Deno.env.get('DEMO_PHONE'), Deno.env.get('DEMO_OTP_CODE'))) return 'demo';

    const registry = deps.providers ?? SMS_PROVIDERS;
    const digits = registry.digits;
    if (!digits || !digits.configured() || !digitsServes(phone)) return 'digits_unavailable';
    const state = await loadSmsRoutingState(db, Object.keys(registry));
    if (!state.routesRead) return 'route_unreadable';
    if (!resolveSmsChain(state.routes, phone).includes('digits')) return 'not_in_route';
    if (state.digitsEmpty) return 'digits_empty';

    const base = {
      otpId: input.otpId,
      phone,
      reason: 'd7_failure' as const,
      target: 'digits',
      failedRequestId: input.requestId,
      failureStatuses: statuses,
    };
    const check = await claimRepeat(db, { ...base, checkOnly: true });
    if (!check) return 'claim_unreadable';
    if (check.status !== 'eligible') return check.status;

    // Budgets, database-backed only (an in-memory count could let two isolates both send). A
    // number abroad that an account holds confirmed skips the shared foreign budget, as on the
    // manual path (cross-review R4); a failed lookup charges it.
    const foreignCapped = !phone.startsWith('+53') && !(await foreignBudgetExempt(db, phone));
    const taken: Array<{ key: string; windowMs: number; source: RateLimitSource }> = [];
    const refund = async () => {
      for (const t of taken) await refundRateLimit(t.key, t.windowMs, t.source);
    };
    const buckets: Array<[string, number, number]> = [
      [otpPhoneKey(phone), OTP_PHONE_WINDOW_MAX, OTP_PHONE_WINDOW_MS],
      [otpSendDayKey(phone), OTP_SEND_DAILY_MAX, OTP_DAY_MS],
      ...(foreignCapped ? [[OTP_FOREIGN_KEY, OTP_FOREIGN_DAILY_MAX, OTP_FOREIGN_WINDOW_MS] as [string, number, number]] : []),
    ];
    for (const [key, max, windowMs] of buckets) {
      const r = await rateLimit(key, max, windowMs);
      taken.push({ key, windowMs, source: r.source });
      if (!r.allowed || r.source !== 'db') {
        await refund();
        return r.source !== 'db' ? 'budget_uncertain' : 'budget';
      }
    }

    const claim = await claimRepeat(db, { ...base, checkOnly: false });
    if (!claim || claim.status !== 'claimed' || !claim.code) {
      await refund();
      return claim ? claim.status : 'claim_unreadable';
    }

    const result = await sendSms(
      { phone, body: otpSmsText(claim.code), code: claim.code, eventType: 'otp' },
      { db, chain: [digits], tracking: { otpId: input.otpId, kinds: ['auto_repeat'] } },
    );
    await finishRepeat(db, input.otpId, claim, result);
    if (!result.ok && result.attempts.every((a) => isDefiniteRefusal(a))) await refund();
    return result.ok ? 'recovered' : 'recovery_failed';
  } catch (e) {
    console.error('[sms-otp] recovery threw:', e instanceof Error ? e.name : 'error');
    return 'error';
  }
}

/** Runs `work` after the response (EdgeRuntime.waitUntil), or just lets it run elsewhere. */
export function inBackground(work: Promise<unknown>): void {
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  const guarded = work.catch(() => countSmsEvent('background_failed'));
  if (runtime?.waitUntil) runtime.waitUntil(guarded);
}

// ============================================================
// One sender for every SMS (TG-37). It picks the providers for each
// number from the route table and moves to the next one when a provider
// does not accept the message.
//
// The route table is platform_config.sms_routes (00727 seeds it; it is not
// in the panel's KNOWN_KEYS yet, so it is edited with SQL):
//   { "default": ["d7", "digits"], "+536": ["digits", "d7"] }
// Keys are "default" or "+" and 1 to 6 digits; the longest prefix that
// matches the number wins. No key for one number: platform_config is
// readable with the publishable key (00517), so a full number there would
// be public. Each value is the ordered list of providers to try. Names
// that are not in SMS_PROVIDERS are dropped (the log says how many, not
// which), an entry left empty is ignored, and a table that cannot be read
// in ROUTES_READ_TIMEOUT_MS or parsed means DEFAULT_CHAIN: a broken table
// must not stop logins.
//
// Delivery 1 registered D7. Delivery 2 registers Digits Cloud
// (_shared/digits.ts), gives every provider a time limit
// (PROVIDER_SEND_TIMEOUT_MS; Digits has its own, DIGITS_SEND_TIMEOUT_MS) and tries D7 last while
// platform_config.sms_balance_status says its balance is empty: D7 accepts
// sends with no credit and fails them later (25-11), so a refusal never
// moves on by itself. Delivery 3 moves to the next provider on a failed
// DLR and on a resend.
// Plans: docs/superpowers/plans/2026-11-29-sms-routes-tg37-delivery-1.md
//        docs/superpowers/plans/2026-12-05-sms-digits-tg37-delivery-2.md
// ============================================================
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { sendSmsViaD7 } from './d7.ts';
import { digitsConfigured, sendSmsViaDigits } from './digits.ts';

export const SMS_ROUTES_KEY = 'sms_routes';
export const DEFAULT_CHAIN: readonly string[] = ['d7'];

/** 'default' or '+<digits>' -> provider names, in the order they are tried. */
export type SmsRoutes = Record<string, string[]>;

/** At most 6 digits: a block of numbers, never one person (the table is public, see above). */
const PREFIX_RE = /^\+\d{1,6}$/;

/**
 * Parses the route table. Accepts the object or its JSON text. Null when it is not an object.
 * `ignored` counts what was dropped (bad keys and unknown provider names), for the log.
 */
export function parseSmsRoutes(
  value: unknown,
  known: readonly string[],
): { routes: SmsRoutes; ignored: number } | null {
  let table = value;
  if (typeof table === 'string') {
    try {
      table = JSON.parse(table);
    } catch {
      return null;
    }
  }
  if (!table || typeof table !== 'object' || Array.isArray(table)) return null;

  const routes: SmsRoutes = {};
  let ignored = 0;
  for (const [key, list] of Object.entries(table as Record<string, unknown>)) {
    if ((key !== 'default' && !PREFIX_RE.test(key)) || !Array.isArray(list)) {
      ignored += 1;
      continue;
    }
    const names: string[] = [];
    for (const name of list) {
      if (typeof name === 'string' && known.includes(name)) {
        if (!names.includes(name)) names.push(name);
      } else {
        ignored += 1;
      }
    }
    if (names.length > 0) routes[key] = names;
  }
  return { routes, ignored };
}

/** The providers to try for `phone`, in order: the longest matching prefix, else the default, else DEFAULT_CHAIN. */
export function resolveSmsChain(routes: SmsRoutes | null, phone: string): string[] {
  if (routes) {
    let best: string | null = null;
    for (const key of Object.keys(routes)) {
      if (key === 'default' || !phone.startsWith(key)) continue;
      if (best === null || key.length > best.length) best = key;
    }
    const list = best !== null ? routes[best] : routes.default;
    if (list && list.length > 0) return [...list];
  }
  return [...DEFAULT_CHAIN];
}

export interface SmsMessage {
  phone: string;
  body: string;
  /** The login code inside `body`, for a provider that takes the code itself (a verification API). */
  code?: string;
  eventType?: string;
  /** D7 only. Unset means unicode (UCS-2), see _shared/d7.ts. */
  dataCoding?: 'text' | 'unicode';
}

/** Which kind of submission of a login code an attempt is (sms_deliveries.attempt_kind, 00786). */
export type SmsAttemptKind = 'first' | 'fallback' | 'manual_repeat' | 'auto_repeat';

/**
 * Internal context of a tracked login-code attempt (TG-152). The adapters record it with the
 * accepted message (sms_delivery_record_send); it never goes on the wire.
 */
export interface SmsTrack {
  otpId: string;
  attemptKind: SmsAttemptKind;
}

/** What the adapter's sms_deliveries record said (sms_delivery_record_send, 00786), when it ran. */
export interface SmsTrackingResult {
  /** inserted, bound, duplicate, provider_conflict, binding_conflict, recipient_mismatch, legacy, failed. */
  result: string;
  /** The row's status after the merge: a receipt that came first can already be a failure. */
  status?: string;
}

/** `ok` means the provider ACCEPTED the message; delivery comes later in a DLR. */
export interface SmsProviderResult {
  ok: boolean;
  status: number;
  requestId?: string;
  error?: unknown;
  tracking?: SmsTrackingResult;
}

export interface SmsProvider {
  name: string;
  /** False when its secrets are missing. send() then fails fast with its own error. */
  configured(): boolean;
  /** How long it may take to accept a message. Unset: PROVIDER_SEND_TIMEOUT_MS. */
  sendTimeoutMs?: number;
  /**
   * `db` is the service-role client the provider records sms_deliveries with.
   * `signal` is aborted when the provider's time limit passes (sendSms).
   * `onAccepted` must be called as soon as the provider accepted, before any slow
   * bookkeeping (the sms_deliveries insert): the time limit only covers the acceptance.
   * `track` links an accepted login-code attempt to its otp_codes row (00786).
   */
  send(
    message: SmsMessage,
    db?: SupabaseClient,
    signal?: AbortSignal,
    onAccepted?: (result: SmsProviderResult) => void,
    track?: SmsTrack,
  ): Promise<SmsProviderResult>;
}

export interface SmsAttempt {
  provider: string;
  ok: boolean;
  status: number;
  requestId?: string;
  error?: unknown;
  tracking?: SmsTrackingResult;
}

export interface SmsSendResult extends SmsProviderResult {
  /** The provider that accepted the message, when one did. */
  provider?: string;
  /** One entry per provider tried, in order. */
  attempts: SmsAttempt[];
}

/**
 * How long one provider may take to accept a message before the next one is tried, unless the
 * provider sets its own `sendTimeoutMs`. It covers the acceptance only: once a provider called
 * onAccepted, a slow sms_deliveries insert does not turn the send into a failure (sendSms returns
 * the acceptance and the insert finishes on its own). A send that times out before its acceptance
 * arrived may still have gone out: the next provider then sends the same text and code once more.
 */
export const PROVIDER_SEND_TIMEOUT_MS = 10_000;

/**
 * Digits' own limit. On 2026-12-06 at 12:08 UTC its first send after the deploy took more than 10 s
 * to be accepted: the limit cut it, the code also went out through D7 (which does not deliver to
 * +536 numbers), and Digits delivered it anyway, unrecorded in sms_deliveries. Its second send was
 * accepted at once. With D7 behind it, a login can now wait up to 20 + 10 s for the providers;
 * the apps give an Edge Function 120 s (packages/api/src/timeoutFetch.ts). The other numbers go
 * D7 first, so the same 10 + 20 s applies to them when D7 hangs: send-bulk-sms waits that per
 * recipient, and a send-sms called through cron_http_post (30 s) can be recorded as a pg_net
 * timeout although the SMS went out.
 */
export const DIGITS_SEND_TIMEOUT_MS = 20_000;

/** D7 Networks, through _shared/d7.ts (it records sms_deliveries itself). */
export const d7Provider: SmsProvider = {
  name: 'd7',
  configured: () => !!Deno.env.get('D7_API_TOKEN'),
  send: (message, db, signal, onAccepted, track) =>
    sendSmsViaD7(message.phone, message.body, {
      tracker: db,
      eventType: message.eventType,
      ...(message.dataCoding ? { dataCoding: message.dataCoding } : {}),
      ...(signal ? { signal } : {}),
      ...(onAccepted ? { onAccepted } : {}),
      ...(track ? { track } : {}),
    }),
};

/**
 * Digits Cloud, through _shared/digits.ts (it records sms_deliveries itself). A login code
 * goes with our own `code`; any other text needs free text enabled on the account.
 */
export const digitsProvider: SmsProvider = {
  name: 'digits',
  configured: digitsConfigured,
  sendTimeoutMs: DIGITS_SEND_TIMEOUT_MS,
  send: (message, db, signal, onAccepted, track) =>
    sendSmsViaDigits(
      { phone: message.phone, body: message.body, code: message.code, eventType: message.eventType },
      { tracker: db, signal, ...(onAccepted ? { onAccepted } : {}), ...(track ? { track } : {}) },
    ),
};

export const SMS_PROVIDERS: Readonly<Record<string, SmsProvider>> = { d7: d7Provider, digits: digitsProvider };

/**
 * The countries the Digits account can text (TG-37): Cuba, United States, Mexico, Brazil, Spain,
 * Uruguay, Greece and Paraguay. Any other number is refused by Digits, so a resend never picks it.
 * "+1" also covers Canada and the Caribbean, which Digits refuses at once (a definite refusal).
 */
const DIGITS_COUNTRY_PREFIXES = ['+53', '+1', '+52', '+55', '+34', '+598', '+30', '+595'] as const;
export function digitsServes(phone: string): boolean {
  return DIGITS_COUNTRY_PREFIXES.some((p) => phone.startsWith(p));
}

/** How long the route table read may take before every number goes to DEFAULT_CHAIN. */
export const ROUTES_READ_TIMEOUT_MS = 1500;

/** Written by check-sms-balance every 30 min (ok, low, short, empty), together with SMS_BALANCE_AT_KEY. */
export const SMS_BALANCE_STATUS_KEY = 'sms_balance_status';
/** When check-sms-balance last read D7's balance (ISO time). A failed read changes neither row. */
export const SMS_BALANCE_AT_KEY = 'sms_balance_at';
/** The same pair for Digits, written by check-digits-balance at :20 and :50 (00730). */
export const SMS_DIGITS_BALANCE_STATUS_KEY = 'sms_digits_balance_status';
export const SMS_DIGITS_BALANCE_AT_KEY = 'sms_digits_balance_at';
/** An 'empty' status older than this is ignored: D7 may have been topped up while its balance API failed. */
export const BALANCE_STATUS_MAX_AGE_MS = 2 * 60 * 60 * 1000;

/** Moves `name` to the end of every list that has another provider: tried last, not dropped. */
export function demoteProvider(routes: SmsRoutes, name: string): SmsRoutes {
  const out: SmsRoutes = {};
  for (const [key, list] of Object.entries(routes)) {
    out[key] = list.includes(name) && list.length > 1 ? [...list.filter((n) => n !== name), name] : [...list];
  }
  return out;
}

/** A string value of platform_config: the jsonb string, or text with quotes as the panel saves it. */
function configText(value: unknown): string | null {
  return typeof value === 'string' ? value.trim().replace(/^"+|"+$/g, '') : null;
}

type ConfigRead = { data: unknown; error: unknown };

/**
 * Whether D7's balance is empty right now: sms_balance_status is 'empty' and sms_balance_at is
 * at most BALANCE_STATUS_MAX_AGE_MS old. Anything missing, unreadable or stale is "not known".
 */
export function isD7BalanceEmpty(status: ConfigRead, at: ConfigRead, nowMs: number): boolean {
  return isBalanceEmpty(status, at, nowMs);
}

/** The same rule for any provider's pair of rows (TG-152 R1 applies it to Digits). */
export function isBalanceEmpty(status: ConfigRead, at: ConfigRead, nowMs: number): boolean {
  if (status.error || at.error) return false;
  if (configText((status.data as { value?: unknown } | null)?.value) !== 'empty') return false;
  const atMs = Date.parse(configText((at.data as { value?: unknown } | null)?.value) ?? '');
  return Number.isFinite(atMs) && nowMs - atMs <= BALANCE_STATUS_MAX_AGE_MS && atMs - nowMs <= 5 * 60 * 1000;
}

/**
 * The route table, or null (DEFAULT_CHAIN for every number) when it is missing, unreadable,
 * slower than `timeoutMs` (the queries are aborted) or not a table. While D7's balance is empty
 * (isD7BalanceEmpty), D7 is moved to the end of every list (demoteProvider). The balance rows are
 * read in parallel under the same limit; when they fail or come late, the table is used as it is.
 */
export async function loadSmsRoutes(
  db: SupabaseClient | undefined,
  known: readonly string[] = Object.keys(SMS_PROVIDERS),
  timeoutMs: number = ROUTES_READ_TIMEOUT_MS,
): Promise<SmsRoutes | null> {
  return (await loadSmsRoutingState(db, known, timeoutMs)).routes;
}

/**
 * What a resend decides with (TG-152): the table as loadSmsRoutes returns it, whether the table
 * itself was read (`routesRead`: a failed or late read is not an operator disable), and whether
 * each provider's balance is known to be empty right now. Every read shares the one limit; a
 * balance pair that fails or comes late counts as "not known", never as empty.
 */
export interface SmsRoutingState {
  routes: SmsRoutes | null;
  routesRead: boolean;
  d7Empty: boolean;
  digitsEmpty: boolean;
}

export async function loadSmsRoutingState(
  db: SupabaseClient | undefined,
  known: readonly string[] = Object.keys(SMS_PROVIDERS),
  timeoutMs: number = ROUTES_READ_TIMEOUT_MS,
): Promise<SmsRoutingState> {
  const none: SmsRoutingState = { routes: null, routesRead: false, d7Empty: false, digitsEmpty: false };
  if (!db) return none;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const readKey = (key: string): Promise<ConfigRead> =>
      Promise.resolve(
        db.from('platform_config').select('value').eq('key', key).abortSignal(controller.signal).maybeSingle(),
      ) as Promise<ConfigRead>;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), timeoutMs);
    });
    const routesRead = readKey(SMS_ROUTES_KEY);
    const balanceRead = Promise.all([readKey(SMS_BALANCE_STATUS_KEY), readKey(SMS_BALANCE_AT_KEY)]).then(
      ([status, at]) => isD7BalanceEmpty(status, at, Date.now()),
      () => false,
    );
    const digitsBalanceRead = Promise.all([readKey(SMS_DIGITS_BALANCE_STATUS_KEY), readKey(SMS_DIGITS_BALANCE_AT_KEY)]).then(
      ([status, at]) => isBalanceEmpty(status, at, Date.now()),
      () => false,
    );
    // Within the same limit: a balance read still running when it passes counts as "not known".
    const balances = async () => {
      const [d7Empty, digitsEmpty] = await Promise.all([
        Promise.race([balanceRead, late.then(() => false)]),
        Promise.race([digitsBalanceRead, late.then(() => false)]),
      ]);
      return { d7Empty, digitsEmpty };
    };
    const answer = await Promise.race([routesRead, late]);
    if (answer === 'late') {
      console.warn(`[sms] sms_routes took more than ${timeoutMs} ms to read, using the default`);
      return none;
    }
    const { data, error } = answer;
    if (error) {
      console.warn('[sms] could not read sms_routes, using the default:', (error as { message?: string }).message);
      return none;
    }
    if (!data) return { ...none, routesRead: true, ...(await balances()) };
    const parsed = parseSmsRoutes((data as { value?: unknown }).value, known);
    if (!parsed) {
      console.warn('[sms] sms_routes is not a table, using the default');
      return none;
    }
    // A count only: the keys and names are free text from the panel.
    if (parsed.ignored > 0) console.warn(`[sms] sms_routes: dropped ${parsed.ignored} invalid entries`);
    const { d7Empty, digitsEmpty } = await balances();
    if (d7Empty) {
      console.warn('[sms] the D7 balance is empty (sms_balance_status), trying D7 last');
      return { routes: demoteProvider(parsed.routes, 'd7'), routesRead: true, d7Empty, digitsEmpty };
    }
    return { routes: parsed.routes, routesRead: true, d7Empty, digitsEmpty };
  } catch (e) {
    console.warn('[sms] could not read sms_routes, using the default:', e instanceof Error ? e.message : String(e));
    return none;
  } finally {
    clearTimeout(timer);
    // Ends whatever query is still running (a finished one ignores it).
    controller.abort();
  }
}

export interface SmsChainOptions {
  /** Service-role client: reads sms_routes, and the providers record sms_deliveries with it. */
  db?: SupabaseClient;
  /** A table already read (a bulk send reads it once). null means no table. Unset: read it from db. */
  routes?: SmsRoutes | null;
  /** The registry. Tests pass their own. */
  providers?: Readonly<Record<string, SmsProvider>>;
}

/** The providers that will be tried for `phone`, in order. */
export async function smsChainFor(phone: string, opts: SmsChainOptions = {}): Promise<SmsProvider[]> {
  const registry = opts.providers ?? SMS_PROVIDERS;
  const routes = opts.routes !== undefined ? opts.routes : await loadSmsRoutes(opts.db, Object.keys(registry));
  return resolveSmsChain(routes, phone)
    .map((name) => registry[name])
    .filter((p): p is SmsProvider => p !== undefined);
}

/**
 * Sends one SMS. Tries the providers of the chain in order and stops at the first that accepts.
 * The next provider gets the same message (same text, same code): never a new code per provider,
 * never two providers at once. A provider that throws, or does not answer within its limit
 * (its request is aborted), counts as one that did not accept. The limit is `opts.sendTimeoutMs`
 * when given (tests), else the provider's own `sendTimeoutMs`, else PROVIDER_SEND_TIMEOUT_MS.
 */
export interface SendSmsOptions extends SmsChainOptions {
  chain?: SmsProvider[];
  sendTimeoutMs?: number;
  /**
   * A tracked login code (TG-152): the otp_codes id, and the attempt kind of each call by its
   * position in the chain (the last kind repeats). Passed to the adapters, never on the wire.
   */
  tracking?: { otpId: string; kinds: readonly SmsAttemptKind[] };
  /**
   * Asked before moving to the next provider after one did not accept. False stops there. The
   * first send of a login code spends the code's one extra submission here (R5); a manual resend
   * only moves on after a definite refusal (R4). Unset: always move on, as before.
   */
  advance?: (failed: SmsAttempt, next: SmsProvider) => Promise<boolean>;
}

/**
 * True when the provider certainly did not take the message (R4): an HTTP 4xx, a 2xx that is not
 * an acceptance (success false, no id, D7 errors) or a provider with no secrets. A timeout, a
 * network error or a 5xx is ambiguous: the message may have gone out.
 */
export function isDefiniteRefusal(attempt: { ok: boolean; status: number; error?: unknown }): boolean {
  if (attempt.ok) return false;
  if (attempt.error === 'd7_not_configured' || attempt.error === 'digits_not_configured') return true;
  return (attempt.status >= 200 && attempt.status < 300) || (attempt.status >= 400 && attempt.status < 500);
}

export async function sendSms(
  message: SmsMessage,
  opts: SendSmsOptions = {},
): Promise<SmsSendResult> {
  const guestAcceptance = message.eventType === 'guest_ride_accepted';
  const routed = opts.chain ?? (await smsChainFor(message.phone, opts));
  // An ambiguous answer can still deliver. For guest rides the database claim
  // is spent before this call and there is never a second provider attempt.
  const chain = guestAcceptance ? routed.filter((provider) => provider.configured()).slice(0, 1) : routed;
  const attempts: SmsAttempt[] = [];
  if (chain.length === 0) {
    console.error('[sms] no SMS provider for this number');
    return { ok: false, status: 0, error: 'sms_not_configured', attempts };
  }
  let last: SmsProviderResult = { ok: false, status: 0, error: 'sms_not_configured' };
  for (const [i, provider] of chain.entries()) {
    const timeoutMs = opts.sendTimeoutMs ?? provider.sendTimeoutMs ?? PROVIDER_SEND_TIMEOUT_MS;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Set by the provider the moment it accepted: from then on the send is done, whatever its
    // bookkeeping (the sms_deliveries insert) takes. Never a fallback or a refund after it.
    let accepted: SmsProviderResult | undefined;
    const onAccepted = (result: SmsProviderResult) => {
      if (result.ok && accepted === undefined) accepted = result;
    };
    const late = new Promise<SmsProviderResult>((resolve) => {
      timer = setTimeout(() => {
        if (accepted) {
          console.warn(`[sms] ${provider.name} accepted; its sms_deliveries record is still being written`);
          resolve(accepted);
          return;
        }
        controller.abort();
        resolve({ ok: false, status: 0, error: 'timeout' });
      }, timeoutMs);
    });
    try {
      const kinds = opts.tracking?.kinds ?? [];
      const track = opts.tracking && !guestAcceptance && kinds.length > 0
        ? { otpId: opts.tracking.otpId, attemptKind: kinds[Math.min(i, kinds.length - 1)] }
        : undefined;
      last = await Promise.race([
        provider.send(message, guestAcceptance ? undefined : opts.db, controller.signal, onAccepted, track),
        late,
      ]);
    } catch (e) {
      last = accepted ?? { ok: false, status: 0, error: e instanceof Error ? e.message : String(e) };
    } finally {
      clearTimeout(timer);
    }
    if (last.error === 'timeout') console.warn(`[sms] ${provider.name} did not answer within ${timeoutMs} ms`);
    const attempt: SmsAttempt = {
      provider: provider.name,
      ok: last.ok,
      status: last.status,
      ...(last.requestId !== undefined ? { requestId: last.requestId } : {}),
      ...(last.ok ? {} : { error: last.error }),
      ...(last.tracking ? { tracking: last.tracking } : {}),
    };
    attempts.push(attempt);
    if (last.ok) return { ...last, provider: provider.name, attempts };
    const next = chain[i + 1];
    if (next && opts.advance) {
      let go = false;
      try {
        go = await opts.advance(attempt, next);
      } catch (e) {
        console.error('[sms] the advance check threw, not trying the next provider:', e instanceof Error ? e.message : String(e));
      }
      if (!go) {
        console.warn(`[sms] ${provider.name} did not accept the message; not moving on to ${next.name}`);
        break;
      }
    }
    if (next) console.warn(`[sms] ${provider.name} did not accept the message, trying ${next.name}`);
  }
  // The last attempt's requestId stays: D7 can return one with a rejection, and send-sms logs it.
  return { ok: false, status: last.status, requestId: last.requestId, error: last.error, attempts };
}

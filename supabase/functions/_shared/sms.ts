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
// moves on by itself. A resend of a login code goes through the provider
// that did not send the last one (TG-152, `lastProvider`): an accepted SMS
// that never arrives does not move on by itself either (Digits, 2027-01-01).
// When the provider says so, the code goes out again by itself through the
// other one (00887, _shared/login-code-rescue.ts), and so do an SOS and the
// notices to contacts and recipients (00888, _shared/notice-rescue.ts).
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
  /** Send `body` as it is although there is a code: the template of Digits says that it lasts ten minutes. */
  asText?: boolean;
  /** The otp_codes row of `code` and the expiry this send gave it: the sms_deliveries row keeps it (00887). */
  codeRef?: { id: string; expires_at: string };
  eventType?: string;
  /** D7 only. Unset means unicode (UCS-2), see _shared/d7.ts. */
  dataCoding?: 'text' | 'unicode';
}

/** `ok` means the provider ACCEPTED the message; delivery comes later in a DLR. */
export interface SmsProviderResult {
  ok: boolean;
  status: number;
  requestId?: string;
  error?: unknown;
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
   */
  send(
    message: SmsMessage,
    db?: SupabaseClient,
    signal?: AbortSignal,
    onAccepted?: (result: SmsProviderResult) => void,
  ): Promise<SmsProviderResult>;
}

export interface SmsAttempt {
  provider: string;
  ok: boolean;
  status: number;
  requestId?: string;
  error?: unknown;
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
  send: (message, db, signal, onAccepted) =>
    sendSmsViaD7(message.phone, message.body, {
      tracker: db,
      eventType: message.eventType,
      ...(message.codeRef ? { codeRef: message.codeRef } : {}),
      ...(message.dataCoding ? { dataCoding: message.dataCoding } : {}),
      ...(signal ? { signal } : {}),
      ...(onAccepted ? { onAccepted } : {}),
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
  send: (message, db, signal, onAccepted) =>
    sendSmsViaDigits(
      { phone: message.phone, body: message.body, code: message.code, asText: message.asText, codeRef: message.codeRef, eventType: message.eventType },
      { tracker: db, signal, ...(onAccepted ? { onAccepted } : {}) },
    ),
};

export const SMS_PROVIDERS: Readonly<Record<string, SmsProvider>> = { d7: d7Provider, digits: digitsProvider };

/** How long the route table read may take before every number goes to DEFAULT_CHAIN. */
export const ROUTES_READ_TIMEOUT_MS = 1500;

/** Written by check-sms-balance every 30 min (ok, low, short, empty), together with SMS_BALANCE_AT_KEY. */
export const SMS_BALANCE_STATUS_KEY = 'sms_balance_status';
/** When check-sms-balance last read D7's balance (ISO time). A failed read changes neither row. */
export const SMS_BALANCE_AT_KEY = 'sms_balance_at';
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

/**
 * Numbers that D7 accepts and never delivers to (TG-37). A resend does not move to it: it would be
 * one more SMS that does not arrive.
 */
export const D7_DOES_NOT_DELIVER: readonly string[] = ['+536'];

type ConfigRead = { data: unknown; error: unknown };

/**
 * Whether D7's balance is empty right now: sms_balance_status is 'empty' and sms_balance_at is
 * at most BALANCE_STATUS_MAX_AGE_MS old. Anything missing, unreadable or stale is "not known".
 */
export function isD7BalanceEmpty(status: ConfigRead, at: ConfigRead, nowMs: number): boolean {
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
 * `lastProvider` is moved to the end too, before D7 is: an empty D7 stays last, whoever sent before.
 */
export async function loadSmsRoutes(
  db: SupabaseClient | undefined,
  known: readonly string[] = Object.keys(SMS_PROVIDERS),
  timeoutMs: number = ROUTES_READ_TIMEOUT_MS,
  lastProvider?: string,
): Promise<SmsRoutes | null> {
  if (!db) return null;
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
    const answer = await Promise.race([routesRead, late]);
    if (answer === 'late') {
      console.warn(`[sms] sms_routes took more than ${timeoutMs} ms to read, using the default`);
      return null;
    }
    const { data, error } = answer;
    if (error) {
      console.warn('[sms] could not read sms_routes, using the default:', (error as { message?: string }).message);
      return null;
    }
    if (!data) return null;
    const parsed = parseSmsRoutes((data as { value?: unknown }).value, known);
    if (!parsed) {
      console.warn('[sms] sms_routes is not a table, using the default');
      return null;
    }
    // A count only: the keys and names are free text from the panel.
    if (parsed.ignored > 0) console.warn(`[sms] sms_routes: dropped ${parsed.ignored} invalid entries`);
    const routes = lastProvider ? demoteProvider(parsed.routes, lastProvider) : parsed.routes;
    // Within the same limit: a balance read still running when it passes counts as "not known".
    const empty = await Promise.race([balanceRead, late.then(() => false)]);
    if (empty) {
      console.warn('[sms] the D7 balance is empty (sms_balance_status), trying D7 last');
      return demoteProvider(routes, 'd7');
    }
    return routes;
  } catch (e) {
    console.warn('[sms] could not read sms_routes, using the default:', e instanceof Error ? e.message : String(e));
    return null;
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
  /**
   * A resend: the provider that accepted the code before. The others are tried before
   * it, except for the numbers of D7_DOES_NOT_DELIVER. Only with the table read from `db`.
   */
  lastProvider?: string;
}

/** The providers that will be tried for `phone`, in order. */
export async function smsChainFor(phone: string, opts: SmsChainOptions = {}): Promise<SmsProvider[]> {
  const registry = opts.providers ?? SMS_PROVIDERS;
  const last = D7_DOES_NOT_DELIVER.some((prefix) => phone.startsWith(prefix)) ? undefined : opts.lastProvider;
  const routes = opts.routes !== undefined
    ? opts.routes
    : await loadSmsRoutes(opts.db, Object.keys(registry), ROUTES_READ_TIMEOUT_MS, last);
  return resolveSmsChain(routes, phone)
    .map((name) => registry[name])
    .filter((p): p is SmsProvider => p !== undefined);
}

/**
 * Who can send what `failed` said it could not deliver (_shared/sms-rescue.ts): the
 * first of the table once `failed` and a D7 with no credit go last. Nobody when that is `failed`
 * itself or a D7 that does not deliver to the number, or when the table cannot be read.
 */
export async function rescueProviderFor(phone: string, failed: string, db: SupabaseClient): Promise<SmsProvider | undefined> {
  const routes = await loadSmsRoutes(db, Object.keys(SMS_PROVIDERS), ROUTES_READ_TIMEOUT_MS, failed);
  const name = routes ? resolveSmsChain(routes, phone)[0] : undefined;
  if (!name || name === failed) return undefined;
  if (name === 'd7' && D7_DOES_NOT_DELIVER.some((prefix) => phone.startsWith(prefix))) return undefined;
  return SMS_PROVIDERS[name];
}

/**
 * Sends one SMS. Tries the providers of the chain in order and stops at the first that accepts.
 * The next provider gets the same message (same text, same code): never a new code per provider,
 * never two providers at once. A provider that throws, or does not answer within its limit
 * (its request is aborted), counts as one that did not accept. The limit is `opts.sendTimeoutMs`
 * when given (tests), else the provider's own `sendTimeoutMs`, else PROVIDER_SEND_TIMEOUT_MS.
 */
export async function sendSms(
  message: SmsMessage,
  opts: SmsChainOptions & { chain?: SmsProvider[]; sendTimeoutMs?: number } = {},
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
      last = await Promise.race([
        provider.send(message, guestAcceptance ? undefined : opts.db, controller.signal, onAccepted),
        late,
      ]);
    } catch (e) {
      last = accepted ?? { ok: false, status: 0, error: e instanceof Error ? e.message : String(e) };
    } finally {
      clearTimeout(timer);
    }
    if (last.error === 'timeout') console.warn(`[sms] ${provider.name} did not answer within ${timeoutMs} ms`);
    attempts.push({
      provider: provider.name,
      ok: last.ok,
      status: last.status,
      ...(last.requestId !== undefined ? { requestId: last.requestId } : {}),
      ...(last.ok ? {} : { error: last.error }),
    });
    if (last.ok) return { ...last, provider: provider.name, attempts };
    const next = chain[i + 1];
    if (next) console.warn(`[sms] ${provider.name} did not accept the message, trying ${next.name}`);
  }
  // The last attempt's requestId stays: D7 can return one with a rejection, and send-sms logs it.
  return { ok: false, status: last.status, requestId: last.requestId, error: last.error, attempts };
}

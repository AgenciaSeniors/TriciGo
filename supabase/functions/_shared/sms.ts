// ============================================================
// One sender for every SMS (TG-37). It picks the providers for each
// number from the route table and moves to the next one when a provider
// does not accept the message.
//
// The route table is platform_config.sms_routes (delivery 2 seeds it and
// adds it to the panel's KNOWN_KEYS; until then there is no row):
//   { "default": ["d7"], "+536": ["d7"] }
// Keys are "default" or "+" and 1 to 6 digits; the longest prefix that
// matches the number wins. No key for one number: platform_config is
// readable with the publishable key (00517), so a full number there would
// be public. Each value is the ordered list of providers to try. Names
// that are not in SMS_PROVIDERS are dropped (the log says how many, not
// which), an entry left empty is ignored, and a table that cannot be read
// in ROUTES_READ_TIMEOUT_MS or parsed means DEFAULT_CHAIN: a broken table
// must not stop logins.
//
// Delivery 1 registers D7 only, so every SMS goes to D7 as before.
// Delivery 2 adds the second provider; delivery 3 moves to the next
// provider on a failed DLR and on a resend.
// Plan: docs/superpowers/plans/2026-11-29-sms-routes-tg37-delivery-1.md
// ============================================================
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { sendSmsViaD7 } from './d7.ts';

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
  /** `db` is the service-role client the provider records sms_deliveries with. */
  send(message: SmsMessage, db?: SupabaseClient): Promise<SmsProviderResult>;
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

/** D7 Networks, through _shared/d7.ts unchanged (it records sms_deliveries itself). */
export const d7Provider: SmsProvider = {
  name: 'd7',
  configured: () => !!Deno.env.get('D7_API_TOKEN'),
  send: (message, db) =>
    sendSmsViaD7(message.phone, message.body, {
      tracker: db,
      eventType: message.eventType,
      ...(message.dataCoding ? { dataCoding: message.dataCoding } : {}),
    }),
};

export const SMS_PROVIDERS: Readonly<Record<string, SmsProvider>> = { d7: d7Provider };

/** How long the route table read may take before every number goes to DEFAULT_CHAIN. */
export const ROUTES_READ_TIMEOUT_MS = 1500;

/**
 * The route table, or null (DEFAULT_CHAIN for every number) when it is missing, unreadable,
 * slower than `timeoutMs` (the query is aborted) or not a table.
 */
export async function loadSmsRoutes(
  db: SupabaseClient | undefined,
  known: readonly string[] = Object.keys(SMS_PROVIDERS),
  timeoutMs: number = ROUTES_READ_TIMEOUT_MS,
): Promise<SmsRoutes | null> {
  if (!db) return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = db
      .from('platform_config')
      .select('value')
      .eq('key', SMS_ROUTES_KEY)
      .abortSignal(controller.signal)
      .maybeSingle();
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), timeoutMs);
    });
    const answer = await Promise.race([read, late]);
    if (answer === 'late') {
      controller.abort();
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
    return parsed.routes;
  } catch (e) {
    console.warn('[sms] could not read sms_routes, using the default:', e instanceof Error ? e.message : String(e));
    return null;
  } finally {
    clearTimeout(timer);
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
 * never two providers at once. A provider that throws counts as one that did not accept.
 */
export async function sendSms(
  message: SmsMessage,
  opts: SmsChainOptions & { chain?: SmsProvider[] } = {},
): Promise<SmsSendResult> {
  const chain = opts.chain ?? (await smsChainFor(message.phone, opts));
  const attempts: SmsAttempt[] = [];
  if (chain.length === 0) {
    console.error('[sms] no SMS provider for this number');
    return { ok: false, status: 0, error: 'sms_not_configured', attempts };
  }
  let last: SmsProviderResult = { ok: false, status: 0, error: 'sms_not_configured' };
  for (const [i, provider] of chain.entries()) {
    try {
      last = await provider.send(message, opts.db);
    } catch (e) {
      last = { ok: false, status: 0, error: e instanceof Error ? e.message : String(e) };
    }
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

// ============================================================
// One sender for every SMS (TG-37). It picks the providers for each
// number from the route table and moves to the next one when a provider
// does not accept the message.
//
// The route table is platform_config.sms_routes, edited from the panel:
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

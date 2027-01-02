// ============================================================
// Who NETOPIA is told is paying (TG-491).
//
// Until TG-491 every payment carried "București, Romania", a Romanian phone
// when the account had none and "TriciGo User" when it had no name. Now each
// field is the payer's own or empty: a processor decides on these data (risk,
// disputes, sanctions), so nothing here is ever made up.
//
// Used by create-netopia-payment-intent (someone signed in tops up their own
// wallet or their company's) and create-netopia-recharge-intent (/recargar:
// someone abroad tops up another person's).
//
// Pure module with no remote imports, so packages/api's vitest runs its test.
// ============================================================

import { type BillingCountry, billingCountry, countryOfPhone } from './billing-country.ts';

/** `order.billing` of NETOPIA's /payment/card/start. */
export interface NetopiaBilling {
  email: string;
  phone: string;
  firstName: string;
  lastName: string;
  city: string;
  /** ISO 3166-1 numeric. */
  country: number;
  countryName: string;
  state: string;
  postalCode: string;
  details: string;
}

export type PayerCountry =
  /** `form`: the person chose it. `phone`: the one their account confirmed, read now and not by the screen. */
  | { ok: true; country: BillingCountry; from: 'form' | 'phone' }
  | { ok: false; status: 400 | 422; error: 'invalid_billing_country' | 'billing_country_required'; detail: string; country?: string | null };

/**
 * The country of the card: the one the person chose or, if they did not, the one of the phone their
 * account confirmed. With neither, the payment does not start and the answer says what to do.
 *
 * `shown` is the country the screen had when the person paid without choosing one, that is, the one of
 * the phone as the screen knew it. If the phone changed since then, nothing starts: the answer brings
 * the country of now (or null), the screen shows it and the person decides. An installed app that does
 * not ask sends neither.
 *
 * `phone` is only ever one the payer's account confirmed: /recargar passes null. The
 * payer writes one there, but nobody checked it, and the country is always chosen.
 */
export function payerCountry(chosen: unknown, phone: string | null, shown?: unknown): PayerCountry {
  if (chosen !== undefined && chosen !== null) {
    const country = billingCountry(chosen);
    return country
      ? { ok: true, country, from: 'form' }
      : { ok: false, status: 400, error: 'invalid_billing_country', detail: 'Elige el país de tu tarjeta en la lista.' };
  }
  const country = billingCountry(countryOfPhone(phone));
  const asIs = shown === undefined || shown === null || shown === country?.code;
  return country && asIs
    ? { ok: true, country, from: 'phone' }
    : {
      ok: false,
      status: 422,
      error: 'billing_country_required',
      // For an installed app, which does not ask: it shows this as it comes, on one line. The others do ask.
      detail: 'Elige el país de tu tarjeta en tricigo.com.',
      country: country?.code ?? null,
    };
}

/** The phone an account proved by a code, with its "+", or null: `users.phone` does not prove anything (00599). */
export function confirmedPhone(user: { phone?: string | null; phone_confirmed_at?: string | null }): string | null {
  const digits = (user.phone ?? '').replace(/\D/g, '');
  return digits && user.phone_confirmed_at ? `+${digits}` : null;
}

/**
 * The phone that whoever pays on /recargar wrote, in E.164, or null. NETOPIA's page asks the person for a phone
 * when none comes (seen in the sandbox, 2027-01-02), so one that is not valid goes empty and the payment goes on.
 * With the plus, 15 characters at most: that page takes no more.
 */
export function typedPhone(raw: unknown): string | null {
  const phone = typeof raw === 'string' ? raw.replace(/[\s().-]/g, '') : '';
  return /^\+[1-9]\d{7,13}$/.test(phone) ? phone : null;
}

/**
 * What NETOPIA answered, as it can be kept. The row of the payment is read by whoever gets the recharge, who is not
 * always who pays. The phone and the email of who pays go out first and then comes the cut: the other way round, the
 * cut can leave a piece of them. Whatever NETOPIA sends, it never throws: the payment still has to be closed.
 */
export function keptAnswer(text: unknown, payer: Pick<NetopiaBilling, 'phone' | 'email'>): string {
  const phone = payer.phone && `\\+?${payer.phone.replace(/\D/g, '').split('').join('[\\s().-]*')}`;
  const said = [phone, payer.email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')].filter(Boolean).join('|');
  return (said ? String(text).replace(new RegExp(said, 'gi'), '***') : String(text)).slice(0, 500);
}

export function netopiaBilling(payer: {
  country: BillingCountry;
  email: string;
  phone: string | null;
  fullName: string | null | undefined;
}): NetopiaBilling {
  const [firstName = '', ...rest] = (payer.fullName ?? '').trim().split(/\s+/);
  return {
    email: payer.email,
    phone: payer.phone ?? '',
    firstName,
    lastName: rest.join(' '),
    // We ask nobody for their address: the phone says a country, not a city.
    city: '',
    country: payer.country.numeric,
    countryName: payer.country.name.en,
    state: '',
    postalCode: '',
    details: 'TriciGo wallet recharge',
  };
}

/** The headers a country, or the address it comes from, could arrive in: the ones of Cloudflare, Supabase and other proxies. */
const ORIGIN_HEADERS = [
  'cdn-loop', 'cf-connecting-ip', 'cf-connecting-ipv6', 'cf-ipcity', 'cf-ipcontinent', 'cf-ipcountry', 'cf-ray', 'cf-region', 'cf-region-code',
  'cf-visitor', 'cf-worker', 'cloudfront-viewer-address', 'cloudfront-viewer-country', 'sb-request-id', 'true-client-ip', 'x-amzn-trace-id',
  'x-client-ip', 'x-country', 'x-country-code', 'x-envoy-external-address', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-port',
  'x-forwarded-proto', 'x-geo-country', 'x-real-ip', 'x-sb-edge-region', 'x-vercel-ip-country',
];

/**
 * What the function can see of where a payment comes from, for its log: the
 * country in cf-ipcountry and which of the headers above arrived, never their
 * values (they carry the address). Supabase documents that header for the logs
 * of its gateway and does not say that a function receives it, and the rule that
 * refuses some countries reads it. Anybody can send headers to /recargar, so
 * nothing goes in as it comes, a name included: a code of two characters, names
 * of our own list, and how many other headers there were.
 */
export function originHeaders(headers: Headers): { ipcountry: string | null; names: string[]; others: number } {
  const country = headers.get('cf-ipcountry');
  const names = ORIGIN_HEADERS.filter((name) => headers.has(name));
  return {
    ipcountry: country === null || /^[A-Za-z0-9]{2}$/.test(country) ? country : 'other',
    names,
    others: [...headers.keys()].length - names.length,
  };
}

/** NETOPIA's refusal of a payment with the fields it complains about, by name and never by value. */
export function netopiaRefusal(
  error: { code?: string; message?: string; details?: unknown } | undefined,
  payer: Pick<NetopiaBilling, 'phone' | 'email'>,
): string {
  const message = error?.message ?? error?.code ?? 'NETOPIA did not return a paymentURL';
  // What comes in `details` is theirs: anything but a list with names is not worth losing the refusal for.
  const fields = (Array.isArray(error?.details) ? error.details : [])
    .map((detail: { field?: unknown } | null) => detail?.field)
    .filter((field): field is string => typeof field === 'string' && field !== '');
  return keptAnswer(fields.length ? `${message} (${fields.join(', ')})` : message, payer);
}

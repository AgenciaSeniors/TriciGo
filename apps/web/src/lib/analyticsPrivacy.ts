// ============================================================
// What of an address may reach PostHog (TG-16).
//
// The addresses of tricigo.com carry secrets and personal codes:
//   - the query: the e-mail confirmation token (/auth/email-confirmed?token=…,
//     percent-encoded by the mail, see _shared/qp-safe-url.ts), the payment
//     (?intent=…), referral, promo and gift codes, and ?return=<address>;
//   - the path: the trip share token (/track/share/…, and the old /ride/share/…
//     and /delivery/…, which next.config.ts redirects there), gift, referral
//     and promo codes, and the ids of rides, tickets and drivers;
//   - the fragment: the session after a login (#access_token=…).
// posthog-js copies the address into many properties ($current_url, $pathname,
// $referrer, $session_entry_*, $initial_*, $prev_pageview_pathname…), so this
// goes by the value and not by the property's name, and it is a list of what
// may be sent: the page as its route, and the campaign (utm_*). Whatever is not
// on the list is left out, in any encoding.
// ============================================================

import type { CaptureResult } from 'posthog-js';

/**
 * The pages of the site. A dynamic part is sent as its name ([token], [id]…),
 * except the public ones below. A path that is not here is sent as /[other].
 * analyticsPrivacy.test.ts compares the list with src/app.
 */
export const ROUTES = [
  '/',
  '/account/delete',
  '/aml',
  '/app/client/wallet',
  '/app/driver/profile/documents',
  '/app/driver/wallet',
  '/auth/callback',
  '/auth/email-confirmed',
  '/auto',
  '/blog',
  '/blog/[slug]',
  '/book',
  '/chat/[rideId]',
  '/complete-profile',
  '/conductores',
  '/contact',
  '/cookies',
  '/correos/baja',
  '/delivery-policy',
  '/driver-profile/[userId]',
  '/empresas',
  '/empresas/registro',
  '/gift/[code]',
  '/login',
  '/mensajeria',
  '/moto',
  '/negocios',
  '/notifications',
  '/privacy',
  '/profile',
  '/profile/about',
  '/profile/blocked-users',
  '/profile/corporate',
  '/profile/devices',
  '/profile/edit',
  '/profile/emergency-contact',
  '/profile/fleet',
  '/profile/help',
  '/profile/recurring-rides',
  '/profile/referral',
  '/profile/ride-preferences',
  '/profile/safety',
  '/profile/saved-locations',
  '/profile/settings',
  '/profile/trusted-contacts',
  '/promo/[code]',
  '/recargar',
  '/refer/[code]',
  '/refunds',
  '/resumen-diario/baja',
  '/rides',
  '/rides/[id]',
  '/rides/[id]/dispute',
  '/rides/[id]/lost-item',
  '/support',
  '/support/[ticketId]',
  '/terms',
  '/track/[id]',
  '/track/share/[token]',
  '/transporte',
  '/transporte/aeropuerto-la-habana',
  '/transporte/aeropuerto-la-habana/[destino]',
  '/transporte/[provincia]',
  '/transporte/[provincia]/[ciudad]',
  '/triciclo',
  '/uber-cuba',
  '/verify-phone',
  '/wallet',
  '/wallet/gift',
  '/wallet/gift/scan',
  '/wallet/receipts',
] as const;

/** Dynamic parts that name public content (a blog post, a city): their value is sent. */
const PUBLIC_PARTS = new Set(['[slug]', '[provincia]', '[ciudad]', '[destino]']);
const PUBLIC_VALUE = /^[a-z0-9-]{1,100}$/;

const CAMPAIGN_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];

/**
 * The ids of ads and mailings that posthog-js copies into properties of their
 * own, from the query of the address and from the cookies of LinkedIn and Meta
 * (fbc, fbp). None is sent. analyticsPrivacy.screen.test.tsx compares them with
 * the list inside posthog-js.
 */
export const AD_IDS = [
  'gad_source', 'mc_cid', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'twclid', 'li_fat_id',
  'igshid', 'ttclid', 'rdt_cid', 'epik', 'qclid', 'sccid', 'oppref', 'bfcid', 'irclid', '_kx', 'fbc', 'fbp',
];
/** Also left out: what the visitor typed in a search engine, which posthog-js reads from the referrer. */
const NEVER_SENT = new Set([...AD_IDS, 'ph_keyword']);

/** The property without what posthog-js puts before it for the first page of the visit or of the person. */
const baseName = (property: string) => property.replace(/^\$(?:initial_|session_entry_)?/, '');

const parts = (path: string) => path.split('/').filter((part, i) => i > 0 && (part !== '' || i > 1));
const ROUTE_PARTS = ROUTES.map(parts);

function decode(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

/** The route of a path of the site, with the query and the fragment cut. */
export function cleanPath(path: string): string {
  const pathname = path.split(/[?#]/, 1)[0]!;
  const asked = parts(pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname).map(decode);
  const isPart = (routePart: string, i: number) => routePart.startsWith('[') || routePart === asked[i];
  const route = ROUTE_PARTS.find((r) => r.length === asked.length && r.every(isPart));
  if (!route) return '/[other]';
  const shown = route.map((part, i) => (PUBLIC_PARTS.has(part) && PUBLIC_VALUE.test(asked[i] ?? '') ? asked[i] : part));
  return `/${shown.join('/')}`;
}

/**
 * The value of a utm_* parameter, or null when it does not look like the name
 * of a campaign: an address, an e-mail, a long code or an id.
 */
export function cleanCampaign(value: string): string | null {
  const isName = /^[\p{L}\p{N} _.,:+|()-]{1,100}$/u.test(value);
  const isCode = /[a-z0-9]{24}|[0-9a-f]{8}-[0-9a-f]{4}-/i.test(value);
  return isName && !isCode ? value : null;
}

/** An address of the site as its route and its campaign; of any other site, only the site. */
export function cleanUrl(address: string): string {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return '[url]';
  }
  const site = `${url.protocol}//${url.host}`;
  const ours = ['tricigo.com', 'www.tricigo.com', window.location.hostname].includes(url.hostname);
  if (!ours) return `${site}/`;
  const query = new URLSearchParams();
  for (const name of CAMPAIGN_PARAMS) {
    const value = cleanCampaign(url.searchParams.get(name) ?? '');
    if (value) query.set(name, value);
  }
  const campaign = query.toString();
  return `${site}${cleanPath(url.pathname)}${campaign ? `?${campaign}` : ''}`;
}

/** The text that may be sent in the property `name`, or null to leave the property out. */
function cleanText(name: string, text: string): string | null {
  if (CAMPAIGN_PARAMS.includes(baseName(name))) return cleanCampaign(text);
  if (text.startsWith('/')) return cleanPath(text);
  if (!text.includes('://')) return text;
  return /\s/.test(text) ? text.replace(/\S+/g, (word) => (word.includes('://') ? '[url]' : word)) : cleanUrl(text);
}

function cleanNode(node: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(node)) {
    if (NEVER_SENT.has(baseName(name))) {
      delete node[name];
    } else if (typeof value === 'string') {
      const clean = cleanText(name, value);
      if (clean === null) delete node[name];
      else node[name] = clean;
    } else if (value && typeof value === 'object') {
      cleanNode(value as Record<string, unknown>);
    }
  }
}

/** Cleans every address in an event, in place (posthog-js hands before_send its own copy), and returns it. */
export function cleanEvent(event: CaptureResult): CaptureResult {
  cleanNode(event as unknown as Record<string, unknown>);
  return event;
}

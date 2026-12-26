// ============================================================
// The unsubscribe link of the marketing e-mails: campaigns (send-bulk-email) and win_back
// (behavioral-emails). TG-3.
//
// Two addresses for the same choice, both signed for one account:
//   - the link of the footer opens tricigo.com/correos/baja#u=<account>&t=<token>. The fragment
//     never leaves the browser, and nothing changes until the person taps the button there: mail
//     scanners open links on their own.
//   - the List-Unsubscribe header (RFC 8058) names the marketing-unsubscribe Edge Function, which
//     Gmail, Yahoo or Apple Mail POST to when the person taps their own "Unsubscribe". That one has to
//     carry the account and the token in the query string.
//
// The token is HMAC-SHA256(MARKETING_UNSUBSCRIBE_SECRET, or the service key without it,
// 'marketing-email:' + account id). It only turns marketing e-mail off for that account, so a link
// that leaks cannot sign anyone in, read anything or subscribe anyone. Rotating the secret, or adding it
// after the first send, breaks the links of the e-mails already sent: set it before the first one.
// ============================================================
import { qpSafeUrl } from './qp-safe-url.ts';

export const UNSUBSCRIBE_PAGE = '/correos/baja';
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TOKEN_RE = /^[0-9a-f]{64}$/;
const enc = new TextEncoder();

export function marketingSecret(env: (name: string) => string | undefined, serviceKey: string): string {
  return env('MARKETING_UNSUBSCRIBE_SECRET') || serviceKey;
}

/** The token of one account, in hex. Only whoever holds the secret can make one. */
export async function marketingToken(secret: string, userId: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`marketing-email:${userId.toLowerCase()}`)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time comparison against the token of that account. */
export async function isMarketingToken(secret: string, userId: string, token: string): Promise<boolean> {
  if (!UUID_RE.test(userId) || !TOKEN_RE.test(token)) return false;
  const expected = await marketingToken(secret, userId);
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

/** The page of the web, with the account and the token in the fragment. Without them, the bare page. */
export function unsubscribePageUrl(webOrigin: string, userId?: string, token?: string): string {
  const page = `${webOrigin.replace(/\/+$/, '')}${UNSUBSCRIBE_PAGE}`;
  return userId && token ? `${page}#u=${userId}&t=${token}` : page;
}

export interface UnsubscribeLinks {
  /** For the footer of the e-mail. */
  page: string;
  /** For the List-Unsubscribe header. */
  oneClick: string;
}

/**
 * Both addresses for one account. qpSafeUrl: a "=" and two hex digits arrived broken in a delivered mail
 * body once. A header was never seen broken, but a broken one would fail without anybody seeing it.
 */
export async function unsubscribeLinks(
  opts: { secret: string; webOrigin: string; supabaseUrl: string; userId: string },
): Promise<UnsubscribeLinks> {
  const token = await marketingToken(opts.secret, opts.userId);
  return {
    page: qpSafeUrl(unsubscribePageUrl(opts.webOrigin, opts.userId, token)),
    oneClick: qpSafeUrl(`${opts.supabaseUrl.replace(/\/+$/, '')}/functions/v1/marketing-unsubscribe?u=${opts.userId}&t=${token}`),
  };
}

/** The headers that put "Unsubscribe" next to the sender in Gmail, Yahoo and Apple Mail (RFC 8058). */
export function listUnsubscribeHeaders(oneClickUrl: string): Record<string, string> {
  return { 'List-Unsubscribe': `<${oneClickUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
}

/** One https address, with nothing that could end the header or add another. */
export function isHeaderSafeUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 1000 && /^https:\/\/[^\s<>",]+$/.test(value);
}

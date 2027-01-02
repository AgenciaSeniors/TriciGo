// Notices to the browsers that asked for them on tricigo.com (TG-18, 00878), next to the phone pushes
// of send-push and with the same text, categories and preferences.
//
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY   the pair every notice is signed with (RFC 8292). Without
//                                         both, or when they are not a pair, all of this is off and
//                                         the site does not offer it. docs/runbooks/web-push.md.
//   VAPID_SUBJECT                         optional: who a push service writes to (mailto: or https:).
//
// Web Crypto only, no dependency: RFC 8291 (encryption) is checked with its own test vector.
//
// The address and the keys of a subscription are personal data, and whoever has them can write to
// that browser: no log has them. The message of a failed fetch has the address, so only its name is
// logged.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';

const utf8 = (text: string) => new TextEncoder().encode(text);

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function join(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// ── Signature (RFC 8292) ──

export interface Vapid {
  publicKey: string;
  subject: string;
  signer: CryptoKey;
  /** One signature per push service, used again for some hours: Apple asks not to get a new one each time. */
  tokens: Map<string, { value: string; renewAt: number }>;
}

const SIGNATURE = { name: 'ECDSA', hash: 'SHA-256' };
const P256 = { name: 'ECDSA', namedCurve: 'P-256' };
const HOUR_MS = 60 * 60 * 1000;

async function importVapid(publicKey: string, d: string, subject: string): Promise<Vapid | null> {
  try {
    const point = fromBase64Url(publicKey);
    const signer = await crypto.subtle.importKey('jwk', {
      kty: 'EC', crv: 'P-256', d, x: toBase64Url(point.slice(1, 33)), y: toBase64Url(point.slice(33)),
    }, P256, false, ['sign']);
    // Deno imports the halves of two different pairs without a word, and every notice would be refused.
    const sample = utf8('tricigo');
    const signature = await crypto.subtle.sign(SIGNATURE, signer, sample);
    const verifier = await crypto.subtle.importKey('raw', point, P256, false, ['verify']);
    if (!(await crypto.subtle.verify(SIGNATURE, verifier, signature, sample))) throw new Error('not a pair');
    return { publicKey, subject, signer, tokens: new Map() };
  } catch {
    console.error('[web-push] VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not a valid pair: browser notices are off');
    return null;
  }
}

let loaded: { from: string; vapid: Promise<Vapid | null> } | undefined;

/** The keys of this project; null, and never an error, when they are missing or wrong. */
export function loadVapid(): Promise<Vapid | null> {
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY')?.trim();
  const d = Deno.env.get('VAPID_PRIVATE_KEY')?.trim();
  if (!publicKey || !d) return Promise.resolve(null);
  const subject = Deno.env.get('VAPID_SUBJECT')?.trim() || 'mailto:soporte@tricigo.com';
  const from = `${publicKey} ${d} ${subject}`;
  if (loaded?.from !== from) loaded = { from, vapid: importVapid(publicKey, d, subject) };
  return loaded.vapid;
}

async function authorization(vapid: Vapid, endpoint: string): Promise<string> {
  const aud = new URL(endpoint).origin;
  const now = Date.now();
  let token = vapid.tokens.get(aud);
  if (!token || token.renewAt <= now) {
    const part = (value: unknown) => toBase64Url(utf8(JSON.stringify(value)));
    const claims = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud, exp: Math.floor((now + 12 * HOUR_MS) / 1000), sub: vapid.subject })}`;
    const signature = new Uint8Array(await crypto.subtle.sign(SIGNATURE, vapid.signer, utf8(claims)));
    token = { value: `${claims}.${toBase64Url(signature)}`, renewAt: now + 6 * HOUR_MS };
    vapid.tokens.set(aud, token);
  }
  return `vapid t=${token.value}, k=${vapid.publicKey}`;
}

// ── Encryption (RFC 8291, one aes128gcm record) ──

const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const RECORD_SIZE = 4096;

async function hkdf(salt: Uint8Array<ArrayBuffer>, input: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, length: number) {
  const key = await crypto.subtle.importKey('raw', input, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** The body of the request to the push service. `fixed` is for the test vector of the RFC: a notice never repeats its salt or its key. */
export async function encryptNotice(
  text: string,
  browser: { p256dh: string; auth: string },
  fixed?: { salt: Uint8Array<ArrayBuffer>; sender: CryptoKeyPair },
): Promise<Uint8Array<ArrayBuffer>> {
  const browserPoint = fromBase64Url(browser.p256dh);
  const browserKey = await crypto.subtle.importKey('raw', browserPoint, ECDH, false, []);
  const sender = fixed?.sender ?? await crypto.subtle.generateKey(ECDH, true, ['deriveBits']) as CryptoKeyPair;
  const senderPoint = new Uint8Array(await crypto.subtle.exportKey('raw', sender.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: browserKey }, sender.privateKey, 256));
  const input = await hkdf(fromBase64Url(browser.auth), shared, join(utf8('WebPush: info\0'), browserPoint, senderPoint), 32);

  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const contentKey = await crypto.subtle.importKey(
    'raw', await hkdf(salt, input, utf8('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt'],
  );
  const iv = await hkdf(salt, input, utf8('Content-Encoding: nonce\0'), 12);
  // 0x02 closes the last record, which here is the only one.
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, contentKey, join(utf8(text), new Uint8Array([2]))));

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, RECORD_SIZE);
  return join(salt, recordSize, new Uint8Array([senderPoint.length]), senderPoint, sealed);
}

// ── What is sent ──

const PUSH_SERVICES = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))$/;

/**
 * The push service of Chrome, Firefox, Safari or Edge. A browser chooses this address and this server
 * writes to it, so nothing else is taken. The same rule is in _web_push_ok (00878), which is what lets
 * an address in: supabase/tests/00878/endpoints.psv has the cases of both.
 */
export function isPushServiceUrl(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && url.port === '' && url.username === '' && url.password === ''
      && PUSH_SERVICES.test(url.hostname);
  } catch {
    return false;
  }
}

/** A ride offer, and «conéctate» to a driver who is off: only the driver app answers them. */
export function isForTheDriverApp(category: string | undefined, data: Record<string, unknown>): boolean {
  return category === 'ride_offer' || data.reason === 'driver_reactivation';
}

const INBOX = '/notifications';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONEY = new Set(['payment', 'wallet_recharge', 'wallet_recharge_refund', 'wallet_credit', 'wallet_debit']);
const HOME_OF_CAMPAIGNS = new Set(['announcement', 'campaign', 'promo']);

/**
 * The page of the site that a notice opens: the one its row opens in the inbox (notificationHref,
 * apps/web/src/lib/inboxLink.ts; web-push.test.ts compares the two), and the inbox itself for what has
 * no page of its own. Only ids that are a uuid get into it.
 */
export function noticePath(category: string | undefined, data: Record<string, unknown>): string {
  const id = (key: string) => {
    const value = data[key];
    return typeof value === 'string' && UUID.test(value) ? value : null;
  };
  const type = category ?? (typeof data.type === 'string' ? data.type : '');
  const ticket = type === 'support_ticket' ? id('ticket_id') : null;
  if (ticket) return `/support/${ticket}`;
  if (type === 'business_invitation') return '/profile/corporate';
  if (type === 'fleet_update') return '/profile/fleet';
  const ride = id('ride_id');
  if (data.event === 'dispute_opened') return ride && data.respondent === 'rider' ? `/rides/${ride}` : INBOX;
  if (ride) return `${category === 'chat' ? '/chat' : '/track'}/${ride}`;
  if (category && MONEY.has(category)) {
    const gift = id('transfer_id');
    return gift ? `/wallet?gift=${gift}` : '/wallet';
  }
  if (category === 'blog' || category === 'news') return '/blog';
  if (category && HOME_OF_CAMPAIGNS.has(category)) return '/book';
  return INBOX;
}

/** A push service takes 4096 bytes, with the 103 of the encryption. */
const MAX_TEXT_BYTES = 3_000;

/**
 * Title, text, the page it opens and the id of the subscription, with which the worker asks whether that
 * sign-in still gets the notices before it shows them (is_web_push_current, 00878). A text that does not
 * fit is cut.
 */
export function noticeText(title: string, body: string, path: string, id: string): string {
  const letters = [...body];
  let keep = letters.length;
  for (;;) {
    const text = JSON.stringify({
      title: [...title].slice(0, 200).join(''),
      body: keep < letters.length ? `${letters.slice(0, keep).join('')}…` : body,
      path,
      id,
    });
    if (keep === 0 || utf8(text).length <= MAX_TEXT_BYTES) return text;
    keep = Math.floor(keep * 0.8);
  }
}

/** What is about a ride under way is of no use once it is over: the push service drops it sooner. */
const ABOUT_NOW = new Set(['ride', 'ride_updates', 'ride_matching', 'proximity', 'chat', 'delivery', 'sos']);
const SEND_TIMEOUT_MS = 10_000;
const RETRY_AFTER_MS = 2_000;

async function post(vapid: Vapid, to: Subscription, text: string, aboutNow: boolean): Promise<number> {
  const response = await fetch(to.endpoint, {
    method: 'POST',
    // A push service does not redirect, and the next address would not be one that was checked.
    redirect: 'error',
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    headers: {
      Authorization: await authorization(vapid, to.endpoint),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: aboutNow ? '900' : '86400',
      Urgency: aboutNow ? 'high' : 'normal',
    },
    body: await encryptNotice(text, to),
  });
  await response.body?.cancel();
  return response.status;
}

interface Subscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Signing out deletes the row, and turning the notices on again makes another one. Without an answer, no. */
async function isStillThere(db: SupabaseClient, id: string): Promise<boolean> {
  const { data, error } = await db.from('web_push_subscriptions').select('id').eq('id', id).maybeSingle();
  return !error && data !== null;
}

/**
 * Writes to every browser of these people. Never rejects: whatever happens here, the phone pushes and
 * the answer of send-push are the same. A browser that no longer exists for its push service (404,
 * 410) is forgotten.
 */
export async function sendToBrowsers(
  db: SupabaseClient,
  userIds: string[],
  notice: { title: string; body: string; category?: string; data: Record<string, unknown> },
): Promise<void> {
  try {
    if (isForTheDriverApp(notice.category, notice.data)) return;
    const vapid = await loadVapid();
    if (!vapid) return;
    const { data, error } = await db.from('web_push_subscriptions').select('id, endpoint, p256dh, auth').in('user_id', userIds);
    if (error) {
      console.warn('[web-push] could not read the browsers:', error.message);
      return;
    }
    const browsers = ((data ?? []) as Subscription[]).filter((b) => isPushServiceUrl(b.endpoint));
    if (browsers.length === 0) return;

    const path = noticePath(notice.category, notice.data);
    const aboutNow = ABOUT_NOW.has(notice.category ?? '');
    const gone: string[] = [];
    const failures: string[] = [];
    await Promise.all(browsers.map(async (browser) => {
      try {
        const text = noticeText(notice.title, notice.body, path, browser.id);
        let status = await post(vapid, browser, text, aboutNow);
        // Busy or down: once more, unless the person signed out meanwhile. Shown twice, the second one
        // takes the place of the first (push-sw.js).
        if (status === 429 || status >= 500) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
          if (!(await isStillThere(db, browser.id))) {
            failures.push('ended');
            return;
          }
          status = await post(vapid, browser, text, aboutNow);
        }
        if (status === 404 || status === 410) gone.push(browser.id);
        else if (status < 200 || status > 299) failures.push(String(status));
      } catch (err) {
        failures.push((err as Error)?.name ?? 'Error');
      }
    }));

    if (gone.length > 0) {
      const { error: notDeleted } = await db.from('web_push_subscriptions').delete().in('id', gone);
      if (notDeleted) console.warn('[web-push] could not forget the browsers that are gone:', notDeleted.message);
    }
    console.info(
      `[web-push] summary: sent=${browsers.length - gone.length - failures.length} failed=${failures.length} gone=${gone.length}`
      + `${failures.length ? ` errors=${[...new Set(failures)].join(',')}` : ''}${notice.category ? ` category=${notice.category}` : ''}`,
    );
  } catch (err) {
    console.warn('[web-push] nothing was sent to the browsers:', (err as Error)?.name ?? 'Error');
  }
}

// ============================================================
// TriciGo — who may sign the app in through a link
//
// Google, Apple and the email sign-in link come back to the apps as
// `<scheme>://auth/callback#access_token=…&refresh_token=…` (and to the web as
// `…#access_token=…`). Those links are not secret: anyone can sign up, take the
// tokens of their OWN account and send the link to someone else. Until this
// module the apps and the web took any such link and replaced the session with
// it, even with another account already signed in. The victim then kept using
// the app inside the attacker's account: trips with their pickup and drop-off,
// saved places, trusted contacts and card recharges all landed there.
//
// The rule:
//   - a link never replaces the session of another account;
//   - it is taken without asking only when this device started a login a few
//     minutes ago (the pending-login marker) and, for an email link, it opens
//     the account whose email was typed;
//   - anything else asks first, showing the account the link opens (native) or
//     is refused (web, where the check has to be synchronous);
//   - in the apps, a Google or Apple link says which tap it answers (`?attempt=`):
//     one from a tap the person replaced with another opens nothing.
//
// Pure functions only: the apps keep the marker in AsyncStorage and the web in
// localStorage, both under PENDING_LOGIN_STORAGE_KEY.
// ============================================================

import { realEmail } from './validation';

export interface AuthCallbackTokens {
  accessToken: string;
  refreshToken: string;
  /** The login the link answers (withLoginAttempt); null for an email link, or the web. */
  attempt?: string | null;
}

/** A link that came back with an error in place of a session. */
export interface AuthCallbackError {
  error: string;
  /** GoTrue's own refusals carry one (user_banned, otp_expired…). */
  code: string | null;
  attempt: string | null;
}

/** Claims read from an access token WITHOUT checking its signature: only used
 *  to decide and to show the account; the session itself is still validated by
 *  Supabase when it is set. */
export interface AuthTokenClaims {
  sub: string;
  email: string | null;
  phone: string | null;
  /** Seconds since the epoch. */
  exp: number | null;
}

export type PendingLoginKind = 'oauth' | 'email_link';

export interface PendingLogin {
  kind: PendingLoginKind;
  /** Milliseconds since the epoch. */
  startedAt: number;
  /** Lowercased email the user typed for an email link; null otherwise. */
  expectedEmail: string | null;
  /** The tap that started it, when its link comes back saying so (withLoginAttempt). */
  attempt: string | null;
}

export const PENDING_LOGIN_STORAGE_KEY = 'tricigo_pending_login';

/** How long after starting a login its link is taken without asking: the
 *  Google/Apple round trip takes seconds, an email link lives one hour. */
export const PENDING_LOGIN_TTL_MS: Record<PendingLoginKind, number> = {
  oauth: 10 * 60_000,
  email_link: 60 * 60_000,
};

/** A marker dated this far in the future still counts (clock adjustments). */
const CLOCK_SKEW_MS = 60_000;

/**
 * How long after its end, by this phone's clock, a token is still handed to Supabase, which says for
 * sure. In Cuba many phones run an hour ahead: the token of a login just finished lives one hour, so
 * they read it as expired and the login ended in nothing.
 */
const EXPIRED_MARGIN_MS = 2 * 60 * 60_000;

const ATTEMPT_PARAM = 'attempt';

/** A name for one tap on Google or Apple. */
export function newLoginAttempt(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** The return address that brings the attempt back. GoTrue keeps its query, with a session and with an error. */
export function withLoginAttempt(redirectUrl: string, attempt: string): string {
  return `${redirectUrl}?${ATTEMPT_PARAM}=${attempt}`;
}

export type AuthCallbackDecision =
  | { action: 'accept' }
  | { action: 'confirm'; accountLabel: string | null }
  | { action: 'ignore'; reason: 'invalid_token' | 'already_signed_in' | 'other_account_signed_in' | 'superseded' };

/** Query and fragment of an exact `<scheme>://auth/callback` link, or null. A URL
 *  that merely contains "auth/callback" somewhere is not a sign-in link. */
function callbackParams(url: string, schemes: readonly string[]): { query: URLSearchParams; fragment: URLSearchParams } | null {
  const hashIdx = url.indexOf('#');
  const head = hashIdx < 0 ? url : url.slice(0, hashIdx);
  const queryIdx = head.indexOf('?');
  const base = (queryIdx < 0 ? head : head.slice(0, queryIdx)).toLowerCase();
  if (!schemes.some((s) => base === `${s.toLowerCase()}://auth/callback`)) return null;
  return {
    query: new URLSearchParams(queryIdx < 0 ? '' : head.slice(queryIdx + 1)),
    fragment: new URLSearchParams(hashIdx < 0 ? '' : url.slice(hashIdx + 1)),
  };
}

/** Tokens of a sign-in link (they come in the fragment), or null. */
export function parseAuthCallbackUrl(url: string, schemes: readonly string[]): AuthCallbackTokens | null {
  const params = callbackParams(url, schemes);
  const accessToken = params?.fragment.get('access_token');
  const refreshToken = params?.fragment.get('refresh_token');
  if (!params || !accessToken || !refreshToken) return null;
  return { accessToken, refreshToken, attempt: params.query.get(ATTEMPT_PARAM) || null };
}

/** The error a sign-in link came back with, or null. */
export function parseAuthCallbackError(url: string, schemes: readonly string[]): AuthCallbackError | null {
  const params = callbackParams(url, schemes);
  if (!params) return null;
  const read = (name: string) => params.fragment.get(name) || params.query.get(name) || null;
  const error = read('error');
  return error ? { error, code: read('error_code'), attempt: params.query.get(ATTEMPT_PARAM) || null } : null;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64UrlToUtf8(segment: string): string | null {
  const s = segment.replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*$/.test(s)) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of s) {
    buffer = (buffer << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  try {
    // Percent-encode the bytes and let decodeURIComponent do the UTF-8: no
    // dependency on atob/TextDecoder, which Hermes builds don't all have.
    return decodeURIComponent(bytes.map((b) => `%${b.toString(16).padStart(2, '0')}`).join(''));
  } catch {
    return null;
  }
}

export function decodeAuthTokenClaims(accessToken: string): AuthTokenClaims | null {
  const parts = accessToken.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  const json = base64UrlToUtf8(parts[1]);
  if (json === null) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(json);
  } catch {
    return null;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const p = payload as Record<string, unknown>;
  if (typeof p.sub !== 'string' || p.sub === '') return null;
  return {
    sub: p.sub,
    email: typeof p.email === 'string' && p.email !== '' ? p.email : null,
    phone: typeof p.phone === 'string' && p.phone !== '' ? p.phone : null,
    exp: typeof p.exp === 'number' ? p.exp : null,
  };
}

/** What to show for the account a link opens: its real email, or its phone. */
export function authAccountLabel(claims: AuthTokenClaims): string | null {
  const email = realEmail(claims.email);
  if (email) return email;
  const digits = claims.phone?.replace(/\D/g, '') || claims.email?.match(/^phone_(\d+)@/i)?.[1] || '';
  return digits ? `+${digits}` : null;
}

export function serializePendingLogin(
  kind: PendingLoginKind,
  now: number,
  expectedEmail?: string | null,
  attempt?: string | null,
): string {
  const email = expectedEmail?.trim().toLowerCase() || null;
  return JSON.stringify({ kind, startedAt: now, expectedEmail: email, attempt: attempt || null });
}

export function parsePendingLogin(raw: string | null | undefined): PendingLogin | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (o.kind !== 'oauth' && o.kind !== 'email_link') return null;
  if (typeof o.startedAt !== 'number' || !Number.isFinite(o.startedAt)) return null;
  return {
    kind: o.kind,
    startedAt: o.startedAt,
    expectedEmail: typeof o.expectedEmail === 'string' && o.expectedEmail !== '' ? o.expectedEmail.toLowerCase() : null,
    attempt: typeof o.attempt === 'string' && o.attempt !== '' ? o.attempt : null,
  };
}

function pendingStillValid(pending: PendingLogin | null, now: number): pending is PendingLogin {
  if (!pending) return false;
  const age = now - pending.startedAt;
  return age >= -CLOCK_SKEW_MS && age <= PENDING_LOGIN_TTL_MS[pending.kind];
}

export function decideAuthCallback(input: {
  claims: AuthTokenClaims | null;
  currentUserId: string | null;
  pending: PendingLogin | null;
  /** The login the link says it answers. */
  attempt?: string | null;
  now: number;
}): AuthCallbackDecision {
  const { claims, currentUserId, pending, attempt = null, now } = input;
  const waiting = pendingStillValid(pending, now) ? pending : null;
  // The person started another login after the one this link answers: it opens nothing, and the marker
  // stays for the link of the new one.
  if (waiting && attempt !== null && attempt !== waiting.attempt) return { action: 'ignore', reason: 'superseded' };
  if (!claims || (claims.exp !== null && claims.exp * 1000 + EXPIRED_MARGIN_MS <= now)) {
    return { action: 'ignore', reason: 'invalid_token' };
  }
  if (currentUserId) {
    return currentUserId === claims.sub
      ? { action: 'ignore', reason: 'already_signed_in' }
      : { action: 'ignore', reason: 'other_account_signed_in' };
  }
  // Here the two attempts are the same, or the link names none: that one is not the answer to a login
  // whose link would.
  if (waiting && attempt === waiting.attempt) {
    const emailMatches =
      waiting.kind !== 'email_link' ||
      !waiting.expectedEmail ||
      claims.email?.trim().toLowerCase() === waiting.expectedEmail;
    if (emailMatches) return { action: 'accept' };
  }
  return { action: 'confirm', accountLabel: authAccountLabel(claims) };
}

export type AuthCallbackErrorDecision =
  /** The answer to a login the person replaced with another. */
  | 'superseded'
  /** Nothing this phone is waiting for. */
  | 'unrequested'
  /** The person said no on the provider's page. */
  | 'refused'
  /** It has to be said: a blocked account, a provider that failed, an email link that expired. */
  | 'login_failed';

/** `startedAttempt`: the last tap since the app opened. The marker says it after that, and only for its minutes. */
export function decideAuthCallbackError(input: {
  link: AuthCallbackError;
  pending: PendingLogin | null;
  startedAttempt: string | null;
  now: number;
}): AuthCallbackErrorDecision {
  const { link, pending, startedAttempt, now } = input;
  const waiting = pendingStillValid(pending, now) ? pending : null;
  if (link.attempt !== null) {
    if (link.attempt !== (startedAttempt ?? waiting?.attempt)) return 'superseded';
  } else if (waiting?.kind !== 'email_link') {
    return 'unrequested';
  }
  // GoTrue passes on the provider's error as it came: access_denied from Google,
  // user_cancelled_authorize from Apple's page. Its own refusals carry a code, and those are not a choice.
  const saidNo = link.error === 'access_denied' || link.error === 'user_cancelled_authorize';
  return saidNo && link.code === null ? 'refused' : 'login_failed';
}

function storedSessionUserId(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { user?: { id?: unknown } } | null;
    return typeof v?.user?.id === 'string' ? v.user.id : null;
  } catch {
    return null;
  }
}

/**
 * Web: whether supabase-js may take the session in the URL (its
 * `detectSessionInUrl` callback, which must answer synchronously). Only an
 * outright accept passes; a link that would need confirming is refused.
 */
export function shouldAcceptUrlSession(
  params: Record<string, string | undefined>,
  ctx: { pendingRaw: string | null; storedSessionRaw: string | null; now: number },
): boolean {
  const accessToken = params.access_token;
  if (!accessToken) return false;
  const decision = decideAuthCallback({
    claims: decodeAuthTokenClaims(accessToken),
    currentUserId: storedSessionUserId(ctx.storedSessionRaw),
    pending: parsePendingLogin(ctx.pendingRaw),
    now: ctx.now,
  });
  return decision.action === 'accept';
}

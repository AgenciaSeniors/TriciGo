// ============================================================
// TriciGo — a session the server rejects gets refreshed
//
// auth-js decides when to refresh by comparing the stored `expires_at` with
// the phone's clock, and clockSafeAuth.ts stores `expires_at` on that same
// clock. That holds while the clock stays where it was at the refresh. On
// 2026-11-26 a driver's phone read 2026-12-31 when the session was refreshed,
// so the stored expiry was the end of December; then the clock went back to
// the real date. The token expired on the server two hours later, auth-js
// thought it had 35 days left, and the app sent it for a whole day: 2,087
// requests, every one answered 401. The driver could not go online and saw a
// balance of 0.
//
// The server's 401 is the one signal that does not depend on any clock. A 401
// from PostgREST to a request that carried a user token means the token is
// not valid any more (expired, or signed with a key the server dropped), so
// the shared fetch asks for a new session. The failed request is not retried:
// the screens retry or poll, and their next request carries the new token. If
// the refresh token is dead too, auth-js deletes the session and fires
// SIGNED_OUT, and the app shows the login screen instead of staying stuck.
// ============================================================

const REST_PATH = '/rest/v1/';
/** At most one refresh per window, however many requests fail at once. */
export const SESSION_RECOVERY_MIN_INTERVAL_MS = 30_000;

function readHeader(headers: unknown, name: string): string | null {
  if (!headers) return null;
  try {
    return new Headers(headers as HeadersInit).get(name);
  } catch {
    return null;
  }
}

/**
 * Whether a response says the user's token was rejected: a 401 from PostgREST
 * to a request whose bearer is a JWT other than the apikey. A request with only
 * the publishable key (signed out) carries the apikey as its bearer. GoTrue,
 * Edge Functions and Storage answer 401 for their own reasons and are left out.
 */
export function isRejectedUserToken(url: string, init: { headers?: unknown } | undefined, status: number): boolean {
  if (status !== 401) return false;
  if (!url.includes(REST_PATH)) return false;
  const auth = readHeader(init?.headers, 'authorization');
  if (!auth) return false;
  const match = /^Bearer\s+(\S+)$/i.exec(auth.trim());
  if (!match) return false;
  const token = match?.[1] ?? '';
  if (token.split('.').length !== 3) return false;
  return token !== readHeader(init?.headers, 'apikey');
}

/**
 * A trigger that runs `refresh` at most once at a time and at most once per
 * 30 s. The window compares the distance between the two readings of the
 * clock, so a clock that jumps back does not block refreshes until it catches
 * up. A failed refresh is swallowed: auth-js already decides whether the
 * session survives it.
 */
export function makeSessionRecovery(
  refresh: () => Promise<unknown>,
  now: () => number = () => Date.now(),
): () => void {
  let inFlight = false;
  let lastStartMs: number | null = null;
  return () => {
    if (inFlight) return;
    const t = now();
    if (lastStartMs !== null && Math.abs(t - lastStartMs) < SESSION_RECOVERY_MIN_INTERVAL_MS) return;
    lastStartMs = t;
    inFlight = true;
    let run: Promise<unknown>;
    try {
      run = Promise.resolve(refresh());
    } catch (e) {
      run = Promise.reject(e);
    }
    run.catch(() => { /* see above */ }).finally(() => {
      inFlight = false;
    });
  };
}

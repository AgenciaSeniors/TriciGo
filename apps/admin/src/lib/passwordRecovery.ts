import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Which session came from a password reset link (TG-121).
 *
 * /reset-password changes the password only for a session that GoTrue opened from the
 * reset e-mail in this browser tab: any other session (a laptop left signed in) could
 * otherwise change the password and sign every other session out.
 *
 * The panel asks for the link from the browser (resetPasswordForEmail). Its @supabase/ssr
 * client always uses PKCE: auth-js keeps the code verifier in the client's storage (the
 * cookies) as "<verifier>/PASSWORD_RECOVERY", the e-mail brings the person back to
 * /reset-password?code=..., and the client exchanges that code as soon as it is created.
 *
 * auth-js 2.99.1 does not say that this exchange was a recovery. _exchangeCodeForSession
 * reads the suffix, but _getSessionFromURL drops it: the page load fires SIGNED_IN,
 * INITIAL_SESSION and SIGNED_IN, never PASSWORD_RECOVERY. So the panel reads what auth-js
 * reads, at the same moment: recoveryAwareFetch wraps the client's fetch, and when the
 * exchange (POST /auth/v1/token?grant_type=pkce) sends the verifier stored with that
 * suffix and GoTrue answers with a session, it marks that session before auth-js sees the
 * answer. Only the e-mail's code passes GoTrue's check of that verifier. A session from
 * any other sign-in, or an exchange that fails, is never marked. A PASSWORD_RECOVERY event
 * (implicit flow, verifyOtp) still marks too.
 *
 * The mark is the session's `session_id` claim (it survives token refreshes) and the
 * user, kept in sessionStorage for this tab, for RECOVERY_MAX_AGE_MS. A session with no
 * `session_id` never counts.
 */

const STORAGE_KEY = 'tricigo_password_recovery';
/** A reset link opened more than an hour ago no longer changes the password from this tab. */
export const RECOVERY_MAX_AGE_MS = 60 * 60 * 1000;
/** What resetPasswordForEmail appends to the code verifier it stores (auth-js getCodeChallengeAndMethod). */
const RECOVERY_SUFFIX = 'PASSWORD_RECOVERY';

/** The part of a session the mark needs. A GoTrue token answer has it too. */
export interface RecoverySessionLike {
  access_token?: string | null;
  user?: { id?: string | null } | null;
}

interface RecoveryMark {
  userId: string;
  sessionId: string;
  at: number;
}

let memoryMark: RecoveryMark | null = null;
const watched = new WeakSet<object>();

/** The `session_id` claim of the session's access token, or null. */
export function sessionIdOf(session: Pick<RecoverySessionLike, 'access_token'> | null | undefined): string | null {
  const payload = session?.access_token?.split('.')[1];
  if (!payload) return null;
  try {
    const text = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    const claims = JSON.parse(text) as Record<string, unknown>;
    return typeof claims.session_id === 'string' && claims.session_id ? claims.session_id : null;
  } catch {
    return null;
  }
}

function readMark(): RecoveryMark | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return memoryMark;
    const mark = JSON.parse(raw) as Partial<RecoveryMark>;
    if (typeof mark.userId !== 'string' || typeof mark.sessionId !== 'string' || typeof mark.at !== 'number') {
      return null;
    }
    return { userId: mark.userId, sessionId: mark.sessionId, at: mark.at };
  } catch {
    return memoryMark;
  }
}

/** Records that this session came from a reset link. */
export function markPasswordRecovery(session: RecoverySessionLike | null | undefined): void {
  const sessionId = sessionIdOf(session);
  const userId = session?.user?.id;
  if (!sessionId || !userId) return;
  memoryMark = { userId, sessionId, at: Date.now() };
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(memoryMark));
  } catch {
    // Storage blocked: the mark lives in memory for this page.
  }
}

export function clearPasswordRecovery(): void {
  memoryMark = null;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing stored.
  }
}

/** True only for the session a reset link opened in this tab, within the hour. */
export function isRecoverySession(session: RecoverySessionLike | null | undefined): boolean {
  const sessionId = sessionIdOf(session);
  const userId = session?.user?.id;
  if (!sessionId || !userId) return false;
  const mark = readMark();
  if (!mark || mark.sessionId !== sessionId || mark.userId !== userId) return false;
  // Math.abs: a clock that jumped back must not stretch the hour.
  return Math.abs(Date.now() - mark.at) < RECOVERY_MAX_AGE_MS;
}

/** Listens for PASSWORD_RECOVERY on this client, once. Call it right after creating the client. */
export function watchPasswordRecovery(client: Pick<SupabaseClient, 'auth'>): void {
  if (typeof window === 'undefined' || watched.has(client)) return;
  watched.add(client);
  client.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') markPasswordRecovery(session);
    else if (event === 'SIGNED_OUT') clearPasswordRecovery();
  });
}

// Loosely typed (input/init: any) like makeTimeoutFetch, which it wraps.
type FetchLike = (input: any, init?: any) => Promise<Response>;

/** The code verifier a PKCE code exchange sends (POST /auth/v1/token?grant_type=pkce), or null for any other request. */
function exchangeVerifier(input: unknown, init: unknown): string | null {
  const target = input as { href?: unknown; url?: unknown } | null | undefined;
  const url = typeof input === 'string' ? input : (target?.href ?? target?.url);
  if (typeof url !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!parsed.pathname.endsWith('/auth/v1/token') || parsed.searchParams.get('grant_type') !== 'pkce') return null;
  const body = (init as { body?: unknown } | null | undefined)?.body;
  if (typeof body !== 'string') return null;
  try {
    const verifier = (JSON.parse(body) as { code_verifier?: unknown }).code_verifier;
    return typeof verifier === 'string' && verifier ? verifier : null;
  } catch {
    return null;
  }
}

/**
 * The verifier resetPasswordForEmail left in this client's storage, without its suffix,
 * or null if the stored one is not a reset's. Read the way auth-js reads it in
 * _exchangeCodeForSession. GoTrueClient keeps the storage and its key in `storage` and
 * `storageKey` (protected in its types): if they are not there, nothing counts.
 */
async function storedRecoveryVerifier(client: Pick<SupabaseClient, 'auth'> | null | undefined): Promise<string | null> {
  const auth = client?.auth as unknown as
    | { storage?: { getItem?: (key: string) => unknown } | null; storageKey?: unknown }
    | undefined;
  const storage = auth?.storage;
  if (!storage || typeof storage.getItem !== 'function' || typeof auth?.storageKey !== 'string') return null;
  const raw = await storage.getItem(`${auth.storageKey}-code-verifier`);
  if (typeof raw !== 'string' || !raw) return null;
  let value: unknown = raw;
  try {
    value = JSON.parse(raw);
  } catch {
    // auth-js takes a value that is not JSON as it is.
  }
  if (typeof value !== 'string') return null;
  const [verifier, kind, ...rest] = value.split('/');
  return verifier && kind === RECOVERY_SUFFIX && rest.length === 0 ? verifier : null;
}

/**
 * Wraps the browser client's fetch so that the PKCE exchange of a reset link marks the
 * session it opens (see the top of this file). Every other request goes through as it
 * is. `client` returns the client once it exists: auth-js only fetches after
 * createBrowserClient returned, because its start awaits first.
 */
export function recoveryAwareFetch(
  inner: FetchLike,
  client: () => Pick<SupabaseClient, 'auth'> | null | undefined,
): FetchLike {
  return async (input, init) => {
    const sent = exchangeVerifier(input, init);
    if (!sent) return inner(input, init);
    // Read before sending: auth-js deletes the verifier as soon as GoTrue answers.
    const stored = await storedRecoveryVerifier(client()).catch(() => null);
    const response = await inner(input, init);
    if (stored === sent && response.ok) {
      try {
        markPasswordRecovery((await response.clone().json()) as RecoverySessionLike);
      } catch {
        // No session in the answer: auth-js reports it, and there is nothing to mark.
      }
    }
    return response;
  };
}

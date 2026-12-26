// ============================================================
// TriciGo — who is calling, and "no internet" is not "no session" (TG-91)
//
// `auth.getUser()` asks GoTrue over the network. Without internet it resolved
// with no user, and services that read it to learn the caller's id threw
// AuthError: a rider in Cuba on a Wi-Fi without internet tapped "Solicitar
// viaje" and was told the session had expired (QA 2026-12-06).
//
// `requireCallerId` still asks GoTrue: that answer is the only check, in the
// app, that the session was not revoked (a blocked account, "sign out
// everywhere": PostgREST only checks the token's signature and expiry). It
// just tells the two failures apart: GoTrue did not answer → NetworkError
// ("Sin conexión"); GoTrue answered that there is no session → AuthError.
//
// `currentCallerId` is for best-effort uses (picking a price variant): it
// reads the session the app already holds and never throws.
//
// `requireSession` is for a request that must be about one known account
// (deleting it): it gives the id and the token of the same session, so the
// request is sent with that token and nobody else can be meant.
// ============================================================

import type { Session } from '@supabase/supabase-js';
import { getSupabaseClient } from '../client';
import { AuthError, NetworkError } from '../errors';

type SupabaseClient = ReturnType<typeof getSupabaseClient>;

/** GoTrue's error for a request that never got an answer (no network, our timeout, 502-504). */
function isRetryableFetchError(error: unknown): boolean {
  return (error as { name?: string } | null)?.name === 'AuthRetryableFetchError';
}

/**
 * The signed-in user's id, confirmed by GoTrue.
 *
 * Throws NetworkError when GoTrue could not be reached, and AuthError when it
 * answered that there is no valid session (none in memory, revoked, expired).
 */
export async function requireCallerId(supabase: SupabaseClient = getSupabaseClient()): Promise<string> {
  let result: Awaited<ReturnType<SupabaseClient['auth']['getUser']>>;
  try {
    result = await supabase.auth.getUser();
  } catch (err) {
    if (isRetryableFetchError(err)) throw new NetworkError();
    throw err;
  }
  const userId = result.data.user?.id;
  if (userId) return userId;
  if (isRetryableFetchError(result.error)) throw new NetworkError();
  throw new AuthError();
}

/** The signed-in user's id from the session in memory (it only goes out to renew an expired token), or null. Never throws. */
export async function currentCallerId(supabase: SupabaseClient = getSupabaseClient()): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user?.id ?? null;
  } catch {
    return null;
  }
}

/** Before each new look at a session that could not be read: a phone's storage can fail for a moment. */
const SESSION_RETRY_MS = [250, 750];

/** The session on this device. A read that brings none is repeated twice: a failed read looks the same as no session. */
export async function readSession(supabase: SupabaseClient = getSupabaseClient()): Promise<Session | null> {
  for (let attempt = 0; ; attempt++) {
    let failure: unknown = null;
    try {
      const { data, error } = await supabase.auth.getSession();
      if (data.session) return data.session;
      failure = error;
    } catch (err) {
      failure = err;
    }
    // The session is there, with an expired token that could not be renewed.
    if (isRetryableFetchError(failure)) throw new NetworkError();
    const wait = SESSION_RETRY_MS[attempt];
    if (wait === undefined) return null;
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

/** The account that is signed in and its token, from one session. Throws NetworkError or AuthError when it cannot be known. */
export async function requireSession(supabase: SupabaseClient = getSupabaseClient()): Promise<{ userId: string; token: string }> {
  const session = await readSession(supabase);
  if (!session?.user?.id || !session.access_token) throw new AuthError();
  return { userId: session.user.id, token: session.access_token };
}

/** What supabase-js keeps to itself and this needs. `endSessionOf.test.ts` runs it against the installed version. */
interface AuthInternals {
  url: string;
  headers: Record<string, string>;
  fetch: typeof fetch;
  initializePromise: Promise<unknown>;
  lockAcquireTimeout: number;
  _acquireLock<T>(timeout: number, run: () => Promise<T>): Promise<T>;
  storage: { getItem(key: string): string | null | Promise<string | null> };
  storageKey: string;
  _removeSession(): Promise<void>;
}

const internals = (supabase: SupabaseClient) => supabase.auth as unknown as AuthInternals;

/**
 * What GoTrue says of the account a token is from: it no longer exists (`gone`), the token is no
 * longer good and tells nothing (`refused`), or `unknown`: it is there, or there was no answer.
 *
 * Not `getUser(token)`: when that token's session was closed, supabase-js also removes the one
 * stored here, whoever it is of.
 */
export async function askIfGone(token: string, supabase: SupabaseClient = getSupabaseClient()): Promise<'gone' | 'refused' | 'unknown'> {
  const auth = internals(supabase);
  try {
    // Called on its own: the browser's fetch refuses to run as the method of another object.
    const { fetch: request } = auth;
    const answer = await request(`${auth.url}/user`, { headers: { ...auth.headers, Authorization: `Bearer ${token}` } });
    if (answer.status !== 401 && answer.status !== 403 && answer.status !== 404) return 'unknown';
    const body = await answer.json().catch(() => null) as { code?: unknown; error_code?: unknown } | null;
    const reason = typeof body?.code === 'string' ? body.code : body?.error_code;
    // Without a reason it was not GoTrue who answered: a Wi-Fi's sign-in page, a proxy.
    if (typeof reason !== 'string') return 'unknown';
    return reason === 'user_not_found' ? 'gone' : 'refused';
  } catch {
    return 'unknown';
  }
}

/**
 * Ends the session on this device if it is `userId`'s, an account that no longer exists, and never
 * another one's. True when it was ended or another account has it; false when nothing could be
 * read, or it is still there: whoever called tries again.
 *
 * Not `getSession()` and then `signOut()`: a `setSession` waiting for its turn runs between the
 * two, and the sign-out ends that one. Here the look and the end are one turn, with only the
 * phone's own storage in between. The server is not told: with the account went all its sessions.
 */
export async function endSessionOf(userId: string, supabase: SupabaseClient = getSupabaseClient()): Promise<boolean> {
  const auth = internals(supabase);
  const owner = async () => {
    const stored = await auth.storage.getItem(auth.storageKey);
    return stored ? (JSON.parse(stored) as Session | null)?.user?.id : undefined;
  };
  try {
    await auth.initializePromise;
    return await auth._acquireLock(auth.lockAcquireTimeout, async () => {
      const id = await owner();
      if (id !== userId) return id !== undefined;
      await auth._removeSession();
      // The phone's storage does not say when it could not remove something.
      return await owner() !== userId;
    });
  } catch {
    return false;
  }
}

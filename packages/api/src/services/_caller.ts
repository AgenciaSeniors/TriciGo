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
// ============================================================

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

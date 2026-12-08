// ============================================================
// TriciGo — who is calling, from the local session (TG-91)
//
// `auth.getUser()` asks GoTrue over the network. Without internet it resolves
// with no user, and services that read it to learn the caller's id threw
// AuthError: a rider in Cuba on a Wi-Fi without internet tapped "Solicitar
// viaje" and was told the session had expired (QA 2026-12-06).
//
// The caller's id does not need the network. `getSession()` reads the session
// the app already holds, and only goes out to renew an expired token. The
// server still checks the token on the request itself (RLS), so nothing is
// trusted that was not before.
// ============================================================

import { getSupabaseClient } from '../client';
import { AuthError, NetworkError } from '../errors';

type SupabaseClient = ReturnType<typeof getSupabaseClient>;

/** GoTrue's error for a renewal that never reached the server (no network, 502-504). */
function isRetryableFetchError(error: unknown): boolean {
  return (error as { name?: string } | null)?.name === 'AuthRetryableFetchError';
}

/**
 * The signed-in user's id, from the session in memory.
 *
 * Throws NetworkError when the token had to be renewed and the renewal could
 * not reach the server, and AuthError when there is no session at all.
 */
export async function requireCallerId(supabase: SupabaseClient = getSupabaseClient()): Promise<string> {
  let result: Awaited<ReturnType<SupabaseClient['auth']['getSession']>>;
  try {
    result = await supabase.auth.getSession();
  } catch (err) {
    if (isRetryableFetchError(err) || err instanceof TypeError) throw new NetworkError();
    throw err;
  }
  const userId = result.data.session?.user?.id;
  if (userId) return userId;
  if (isRetryableFetchError(result.error)) throw new NetworkError();
  throw new AuthError();
}

/** The signed-in user's id, or null: for best-effort uses that must never throw. */
export async function currentCallerId(supabase: SupabaseClient = getSupabaseClient()): Promise<string | null> {
  try {
    return await requireCallerId(supabase);
  } catch {
    return null;
  }
}

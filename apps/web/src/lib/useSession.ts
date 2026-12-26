'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSupabaseClient } from '@tricigo/api';

/**
 * auth-js keeps trying to renew an expired session for up to a minute before it
 * answers. After this long the page says that it could not open the account,
 * and it still opens by itself when an answer arrives.
 */
export const SESSION_PATIENCE_MS = 12_000;
/** Without a connection there is no answer to wait for. A session that is still valid is read at once. */
const OFFLINE_PATIENCE_MS = 1_000;

export type Session =
  | { state: 'in'; userId: string }
  /** unreachable: there is a session, and it could not be opened. It is not a signed-out visitor. */
  | { state: 'checking' | 'out' | 'unreachable' };

async function readSession(): Promise<Session> {
  try {
    const { data: { session }, error } = await getSupabaseClient().auth.getSession();
    if (session?.user) return { state: 'in', userId: session.user.id };
    // An expired session that could not be renewed for lack of a connection is
    // still a session: the login could not open it either.
    return { state: error?.name === 'AuthRetryableFetchError' ? 'unreachable' : 'out' };
  } catch {
    return { state: 'unreachable' };
  }
}

/** The session of this browser, followed when it changes in this tab or in another one. */
export function useSession(): { session: Session; retry: () => void; retrying: boolean } {
  const [session, setSession] = useState<Session>({ state: 'checking' });
  const [retrying, setRetrying] = useState(false);
  const latest = useRef(0);
  /** The read on its way, if any, no longer counts. */
  const drop = useCallback(() => { latest.current++; }, []);

  const check = useCallback(async () => {
    const read = ++latest.current;
    setRetrying(true);
    const patience = setTimeout(() => {
      if (read !== latest.current) return;
      setSession((now) => (now.state === 'checking' ? { state: 'unreachable' } : now));
    }, navigator.onLine ? SESSION_PATIENCE_MS : OFFLINE_PATIENCE_MS);
    const next = await readSession();
    clearTimeout(patience);
    // A sign-in or a sign-out that happened meanwhile is newer than this read.
    if (read !== latest.current) return;
    setRetrying(false);
    setSession(next);
  }, []);

  useEffect(() => {
    void check();
    const { data } = getSupabaseClient().auth.onAuthStateChange((event, current) => {
      const userId = current?.user?.id;
      // The first event has no session both when there is none and when it could
      // not be renewed. check() tells the two apart.
      if (!userId && event !== 'SIGNED_OUT') return;
      drop();
      setRetrying(false);
      setSession((now) => {
        if (!userId) return { state: 'out' };
        return now.state === 'in' && now.userId === userId ? now : { state: 'in', userId };
      });
    });
    return () => {
      drop();
      data.subscription.unsubscribe();
    };
  }, [check, drop]);

  useEffect(() => {
    if (session.state !== 'unreachable') return;
    window.addEventListener('online', check);
    return () => window.removeEventListener('online', check);
  }, [session.state, check]);

  return { session, retry: check, retrying };
}

/**
 * For a save made of several requests: between two of them another account can
 * sign in, in another tab, and the ones that go by the session (its metadata,
 * its email) would change that account. Throws when it is no longer `userId`.
 */
export async function stillSignedIn(userId: string): Promise<void> {
  const { data: { session } } = await getSupabaseClient().auth.getSession();
  if (session?.user.id !== userId) throw new Error('Another account signed in while this was being saved');
}

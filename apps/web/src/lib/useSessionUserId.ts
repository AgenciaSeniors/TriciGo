'use client';

// TG-273: the account signed in right now, kept up to date when the session
// changes in this tab (sign in, sign out, another account). A page that shows
// a company request result uses it so a result of a previous account is never
// shown to, or confirmed by, the next one.
import { useEffect, useState } from 'react';
import { getSupabaseClient } from '@tricigo/api';

/** loading is true until the first session read answered. */
export function useSessionUserId(): { userId: string | null; loading: boolean } {
  const [state, setState] = useState<{ userId: string | null; loading: boolean }>({ userId: null, loading: true });
  useEffect(() => {
    const auth = getSupabaseClient().auth;
    let alive = true;
    const set = (userId: string | null) => {
      if (!alive) return;
      setState((prev) => (prev.userId === userId && !prev.loading ? prev : { userId, loading: false }));
    };
    void auth.getSession().then(({ data: { session } }) => set(session?.user?.id ?? null), () => set(null));
    const { data } = auth.onAuthStateChange((_event, session) => set(session?.user?.id ?? null));
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, []);
  return state;
}

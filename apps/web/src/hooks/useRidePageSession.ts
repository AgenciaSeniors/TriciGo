import { useEffect, useState } from 'react';
import { getSupabaseClient } from '@tricigo/api';

/** Scope a private ride page to the account as well as the route. */
export function useRidePageSession(): { userId: string | null; authLoading: boolean } {
  const [session, setSession] = useState<{ userId: string | null } | null>(null);
  useEffect(() => {
    const { data: { subscription } } = getSupabaseClient().auth.onAuthStateChange((_event, value) => {
      setSession({ userId: value?.user.id ?? null });
    });
    return () => subscription.unsubscribe();
  }, []);
  return { userId: session?.userId ?? null, authLoading: session === null };
}

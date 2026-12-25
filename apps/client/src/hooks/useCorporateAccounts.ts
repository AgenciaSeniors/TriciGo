import { useCallback, useEffect, useRef, useState } from 'react';
import { corporateService } from '@tricigo/api';
import type { CorporateAccount } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';

const NO_ACCOUNTS: CorporateAccount[] = [];

/** `readOnMount: false`: whoever uses it calls `refetch` when it needs the list. */
export function useCorporateAccounts({ readOnMount = true } = {}) {
  const user = useAuthStore((s) => s.user);
  // Each read keeps the account it was read for: after a sign out or another
  // account signs in, the previous account's companies are never returned,
  // not even while the new read is on its way (TG-273 B1).
  const [read, setRead] = useState<{ ownerId: string; list: CorporateAccount[] } | null>(null);
  const loaded = !!user && read?.ownerId === user.id;
  const accounts = loaded ? read!.list : NO_ACCOUNTS;
  const readSeq = useRef(0);
  const [loading, setLoading] = useState(false);

  // Exposed so callers can re-fetch on focus / foreground (stale-on-mount:
  // an admin approving/denying a membership should reflect without a restart).
  const refetch = useCallback(() => {
    if (!user) return;
    const ownerId = user.id;
    const seq = ++readSeq.current;
    setLoading(true);
    corporateService
      .getMyAccounts(ownerId)
      .then((data) => { if (seq === readSeq.current) setRead({ ownerId, list: data }); })
      .catch(() => {
        // The list already read stays.
      })
      .finally(() => { if (seq === readSeq.current) setLoading(false); });
  }, [user]);

  useEffect(() => {
    if (readOnMount) refetch();
  }, [readOnMount, refetch]);

  /** `loaded`: the list was read. Until then an empty one only means that it is not known. */
  return { accounts, loaded, loading, refetch };
}

import { useCallback, useEffect, useState } from 'react';
import { corporateService } from '@tricigo/api';
import type { CorporateAccount } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';

const NO_ACCOUNTS: CorporateAccount[] = [];

export function useCorporateAccounts() {
  const user = useAuthStore((s) => s.user);
  // Each read keeps the account it was read for: after a sign out or another
  // account signs in, the previous account's companies are never returned,
  // not even while the new read is on its way (TG-273 B1).
  const [read, setRead] = useState<{ ownerId: string; list: CorporateAccount[] } | null>(null);
  const accounts = user && read?.ownerId === user.id ? read.list : NO_ACCOUNTS;
  const [loading, setLoading] = useState(false);

  // Exposed so callers can re-fetch on focus / foreground (stale-on-mount:
  // an admin approving/denying a membership should reflect without a restart).
  const refetch = useCallback(() => {
    if (!user) return;
    const ownerId = user.id;
    setLoading(true);
    corporateService
      .getMyAccounts(ownerId)
      .then((data) => setRead({ ownerId, list: data }))
      .catch(() => {
        // No corporate accounts
      })
      .finally(() => setLoading(false));
  }, [user]);

  useEffect(() => {
    refetch();
  }, [refetch]);

  return { accounts, loading, refetch };
}

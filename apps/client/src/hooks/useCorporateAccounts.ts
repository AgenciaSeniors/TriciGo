import { useCallback, useEffect, useRef, useState } from 'react';
import { corporateService } from '@tricigo/api';
import type { CorporateAccount } from '@tricigo/types';
import { askUntilAnswered } from '@/lib/askUntilAnswered';
import { useAuthStore } from '@/stores/auth.store';

const NO_ACCOUNTS: CorporateAccount[] = [];

/** `readOnMount: false`: whoever uses it calls `refetch` when it needs the list. */
export function useCorporateAccounts({ readOnMount = true } = {}) {
  // The account, not its profile: a new name or photo is the same person, and must not drop a read on its way.
  const userId = useAuthStore((s) => s.user?.id);
  // Each read keeps the account it was read for: after a sign out or another
  // account signs in, the previous account's companies are never returned,
  // not even while the new read is on its way (TG-273 B1).
  const [read, setRead] = useState<{ ownerId: string; list: CorporateAccount[] } | null>(null);
  const loaded = !!userId && read?.ownerId === userId;
  const accounts = loaded ? read!.list : NO_ACCOUNTS;
  const stopReading = useRef<() => void>(() => undefined);
  const [loading, setLoading] = useState(false);

  // Exposed so callers can re-fetch on focus / foreground (stale-on-mount:
  // an admin approving/denying a membership should reflect without a restart).
  const refetch = useCallback(() => {
    if (!userId) return;
    const ownerId = userId;
    setLoading(true);
    // Asked for once, a request lost on the way left the rider without the choice and with no notice
    // (TG-486). A new read stops the one before, so an older answer never lands. While it is not
    // answered, the list there was stays.
    stopReading.current();
    stopReading.current = askUntilAnswered(
      () => corporateService.getMyAccounts(ownerId),
      (list) => { setRead({ ownerId, list }); setLoading(false); },
      () => setLoading(false),
    );
  }, [userId]);

  useEffect(() => {
    if (readOnMount) refetch();
    return () => stopReading.current();
  }, [readOnMount, refetch]);

  /** `loaded`: the list was read. Until then an empty one only means that it is not known. */
  return { accounts, loaded, loading, refetch };
}

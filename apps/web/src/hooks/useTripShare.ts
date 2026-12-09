import { useCallback, useEffect, useState } from 'react';
import { rideService, trustedContactService } from '@tricigo/api';
import { isTripShared, sharedByRiderKey } from '@tricigo/utils/shareRide';
import { forgetRideShared, rememberRideShared, wasRideSharedByRider } from '../lib/rideShare';

/**
 * "Viaje compartido · Dejar de compartir" on the web's ride screen, as in the
 * app's RideActiveView (TG-18, point 7).
 *
 * - `tripShared` follows the app's rule (`isTripShared`): there is a link, and
 *   the rider shared it from this browser or has trusted contacts who get it
 *   automatically.
 * - `markShared` records a share (the "Compartir viaje" copy, the delivery
 *   "link + code").
 * - `revoke` clears the link with `rideService.revokeShareToken`, the same call
 *   the app makes. The page polls the ride every few seconds, and a poll that
 *   started before the revoke can still bring the old link back: the revoked
 *   link is remembered so it never shows as shared again.
 */
export function useTripShare(input: {
  rideId: string | undefined;
  shareToken: string | null | undefined;
  userId: string | null;
  /** Reload the ride after a revoke. */
  refresh: () => void;
}): {
  /** The ride's link, or null once revoked (a stale poll may still carry it). */
  shareToken: string | null;
  tripShared: boolean;
  markShared: () => void;
  revoke: () => Promise<boolean>;
  revoking: boolean;
} {
  const { rideId, shareToken, userId, refresh } = input;
  const [mark, setMark] = useState<{ rideId: string; shared: boolean } | null>(null);
  const [autoShareContacts, setAutoShareContacts] = useState(0);
  const [revokedToken, setRevokedToken] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);

  useEffect(() => {
    if (!rideId) return;
    setMark({ rideId, shared: wasRideSharedByRider(rideId) });
    // A share from another tab (Profile → Seguridad) shows here too.
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === sharedByRiderKey(rideId)) {
        setMark({ rideId, shared: wasRideSharedByRider(rideId) });
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [rideId]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    trustedContactService.getContacts(userId)
      .then((contacts) => { if (!cancelled) setAutoShareContacts(contacts.filter((c) => c.auto_share).length); })
      .catch(() => { /* no contacts known */ });
    return () => { cancelled = true; };
  }, [userId]);

  const markShared = useCallback(() => {
    if (!rideId) return;
    rememberRideShared(rideId);
    setMark({ rideId, shared: true });
  }, [rideId]);

  const revoke = useCallback(async () => {
    if (!rideId || !userId) return false;
    setRevoking(true);
    try {
      await rideService.revokeShareToken(rideId, userId);
      forgetRideShared(rideId);
      setMark({ rideId, shared: false });
      if (shareToken) setRevokedToken(shareToken);
      refresh();
      return true;
    } catch {
      return false;
    } finally {
      setRevoking(false);
    }
  }, [rideId, userId, shareToken, refresh]);

  const liveToken = shareToken && shareToken !== revokedToken ? shareToken : null;
  const sharedByRider = !!rideId && mark !== null && mark.rideId === rideId && mark.shared;
  return {
    shareToken: liveToken,
    tripShared: isTripShared({ shareToken: liveToken, sharedByRider, autoShareContacts }),
    markShared,
    revoke,
    revoking,
  };
}

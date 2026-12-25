import { useCallback, useEffect, useRef, useState } from 'react';
import { rideService, trustedContactService } from '@tricigo/api';
import { isTripShared, sharedByRiderKey } from '@tricigo/utils/shareRide';
import { contactsRetryDelayMs, forgetRideShared, rememberRideShared, wasRideSharedByRider } from '../lib/rideShare';

/**
 * "Viaje compartido · Dejar de compartir" on the web's ride screen, as in the
 * app's RideActiveView (TG-18, point 7).
 *
 * - A guest link can be revoked as soon as it exists. Regular links can be
 *   revoked after a manual share or when trusted contacts get them automatically.
 * - `markShared` records a share of one link (the "Compartir viaje" copy, the
 *   delivery "link + code"). The browser can answer long after the tap: by then
 *   the link may be revoked, here or on another device, and nothing is recorded.
 *   `isOutdated` says so, for what the page would write on screen.
 * - `revoke` clears the link with `rideService.revokeShareToken`, the same call
 *   the app makes. The page reads the ride every few seconds, and a read that
 *   started before the revoke can still answer with a link the server no longer
 *   has. Two guards keep it off screen: `onRevoked` lets the page drop the link
 *   it holds and ignore the link of every read that started before
 *   (`createShareReadGuard`), and every link this tab revoked stays hidden for
 *   good, so not even a lagging read can show it again.
 */
export function useTripShare(input: {
  rideId: string | undefined;
  shareToken: string | null | undefined;
  userId: string | null;
  guestRide?: boolean;
  /**
   * Called as soon as a revoke finished, before anything else runs: the page
   * drops the link from the ride it holds, marks its reads in flight as stale
   * and reads the ride again.
   */
  onRevoked: () => void;
}): {
  /** The ride's link, or null once revoked (a stale read may still carry it). */
  shareToken: string | null;
  tripShared: boolean;
  markShared: (token: string) => void;
  isOutdated: (token: string) => boolean;
  revoke: () => Promise<boolean>;
  revoking: boolean;
} {
  const { rideId, shareToken, userId, guestRide = false, onRevoked } = input;
  const [mark, setMark] = useState<{ rideId: string; shared: boolean } | null>(null);
  /** Trusted contacts who get the link automatically; null while not known yet. */
  const [autoShareContacts, setAutoShareContacts] = useState<number | null>(null);
  const [revokedTokens, setRevokedTokens] = useState<ReadonlySet<string>>(() => new Set());
  // The same, for an answer that arrives before the next render.
  const revokedRef = useRef(new Set<string>());
  const currentRef = useRef(shareToken);
  currentRef.current = shareToken;
  // The links the ride has had on this page. One that is gone was revoked, wherever it was. A link just
  // created is not here until a read brings it.
  const seenRef = useRef(new Set<string>());
  if (shareToken) seenRef.current.add(shareToken);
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

  // The trusted contacts, asked again after a failure (cross-review R1-02): a
  // network error on the first request used to leave a rider with auto-share
  // contacts without "Dejar de compartir" until the page was reloaded.
  useEffect(() => {
    setAutoShareContacts(null);
    if (!userId || guestRide) return;
    let cancelled = false;
    let known = false;
    let inFlight = false;
    let failures = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      if (cancelled || known || inFlight) return;
      if (retry !== undefined) {
        clearTimeout(retry);
        retry = undefined;
      }
      inFlight = true;
      trustedContactService.getContacts(userId).then(
        (contacts) => {
          inFlight = false;
          if (cancelled) return;
          known = true;
          setAutoShareContacts(contacts.filter((c) => c.auto_share).length);
        },
        () => {
          inFlight = false;
          if (cancelled) return;
          failures += 1;
          retry = setTimeout(load, contactsRetryDelayMs(failures));
        },
      );
    };
    // Back online, or back on the tab: ask now instead of waiting for the retry.
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    load();
    window.addEventListener('online', load);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      if (retry !== undefined) clearTimeout(retry);
      window.removeEventListener('online', load);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId, guestRide]);

  // Revoked here or on another device, or replaced: a ride has one link at a time.
  const isOutdated = useCallback((token: string) =>
    revokedRef.current.has(token)
    || (currentRef.current ? currentRef.current !== token : seenRef.current.has(token)), []);

  const markShared = useCallback((token: string) => {
    if (!rideId || isOutdated(token)) return;
    rememberRideShared(rideId);
    setMark({ rideId, shared: true });
  }, [rideId, isOutdated]);

  const revoke = useCallback(async () => {
    if (!rideId || !userId) return false;
    setRevoking(true);
    try {
      await rideService.revokeShareToken(rideId, userId);
      if (shareToken) revokedRef.current.add(shareToken);
      // First, with nothing in between: a read that answers after this line
      // started before the revoke finished.
      onRevoked();
      forgetRideShared(rideId);
      setMark({ rideId, shared: false });
      if (shareToken) setRevokedTokens((prev) => new Set(prev).add(shareToken));
      return true;
    } catch {
      return false;
    } finally {
      setRevoking(false);
    }
  }, [rideId, userId, shareToken, onRevoked]);

  const liveToken = shareToken && !revokedTokens.has(shareToken) ? shareToken : null;
  const sharedByRider = !!rideId && mark !== null && mark.rideId === rideId && mark.shared;
  return {
    shareToken: liveToken,
    tripShared: guestRide ? !!liveToken
      : isTripShared({ shareToken: liveToken, sharedByRider, autoShareContacts: autoShareContacts ?? 0 }),
    markShared,
    isOutdated,
    revoke,
    revoking,
  };
}

import { useEffect, useRef, useState } from 'react';
import { rideService } from '@tricigo/api';
import { isRideChatOpen } from '@tricigo/utils';

/** How often a chat whose ride is not in the store asks for the ride status. */
export const CHAT_STATUS_POLL_MS = 20_000;

/**
 * Status of the ride whose chat is on screen, for closing the composer when
 * the ride ends (QA R6-06; the server answers chat_closed after it, 00653).
 *
 * The store has the status of the ride on screen. A chat opened for a ride
 * that is not in the store (from a notification) asks the server, and keeps
 * asking every `pollMs` while the ride is open: a single read left the
 * composer on when the ride ended with the chat open (cross-review
 * fix-qa-round6-v2, R1-02). The answer is kept with its ride, and only the
 * latest request writes, so another ride never shows a previous ride's status.
 * Unknown (no answer yet, or an error) is `null`: the composer stays on and
 * the server decides.
 */
export function useChatRideStatus(
  rideId: string | undefined,
  storeStatus: string | null,
  pollMs: number = CHAT_STATUS_POLL_MS,
): string | null {
  const [fetched, setFetched] = useState<{ rideId: string; status: string } | null>(null);
  const requestSeqRef = useRef(0);
  const fetchedStatus = fetched && rideId && fetched.rideId === rideId ? fetched.status : null;
  const closed = fetchedStatus != null && !isRideChatOpen(fetchedStatus);

  useEffect(() => {
    if (storeStatus || !rideId || closed) return;
    let cancelled = false;
    const load = () => {
      const seq = ++requestSeqRef.current;
      rideService.getRideWithDriver(rideId)
        .then((ride) => {
          if (cancelled || seq !== requestSeqRef.current || !ride) return;
          setFetched({ rideId, status: ride.status });
        })
        .catch(() => { /* unknown: leave the composer on, the server decides */ });
    };
    load();
    const timer = setInterval(load, pollMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [rideId, storeStatus, closed, pollMs]);

  return storeStatus ?? fetchedStatus;
}

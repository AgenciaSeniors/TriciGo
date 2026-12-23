import { useEffect, useRef, useState } from 'react';
import { serverNowMs } from '@tricigo/api';
import { searchElapsedSeconds, type SearchStartRide } from '@tricigo/utils';

/**
 * Seconds the rider's search has been running, ticking every second.
 *
 * Counted from the ride's request on the server's clock (searchElapsedSeconds), so a rider
 * who comes back to an app Android had killed reads the real wait, keeps "Pide ayuda" and the
 * long-wait notice, and does not see the opening messages again (TG-70). Before, the count
 * started when SearchingView mounted. A ride without a readable `created_at` falls back to
 * that mount time.
 */
export function useSearchElapsedSeconds(ride: SearchStartRide | null | undefined): number {
  const createdAt = ride?.created_at ?? null;
  const scheduledAt = ride?.scheduled_at ?? null;
  const openedAt = ride?.search_started_at ?? null;
  const mountedAtRef = useRef(Date.now());

  const read = () =>
    searchElapsedSeconds({ created_at: createdAt, scheduled_at: scheduledAt, search_started_at: openedAt }, serverNowMs())
    ?? Math.max(0, Math.floor((Date.now() - mountedAtRef.current) / 1000));

  const [elapsed, setElapsed] = useState(read);
  useEffect(() => {
    const tick = () => setElapsed(read());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
    // `read` only depends on the ride's times.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createdAt, scheduledAt, openedAt]);
  return elapsed;
}

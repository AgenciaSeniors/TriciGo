import { useEffect, useState } from 'react';
import { rideService } from '@tricigo/api';

const POLL_MS = 3_000;

/**
 * How many drivers hold a live offer for this ride, as the app's hook of the same name (TG-18,
 * point 12). The presence channel alone counts only who has the card open right now: with two
 * offers out and one card open, the web said one driver and the app two.
 *
 * Read at once and every 3 s, one read at a time: a slow answer does not pile up requests. `search`
 * names the account, the ride and this search of it; an answer for another one is dropped, so a
 * count never outlives the search it was for. A read that fails keeps the last count; an answer
 * without data is no count.
 */
export function useRideOfferStats(rideId: string, search: string | null): number {
  const [pending, setPending] = useState<{ search: string; count: number } | null>(null);

  useEffect(() => {
    if (!search) return;
    let current = true;
    let reading = false;
    const read = async () => {
      if (reading) return;
      reading = true;
      try {
        const stats = await rideService.getRideOfferStats(rideId);
        if (current) setPending({ search, count: stats?.pending_count ?? 0 });
      } catch {
        // Keep the last count: the next read tries again.
      } finally {
        reading = false;
      }
    };
    void read();
    const id = setInterval(read, POLL_MS);
    return () => {
      current = false;
      clearInterval(id);
    };
  }, [rideId, search]);

  return search && pending?.search === search ? pending.count : 0;
}

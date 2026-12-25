import { useEffect, useState } from 'react';
import { scheduledPriceService } from '../services/scheduled-price.service';

const NONE: ReadonlySet<string> = new Set();

/**
 * Of a list of rides booked for later, the ones that wait for an answer about their price (00835). It is
 * read again when the list is (`rides` is another array). When it cannot be read, what there was stays.
 */
export function useScheduledPriceQuestions(rides: readonly { id: string }[]): ReadonlySet<string> {
  const [asked, setAsked] = useState<ReadonlySet<string>>(NONE);
  const any = rides.length > 0;
  useEffect(() => {
    if (!any) return;
    let current = true;
    void scheduledPriceService.getMine().then((changes) => {
      if (current && changes) setAsked(new Set(changes.filter((c) => c.status === 'asked').map((c) => c.ride_id)));
    });
    return () => { current = false; };
  }, [any, rides]);
  return any ? asked : NONE;
}

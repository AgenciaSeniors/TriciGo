'use client';

import { useEffect, useState } from 'react';
import { paymentService, type RechargeResult } from '@tricigo/api';

const POLL_MS = 3000;
/** Two minutes: NETOPIA's notice usually takes seconds. */
const MAX_READS = 40;

/**
 * The real result of the recharge in ?intent=, for the pages a card payment
 * comes back to (TG-133). It starts as 'processing' and only the server's
 * answer changes it: a read that fails leaves what was last known, so a page
 * never says "credited" on its own.
 *
 * It stops on 'credited' and 'refunded', not on 'not_charged': NETOPIA can send
 * a declined notice and the paid one seconds later. After two minutes it asks
 * again each time the tab comes back to the front.
 */
export function useRechargeResult(intentId: string): RechargeResult {
  const [result, setResult] = useState<RechargeResult>('processing');

  useEffect(() => {
    setResult('processing');
    if (!intentId) return;
    let stopped = false;
    let reading = false;
    let reads = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const read = async () => {
      if (stopped || reading) return;
      clearTimeout(timer);
      reading = true;
      reads += 1;
      const next = await paymentService.getRechargeResult(intentId);
      reading = false;
      if (stopped) return;
      if (next) setResult(next);
      if (next === 'credited' || next === 'refunded') stopped = true;
      else if (reads < MAX_READS) timer = setTimeout(read, POLL_MS);
    };
    const onVisible = () => {
      if (!document.hidden) void read();
    };

    void read();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [intentId]);

  return result;
}

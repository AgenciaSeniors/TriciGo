import { useCallback, useEffect, useRef, useState } from 'react';
import { exchangeRateService } from '@tricigo/api';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';

/**
 * The USD/CUP rate the home card values the balance at (TG-111), or null
 * until one is read.
 *
 * Read when the screen gains focus, when the app comes back and when the
 * connection returns, the same moments as the balance (useHomeBalance): a
 * rate read only on mount stayed frozen while the balance moved. Never the
 * built-in constant: with no rate read, the card shows no dollars.
 */
export function useConfirmedUsdCupRate(): number | null {
  const online = useOnlineStatus();
  const [rate, setRate] = useState<number | null>(null);

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Reads are numbered as they start; only the newest one is shown.
  const reads = useRef(0);
  const refresh = useCallback(() => {
    const read = ++reads.current;
    exchangeRateService
      .getConfirmedUsdCupRate()
      .then((value) => {
        if (!mounted.current || read !== reads.current || value === null) return;
        setRate(value);
      })
      .catch(() => { /* Best effort: the card keeps the rate it has. */ });
  }, []);

  useRefreshOnFocus(refresh);
  const wasOnline = useRef(online);
  useEffect(() => {
    const reconnected = online && !wasOnline.current;
    wasOnline.current = online;
    if (reconnected) refresh();
  }, [online, refresh]);

  return rate;
}

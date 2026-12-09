import { useCallback, useRef, useState } from 'react';
import { exchangeRateService } from '@tricigo/api/services/exchange-rate';
import { serverNowMs, walletService } from '@tricigo/api';
import { rechargeRateMaxAgeHours, usableRechargeRate } from '@/lib/rechargeCredit';
import { useRefreshOnFocus } from './useRefreshOnFocus';

export type RechargeRate =
  | { status: 'loading' }
  | { status: 'ready'; rate: number }
  /** No current rate, a stale one, or the request failed: the server would refuse it too. */
  | { status: 'unavailable' };

/**
 * The USD→CUP rate a card recharge would be credited at, read from the same
 * `exchange_rates` row and freshness window as the server (see
 * src/lib/rechargeCredit.ts). Never a fallback rate: getUsdCupRate() answers
 * with a configured or built-in default when the read fails, and a recharge
 * is never credited at that.
 *
 * Read again on focus and when the app comes back, since the sync job updates
 * the rate during the day. While a refresh runs, the last answer stays.
 */
export function useRechargeRate(): RechargeRate {
  const [state, setState] = useState<RechargeRate>({ status: 'loading' });
  const loadRef = useRef(0);

  const load = useCallback(async () => {
    const attempt = ++loadRef.current;
    try {
      const [row, maxAge] = await Promise.all([
        exchangeRateService.getCurrentRate(),
        // Unreadable config: the server's default window, like getFreshFx.
        walletService.getConfigValue('exchange_rate_max_age_hours').catch(() => null),
      ]);
      if (attempt !== loadRef.current) return;
      // The server's time, not the phone's: a phone clock set days off would
      // otherwise call a fresh rate stale (serverClock.ts reads it from the
      // Date header of every Supabase response, this one included).
      const rate = usableRechargeRate(row, rechargeRateMaxAgeHours(maxAge), serverNowMs());
      setState(rate == null ? { status: 'unavailable' } : { status: 'ready', rate });
    } catch {
      if (attempt !== loadRef.current) return;
      setState({ status: 'unavailable' });
    }
  }, []);

  useRefreshOnFocus(load);

  return state;
}

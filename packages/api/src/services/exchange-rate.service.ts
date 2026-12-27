// ============================================================
// TriciGo — Exchange Rate Service
// Fetches and caches the current USD/CUP exchange rate.
// ============================================================

import type { ExchangeRate } from '@tricigo/types';
import { DEFAULT_EXCHANGE_RATE } from '@tricigo/utils';
import { getSupabaseClient } from '../client';

// In-memory cache. BUG-097: dropped TTL from 5min → 60s so admin rate
// changes propagate to driver/client app instances within ~1 min instead
// of 5. Each app instance has its own memory cache so there's no
// cross-process invalidation; shorter TTL is the pragmatic fix.
// Admins that want immediate effect should still call invalidateCache()
// locally after setManualRate (which setManualRate does implicitly by
// overwriting cachedRate).
let cachedRate: number | null = null;
let cacheTimestamp = 0;
// Whether cachedRate was read (exchange_rates or the admin's fallback setting)
// rather than taken from the built-in DEFAULT_EXCHANGE_RATE (TG-111).
let cachedRateConfirmed = false;
// Whether cachedRate is elTOQUE's (see isElToqueSource). Every read answers with the rate and this
// together, and the screen keeps both: the same number can come later from somebody else (TG-489).
let cachedRateFromElToque = false;
const CACHE_TTL_MS = 60 * 1000; // 60 seconds
// Reads can answer out of order: a slow answer can arrive after a newer one
// (TG-111). Each read that goes to the server takes a number when it starts,
// and the cache keeps a server answer only from a read newer than the one it
// holds. setManualRate and invalidateCache count as writes, so a read that
// started before them cannot put an older rate back. A read that got nothing
// from the server answers with a local stand-in (the last confirmed rate or
// DEFAULT_EXCHANGE_RATE): that fills the cache but never blocks an older read
// that did get the rate from the server.
let readSeq = 0;
let writtenSeq = 0;

// AUD-002 (pre-launch audit): sanity bound on the USD/CUP rate, mirrored by the DB CHECK
// (migration 00445) and the sync-exchange-rate edge function. A value outside this range
// re-prices every fare and revalues every anchored wallet, so it is rejected everywhere.
// Current rate ~695; historical range 512..695 — [100, 5000] leaves ample headroom.
export const MIN_USD_CUP_RATE = 100;
export const MAX_USD_CUP_RATE = 5000;

/**
 * Whether an exchange_rates row holds elTOQUE's rate, and not one an admin typed. Their terms ask to
 * be named as the source (TG-489), and naming them for somebody else's number would be false.
 */
export const isElToqueSource = (source: unknown): boolean =>
  typeof source === 'string' && source.startsWith('eltoque');

/** A rate that was read, and whose it is: a screen that shows an elTOQUE rate names them. */
export interface ConfirmedRate {
  rate: number;
  fromElToque: boolean;
}

export const exchangeRateService = {
  /**
   * Get the current exchange rate record from the database.
   */
  async getCurrentRate(): Promise<ExchangeRate> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('exchange_rates')
      .select('*')
      .eq('is_current', true)
      .single();
    if (error) throw error;
    return data as ExchangeRate;
  },

  /**
   * Get just the numeric USD/CUP rate, with in-memory cache.
   * Returns e.g. 520 (meaning 1 USD = 520 CUP). When nothing can be read it
   * still answers, with the last rate read or DEFAULT_EXCHANGE_RATE.
   */
  async getUsdCupRate(): Promise<number> {
    return (await readUsdCupRate(false)).rate;
  },

  /**
   * The USD/CUP rate only when one was read: from exchange_rates, or the
   * admin's exchange_rate_fallback_cup setting, now or earlier in this app.
   * Null when neither answered, so a screen does not show dollars computed
   * from the built-in constant as if it were the rate (TG-111).
   */
  async getConfirmedUsdCupRate(): Promise<number | null> {
    const { rate, confirmed } = await readUsdCupRate(true);
    return confirmed ? rate : null;
  },

  /** The same rate with its source, for a screen that has to name it. */
  async getConfirmedRate(): Promise<ConfirmedRate | null> {
    const { rate, confirmed, fromElToque } = await readUsdCupRate(true);
    return confirmed ? { rate, fromElToque } : null;
  },

  /**
   * Whether the rate kept with a ride is elTOQUE's. The ride keeps the number and not its source, and it
   * takes it when it is made (00774) or, if the rate was too old then, when it is charged
   * (`complete_ride_and_pay`). So it is elTOQUE's when every one of those two rows with that number is.
   * False when none has it or one was typed by an admin, and null when they cannot be read: it can be asked again.
   * Never named by guessing.
   */
  async wasRideRateFromElToque(ride: { exchange_rate_usd_cup: number | null; created_at: string; completed_at: string | null }): Promise<boolean | null> {
    try {
      const rows = await Promise.all([ride.created_at, ride.completed_at].filter((at) => at !== null).map(async (at) => {
        const { data, error } = await getSupabaseClient()
          .from('exchange_rates')
          .select('usd_cup_rate, source')
          .lte('created_at', at)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        return data;
      }));
      const taken = rows.filter((row) => row && Number(row.usd_cup_rate) === Number(ride.exchange_rate_usd_cup));
      return taken.length > 0 && taken.every((row) => isElToqueSource(row!.source));
    } catch {
      return null;
    }
  },

  /** Uncached server freshness check for lasting price writes. Never uses the display cache. */
  async getFreshUsdCupRate(): Promise<number | null> {
    try {
      const { data, error } = await getSupabaseClient().rpc('get_fresh_exchange_rate');
      if (error || (typeof data !== 'number' && typeof data !== 'string') || data === '') return null;
      const rate = Number(data);
      return Number.isFinite(rate) && rate >= MIN_USD_CUP_RATE && rate <= MAX_USD_CUP_RATE
        ? rate : null;
    } catch {
      return null;
    }
  },

  /**
   * Get exchange rate history (for admin dashboard).
   */
  async getRateHistory(limit = 50): Promise<ExchangeRate[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('exchange_rates')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data ?? []) as ExchangeRate[];
  },

  /**
   * Set a manual exchange rate (admin override).
   * Creates a new exchange_rates row and toggles is_current.
   */
  async setManualRate(usdCupRate: number): Promise<void> {
    // AUD-002: reject out-of-range values before they reach the database. A typo here
    // re-prices every fare and revalues every anchored wallet at the next cron.
    if (
      !Number.isFinite(usdCupRate) ||
      usdCupRate < MIN_USD_CUP_RATE ||
      usdCupRate > MAX_USD_CUP_RATE
    ) {
      throw new Error(
        `Exchange rate out of range: must be between ${MIN_USD_CUP_RATE} and ${MAX_USD_CUP_RATE} CUP per USD`,
      );
    }

    const supabase = getSupabaseClient();

    // AUD-020 + RLS: upsert_exchange_rate does the UPDATE+INSERT atomically (a CHECK
    // rejection rolls back cleanly with no zero-current window) and is admin-gated, so the
    // admin's user JWT can set the rate even though exchange_rates RLS only allows SELECT.
    const { error } = await supabase.rpc('upsert_exchange_rate', {
      p_source: 'manual',
      p_usd_cup_rate: usdCupRate,
      p_fetched_at: new Date().toISOString(),
    });
    if (error) throw error;

    // Invalidate cache: no read that started before this can overwrite it.
    cachedRate = usdCupRate;
    cacheTimestamp = Date.now();
    cachedRateConfirmed = true;
    cachedRateFromElToque = false;
    writtenSeq = ++readSeq;
  },

  /**
   * Convert a TRC/CUP amount to USD using the cached exchange rate.
   * Convenience method for UI display.
   *
   * @param trcAmount - amount in TRC whole units (= CUP)
   * @returns USD amount (e.g. 500 TRC / 520 = 0.96)
   */
  async trcToUsd(trcAmount: number): Promise<number | null> {
    const rate = await this.getConfirmedUsdCupRate().catch(() => null);
    if (rate === null || !Number.isFinite(rate) || rate <= 0) return null;
    return Math.round((trcAmount / rate) * 100) / 100;
  },

  /**
   * Convert a USD amount to TRC/CUP using the cached exchange rate.
   *
   * @param usdAmount - amount in USD (e.g. 9.62)
   * @returns TRC whole units (e.g. 9.62 * 520 = 5002)
   */
  async usdToTrc(usdAmount: number): Promise<number | null> {
    const rate = await this.getConfirmedUsdCupRate().catch(() => null);
    if (rate === null || !Number.isFinite(rate) || rate <= 0) return null;
    return Math.round(usdAmount * rate);
  },

  /**
   * Invalidate the in-memory cache (e.g. after edge function sync).
   */
  invalidateCache(): void {
    cachedRate = null;
    cacheTimestamp = 0;
    cachedRateConfirmed = false;
    cachedRateFromElToque = false;
    writtenSeq = ++readSeq;
  },
};

const isRate = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

interface RateRead extends ConfirmedRate {
  confirmed: boolean;
}

/**
 * The rate, whether it was read and whose it is. A cached constant is not reused when the
 * caller needs a read rate: it tries the server again.
 */
async function readUsdCupRate(requireConfirmed: boolean): Promise<RateRead> {
  const now = Date.now();
  if (
    cachedRate !== null
    && now - cacheTimestamp < CACHE_TTL_MS
    && (cachedRateConfirmed || !requireConfirmed)
  ) {
    return { rate: cachedRate, confirmed: cachedRateConfirmed, fromElToque: cachedRateFromElToque };
  }

  const seq = ++readSeq;
  try {
    const current = await exchangeRateService.getCurrentRate();
    const rate = Number(current?.usd_cup_rate);
    if (isRate(rate)) return remember(rate, true, isElToqueSource(current.source), now, seq);
  } catch {
    // Fall through to the admin's fallback setting.
  }

  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('platform_config')
      .select('value')
      .eq('key', 'exchange_rate_fallback_cup')
      .single();
    const fallback = Number(data?.value);
    if (!error && isRate(fallback)) return remember(fallback, true, false, now, seq);
  } catch {
    // Nothing read.
  }

  // Nothing read now: a rate read earlier stays the best known one, with its source.
  if (cachedRate !== null && cachedRateConfirmed) {
    return remember(cachedRate, true, cachedRateFromElToque, now, seq, false);
  }
  return remember(DEFAULT_EXCHANGE_RATE, false, false, now, seq, false);
}

/**
 * Answers the caller with what its read got, and keeps it in the cache only
 * when no newer server answer, setManualRate or invalidateCache has written
 * since this read started. Only a server answer moves writtenSeq: a local
 * stand-in leaves it, so an older read that reaches the server still writes.
 */
function remember(
  rate: number,
  confirmed: boolean,
  fromElToque: boolean,
  at: number,
  seq: number,
  fromServer = true,
): RateRead {
  if (seq > writtenSeq) {
    if (fromServer) writtenSeq = seq;
    cachedRate = rate;
    cacheTimestamp = at;
    cachedRateConfirmed = confirmed;
    cachedRateFromElToque = fromElToque;
  }
  return { rate, confirmed, fromElToque };
}

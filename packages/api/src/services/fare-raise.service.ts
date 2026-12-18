// "Sube tu oferta" (TG-34, migration 00708). The rider raises the fare of a searching ride; support
// reads the raises. Refusals come back as AppError with the server's code (409); a missing RPC
// (migration not applied) is FARE_RAISE_UNAVAILABLE (503).
import { DEFAULT_FARE_RAISE_CONFIG, parseFareRaiseSteps, type FareRaiseConfig } from '@tricigo/utils';
import { getSupabaseClient } from '../client';
import { AppError } from '../errors';
import { isMissingRpc, throwIfRefused } from './ride-assist.service';

export const FARE_RAISE_UNAVAILABLE = 'FARE_RAISE_UNAVAILABLE';

export interface FareRaiseResult {
  fareCup: number;
  raisePct: number;
  raiseCup: number;
  offersNotified: number;
}

export interface FareRaiseRow {
  step_pct: number;
  total_pct: number;
  fare_before_cup: number;
  fare_after_cup: number;
  offers_notified: number;
  created_at: string;
}

export interface RideFareRaises {
  fare_raise_pct: number;
  fare_raise_cup: number;
  raises: FareRaiseRow[];
}

const CONFIG_KEYS = [
  'fare_raise_enabled',
  'fare_raise_steps_pct',
  'fare_raise_max_pct',
  'fare_raise_after_s',
  'fare_raise_min_interval_s',
] as const;

function num(value: unknown, fallback: number): number {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
}

export const fareRaiseService = {
  async raise(rideId: string, stepPct: number, expectedFareCup: number): Promise<FareRaiseResult> {
    const { data, error } = await getSupabaseClient().rpc('raise_ride_fare', {
      p_ride_id: rideId,
      p_step_pct: stepPct,
      p_expected_fare_cup: expectedFareCup,
    });
    if (error) {
      if (isMissingRpc(error)) throw new AppError('raise_ride_fare is not deployed yet', FARE_RAISE_UNAVAILABLE, 503);
      throw error;
    }
    throwIfRefused('raise_ride_fare', data);
    const r = data as { fare_cup: number; raise_pct: number; raise_cup: number; offers_notified: number };
    return { fareCup: r.fare_cup, raisePct: r.raise_pct, raiseCup: r.raise_cup, offersNotified: r.offers_notified };
  },

  /**
   * The feature flag and its steps. Off when the keys cannot be read, and when the steps cannot be
   * (raise_ride_fare would refuse every step), so the card stays hidden.
   */
  async getConfig(): Promise<FareRaiseConfig & { enabled: boolean }> {
    const { data, error } = await getSupabaseClient()
      .from('platform_config')
      .select('key, value')
      .in('key', [...CONFIG_KEYS]);
    if (error || !data) return { ...DEFAULT_FARE_RAISE_CONFIG, enabled: false };
    const map = new Map((data as { key: string; value: unknown }[]).map((row) => [row.key, row.value]));
    const flag = map.get('fare_raise_enabled');
    const steps = parseFareRaiseSteps(map.get('fare_raise_steps_pct'));
    return {
      // jsonb comes back as a JS boolean or, saved from the admin panel, as the string "true".
      enabled: (flag === true || flag === 'true') && steps !== null,
      stepsPct: steps ?? DEFAULT_FARE_RAISE_CONFIG.stepsPct,
      // The server caps the raise at 100 % (rides_fare_raise_range).
      maxPct: Math.min(num(map.get('fare_raise_max_pct'), DEFAULT_FARE_RAISE_CONFIG.maxPct), 100),
      afterS: num(map.get('fare_raise_after_s'), DEFAULT_FARE_RAISE_CONFIG.afterS),
      minIntervalS: num(map.get('fare_raise_min_interval_s'), DEFAULT_FARE_RAISE_CONFIG.minIntervalS),
    };
  },

  /** Support: the raises of a ride (admin_ride_fare_raises). null when the RPC is missing. */
  async getRaises(rideId: string): Promise<RideFareRaises | null> {
    const { data, error } = await getSupabaseClient().rpc('admin_ride_fare_raises', { p_ride_id: rideId });
    if (error) {
      if (isMissingRpc(error)) return null;
      throw error;
    }
    return (data as RideFareRaises | null) ?? null;
  },
};

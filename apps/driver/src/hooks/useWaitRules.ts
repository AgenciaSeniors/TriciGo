/**
 * The wait rules the server charges with (_wait_charge_for, 00660), for the wait box at the
 * pickup (TG-96 point 13): the free minutes and the wait rate of the ride's service
 * (service_type_configs), the service's pricing bands with a wait rate (pricing_rules, active
 * ones, readable by a driver), and the most minutes charged (platform_config.
 * max_billable_wait_minutes).
 *
 * A rule stays undefined until its read works: the box never shows the server's defaults as if
 * they were the rules (Codex, round 1 of tg78-driver-trip-v6). A failed read is asked again when
 * the screen comes back into focus or the app to the foreground, when the connection comes back,
 * and every 30 s while a rule is missing. A rule already read is kept when a later read fails.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { getSupabaseClient, walletService } from '@tricigo/api';
import { orderPricingRules } from '@tricigo/utils';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { freeMinutesFrom, maxBillableFrom, type WaitRateBand, type WaitRules } from '@/utils/waitReading';

interface ServiceRow {
  free_wait_minutes?: unknown;
  per_wait_minute_rate_cup?: unknown;
}

interface BandRow {
  id: string;
  derived_from?: string | null;  // 00780; missing before it
  per_wait_minute_rate_cup: unknown;
  time_window_start: string | null;
  time_window_end: string | null;
  day_of_week: number[] | null;
}

/** While a rule is missing, it is asked again this often. */
export const WAIT_RULES_RETRY_MS = 30_000;

function rateOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function complete(rules: WaitRules): boolean {
  return rules.freeMinutes !== undefined
    && rules.maxBillableMinutes !== undefined
    && rules.serviceRate !== undefined
    && rules.bands !== undefined;
}

/**
 * The service's active bands with a wait rate. derived_from comes with 00780 (TG-4): before it the
 * column does not exist (42703), and the bands are read without it, in the order of their ids, as the
 * server ordered them then (Codex review of #1551, TG4-B10).
 */
async function readBands(serviceType: string) {
  const supabase = getSupabaseClient();
  const read = (columns: string) => supabase
    .from('pricing_rules')
    .select(columns)
    .eq('service_type', serviceType)
    .eq('is_active', true)
    .not('per_wait_minute_rate_cup', 'is', null);
  const withDerived = await read('id, derived_from, per_wait_minute_rate_cup, time_window_start, time_window_end, day_of_week');
  if (withDerived.error && (withDerived.error.code === '42703' || /derived_from/.test(withDerived.error.message ?? ''))) {
    return read('id, per_wait_minute_rate_cup, time_window_start, time_window_end, day_of_week');
  }
  return withDerived;
}

/** The rules each read that worked gives; a failed read leaves its rules out. */
async function readRules(serviceType: string): Promise<WaitRules> {
  const supabase = getSupabaseClient();
  const [service, bands, cap] = await Promise.allSettled([
    supabase
      .from('service_type_configs')
      .select('free_wait_minutes, per_wait_minute_rate_cup')
      .eq('slug', serviceType)
      .maybeSingle(),
    readBands(serviceType),
    walletService.getConfigValue('max_billable_wait_minutes'),
  ]);
  const read: WaitRules = {};
  if (service.status === 'fulfilled' && !service.value.error) {
    const row = service.value.data as ServiceRow | null;
    // A service without a row: the server's COALESCE gives 5 free minutes and no rate (then 0).
    read.freeMinutes = freeMinutesFrom(row?.free_wait_minutes);
    read.serviceRate = rateOf(row?.per_wait_minute_rate_cup);
  }
  if (bands.status === 'fulfilled' && !bands.value.error && Array.isArray(bands.value.data)) {
    // The order _wait_charge_for tries them in (00780): days first, then windows, ties by band.
    read.bands = orderPricingRules(bands.value.data as unknown as BandRow[]).flatMap((b): WaitRateBand[] => {
      const rate = rateOf(b.per_wait_minute_rate_cup);
      return rate === null ? [] : [{ rate, start: b.time_window_start, end: b.time_window_end, days: b.day_of_week }];
    });
  }
  // getConfigValue throws on a failed read and gives null for a missing key (the server's 20).
  if (cap.status === 'fulfilled') read.maxBillableMinutes = maxBillableFrom(cap.value);
  return read;
}

export function useWaitRules(serviceType: string | null | undefined): WaitRules {
  const [rules, setRules] = useState<WaitRules>({});
  const serviceRef = useRef(serviceType);
  const inFlightRef = useRef<{ slug: string; token: number } | null>(null);
  const tokenRef = useRef(0);
  const aliveRef = useRef(true);

  const load = useCallback(async () => {
    const slug = serviceRef.current;
    if (!slug) return;
    if (inFlightRef.current?.slug === slug) return;
    const token = ++tokenRef.current;
    inFlightRef.current = { slug, token };
    try {
      const read = await readRules(slug);
      // A read for a service the ride no longer has, or after the screen left, changes nothing.
      if (!aliveRef.current || serviceRef.current !== slug) return;
      setRules((prev) => ({ ...prev, ...read }));
    } finally {
      if (inFlightRef.current?.token === token) inFlightRef.current = null;
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  useEffect(() => {
    if (serviceRef.current !== serviceType) {
      serviceRef.current = serviceType;
      setRules({});
    }
    void load();
  }, [serviceType, load]);

  useRefreshOnFocus(load);

  const missing = !!serviceType && !complete(rules);
  useEffect(() => {
    if (!missing) return;
    const unsubscribe = NetInfo.addEventListener((state) => {
      if (state.isConnected) void load();
    });
    const interval = setInterval(() => { void load(); }, WAIT_RULES_RETRY_MS);
    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  }, [missing, load]);

  return rules;
}

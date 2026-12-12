/**
 * The wait rules the server charges with (_wait_charge_for, 00660), for the wait box at the
 * pickup (TG-96 point 13): the free minutes and the wait rate of the ride's service
 * (service_type_configs), the service's pricing bands with a wait rate (pricing_rules, active
 * ones, readable by a driver), and the most minutes charged (platform_config.
 * max_billable_wait_minutes). Until they are read, or if a read fails, the free minutes and the
 * cap are the server's own defaults (5 and 20), and the rate is not known: the box then promises
 * no charge.
 */
import { useEffect, useState } from 'react';
import { getSupabaseClient, walletService } from '@tricigo/api';
import { DEFAULT_WAIT_RULES, waitRulesFrom, type WaitRateBand, type WaitRules } from '@/utils/waitReading';

interface ServiceRow {
  free_wait_minutes?: unknown;
  per_wait_minute_rate_cup?: unknown;
}

interface BandRow {
  per_wait_minute_rate_cup: unknown;
  time_window_start: string | null;
  time_window_end: string | null;
  day_of_week: number[] | null;
}

function rateOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function useWaitRules(serviceType: string | null | undefined): WaitRules {
  const [rules, setRules] = useState<WaitRules>(DEFAULT_WAIT_RULES);

  useEffect(() => {
    if (!serviceType) return;
    let alive = true;
    void (async () => {
      const supabase = getSupabaseClient();
      const [service, bands, cap] = await Promise.allSettled([
        supabase
          .from('service_type_configs')
          .select('free_wait_minutes, per_wait_minute_rate_cup')
          .eq('slug', serviceType)
          .maybeSingle(),
        supabase
          .from('pricing_rules')
          .select('per_wait_minute_rate_cup, time_window_start, time_window_end, day_of_week')
          .eq('service_type', serviceType)
          .eq('is_active', true)
          .not('per_wait_minute_rate_cup', 'is', null),
        walletService.getConfigValue('max_billable_wait_minutes'),
      ]);
      if (!alive) return;
      const serviceRead = service.status === 'fulfilled' && !service.value.error;
      const row = serviceRead ? (service.value.data as ServiceRow | null) : null;
      const bandsRead = bands.status === 'fulfilled' && !bands.value.error && Array.isArray(bands.value.data);
      const bandRows = bandsRead ? (bands.value.data as BandRow[]) : [];
      setRules({
        ...waitRulesFrom(row?.free_wait_minutes, cap.status === 'fulfilled' ? cap.value : undefined),
        // A service without a row has no rate (the server's COALESCE goes on to 0); a failed read is unknown.
        serviceRate: serviceRead ? rateOf(row?.per_wait_minute_rate_cup) : undefined,
        bands: bandsRead
          ? bandRows.flatMap((b): WaitRateBand[] => {
              const rate = rateOf(b.per_wait_minute_rate_cup);
              return rate === null ? [] : [{ rate, start: b.time_window_start, end: b.time_window_end, days: b.day_of_week }];
            })
          : undefined,
      });
    })();
    return () => { alive = false; };
  }, [serviceType]);

  return rules;
}

/**
 * The wait rules the server charges with (_wait_charge_for, 00660), for the wait box at the
 * pickup (TG-96 point 13): the free minutes of the ride's service (service_type_configs.
 * free_wait_minutes) and the most minutes charged (platform_config.max_billable_wait_minutes).
 * Both are readable by a driver. Until they are read, or if a read fails, the server's own
 * defaults (5 and 20), so the box never says more is charged than the server charges by default.
 */
import { useEffect, useState } from 'react';
import { getSupabaseClient, walletService } from '@tricigo/api';
import { DEFAULT_WAIT_RULES, waitRulesFrom, type WaitRules } from '@/utils/waitReading';

export function useWaitRules(serviceType: string | null | undefined): WaitRules {
  const [rules, setRules] = useState<WaitRules>(DEFAULT_WAIT_RULES);

  useEffect(() => {
    if (!serviceType) return;
    let alive = true;
    void (async () => {
      const [service, cap] = await Promise.allSettled([
        getSupabaseClient()
          .from('service_type_configs')
          .select('free_wait_minutes')
          .eq('slug', serviceType)
          .maybeSingle(),
        walletService.getConfigValue('max_billable_wait_minutes'),
      ]);
      if (!alive) return;
      const free = service.status === 'fulfilled' && !service.value.error
        ? (service.value.data as { free_wait_minutes?: unknown } | null)?.free_wait_minutes
        : undefined;
      setRules(waitRulesFrom(free, cap.status === 'fulfilled' ? cap.value : undefined));
    })();
    return () => { alive = false; };
  }, [serviceType]);

  return rules;
}

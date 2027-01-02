import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { driverService } from '@tricigo/api/services/driver';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';

export function useRecentCommission(): number | null {
  const userId = useAuthStore((s) => s.user?.id);
  const driverId = useDriverStore((s) => s.profile?.id);
  const [result, setResult] = useState<{ userId: string; driverId: string; average: number | null }>();

  // Only the latest read may land: a blur, an unmount or a newer read drops the one in flight.
  const latest = useRef(0);

  const load = useCallback(() => {
    if (!userId || !driverId) return;

    const call = ++latest.current;
    void driverService.getTripHistoryFiltered({
      driverId,
      status: ['completed', 'disputed'],
      page: 0,
      pageSize: 30,
    }).then((rides) => {
      if (call !== latest.current) return;

      const commissions: number[] = [];
      for (const ride of rides) {
        const commission = 'commission_amount' in ride ? ride.commission_amount : null;
        if (typeof commission === 'number' && commission > 0) commissions.push(commission);
        if (commissions.length === 10) break;
      }
      const average = commissions.length
        ? commissions.reduce((sum, amount) => sum + amount, 0) / commissions.length
        : null;
      setResult({ userId, driverId, average });
    }).catch(() => {
      if (call === latest.current) setResult({ userId, driverId, average: null });
    });
  }, [userId, driverId]);

  useFocusEffect(useCallback(() => {
    load();
    return () => { latest.current += 1; };
  }, [load]));

  // Tab screens stay mounted: coming back from the background with the screen still focused
  // fires no focus event, so read again then too (TG-111 review, R1).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') load();
    });
    return () => sub.remove();
  }, [load]);

  return result && result.userId === userId && result.driverId === driverId ? result.average : null;
}

export function coveredTrips(cup: number | null, average: number | null): number | null {
  return cup == null || average == null ? null : Math.floor(cup / average);
}

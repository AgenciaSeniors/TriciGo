import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { driverService } from '@tricigo/api/services/driver';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';

export function useRecentCommission(): number | null {
  const userId = useAuthStore((s) => s.user?.id);
  const driverId = useDriverStore((s) => s.profile?.id);
  const [result, setResult] = useState<{ userId: string; driverId: string; average: number | null }>();

  useFocusEffect(useCallback(() => {
    if (!userId || !driverId) return;

    let active = true;
    void driverService.getTripHistoryFiltered({
      driverId,
      status: ['completed', 'disputed'],
      page: 0,
      pageSize: 30,
    }).then((rides) => {
      if (!active) return;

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
      if (active) setResult({ userId, driverId, average: null });
    });
    return () => { active = false; };
  }, [userId, driverId]));

  return result && result.userId === userId && result.driverId === driverId ? result.average : null;
}

export function coveredTrips(cup: number | null, average: number | null): number | null {
  return cup == null || average == null ? null : Math.floor(cup / average);
}

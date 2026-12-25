import { useEffect, useState } from 'react';
import { driverService } from '@tricigo/api';
import type { DriverAcceptanceTrendDay } from '@tricigo/types';

const NONE: DriverAcceptanceTrendDay[] = [];

/** The last 30 days of offers a driver answered or let expire (00853). Empty until they load, or if they cannot. */
export function useDriverAcceptanceTrend(driverId: string | null): DriverAcceptanceTrendDay[] {
  const [read, setRead] = useState<{ driverId: string; days: DriverAcceptanceTrendDay[] } | null>(null);

  useEffect(() => {
    if (!driverId) return;
    let current = true;
    driverService.getAcceptanceTrend(driverId).then(
      (days) => { if (current) setRead({ driverId, days }); },
      () => { if (current) setRead(null); },
    );
    return () => { current = false; };
  }, [driverId]);

  return read && read.driverId === driverId ? read.days : NONE;
}

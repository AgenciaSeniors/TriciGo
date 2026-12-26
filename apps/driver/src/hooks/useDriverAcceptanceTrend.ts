import { useCallback, useEffect, useRef, useState } from 'react';
import { driverService } from '@tricigo/api';
import type { DriverAcceptanceTrendDay } from '@tricigo/types';
import { logger } from '@tricigo/utils';

const NONE: DriverAcceptanceTrendDay[] = [];

/**
 * The last 30 days of offers a driver answered or let expire (00853). Empty until they load; a failed
 * refresh keeps the ones he already sees.
 */
export function useDriverAcceptanceTrend(driverId: string | null) {
  const [read, setRead] = useState<{ driverId: string; days: DriverAcceptanceTrendDay[] } | null>(null);
  // Only the newest read writes; a change of driver and the unmount move the number on.
  const latest = useRef(0);

  const refetch = useCallback(() => {
    if (!driverId) return;
    const request = ++latest.current;
    driverService.getAcceptanceTrend(driverId).then(
      (days) => { if (request === latest.current) setRead({ driverId, days }); },
      (err) => logger.warn('[performance] acceptance trend failed', { error: String(err) }),
    );
  }, [driverId]);

  useEffect(() => {
    refetch();
    return () => { latest.current += 1; };
  }, [refetch]);

  return { days: read && read.driverId === driverId ? read.days : NONE, refetch };
}

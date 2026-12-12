import { useEffect, useState } from 'react';
import { getOnlineStatus } from '@tricigo/api';

/**
 * Whether TriciGo answers right now, as the offline banner sees it
 * (app-providers sets it from NetInfo's reachability check against our own
 * server). Polled every 2 s like OfflineBanner: the two never disagree.
 */
export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(getOnlineStatus);
  useEffect(() => {
    const id = setInterval(() => setOnline(getOnlineStatus()), 2000);
    return () => clearInterval(id);
  }, []);
  return online;
}

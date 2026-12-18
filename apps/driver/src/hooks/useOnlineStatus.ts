import { useSyncExternalStore } from 'react';
import { getDriverOnlineStatus, subscribeConnectivity } from '@/lib/connectivity';

export function useOnlineStatus() {
  return useSyncExternalStore(subscribeConnectivity, getDriverOnlineStatus, getDriverOnlineStatus);
}

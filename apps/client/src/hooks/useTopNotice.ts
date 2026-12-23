import { useSyncExternalStore } from 'react';
import { getPendingMutations, onQueueChange } from '@tricigo/api';
import { useOnlineStatus } from './useOnlineStatus';

const pending = () => getPendingMutations().length;

/**
 * Whether the notice of the connection (OfflineBanner) is over the screens: with no
 * connection, and with it while changes wait to be sent. It leaves the space of the
 * clock, so what is under it must not leave it again.
 */
export function useTopNotice(): boolean {
  const online = useOnlineStatus();
  return useSyncExternalStore(onQueueChange, pending, pending) > 0 || !online;
}

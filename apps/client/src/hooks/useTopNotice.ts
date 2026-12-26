import { useSyncExternalStore } from 'react';
import { getFailedMutations, getPendingMutations, onQueueChange } from '@tricigo/api';
import { useOnlineStatus } from './useOnlineStatus';

const kept = () => getPendingMutations().length + getFailedMutations().length;

/**
 * Whether a notice of the connection (OfflineBanner) is over the screens: with no
 * connection, and with it while changes wait to be sent or could not be (UnsentNotice).
 * It leaves the space of the clock, so what is under it must not leave it again.
 */
export function useTopNotice(): boolean {
  const online = useOnlineStatus();
  return useSyncExternalStore(onQueueChange, kept, kept) > 0 || !online;
}

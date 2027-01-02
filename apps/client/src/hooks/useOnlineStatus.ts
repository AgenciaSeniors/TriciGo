import { useSyncExternalStore } from 'react';
import { getOnlineStatus } from '@tricigo/api';

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  // The banner and mounted screens check the status on the same tick.
  timer ??= setInterval(() => listeners.forEach((notify) => notify()), 2000);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

/**
 * Whether TriciGo answers right now. AppProviders sets the shared status from
 * NetInfo's reachability check against our server.
 */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribe, getOnlineStatus, getOnlineStatus);
}

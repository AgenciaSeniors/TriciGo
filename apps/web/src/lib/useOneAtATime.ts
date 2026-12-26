import { useCallback, useRef } from 'react';

/**
 * Runs one action at a time. `disabled` on a button arrives with the next
 * render: a second tap before it would tip, cancel or raise the fare twice.
 */
export function useOneAtATime(): (action: () => Promise<void>) => Promise<void> {
  const running = useRef(false);
  return useCallback(async (action) => {
    if (running.current) return;
    running.current = true;
    try {
      await action();
    } finally {
      running.current = false;
    }
  }, []);
}

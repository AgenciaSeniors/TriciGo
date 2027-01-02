import { useRef, useCallback } from 'react';

/**
 * Hook that prevents rapid-fire button presses.
 * Returns a wrapper function that ignores calls within the cooldown window.
 *
 * @param callback - The function to debounce
 * @param delayMs - Cooldown window in milliseconds (default: 1000ms)
 * @param who - Whose press it is, e.g. the account: the press of somebody else does not count for them
 */
export function useDebouncePress(
  callback: () => void | Promise<void>,
  delayMs = 1000,
  who?: string | null,
): () => void {
  const lastPressRef = useRef<{ at: number; who?: string | null }>({ at: 0 });

  return useCallback(() => {
    const now = Date.now();
    const last = lastPressRef.current;
    if (last.who === who && now - last.at < delayMs) return;
    lastPressRef.current = { at: now, who };
    callback();
  }, [callback, delayMs, who]);
}

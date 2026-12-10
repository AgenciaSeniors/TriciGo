import { useEffect, useRef } from 'react';

/** Runs `read` when the connection or the tab comes back, while `active`. */
export function useReadAgain(read: () => void, active: boolean): void {
  const latest = useRef(read);
  useEffect(() => { latest.current = read; }, [read]);

  useEffect(() => {
    if (!active) return;
    const again = () => {
      if (document.visibilityState !== 'hidden') latest.current();
    };
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [active]);
}

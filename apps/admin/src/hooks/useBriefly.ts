import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A value on screen for a moment, as «Guardado» next to its button. Showing one again starts the time
 * over. Once the page is gone nothing is left running: an update of a page that no longer exists.
 */
export function useBriefly<T>(ms: number): [T | null, (value: T | null) => void] {
  const [value, setValue] = useState<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const gone = useRef(false);

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      clearTimeout(timer.current);
    };
  }, []);

  const show = useCallback((next: T | null) => {
    clearTimeout(timer.current);
    // The answer to a save can arrive after the page was left.
    if (gone.current) return;
    setValue(next);
    if (next !== null) timer.current = setTimeout(() => setValue(null), ms);
  }, [ms]);

  return [value, show];
}

import { useCallback, useEffect, useRef, useState } from 'react';

/** A read that asks again on its own, for a screen that says when it failed. */
export interface RetriedRead<T> {
  /** Null while the answer for the key on screen is not known. */
  value: T | null;
  /** It failed and nothing arrived since: the screen can say so. It keeps asking on its own. */
  failed: boolean;
  /** Asking again because the person tapped "Reintentar". */
  retrying: boolean;
  /** Asks now, without waiting for the next try. */
  retry: () => void;
}

/**
 * Reads something from the server once for each `key` (null: nothing to read) and, if it fails,
 * asks again, more slowly each time. `key` holds every value `read` uses.
 */
export function useRetriedReadState<T>(key: string | null, read: () => Promise<T>): RetriedRead<T> {
  const [answer, setAnswer] = useState<{ key: string; value: T }>();
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const readNow = useRef<() => void>(() => {});

  useEffect(() => {
    if (!key) return;
    let canceled = false;
    let reading = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      if (reading) return;
      clearTimeout(timer);
      reading = true;
      try {
        const value = await read();
        if (!canceled) setAnswer({ key, value });
      } catch {
        failures += 1;
        if (!canceled) {
          setFailedKey(key);
          timer = setTimeout(load, Math.min(30_000, 2_000 * 2 ** (failures - 1)));
        }
      }
      reading = false;
      if (!canceled) setRetrying(false);
    };
    void load();
    readNow.current = () => {
      setRetrying(true);
      void load();
    };
    return () => {
      canceled = true;
      clearTimeout(timer);
      readNow.current = () => {};
      setRetrying(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `read` is a new function on every render; `key` says when it asks for something else.
  }, [key]);

  const value = answer && answer.key === key ? answer.value : null;
  const retry = useCallback(() => readNow.current(), []);
  return { value, failed: key != null && failedKey === key && value === null, retrying, retry };
}

/** The same for a screen that shows what it already has and leaves out the rest: null while it is not known. */
export function useRetriedRead<T>(key: string | null, read: () => Promise<T>): T | null {
  return useRetriedReadState(key, read).value;
}

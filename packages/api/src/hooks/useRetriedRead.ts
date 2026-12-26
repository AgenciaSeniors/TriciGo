import { useEffect, useState } from 'react';

/**
 * Reads something from the server once for each `key` (null: nothing to read) and, if it fails,
 * asks again, more slowly each time. Null while the answer for the key on screen is not known: the
 * screen shows what it already has and leaves out the rest. `key` holds every value `read` uses.
 */
export function useRetriedRead<T>(key: string | null, read: () => Promise<T>): T | null {
  const [answer, setAnswer] = useState<{ key: string; value: T }>();

  useEffect(() => {
    if (!key) return;
    let canceled = false;
    let failures = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const value = await read();
        if (!canceled) setAnswer({ key, value });
      } catch {
        failures += 1;
        if (!canceled) retry = setTimeout(load, Math.min(30_000, 2_000 * 2 ** (failures - 1)));
      }
    };
    void load();
    return () => {
      canceled = true;
      clearTimeout(retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `read` is a new function on every render; `key` says when it asks for something else.
  }, [key]);

  return answer && answer.key === key ? answer.value : null;
}

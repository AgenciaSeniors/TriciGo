'use client';

import { useEffect, useState } from 'react';
import { getSupabaseClient } from '@tricigo/api';

const CHANGED = 'tricigo:feature-flags-changed';
const RETRY_MS = 30_000;

/** The settings page calls it after saving a flag, so the menu shows or hides the entry right away. */
export function announceFeatureFlagsChanged(): void {
  window.dispatchEvent(new Event(CHANGED));
}

/**
 * The flags that hide an entry of the menu, by key: true, false, or absent while they are not known.
 * The menu lives as long as the tab, so one failed read used to hide the entry until a reload, and
 * the 5 minute cache of useFeatureFlag kept it hidden after somebody turned the flag on (TG-138).
 * This one reads them again after a failure and every time the settings page saves one.
 */
export function useMenuFlags(keys: readonly string[]): Partial<Record<string, boolean>> {
  const [flags, setFlags] = useState<Partial<Record<string, boolean>>>({});
  const wanted = keys.join(',');

  useEffect(() => {
    let latest = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const call = ++latest;
      clearTimeout(retry);
      let rows: Array<{ key: string; value: unknown }> | null = null;
      try {
        const { data, error } = await getSupabaseClient().from('feature_flags').select('key, value').in('key', wanted.split(','));
        if (!error) rows = data ?? [];
      } catch {
        // Same as an error: what was known stays, and it is read again.
      }
      if (call !== latest) return;
      if (!rows) {
        retry = setTimeout(() => void read(), RETRY_MS);
        return;
      }
      const on = new Map(rows.map((r) => [r.key, r.value === true || r.value === 'true']));
      setFlags(Object.fromEntries(wanted.split(',').map((key) => [key, on.get(key) ?? false])));
    };
    const reread = () => void read();
    reread();
    window.addEventListener(CHANGED, reread);
    return () => {
      latest += 1;
      clearTimeout(retry);
      window.removeEventListener(CHANGED, reread);
    };
  }, [wanted]);

  return flags;
}

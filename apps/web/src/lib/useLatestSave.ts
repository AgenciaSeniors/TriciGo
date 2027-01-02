'use client';

import { useCallback, useRef, useState } from 'react';

export type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

/**
 * Saves what a person keeps changing (TG-17): one request at a time, and of
 * what changed meanwhile only the last value. The server ends with what the
 * page shows, also when two answers would arrive out of order or the person
 * leaves the page. When the last save fails, `revert` gets the value the
 * server has, so the page never shows a change that was not saved.
 */
export function useLatestSave<T>(save: (value: T) => Promise<unknown>, revert: (saved: T) => void) {
  const [state, setState] = useState<SaveState>('idle');
  const latest = useRef({ save, revert });
  latest.current = { save, revert };
  const run = useRef<{ busy: boolean; waiting: { value: T } | null }>({ busy: false, waiting: null });

  /** `before`: the value on the server when nothing else is being saved. */
  const push = useCallback(async (value: T, before: T) => {
    const mine = run.current;
    mine.waiting = { value };
    if (mine.busy) return;
    mine.busy = true;
    setState('saving');
    let saved = before;
    let failed = false;
    while (mine.waiting) {
      const next: T = mine.waiting.value;
      mine.waiting = null;
      try {
        await latest.current.save(next);
        saved = next;
        failed = false;
      } catch (err) {
        console.error('Could not save:', err);
        failed = true;
      }
    }
    mine.busy = false;
    if (failed) latest.current.revert(saved);
    setState(failed ? 'failed' : 'saved');
  }, []);

  return { state, push };
}

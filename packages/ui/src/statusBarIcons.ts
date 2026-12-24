import { useSyncExternalStore } from 'react';

export type StatusBarIcons = 'light-content' | 'dark-content';

/** The notices that hold the icons now, in the order they came up. */
const holders: { icons: StatusBarIcons }[] = [];
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const read = () => holders.at(-1)?.icons ?? null;

/**
 * For a notice that paints its own band behind the clock, above the pages: while it is up, every
 * `Screen` asks for these icons instead of its own, also one that opens later (the last StatusBar
 * mounted wins in React Native). Returns the release: with two notices up, it ends only its own.
 */
export function holdStatusBarIcons(icons: StatusBarIcons): () => void {
  const mine = { icons };
  const changed = () => listeners.forEach((listener) => listener());
  holders.push(mine);
  changed();
  return () => {
    const at = holders.indexOf(mine);
    if (at < 0) return;
    holders.splice(at, 1);
    changed();
  };
}

/** The icons a notice holds now, or null when each page chooses its own. */
export function useHeldStatusBarIcons(): StatusBarIcons | null {
  return useSyncExternalStore(subscribe, read, read);
}

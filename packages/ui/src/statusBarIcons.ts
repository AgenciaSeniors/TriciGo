import { useSyncExternalStore } from 'react';

export type StatusBarIcons = 'light-content' | 'dark-content';

let held: StatusBarIcons | null = null;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const read = () => held;

/**
 * For a notice that paints its own band behind the clock, above the pages: while it is up, every
 * `Screen` asks for these icons instead of its own, also one that opens later (the last StatusBar
 * mounted wins in React Native). Returns the release.
 */
export function holdStatusBarIcons(icons: StatusBarIcons): () => void {
  const set = (next: StatusBarIcons | null) => {
    held = next;
    listeners.forEach((listener) => listener());
  };
  set(icons);
  return () => set(null);
}

/** The icons a notice holds now, or null when each page chooses its own. */
export function useHeldStatusBarIcons(): StatusBarIcons | null {
  return useSyncExternalStore(subscribe, read, read);
}

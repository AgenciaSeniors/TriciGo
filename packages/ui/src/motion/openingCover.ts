import { useSyncExternalStore } from 'react';

// ============================================================
// Whether the opening is on screen (TG-457).
//
// The opening is a view of the app. The keyboard, a Modal and a permission of
// the system are other windows, and they are drawn over it: on Eduardo's phone
// the keyboard of the login came up in the middle of it. What opens by itself
// at the start asks here first and waits.
//
// No React Native in this file: plain modules and their tests import it.
// ============================================================

let covers = false;
// One opening per start. A screen that mounts later never waits again.
let gone = false;
const listeners = new Set<() => void>();

/** The app has an opening and it is about to be drawn (bootMotion calls it). */
export function openingStarts(): void {
  if (!gone) covers = true;
}

/** The opening left, whatever the reason. */
export function openingEnds(): void {
  gone = true;
  if (!covers) return;
  covers = false;
  listeners.forEach((listener) => listener());
}

export function openingCovers(): boolean {
  return covers;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** For what a component shows by itself: not while this is true. */
export function useOpeningCovers(): boolean {
  return useSyncExternalStore(subscribe, openingCovers, openingCovers);
}

/** For what is not a component. Resolves at once when nothing covers the app. */
export function openingGone(): Promise<void> {
  if (!covers) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = subscribe(() => {
      stop();
      resolve();
    });
  });
}

export function resetOpeningCoverForTests(): void {
  covers = false;
  gone = false;
  listeners.clear();
}

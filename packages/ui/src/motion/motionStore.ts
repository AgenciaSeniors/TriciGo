import { useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';
import { motion, type MotionLevel } from '@tricigo/theme';
import { resetFirstOpeningForTests } from './firstOpening';
import { resetOpeningCoverForTests } from './openingCover';
import { deviceMotionLevel, resolveMotionLevel, type MotionDevice } from './level';
import { calmMoving, resetMovingForTests } from './moving';

// ============================================================
// How much this phone moves things (TG-457). One answer for the whole app,
// decided at the start, that only changes if the person switches "reduce
// motion" while the app is open.
//
// Until the phone answers about reduce motion the level is `basic`. The splash
// used to start its loops first and read the setting later.
// ============================================================

let deviceLevel: MotionLevel = 'simple';
let slowOpenings = 0;
let reduceMotion: boolean | null = null;
let level: MotionLevel = 'basic';
let subscription: { remove?: () => void } | null | undefined = null;
const listeners = new Set<() => void>();

function update(): void {
  const next = resolveMotionLevel({ deviceLevel, reduceMotion, slowOpenings });
  if (next === level) return;
  level = next;
  // Before any component hears of it: none may start or stop something meanwhile.
  if (next === 'basic') calmMoving();
  listeners.forEach((listener) => listener());
}

/** What the app knows of the phone. Call it once, before anything is drawn. */
export function configureMotion(options: { device?: MotionDevice; slowOpenings?: number }): void {
  if (options.device) deviceLevel = deviceMotionLevel(options.device);
  if (options.slowOpenings !== undefined) slowOpenings = options.slowOpenings;
  update();
}

/** Reads "reduce motion" and follows it. Calling it again does nothing. */
export function startMotion(): void {
  if (subscription) return;
  subscription = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (on: boolean) => {
    reduceMotion = !!on;
    update();
  }) ?? {};
  AccessibilityInfo.isReduceMotionEnabled()
    // A change that arrived while the first answer was on its way is newer.
    .then((on) => { if (reduceMotion === null) { reduceMotion = on; update(); } })
    // No answer: stay on `basic`, which is right for everybody.
    .catch(() => {});
}

export function getMotionLevel(): MotionLevel {
  return level;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useMotionLevel(): MotionLevel {
  return useSyncExternalStore(subscribe, getMotionLevel, getMotionLevel);
}

/** The durations and distances of this phone's level. */
export function useMotion(): (typeof motion)[MotionLevel] {
  return motion[useMotionLevel()];
}

export function resetMotionForTests(): void {
  subscription?.remove?.();
  subscription = null;
  deviceLevel = 'simple';
  slowOpenings = 0;
  reduceMotion = null;
  level = 'basic';
  listeners.clear();
  resetMovingForTests();
  resetOpeningCoverForTests();
  resetFirstOpeningForTests();
}

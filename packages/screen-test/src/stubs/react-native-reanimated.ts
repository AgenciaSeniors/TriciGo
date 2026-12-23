// Screen tests — stand-in for react-native-reanimated, whose native module only runs on a
// device. Only what a screen reads a sheet's position with (SheetTopReporter): a shared
// value is a plain box, a reaction runs once after mount, and nothing ever animates. A test
// that needs positions mocks this module itself (driverTripDistances.screen.test.tsx).
import { useEffect, useRef } from 'react';

export function runOnJS<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  return fn;
}

export function useSharedValue<T>(initial: T): { value: T } {
  return useRef({ value: initial }).current;
}

export function useAnimatedReaction<T>(prepare: () => T, react: (value: T, previous: T | null) => void): void {
  useEffect(() => {
    react(prepare(), null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

export default {};

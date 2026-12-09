// ============================================================
// Screen tests — what `react-native` resolves to (see ./config.mjs).
//
// react-native-web renders the real component tree into react-dom, so a screen
// keeps its own layout components (View, Pressable, TextInput, Modal, Animated)
// and a disabled Pressable really ignores a click. Two things differ from RNW:
//
// - Platform.OS is 'android', as on most of our users' phones. RNW says 'web',
//   and our screens take web-only branches on that (window.location.origin for
//   the OAuth redirect, no Apple button), which a phone never runs.
// - Alert.alert is a spy, so a test can read what the screen told the person.
//   RNW's Alert does nothing.
// - findNodeHandle returns null: there is no native view in jsdom. RNW's throws,
//   and a timer that asks for a handle (the rider's keyboard retry,
//   lib/autoFocusInput.ts) turned a slow test into an uncaught exception.
//
// Anything a screen imports that RNW does not have gets added here, the same
// way: the smallest stand-in that lets the screen render.
// ============================================================

import { vi } from 'vitest';
import * as RNW from 'react-native-web';

export * from 'react-native-web';

type PlatformSelectSpec<T> = { android?: T; native?: T; default?: T; ios?: T; web?: T };

export const Platform = {
  ...RNW.Platform,
  OS: 'android' as const,
  Version: 34,
  isTV: false,
  select<T>(spec: PlatformSelectSpec<T>): T | undefined {
    if ('android' in spec) return spec.android;
    if ('native' in spec) return spec.native;
    return spec.default;
  },
};

export const Alert = {
  alert: vi.fn(),
  prompt: vi.fn(),
};

// No native view behind any element here; callers already handle a null tag.
export function findNodeHandle(_component: unknown): null {
  return null;
}

// iOS only; a screen guards it with Platform.OS === 'ios', so it is never called here.
export const ActionSheetIOS = {
  showActionSheetWithOptions: vi.fn(),
};

export default { ...RNW, Platform, Alert, ActionSheetIOS, findNodeHandle };

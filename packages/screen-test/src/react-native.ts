// ============================================================
// Screen tests — what `react-native` resolves to (see ./config.mjs).
//
// react-native-web renders the real component tree into react-dom, so a screen
// keeps its own layout components (View, Pressable, TextInput, Modal, Animated)
// and a disabled Pressable really ignores a click. Five things differ from RNW:
//
// - Platform.OS is 'android', as on most of our users' phones. RNW says 'web',
//   and our screens take web-only branches on that (window.location.origin for
//   the OAuth redirect, no Apple button), which a phone never runs.
// - Alert.alert is a spy, so a test can read what the screen told the person.
//   RNW's Alert does nothing.
// - AccessibilityInfo.announceForAccessibilityWithOptions, which RNW does not
//   have, is a spy: what a screen reader would say.
// - A view has a native tag, and UIManager.dispatchViewManagerCommand is a spy
//   that records what was sent to it. RNW's findNodeHandle throws, and its
//   UIManager has no such method.
// - AppState takes 'focus' and 'blur', Android's news of the notification shade or
//   a dialog over the app. RNW throws on them.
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

// iOS only; a screen guards it with Platform.OS === 'ios', so it is never called here.
export const ActionSheetIOS = {
  showActionSheetWithOptions: vi.fn(),
};

export const AccessibilityInfo = {
  ...RNW.AccessibilityInfo,
  announceForAccessibilityWithOptions: vi.fn(),
};

type AppStateHandler = (state: string) => void;

function makeAppState() {
  const windowFocus = { focus: new Set<AppStateHandler>(), blur: new Set<AppStateHandler>() };
  return {
    get currentState() {
      return RNW.AppState.currentState;
    },
    isAvailable: true,
    addEventListener(type: 'change' | 'memoryWarning' | 'focus' | 'blur', handler: AppStateHandler) {
      if (type !== 'focus' && type !== 'blur') return RNW.AppState.addEventListener(type, handler as never);
      windowFocus[type].add(handler);
      return { remove: () => void windowFocus[type].delete(handler) };
    },
  };
}

// One AppState per test worker, as RNW's own is. vi.resetModules() runs this file again but not react-native-web:
// a test that spies on AppState and then imports a module again has to find the same object in that module.
const workerGlobal = globalThis as typeof globalThis & { __screenTestAppState?: ReturnType<typeof makeAppState> };
export const AppState = (workerGlobal.__screenTestAppState ??= makeAppState());

// A ref to a host component is its DOM node here. Even numbers, as Fabric gives.
const nativeTags = new WeakMap<Element, number>();
let lastNativeTag = 0;

export function findNodeHandle(componentOrHandle: unknown): number | null {
  if (componentOrHandle == null) return null;
  if (typeof componentOrHandle === 'number') return componentOrHandle;
  if (!(componentOrHandle instanceof Element)) {
    throw new Error('screen-test: findNodeHandle only knows refs to host components (View, TextInput, ...).');
  }
  let tag = nativeTags.get(componentOrHandle);
  if (tag === undefined) {
    lastNativeTag += 2;
    tag = lastNativeTag;
    nativeTags.set(componentOrHandle, tag);
  }
  return tag;
}

export const UIManager = {
  ...RNW.UIManager,
  // There is no native view to run the command, so it is only recorded. Without a
  // tag it throws, like React Native's own.
  dispatchViewManagerCommand: vi.fn((tag: number | null, _command: string | number, _args?: unknown[]) => {
    if (typeof tag !== 'number') throw new Error('dispatchViewManagerCommand: found null reactTag');
  }),
};

export default { ...RNW, Platform, Alert, ActionSheetIOS, AccessibilityInfo, AppState, UIManager, findNodeHandle };

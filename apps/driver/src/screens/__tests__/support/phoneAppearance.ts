// ============================================================
// Test support: the color scheme of one phone, as react-native and NativeWind
// read it.
//
// On a phone NativeWind has no scheme of its own. Its useColorScheme and its
// `dark:` classes read react-native's Appearance, and its setColorScheme, which
// app/_layout.tsx calls with the theme store's scheme, writes it. So a screen that
// takes its page from react-native's useColorScheme and a shared component that
// follows NativeWind get the same answer, and a test that sets one without the
// other draws a screen no driver can see (TG-101).
//
// This runs NativeWind's own code (react-native-css-interop) over an Appearance
// that behaves like the one of React Native 0.83: setColorScheme changes what
// getColorScheme answers at once and asks the phone, and the `change` event, which
// is what NativeWind waits for, comes when the phone has switched. The two differ
// only in between (and while the app is not in front: NativeWind skips the event
// then and reads Appearance again when the app comes back).
//
// Use from a test:
//   vi.mock('react-native', async (orig) => ({
//     ...(await orig()), ...(await import('./support/phoneAppearance')).reactNative }));
//   vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);
// ============================================================

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { useSyncExternalStore } from 'react';
import type { Scheme } from './nativewindColors';

type ChangeListener = (state: { colorScheme: Scheme }) => void;

/** The part of css-interop's observable this uses: `run` is called on a change. */
interface InteropColorScheme {
  get(effect?: { run: () => void; dependencies: Set<() => void> }): Scheme;
  set(scheme: Scheme | 'system'): void;
}

const INTEROP_FILE = createRequire(import.meta.url).resolve(
  'react-native-css-interop/dist/runtime/native/appearance-observables.js',
);

const listeners = new Set<ChangeListener>();
/** What the person has in the system settings, and what the app forces over it. */
let setting: Scheme = 'light';
let override: Scheme | null = null;
let answer: Scheme | 'unspecified' = 'light';
let interop: InteropColorScheme;
/** How long the phone's UI thread takes to do what the app asked for. */
let answersAfterMs = 0;
let asked = 0;

function hear(scheme: Scheme) {
  answer = scheme;
  for (const listener of [...listeners]) listener({ colorScheme: scheme });
}

const Appearance = {
  getColorScheme: () => answer,
  // 'unspecified' stops forcing a scheme. React Native then answers 'unspecified' until
  // the phone sends its own, and it sends it only if it is another one (TG-93). The phone
  // does what it is asked for later and in order, on its UI thread.
  setColorScheme(scheme: Scheme | 'unspecified' | null) {
    if (scheme === 'unspecified') asked += 1;
    answer = scheme ?? setting;
    const apply = () => {
      const before = override ?? setting;
      override = scheme === 'unspecified' ? null : scheme;
      const now = override ?? setting;
      if (now !== before) hear(now);
    };
    if (answersAfterMs > 0) setTimeout(apply, answersAfterMs);
    else queueMicrotask(apply);
  },
  addChangeListener(listener: ChangeListener) {
    listeners.add(listener);
    return { remove: () => void listeners.delete(listener) };
  },
};

/** Whether the app is in front, and on Android whether its window has the focus. */
const appStateListeners = new Map<string, Set<(state: string) => void>>();
const AppState = {
  currentState: 'active',
  addEventListener(type: string, listener: (state: string) => void) {
    const set = appStateListeners.get(type) ?? new Set();
    appStateListeners.set(type, set.add(listener));
    return { remove: () => void set.delete(listener) };
  },
};
function tellAppState(type: string, state: string) {
  for (const listener of [...(appStateListeners.get(type) ?? [])]) listener(state);
}

/** Loads css-interop's scheme code as an app start does, over the Appearance above. */
function loadInterop(): InteropColorScheme {
  const native = {
    Appearance,
    AppState,
    AccessibilityInfo: { isReduceMotionEnabled: () => undefined, addEventListener: () => undefined },
  };
  const requireFrom = createRequire(INTEROP_FILE);
  const exports = {} as { colorScheme: InteropColorScheme };
  // NODE_ENV=test makes css-interop keep a scheme of its own, which no phone does.
  new Function('require', 'exports', 'process', readFileSync(INTEROP_FILE, 'utf8'))(
    (id: string) => (id === 'react-native' ? native : requireFrom(id)),
    exports,
    { env: { NODE_ENV: 'production' } },
  );
  return exports.colorScheme;
}

/** A phone set to `scheme` on which the app has just started. */
export function startPhone(scheme: Scheme): void {
  listeners.clear();
  appStateListeners.clear();
  AppState.currentState = 'active';
  setting = scheme;
  override = null;
  answer = scheme;
  answersAfterMs = 0;
  asked = 0;
  interop = loadInterop();
}

/** The person, or the phone's schedule, changes the theme. An app that forces one hears nothing. */
export function changePhone(scheme: Scheme): void {
  const before = override ?? setting;
  setting = scheme;
  if ((override ?? setting) !== before) hear(override ?? setting);
}

/** A phone too busy to answer at once. */
export function phoneAnswersAfter(ms: number): void {
  answersAfterMs = ms;
}

/** Android: the notification shade, or a dialog, closes over the app. */
export function windowGetsFocus(): void {
  tellAppState('focus', 'active');
}

/** The app goes behind another one, or comes to the front. */
export function appGoes(state: 'background' | 'active'): void {
  AppState.currentState = state;
  tellAppState('change', state);
}

/** The person leaves the app and comes back. */
export function leaveAndComeBack(): void {
  appGoes('background');
  appGoes('active');
}

/** Times the app stopped forcing its scheme, to hear the phone's. */
export function timesAsked(): number {
  return asked;
}

/**
 * The state the Android emulator showed with a dark theme saved by an older
 * build (TG-358): Appearance.getColorScheme() answers the phone's own scheme
 * again while NativeWind keeps the scheme it last heard in a `change` event,
 * because no event follows. How the phone gets there is not pinned down; this
 * only puts the two libraries in the disagreement that was measured.
 */
export function appearanceForgetsAppScheme(): void {
  override = null;
  answer = setting;
}

/** What each library answers now. */
export function schemes() {
  return { reactNative: Appearance.getColorScheme(), nativewind: interop.get() };
}

function subscribeToInterop(run: () => void) {
  const effect = { run, dependencies: new Set<() => void>() };
  interop.get(effect);
  return () => effect.dependencies.forEach((unsubscribe) => unsubscribe());
}

/** On a phone, React Native's Appearance listens to this emitter. */
const DeviceEventEmitter = {
  emit: (name: string, event: { colorScheme: Scheme }) => {
    if (name === 'appearanceChanged') hear(event.colorScheme);
  },
};

/** For the mock of `react-native`. */
export const reactNative = {
  Appearance,
  AppState,
  DeviceEventEmitter,
  useColorScheme: () =>
    useSyncExternalStore((onChange) => Appearance.addChangeListener(onChange).remove, Appearance.getColorScheme),
};

/** The mock of `nativewind`. */
export const nativewind = {
  useColorScheme: () => ({
    colorScheme: useSyncExternalStore(subscribeToInterop, () => interop.get()),
    setColorScheme: (scheme: Scheme | 'system') => interop.set(scheme),
    toggleColorScheme: () => interop.set(interop.get() === 'light' ? 'dark' : 'light'),
  }),
  cssInterop: <T,>(component: T) => component,
  remapProps: <T,>(component: T) => component,
  vars: (v: Record<string, string>) => v,
};

startPhone('light');
